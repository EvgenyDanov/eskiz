import { coreOnly } from './optional-modules.mjs'
/**
 * Фактическая доставка: электронная почта через SMTP, SMS через Twilio.
 *
 * Как и в остальном приложении, каждое сообщение ВСЕГДА записывается в исходящие,
 * а доставка выполняется только при настроенных учётных данных цеха. Без учётных данных
 * сообщение всё равно регистрируется (ничего бесследно не исчезает) со статусом "logged",
 * а не "delivered", чтобы UI сообщал, что фактически отправлено.
 *
 * Учётные данные хранятся в настройках самого цеха, не наших:
 *   SMTP:   smtp_host, smtp_port, smtp_user, smtp_pass, smtp_from, smtp_secure
 *   Twilio: twilio_sid, twilio_token, twilio_from   (номер +E.164 или Messaging Service SID)
 */
import nodemailer from 'nodemailer'
import crypto from 'node:crypto'
import dns from 'node:dns/promises'
import net from 'node:net'
import { relayConfigured, sendViaRelay } from './relay.mjs'
import { isBlockedIp } from './webhook.mjs'

let smtpCache = { key: '', tx: null }

/**
 * Приоритет у собственных учётных данных ЦЕХА; они используются КОМПЛЕКТОМ.
 *
 * Раньше использовалось `process.env.SMTP_HOST || s?.smtp_host`, то есть сначала env, что
 * противоречило комментарию выше и .env.example, где общесерверные значения указаны как резервные.
 * В многопользовательской установке один SMTP_HOST в .env оператора направлял письма клиентам
 * ВСЕХ цехов через сервер оператора от его адреса, даже если цех подключил свой домен
 * в Settings и видел его как подключённый. Проверка двумя SMTP-приёмниками показала, что
 * сервер цеха ничего не получал, а сервер оператора получал письма. Та же ошибка уже разобрана
 * в lib/suppliers.mjs:178 применительно к аккаунтам поставщиков.
 *
 * Комплект неделим, поскольку учётные данные — не независимые строки: хост цеха и пароль
 * оператора приводят к аутентификации не того аккаунта на не том сервере. Если у цеха есть
 * собственные host + user + pass, он полностью автономен в отправке почты; иначе остаются
 * общесерверные значения, как раньше, на что рассчитаны однопользовательские установки.
 */
export const smtpCreds = (s) => {
  const own = { host: String(s?.smtp_host || '').trim(), user: String(s?.smtp_user || '').trim(), pass: String(s?.smtp_pass || '') }
  if (own.host && own.user && own.pass) {
    return {
      host: own.host,
      port: Number(s?.smtp_port || 587),
      user: own.user,
      pass: own.pass,
      from: s?.smtp_from || s?.shop_email || '',
      secure: String(s?.smtp_secure ?? '') === 'true' || Number(s?.smtp_port) === 465,
      shopHost: true,
      replyTo: '',
    }
  }
  const port = Number(process.env.SMTP_PORT || s?.smtp_port || 587)
  // Ретранслятор оператора. В многопользовательской установке From должен указывать отправителя ОПЕРАТОРА:
  // раньше читалось `SMTP_FROM || s.smtp_from || s.shop_email`, а оба последних поля любой руководитель цеха
  // может изменить через PUT. Поэтому при отсутствии SMTP_FROM каждый цех мог отправлять аутентифицированную
  // аккаунтом оператора почту от любого адреса. Собственный адрес цеха помещаем в Reply-To, как делает
  // lib/relay.mjs, чтобы ответы клиентов всё равно поступали цеху. В однопользовательской установке
  // цех и есть оператор, поэтому её адрес из Settings по-прежнему работает.
  const operatorRelay = !!process.env.SMTP_HOST
  const relayLocked = operatorRelay && multiTenant()
  const operatorFrom = process.env.SMTP_FROM || process.env.SMTP_USER || ''
  const shopAddress = relayLocked ? oneRecipient(s?.smtp_from || s?.shop_email || '') : ''
  return {
    host: process.env.SMTP_HOST || s?.smtp_host || '',
    port,
    // Учётные данные оператора передаются только его собственному хосту. При заданных SMTP_USER/PASS
    // и пустом SMTP_HOST раньше пароль оператора сочетался с хостом, введённым ЦЕХОМ,
    // и цех, направивший smtp_host на свой сервер, получал этот пароль при AUTH.
    user: operatorRelay ? (process.env.SMTP_USER || s?.smtp_user || '') : (s?.smtp_user || ''),
    pass: operatorRelay ? (process.env.SMTP_PASS || s?.smtp_pass || '') : (s?.smtp_pass || ''),
    from: relayLocked ? operatorFrom : (process.env.SMTP_FROM || s?.smtp_from || s?.shop_email || ''),
    replyTo: shopAddress && shopAddress !== operatorFrom ? shopAddress : '',
    // SMTP_HOST из env оператора доверенный; хост из настроек цеха — нет.
    shopHost: !operatorRelay,
    // …определяем по порту фактического подключения. Раньше читалось `s?.smtp_port` — настройка ЦЕХА,
    // хотя порт брался из process.env.SMTP_PORT. Поэтому документированная конфигурация env для
    // распространённого порта с неявным TLS (SMTP_PORT=465, без SMTP_SECURE) давала secure:false.
    // nodemailer открывал незашифрованный сокет к слушателю, который принимает только TLS: каждая отправка
    // ждала тайм-аут подключения и завершалась ошибкой на установке, настроенной строго по документации.
    // Ветвь настроек цеха выше всегда определяла это по собственному порту.
    secure: String(process.env.SMTP_SECURE ?? s?.smtp_secure ?? '') === 'true' || port === 465,
  }
}

const multiTenant = () => process.env.PSC_AUTH === '1'

/**
 * Может ли SMTP-хост, указанный цехом, разрешаться в частный, loopback или link-local адрес?
 *
 * Не в многопользовательской установке: поля smtp_host и smtp_port любой руководитель цеха может
 * изменить через PUT, а "Verify SMTP" подключался к любому введённому адресу. Цех мог сканировать порты
 * сети сервера (127.0.0.1:22 отвечал баннером SSH) и обращаться к адресу метаданных облака.
 * Однопользовательская установка (PSC_AUTH не задан) сама владеет сетью, и ретранслятор в LAN —
 * нормальный вариант, поэтому разрешён по умолчанию. PSC_SMTP_ALLOW_PRIVATE=1 — исключение оператора
 * для многопользовательской установки с реальным ретранслятором в LAN; =0 включает проверку для одного цеха.
 */
export const smtpPrivateAllowed = () => {
  const v = String(process.env.PSC_SMTP_ALLOW_PRIVATE ?? '').trim().toLowerCase()
  if (v === '1' || v === 'true') return true
  if (v === '0' || v === 'false') return false
  return !multiTenant()
}

const SMTP_BLOCKED = 'That SMTP server points at a private or internal network address, which this server does not allow. Use your mail provider’s public SMTP host.'
const blockedErr = () => Object.assign(new Error(SMTP_BLOCKED), { code: 'smtp_host_blocked' })

/**
 * Разрешить SMTP-хост цеха и вернуть ЕДИНСТВЕННЫЙ адрес подключения либо выбросить
 * smtp_host_blocked. То же правило и причина возврата проверенного IP вместо да/нет,
 * что и assertPublicUrl в lib/webhook.mjs: DNS-rebind-сервер сначала возвращает публичный IP,
 * а через мгновение 127.0.0.1, поэтому подключение привязывается к проверенному адресу.
 */
export async function vetSmtpHost(host, { resolver = dns } = {}) {
  const h = String(host || '').trim().replace(/^\[|\]$/g, '')
  const lo = h.toLowerCase()
  if (!h || lo === 'localhost' || lo.endsWith('.localhost')) throw blockedErr()
  const ips = net.isIP(h) ? [h] : (await resolver.lookup(h, { all: true })).map((r) => r.address)
  if (!ips.length || ips.some(isBlockedIp)) throw blockedErr()
  return ips[0]
}

/**
 * Проверка при сохранении настроек: сообщение о хосте, который сохранять нельзя, либо ''.
 * Имя, не разрешаемое в данный момент, здесь не отклоняем (сбой DNS не должен мешать сохранению
 * остальных Settings); проверка при подключении в transport() всё равно действует при каждой отправке и проверке.
 */
export async function smtpHostProblem(host, { resolver = dns } = {}) {
  if (!String(host || '').trim() || smtpPrivateAllowed()) return ''
  try { await vetSmtpHost(host, { resolver }); return '' }
  catch (e) { return e?.code === 'smtp_host_blocked' ? e.message : '' }
}

/**
 * Сообщение цеху при сбое SMTP. Не передаём собственные слова удалённого сервера: удалённая сторона
 * может ответить чем угодно, и их вывод превращал "Verify SMTP" в инструмент получения баннера произвольного порта
 * любого хоста. Код ошибки nodemailer наш, безопасен и достаточен для диагностики.
 */
export const smtpFailure = (e) => {
  if (e?.code === 'smtp_host_blocked') return SMTP_BLOCKED
  if (e?.code === 'EAUTH') return 'The SMTP server rejected the username or password (EAUTH).'
  if (e?.code === 'EENVELOPE') return 'The SMTP server refused the sender or recipient address (EENVELOPE).'
  if (e?.code === 'EMESSAGE') return 'The SMTP server refused the message (EMESSAGE).'
  const code = /^E[A-Z]{2,20}$/.test(String(e?.code || '')) ? ` (${e.code})` : ''
  return `Could not connect to the SMTP server${code}. Check the host, port and security setting.`
}

/** То же правило для Twilio: цех со своим аккаунтом оплачивает отправку через свой аккаунт. */
export const twilioCreds = (s) => {
  const own = { sid: String(s?.twilio_sid || '').trim(), token: String(s?.twilio_token || '').trim(), from: String(s?.twilio_from || '').trim() }
  if (own.sid && own.token && own.from) return own
  return {
    sid: process.env.TWILIO_SID || s?.twilio_sid || '',
    token: process.env.TWILIO_TOKEN || s?.twilio_token || '',
    from: process.env.TWILIO_FROM || s?.twilio_from || '',
  }
}

/**
 * Отображаемое имя — это имя, не второй адрес.
 *
 * `${settings?.shop_name} <${c.from}>` подставляло без обработки поле, которое любой руководитель может
 * изменить через PUT. При shop_name = `Alpha Tees <ceo@beta-prints.test>` заголовок становился
 * `Alpha Tees <ceo@beta-prints.test> <orders@alpha.test>`; анализатор выбирает ПЕРВЫЙ адрес в угловых скобках,
 * поэтому фактический отправитель SMTP был `MAIL FROM:<ceo@beta-prints.test>`, а собственный адрес цеха
 * превращался в часть отображаемого имени. Через общий ретранслятор оператора один цех отправлял
 * письма от другого; через собственный сервер почта уходила с согласованием SPF домена,
 * который никто не проверял. CR и LF удаляются по той же причине: отображаемое имя не должно
 * позволять добавление заголовков.
 *
 * lib/relay.mjs:59 всегда делал это правильно; здесь раньше проверки не было.
 */
const displayName = (n) => String(n || 'ЭСКИЗ').replace(/["\\<>\r\n]/g, '').trim().slice(0, 78) || 'ЭСКИЗ'

export function emailConfigured(s) { const c = smtpCreds(s); return !!(c.host && c.user && c.pass) }
export function smsConfigured(s) { if(coreOnly)return false; const c = twilioCreds(s); return !!(c.sid && c.token && c.from) }

/**
 * Необязательный почтовый ретранслятор платформы через GoHighLevel (LeadConnector). Передаёт только
 * транзакционные письма ПЛАТФОРМЫ: приветственные письма и материалы первичной настройки нового цеха
 * до подключения его собственной почты. Почта цех→клиент сюда НЕ направляется: это отправка от чужого
 * бренда и попадание клиентов другого цеха в CRM оператора.
 *
 * Отключён, пока не заданы GHL_PIT и GHL_LOCATION_ID. Автономные установки обычно оставляют их пустыми
 * и используют SMTP (или PSC_POSTMARK_TOKEN / PSC_RESEND_KEY), см. .env.example. GHL_EMAIL_FROM
 * намеренно не имеет значения по умолчанию: адрес должен быть на домене, который ВЫ проверили у поставщика.
 */
// Возможность переопределения позволяет направить ретранслятор платформы на тестовую заглушку и ПРОВЕРИТЬ.
// Раньше любую отправку по этому пути, особенно ссылку восстановления пароля, нельзя было проверить без обращения
// к реальному поставщику из набора тестов, чего ни одна проверка релиза делать не должна.
const GHL_BASE = String(process.env.GHL_BASE || 'https://services.leadconnectorhq.com').replace(/\/$/, '')
const ghlCreds = () => ({
  token: process.env.GHL_PIT || '',
  locationId: process.env.GHL_LOCATION_ID || '',
  from: process.env.GHL_EMAIL_FROM || '',
})
// `from` входит в комплект учётных данных: без проверенного отправителя конфигурация принимает ретранслятор,
// но поставщик отклоняет письмо, и это выглядит как бесследное исчезновение почты.
export function platformEmailConfigured() { if(coreOnly)return false; const c = ghlCreds(); return !!(c.token && c.locationId && c.from) }

/**
 * Может ли установка доставить письмо ПЛАТФОРМЫ (восстановление пароля, приветствие, приглашение сотрудника)
 * ЛЮБЫМ маршрутом? Точно повторяет sendEmail({ platform: true }): сначала общесерверный SMTP, затем GHL,
 * затем ретранслятор Postmark/Resend.
 *
 * Маршрут восстановления пароля зависел только от platformEmailConfigured(), который проверяет лишь
 * наличие GoHighLevel. Поэтому установка, настроенная по .env.example через SMTP_HOST /
 * SMTP_USER / SMTP_PASS, получала "this install has no email configured, so a reset link cannot
 * be sent", а заблокированному владельцу предлагалась консольная команда на сервере, который
 * вполне мог отправить письмо. Два из трёх поддерживаемых способов настройки почты платформы
 * были невидимы единственной проверке, определяющей возможность восстановить доступ.
 */
export function platformEmailDeliverable() {
  return emailConfigured({}) || (!coreOnly && (platformEmailConfigured() || relayConfigured()))
}

async function ghlFetch(path, opts = {}) {
  const { token } = ghlCreds()
  const res = await fetch(`${GHL_BASE}${path}`, {
    signal: AbortSignal.timeout(12000),
    ...opts,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28', ...(opts.headers || {}) },
  })
  const text = await res.text()
  let json; try { json = JSON.parse(text) } catch { json = { raw: text } }
  if (!res.ok) { const e = new Error(`GHL ${res.status}: ${path}`); e.status = res.status; e.body = json; throw e }
  return json
}

/** Отправка письма платформы через GHL. Создаёт или обновляет получателя как контакт (новый SaaS-лид,
 *  нужный для первичной настройки), затем ставит письмо от домена явно настроенного отправителя в очередь. */
async function sendViaGhl({ to, toName, subject, html, body }) {
  const c = ghlCreds()
  const [firstName, ...rest] = String(toName || '').trim().split(/\s+/)
  const up = await ghlFetch('/contacts/upsert', {
    method: 'POST',
    body: JSON.stringify({ locationId: c.locationId, email: to, ...(firstName ? { firstName, lastName: rest.join(' ') } : {}) }),
  })
  const contactId = up.contact?.id || up.id
  if (!contactId) throw new Error('GHL upsert returned no contact id')
  const r = await ghlFetch('/conversations/messages', {
    method: 'POST',
    body: JSON.stringify({ type: 'Email', contactId, subject: subject || '(no subject)', html: html || textToHtml(body || ''), emailFrom: c.from, emailTo: to }),
  })
  return { delivered: true, via: 'ghl', id: r.emailMessageId || r.messageId }
}

/** Повторно используемый отправитель платформы (приветствие, приглашение, серия прогрева). Отправляет
 *  от настроенного домена через GHL при наличии настроек; возвращает {delivered} без исключений, чтобы сбой
 *  одного письма не прерывал цикл вызывающего кода. */
export async function sendPlatformEmail({ to, toName, subject, html, body }) {
  if (!to || !platformEmailConfigured()) return { delivered: false, via: 'logged' }
  try { return await sendViaGhl({ to, toName, subject, html, body }) }
  catch (e) { return { delivered: false, via: 'error', error: String(e.message || e).slice(0, 200) } }
}

/**
 * Регистрируем ещё не готового посетителя маркетингового сайта: создаём или обновляем контакт GHL с меткой,
 * чтобы не потерять его (раньше просмотр страницы без регистрации исчезал бесследно), затем
 * отправляем одно письмо со ссылкой на пробный период. Более длинная серия касаний — рабочий процесс GHL,
 * связанный с меткой. Возвращает { ok, contactId, emailed }.
 */
export async function captureLead({ email, name, shop, source }) {
  if(coreOnly)return {ok:false,disabled:true}
  if (!platformEmailConfigured()) return { ok: false, error: 'capture relay not configured' }
  const c = ghlCreds()
  const [firstName, ...rest] = String(name || '').trim().split(/\s+/)
  const tags = [process.env.GHL_LEAD_TAG || 'eskiz Trial Interest']
  if (source) tags.push(`source-${String(source).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}`)
  const up = await ghlFetch('/contacts/upsert', {
    method: 'POST',
    body: JSON.stringify({
      locationId: c.locationId, email,
      ...(firstName ? { firstName, lastName: rest.join(' ') } : {}),
      ...(shop ? { companyName: shop } : {}),
      tags,
    }),
  })
  const contactId = up.contact?.id || up.id
  if (!contactId) return { ok: false, error: 'GHL upsert returned no contact id' }
  let publicUrl = ''
  try {
    const url = new URL(process.env.PSC_PUBLIC_URL || '')
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) publicUrl = url.href
  } catch { /* Публичная ссылка не настроена. */ }
  const body = `Здравствуйте${firstName ? ', ' + firstName : ''}!

Спасибо за интерес к ЭСКИЗ — системе управления заказами и производством мерча.${publicUrl ? String.fromCharCode(10, 10) + 'Подробнее: ' + publicUrl : ''}

С уважением,
команда ЭСКИЗ`
  let emailed = false
  try {
    await ghlFetch('/conversations/messages', {
      method: 'POST',
      body: JSON.stringify({ type: 'Email', contactId, subject: 'ЭСКИЗ — спасибо за интерес к системе', html: textToHtml(body), emailFrom: c.from, emailTo: email }),
    })
    emailed = true
  } catch { /* Контакт сохраняется в любом случае; отправка письма выполняется по возможности. */ }
  return { ok: true, contactId, emailed }
}

export function notifyStatus(s) {
  return {
    email: emailConfigured(s) || platformEmailConfigured(),
    sms: smsConfigured(s),
    email_from: smtpCreds(s).from || (platformEmailConfigured() ? ghlCreds().from : null),
    sms_from: twilioCreds(s).from || null,
    // Указывает, действительно ли отправляется почта КЛИЕНТАМ. `email` выше равно true при настройке только
    // ретранслятора платформы, но он предназначен для наших собственных транзакционных писем, поэтому
    // цех без SMTP видел "Delivery is live", хотя все отправляемые им сметы молча оставались в
    // исходящих. Это достоверное поле для доставки цех→клиент.
    shop_email: emailConfigured(s),
    shop_email_from: emailConfigured(s) ? smtpCreds(s).from : null,
  }
}

/**
 * Максимальная длительность одного этапа SMTP. Реальный почтовый сервер отвечает значительно быстрее секунды;
 * неправильно настроенный хост занимает минуты, и ждёт владелец, пытающийся это исправить.
 * Можно увеличить для редких медленных ретрансляторов, но без неограниченного ожидания.
 */
export const smtpTimeoutMs = () => Math.min(60000, Math.max(1000, Number(process.env.PSC_SMTP_TIMEOUT_MS) || 12000))

/**
 * Повторно используемый транспорт SMTP, пересоздаваемый только при смене учётных данных (или проверенного адреса).
 * Хост, контролируемый цехом, разрешается и проверяется при каждом вызове; транспорт подключается
 * именно к этому IP, сохраняя первоначальное имя как TLS servername, поэтому SNI и проверка
 * сертификатов не меняются.
 */
async function transport(s, { resolver = dns } = {}) {
  const c = smtpCreds(s)
  let connectHost = c.host
  let servername = ''
  if (c.shopHost && !smtpPrivateAllowed()) {
    connectHost = await vetSmtpHost(c.host, { resolver })
    if (!net.isIP(c.host.replace(/^\[|\]$/g, ''))) servername = c.host
  }
  // Ключ ОБЯЗАТЕЛЬНО должен учитывать отпечаток пароля: два цеха на одном хосте с одинаковым
  // именем пользователя (например, оба используют "apikey" для Postmark/SendGrid) иначе делили бы
  // один транспорт из кэша, и один цех отправлял бы через учётные данные ДРУГОГО.
  const passFp = crypto.createHash('sha256').update(String(c.pass)).digest('hex').slice(0, 12)
  const key = `${c.host}:${connectHost}:${c.port}:${c.user}:${c.secure}:${passFp}`
  if (smtpCache.key !== key || !smtpCache.tx) {
    // Ограничиваем время, потому что иначе оно ничем не ограничено. У nodemailer по умолчанию двухминутный
    // тайм-аут подключения и ДЕСЯТИминутный тайм-аут сокета; sendMail() ожидается внутри обработчика запроса.
    // Измерения на хосте, игнорирующем трафик: 75.0 с до возврата вызова; хост, который
    // принимает подключение и не отправляет приветствие: 30.0 с. В это время владелец находился
    // на Settings -> "Send a test email", именно на экране для ИСПРАВЛЕНИЯ почтовых настроек,
    // поэтому зависало единственное действие диагностики проблемы.
    // server.requestTimeout ограничивает только получение запроса, а не формирование ответа.
    //
    // Также pool:true: без него каждое сообщение открывает собственное соединение, и один проход с недоступным
    // хостом открывал до PSC_TICK_BUDGET (100) подключений одновременно.
    smtpCache = {
      key,
      tx: nodemailer.createTransport({
        host: connectHost,
        ...(servername ? { servername, tls: { servername } } : {}),
        port: c.port,
        secure: c.secure,
        auth: { user: c.user, pass: c.pass },
        pool: true,
        maxConnections: 3,
        connectionTimeout: smtpTimeoutMs(),
        greetingTimeout: smtpTimeoutMs(),
        socketTimeout: smtpTimeoutMs(),
      }),
    }
  }
  return smtpCache.tx
}

/**
 * ОДИН получатель. Всегда.
 *
 * `to` попадает в `to:` nodemailer и `To` ретранслятора; оба поля принимают список адресов,
 * а не единственный адрес. Все они получают значение из `contacts.email`, и ни один из девяти
 * путей записи столбца его не проверял: `str(b.email)` для POST и PUT /api/contacts,
 * в v1 API лишь ограничение длины, а анонимная запись embed передавалась без обработки.
 *
 * Одна строка `a@x.com, b@y.com, c@z.com` превращалась в рассылку, а встроенное активное
 * по умолчанию правило "New lead nurture" срабатывало на `contact.created` и вызывало `email.customer`:
 * один `POST /api/contacts` от аккаунта сотрудника отправлял N посторонним письма From цеха с его
 * согласованием SPF либо, если собственного SMTP нет, через ретранслятор ПЛАТФОРМЫ. Ограничение
 * исходящих 300/час учитывает ЗАПРОСЫ; без проверки запрос на двести получателей учитывался бы как один.
 *
 * Переносы строк — аналогичная ошибка на уровне заголовков: необработанный CR/LF в поле заголовка —
 * инъекция заголовков, которая допускает добавление Bcc: к письму цеха.
 *
 * Намеренно допускаем разнообразие символов в самом адресе. Отказ необычному, но корректному адресу
 * реального клиента был бы собственной ошибкой: цех видел бы недоставку без возможности исправить.
 * Отклоняем только то, что превращает значение в список или заголовок, а не то, что делает его необычным.
 */
export const oneRecipient = (v) => {
  const s = String(v ?? '').trim()
  if (!s || s.length > 254) return ''          // RFC 5321 ограничивает весь путь 254 октетами.
  if (/[,;<>"\s]/.test(s)) return ''           // Разделители списков, обрамление заголовков, CR/LF/табуляция/пробел.
  if (s.split('@').length !== 2) return ''     // Ровно один символ @ и непустые части с обеих сторон.
  const [local, domain] = s.split('@')
  if (!local || !domain || !domain.includes('.')) return ''
  return s
}

/**
 * То же правило для номера телефона: `To` Twilio — один адресат, не список.
 *
 * Допускаем реально используемые цехом форматы номера — `(714) 555-1234`, `+1 714 555
 * 1234` и `714.555.1234` продукт уже намеренно хранит (виртуальный администратор извлекает
 * и сохраняет именно такие форматы). Запрещены только символы, превращающие одного адресата
 * в двух или в заголовок.
 */
export const oneDestination = (v) => {
  const s = String(v ?? '').trim()
  if (!s || s.length > 32) return ''
  if (/[,;<>"\r\n\t]/.test(s)) return ''
  return /^\+?[\d\s().-]*\d[\d\s().-]*$/.test(s) ? s : ''
}

/**
 * Доставить электронное письмо. Возвращает { delivered, via, id?, error? }. Не выбрасывает исключений:
 * при неудачной отправке сообщение остаётся зарегистрированным, как при отсутствии учётных данных.
 */
export async function sendEmail({ to, subject, body, settings, html, platform, toName }) {
  if (!to) return { delivered: false, via: 'logged', error: 'no recipient' }
  // Один получатель на сообщение, проверяем здесь, а не в девяти путях записи, потому что
  // следующий добавленный путь может не учитывать проверку. Отказ записывается в исходящих,
  // чтобы цех видел причину, мог исправить контакт и повторить Send.
  if (!oneRecipient(to)) {
    return { delivered: false, via: 'error', error: `Not a single valid email address: ${String(to).slice(0, 80)}` }
  }
  // Предпочитаем собственный SMTP цеха, чтобы почта цех→клиент несла его бренд. Если у цеха
  // нет SMTP, транзакционная почта платформы (приветствие и первичная настройка) всё равно отправляется через GHL
  // от домена явно настроенного отправителя; обычная почта цеха без SMTP остаётся зарегистрированной, как раньше.
  if (!emailConfigured(settings)) {
    if (platform && platformEmailConfigured()) {
      try { return await sendViaGhl({ to, toName, subject, body, html }) }
      catch (e) { return { delivered: false, via: 'error', error: String(e.message || e).slice(0, 200) } }
    }
    // Нет SMTP цеха. Вместо молчаливой записи почты цех→клиент (главная причина отказа от пробного периода:
    // цех считает продукт сломанным) направляем её через транзакционного поставщика ПЛАТФОРМЫ при наличии
    // настройки. Принцип использования собственных ресурсов сохраняется: письмо отправляется ОТ ИМЕНИ цеха
    // с нейтрального адреса настроенного домена, а Reply-To содержит СОБСТВЕННЫЙ e-mail цеха, поэтому ответы
    // клиентов поступают цеху, а не нам. Мы ретранслируем отправку и не направляем ответы в свою CRM.
    if (!coreOnly && relayConfigured()) {
      const replyTo = settings?.shop_email || smtpCreds(settings).from || ''
      const r = await sendViaRelay({
        to,
        subject,
        html: html || textToHtml(body || ''),
        text: body || '',
        fromName: settings?.shop_name || 'ЭСКИЗ',
        ...(replyTo ? { replyTo } : {}),
      })
      if (r.ok) return { delivered: true, via: 'relay', id: r.id }
      // Сбой ретранслятора: записываем реальный исход вместо утверждения о доставке.
      return { delivered: false, via: 'error', error: r.error || 'relay failed' }
    }
    return { delivered: false, via: 'logged' }
  }
  const c = smtpCreds(settings)
  try {
    const info = await (await transport(settings)).sendMail({
      from: c.from ? `"${displayName(settings?.shop_name)}" <${c.from}>` : c.user,
      ...(c.replyTo ? { replyTo: c.replyTo } : {}),
      to, subject: subject || '(no subject)',
      text: body || '',
      html: html || textToHtml(body || ''),
    })
    return { delivered: true, via: 'smtp', id: info.messageId }
  } catch (e) {
    return { delivered: false, via: 'error', error: smtpFailure(e) }
  }
}

/**
 * Доставить SMS через REST API Twilio с обычным fetch, без SDK. Возвращает ту же структуру,
 * что sendEmail. Допустим как Messaging Service SID (MG...), так и номер From.
 */
export async function sendSms({ to, body, settings }) {
  if(coreOnly)return {delivered:false,via:'error',error:'Optional SMS module is not installed'}
  if (!to) return { delivered: false, via: 'logged', error: 'no recipient' }
  if (!oneDestination(to)) {
    return { delivered: false, via: 'error', error: `Not a single valid phone number: ${String(to).slice(0, 80)}` }
  }
  if (!smsConfigured(settings)) return { delivered: false, via: 'logged' }
  const c = twilioCreds(settings)
  try {
    const form = new URLSearchParams({ To: normalizePhone(to), Body: String(body || '').slice(0, 1500) })
    if (c.from.startsWith('MG')) form.set('MessagingServiceSid', c.from)
    else form.set('From', normalizePhone(c.from))
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${c.sid}/Messages.json`, {
      signal: AbortSignal.timeout(12000),
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${c.sid}:${c.token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) return { delivered: true, via: 'twilio', id: data.sid }
    return { delivered: false, via: 'error', error: (data.message || `Twilio ${res.status}`).slice(0, 200) }
  } catch (e) {
    return { delivered: false, via: 'error', error: String(e.message || e).slice(0, 200) }
  }
}

/** Американская нормализация E.164: добавляем +1 к десятизначным номерам без префикса, номера с + оставляем как есть. */
function normalizePhone(p) {
  const s = String(p || '').trim()
  if (s.startsWith('+')) return s
  const d = s.replace(/\D/g, '')
  if (d.length === 10) return `+1${d}`
  if (d.length === 11 && d.startsWith('1')) return `+${d}`
  return d ? `+${d}` : s
}

const textToHtml = (t) => `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.6;color:#1a1a1a;white-space:pre-wrap">${String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</div>`

/** Разовая проверка подключения в Settings, чтобы цех мог проверить учётные данные до использования. */
export async function verifyEmail(settings, { resolver = dns } = {}) {
  if (!emailConfigured(settings)) return { ok: false, error: 'SMTP not configured' }
  try { await (await transport(settings, { resolver })).verify(); return { ok: true } }
  catch (e) { return { ok: false, error: smtpFailure(e) } }
}
