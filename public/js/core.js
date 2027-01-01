import {disabledCorePath} from './shared/core-mode.js'
/* Общие механизмы: обёртка fetch, DOM-помощники, диалоги, уведомления и hash-маршрутизатор. */

import { t, th, localizeErrorMessage } from './i18n.js'
import { createNavGuard } from './shared/navguard.js'

/**
 * Сообщение человеку, если тело ответа не удалось разобрать как
 * JSON. Обычно достаточно статуса; во время перезапуска
 * правильное и полезное действие — повторить позже.
 */
function httpMessage(status, text) {
  if (status === 502 || status === 503 || status === 504) return t('error.server_restarting','The server is restarting — try that again in a moment.')
  if (status === 413) return t('error.too_large','That was too large to send.')
  if (status === 429) return t('error.too_many_requests','Too many requests just now — wait a moment and try again.')
  if (status === 404) return t('error.not_found','Not found.')
  if (status === 0 || !status) return t('error.no_connection','No connection to the server.')
  // Короткий текст ответа («Not found», «unknown shop») полезен, длинный HTML — нет.
  const plain = String(text || '').trim()
  if (plain && plain.length <= 120 && !/^\s*</.test(plain)) return plain
  return t('error.request_failed','Something went wrong ({status}).',{status})
}

/**
 * Web Storage может выбрасывать исключения. Chrome делает это
 * при запрете данных сайта или стороннего хранилища во
 * фрейме; Safari — при исчерпании квоты; корпоративные
 * политики могут отключить доступ. Раньше было пять
 * незащищённых чтений, в том числе верхнеуровневый let в
 * статически импортируемом views/autopilot.js. Исключение
 * останавливало весь граф модулей, оставляя пустую
 * страницу без уведомления, поскольку core.js тоже не
 * запускался. Невозможность сохранить настройку не
 * требует ошибки: чтение возвращает отсутствие,
 * запись ничего не делает.
 */
export const store = {
  get(key) { try { return globalThis.localStorage?.getItem(key) ?? null } catch { return null } },
  set(key, value) { try { globalThis.localStorage?.setItem(key, String(value)) } catch { /* Хранилище заблокировано или переполнено. */ } },
}

export const api = {
  async req(method, url, body) {
    const opts = { method, headers: {} }
    // Часовой пояс браузера даёт правильное «сегодня», если мастерская ещё не указала пояс.
    // Передаём его заголовком: открытие страницы никогда не меняет настройки.
    try { const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (tz) opts.headers['X-PSC-Timezone'] = tz } catch { /* Intl не предоставил часовой пояс. */ }
    if (body instanceof FormData) opts.body = body
    else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body) }
    const r = await fetch(url, opts)
    // Сеанс истёк или вход не выполнен — переходим на страницу входа.
    if (r.status === 401 && !url.startsWith('/api/auth/')) { location.href = '/login' + (/^#\/lookup\?code=E(?:[0-9A-HJKMNP-TV-Z]{22}|[0-9A-HJKMNP-TV-Z]{31}[048CGMRW])$/.test(location.hash)?location.hash:/^#\/(?:production\/jobs\/\d+|storage\/[a-f0-9-]{36}|handling-units\/[a-f0-9-]{36}|handling-groups\/[a-f0-9-]{36}|warehouse-picks(?:\/[a-f0-9-]{36})?|quarantine(?:\/[a-f0-9-]{36})?|warehouse-transfers(?:\/[a-f0-9-]{36})?)(?:\?shop=[a-zA-Z0-9_-]+)?$/.test(location.hash)?location.hash:''); throw new Error(t('error.not_signed_in','Not signed in')) }
    const text = await r.text()
    // Не все ответы сервера являются JSON: прокси 502/504 при развёртывании,
    // стандартный HTML 404 Express или unknown shop от определения мастерской.
    // Раньше JSON.parse выбрасывал SyntaxError, и маршрутизатор показывал
    // ошибку разбора HTML на всю страницу при каждом действии во время
    // перезапуска. Пользователь не мог ничего исправить.
    let data = null
    let parsed = false
    if (text) { try { data = JSON.parse(text); parsed = true } catch { /* Не JSON — сообщаем полезную причину. */ } }
    // Error содержит весь ответ, а не только сообщение. Отказ 409 с
    // code:multi_garment_quantities и lines передаёт вызывающему коду сведения для
    // исправления запроса; раньше экран видел только error и совет, отклоняемый
    // следующим маршрутом. Добавляем данные, не меняя .message.
    if (!r.ok) {
      const err = new Error((parsed && data?.error) || httpMessage(r.status, text))
      err.status = r.status
      if (parsed && data) err.data = data
      throw err
    }
    if (!parsed && text) { const err = new Error(httpMessage(r.status, text)); err.status = r.status; throw err }
    return data
  },
  get: (u) => api.req('GET', u),
  post: (u, b) => api.req('POST', u, b),
  put: (u, b) => api.req('PUT', u, b),
  patch: (u, b) => api.req('PATCH', u, b),
  del: (u) => api.req('DELETE', u),
}

/* ---------- Форматирование ---------- */

import { moneyFormatter, regionalDate, regionalTime, regionalDay, validDisplayZone } from './shared/format.js'
import { setMoneyDigits, currencyDigits } from './shared/pricing.js'

// Валюта и локаль мастерской. app.js получает их из /api/settings до первого
// экрана и при сохранении настроек; до этого действует прежний USD/en-US,
// без изменения уже видимых значений. Все экраны используют эти три
// функции и не прописывают символ валюты самостоятельно.
let fmt = moneyFormatter({})
let shopZone
// Итоги редактора округляются до тех же младших денежных единиц, что хранит сервер (pricing.js roundMoney). Поэтому
// предложение в иенах показывает одинаковые целые суммы в редакторе и счёте, без скрытых дробей.
export const setShopFormat = ({ currency, locale, timezone } = {}) => { fmt = moneyFormatter({ currency, locale }); shopZone = validDisplayZone(timezone); setMoneyDigits(currencyDigits(fmt.currency)) }
export const shopLocale = () => fmt.locale
export const shopSymbol = () => fmt.symbol
export const shopTimezone = () => shopZone
export const shopNumber = (n) => fmt.number(n)
export const fmtTime = (d = new Date()) => regionalTime(d, { locale:fmt.locale, timezone:shopZone })

// Отрицательные значения отображаются как -$40.00, не $-40.00; скидка является отрицательной суммой.
export const money = (n) => fmt.money(n)
/** Сохраняем точность до центов в модели, даже если интерфейс показывает целые денежные единицы. */
export const moneyModel = (n) => fmt.moneyModel(n)
export const money0 = (n) => fmt.money0(n)
/** Компактное представление ($2, $2.50) для надбавок за размер или цены за штуку, не для итога. */
export const moneyShort = (n) => fmt.moneyShort(n)

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export const initials = (s) => String(s || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()

/**
 * Календарный день мастерской. Сроки означают местный день, поэтому нельзя использовать
 * UTC toISOString(): в поясах западнее UTC после 17:00 today() мог возвращать
 * завтра. Это влияет на daysOut() и выделение просрочки на доске.
 */
export const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const today = () => shopZone ? regionalDay(shopZone) : localDay()

export function fmtDate(d) {
  if (!d) return '-'
  // Храним ISO/UTC, форматируем только представление; не переносим
  // гражданскую дату между часовыми поясами, экранируем неверный ввод.
  return regionalDate(d, { locale:fmt.locale, timezone:shopZone }) ?? esc(String(d))
}

export function relTime(ts) {
  if (!ts) return ''
  const dt = new Date(String(ts).replace(' ', 'T') + (String(ts).endsWith('Z') ? '' : 'Z'))
  const mins = Math.round((Date.now() - dt.getTime()) / 60000)
  if (mins < 1) return th('time.just_now','just now')
  if (mins < 60) return th('time.minutes_ago','{count}m ago',{count:mins})
  if (mins < 1440) return th('time.hours_ago','{count}h ago',{count:Math.round(mins/60)})
  const days = Math.round(mins / 1440)
  if (days < 30) return th('time.days_ago','{count}d ago',{count:days})
  return fmtDate(ts)
}

/** Число дней до срока, отрицательное для просрочки. */
export const daysOut = (d) => (d ? Math.round((new Date(`${d}T12:00:00`) - new Date(`${today()}T12:00:00`)) / 864e5) : null)

export function dueClass(d) {
  const n = daysOut(d)
  if (n === null) return ''
  if (n < 0) return 'late'
  if (n <= 2) return 'soon'
  return ''
}

export function dueLabel(d) {
  const n = daysOut(d)
  if (n === null) return t('due.none','No due date')
  if (n === 0) return t('due.today','Due today')
  if (n === 1) return t('due.tomorrow','Due tomorrow')
  if (n < 0) return t('due.late','{count}d late',{count:Math.abs(n)})
  return t('due.date','Due {date}',{date:fmtDate(d)})
}

export const STATUS_COLOR = {
  draft: 'gray', sent: 'blue', approved: 'green', declined: 'red',
  unpaid: 'amber', partial: 'blue', paid: 'green', overdue: 'red',
  rejected: 'red', active: 'green', complete: 'gray',
}

export const pill = (s) => {
  const known = Object.hasOwn(STATUS_COLOR,s)
  return `<span class="pill ${known ? STATUS_COLOR[s] : 'gray'}">${known ? th('status.'+s,s) : esc(s || '')}</span>`
}

/* ---------- Работа с DOM ---------- */

export const $ = (sel, root = document) => root.querySelector(sel)
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]

export function el(html) {
  const t = document.createElement('template')
  t.innerHTML = html.trim()
  return t.content.firstElementChild
}

/**
 * Делегированная привязка кликов: on(root,
 * '.selector', handler). Отсутствие root —
 * нормальная ситуация, не TypeError: экран может
 * условно показывать блок, например отложенные
 * записи Reorder Radar. Привязка обработчика
 * после render() без проверки ранее приводила
 * к исключению, перехваченному
 * маршрутизатором, пустому экрану и
 * бесконечной повторной попытке. onOnce()
 * уже имел проверку; одинаково
 * используемые функции должны одинаково
 * безопасно обрабатывать условные
 * корневые элементы.
 */
export function on(root, sel, fn, evt = 'click') {
  if (!root) return
  root.addEventListener(evt, (e) => {
    const t = e.target.closest(sel)
    if (t && root.contains(t)) fn(e, t)
  })
}

/**
 * Вариант on() для корневого элемента, живущего дольше
 * отрисовки, прежде всего #view. on() добавляет, а не
 * заменяет обработчики, поэтому каждый повторный
 * рендер дублировал реакцию на клик. Ошибка
 * исправлялась в трёх экранах (последний 84ee9ad) и
 * проявлялась после повторного посещения:
 * QuickBooks отправлял 1, 2, 4, 8, 16 попыток,
 * удаление одной строки матрицы удаляло две,
 * дублирование создавало 32 копии. Ключ —
 * root, событие и селектор; повторная
 * привязка ничего не делает.
 */
const boundOnce = new WeakMap()
export function onOnce(root, sel, fn, evt = 'click') {
  if (!root) return
  let seen = boundOnce.get(root)
  if (!seen) boundOnce.set(root, seen = new Set())
  const key = `${evt}|${sel}`
  if (seen.has(key)) return
  seen.add(key)
  on(root, sel, fn, evt)
}

/* ---------- Уведомления ---------- */

/**
 * Раньше в public/ отсутствовали aria-live, role=status и
 * role=alert. Ответы приложения, включая сохранение матрицы,
 * отправку предложения, перезапуск сервера и необработанные отказы
 * 24 операций записи, отображались div в углу на 3,4 секунды без
 * озвучивания. Пользователь экранного диктора мог повторно
 * отправить счёт на 4200 долларов, не получив подтверждения.
 * Живая область озвучивается только если уже существовала до
 * смены текста; вставка заполненного div aria-live молчит в
 * NVDA/JAWS и ненадёжна в VoiceOver. Создаём при запуске
 * две пустые области: polite ждёт паузы, assertive
 * прерывает речь при ошибке; смена режима на
 * существующем элементе ненадёжна.
 */
let liveRegions = null
function liveRegion(assertive) {
  // Неполный DOM-заглушка bin/gate.mjs при импорте обычным Node не имеет и не
  // требует живой области. Ничего не сообщаем вместо исключения.
  if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') return null
  if (!liveRegions) {
    const make = (id, role, politeness) => {
      const r = document.createElement('div')
      if (!r || typeof r.setAttribute !== 'function') return null
      r.setAttribute('id', id)
      r.setAttribute('class', 'sr-only')
      r.setAttribute('role', role)
      r.setAttribute('aria-live', politeness)
      r.setAttribute('aria-atomic', 'true')
      document.body.appendChild(r)
      return r
    }
    liveRegions = { polite: make('psc-live', 'status', 'polite'), assertive: make('psc-live-alert', 'alert', 'assertive') }
  }
  return assertive ? liveRegions.assertive : liveRegions.polite
}

/**
 * Сообщение экранному диктору без видимого уведомления. Экспортируем для экранов, которым
 * нужно озвучить число отфильтрованных строк или завершение загрузки файла.
 */
export function announce(msg, assertive = false) {
  const r = liveRegion(assertive)
  if (!r) return
  // Одинаковая фраза подряд не озвучится без предварительной очистки области;
  // два последовательных сохранения — обычная ситуация.
  r.textContent = ''
  setTimeout(() => { r.textContent = String(msg ?? '') }, 60)
}

let toastTimer
export function toast(msg, isErr = false) {
  if (isErr) msg = localizeErrorMessage(msg)
  $('.toast')?.remove()
  const t = el(`<div class="toast ${isErr ? 'err' : ''}" role="${isErr ? 'alert' : 'status'}">${esc(msg)}</div>`)
  document.body.appendChild(t)
  announce(msg, isErr)
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => t.remove(), 3400)
}

/**
 * Отмена вместо подтверждения: интерфейс сразу скрывает строку, но
 * необратимый commit откладывается до конца окна отмены. При отмене
 * commit не вызывается, на сервере ничего не уничтожено.
 * Пользователь экономит клики и не попадает в ловушку. Пример:
 * undoable('Job deleted', { commit: () => api.del(...),
 * undo: () => redraw(), delay: 6000 }).
 */
// Храним единственное ожидающее подтверждение undoable. Отложенная операция,
// которая никогда не выполнится, означает потерю уже подтверждённого
// изменения; перед уходом со страницы её нужно завершить.
let pendingUndoable = null
if (typeof window !== 'undefined' && !window.__pscUndoFlush) {
  window.__pscUndoFlush = true
  // pagehide срабатывает на закрытие вкладки, навигацию и bfcache, когда ожидание могло бы потеряться.
  // Завершаем синхронно, чтобы сервер получил уже подтверждённое пользователю изменение.
  window.addEventListener('pagehide', () => { try { pendingUndoable?.flush() } catch { /* Пользователь всё равно уходит. */ } })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { try { pendingUndoable?.flush() } catch { /* Ничего не делаем. */ } } })

  // Общая страховка для каждой операции записи. api.req() выбрасывает на
  // любой не-2xx, включая рестарт 502/503. Обработчик вида async () =>
  // { await api.post(…); toast('Sent') } прекращается до уведомления
  // и перерисовки, а отказ теряется. Поэтому при ошибке SMTP
  // отправка счёта на 4200 долларов не показывала ничего и её
  // повторяли. В public/js/views найдено 24 обработчика такого
  // вида: это проблема общего контракта, а не список частных
  // ошибок. Локальный catch лучше при необходимости
  // восстановления состояния (стадия заказа, переключатель
  // автоматизации), этот механизм страхует все.
  window.addEventListener('unhandledrejection', (e) => {
    const msg = String(e?.reason?.message || e?.reason || '').trim()
    if (!msg) return
    e.preventDefault?.()   // Уже обработано, не регистрируем повторно как необработанный отказ.
    toast(msg, true)
  })
}

export function undoable(msg, { commit, undo, label = t('common.undo','Undo'), delay = 6000 } = {}) {
  // Новое undoable завершает предыдущее. Раньше второе уведомление в
  // шестисекундном окне удаляло кнопку отмены, хотя таймер первого
  // продолжал работать; обещанная возможность отменить исчезала.
  // Теперь раннее изменение явно завершается.
  try { pendingUndoable?.flush() } catch { /* Предыдущее подтверждение — по возможности. */ }
  $('.toast')?.remove()
  clearTimeout(toastTimer)
  let done = false
  const t = el(`<div class="toast undo"><span>${esc(msg)}</span>
    <button class="toast-undo">${esc(label)}</button>
    <span class="toast-bar"><span class="toast-bar-fill"></span></span></div>`)
  document.body.appendChild(t)
  // Шестисекундное окно отмены ограничено временем; это сообщение обязательно озвучивается.
  announce(t('common.undo_announcement','{message}. Press {label} to undo.',{message:msg,label}))
  requestAnimationFrame(() => { const f = $('.toast-bar-fill', t); if (f) { f.style.transition = `width ${delay}ms linear`; f.style.width = '0%' } })
  const settle = (fn) => { if (done) return; done = true; clearTimeout(timer); t.remove(); if (pendingUndoable === handle) pendingUndoable = null; try { fn?.() } catch (e) { console.error(e) } }
  const timer = setTimeout(() => settle(commit), delay)
  $('.toast-undo', t).onclick = () => settle(undo)
  // Досрочное завершение при навигации, закрытии вкладки или начале следующего undoable.
  const handle = { flush: () => settle(commit) }
  pendingUndoable = handle
  return handle
}

/* ---------- Диалоги ---------- */

// Куда возвращать фокус после закрытия. Без этого closeModal()
// удалял диалог через innerHTML = '', фокус переходил на body,
// клавиатурному пользователю приходилось заново проходить всё
// меню, а экранный диктор ничего не сообщал.
let modalReturnFocus = null
const FOCUSABLE = 'a[href], button, input, select, textarea, details > summary:first-of-type, [contenteditable="true"], [tabindex]'
// Actual sequential focus targets only: hidden technical inputs, disabled fieldsets,
// closed disclosures and tabindex=-1 must not become the first/last trapped element.
export const focusable = (root) => [...$$(FOCUSABLE, root)].filter(n => {
  if (n.tabIndex < 0 || n.matches(':disabled, input[type="hidden"]') || n.closest('[inert], [hidden]') || !n.getClientRects().length || getComputedStyle(n).visibility !== 'visible') return false
  // Chromium reports a client rect for controls inside a closed <details>,
  // although focus() on those controls is ineffective. Only its first summary is reachable.
  for (let d = n.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) {
    if (!d.querySelector(':scope > summary:first-of-type')?.contains(n)) return false
  }
  return true
})
/**
 * Удерживаем Tab внутри перекрывающего окна. Три окна реализованы
 * отдельно от modal(): палитра ⌘K, справка сочетаний и помощник.
 * Раньше Tab уходил за фон в боковое меню, а Enter запускал
 * невидимый элемент. Эта общая функция применяет то же правило,
 * что modal(), без копирования двадцати строк.
 */
export function trapTab(root, e) {
  if (e.key !== 'Tab') return
  const f = focusable(root)
  if (!f.length) return
  const first = f[0], last = f[f.length - 1]
  if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { e.preventDefault(); last.focus() }
  else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { e.preventDefault(); first.focus() }
}
/**
 * Запоминаем открывший элемент, чтобы вернуть ему фокус после закрытия.
 * closeModal() делает это с v11; три самостоятельных окна прежде
 * сбрасывали фокус на body и вынуждали заново проходить меню.
 */
export function focusKeeper() {
  const opener = document.activeElement
  const held = (opener && opener !== document.body && document.contains(opener)) ? opener : null
  return () => { if (held && typeof held.focus === 'function' && document.contains(held)) { try { held.focus() } catch { /* Элемент отсоединился во время закрытия. */ } } }
}
let modalSeq = 0

/**
 * Копируем текст и сообщаем успех только при реальном
 * копировании. Раньше кнопки ссылки предложения и
 * согласования вызывали
 * navigator.clipboard?.writeText(x); toast('Link copied')
 * без await/catch; даже undefined показывал успех.
 * navigator.clipboard отсутствует в незащищённом
 * контексте, а INSTALL.md допускает локальный
 * http://192.168.x.x, где кнопка всегда ложно сообщала
 * о копии. Без SMTP ссылка — единственный путь
 * доставки клиенту. Пробуем execCommand; при отказе
 * выделяем текст для ручного копирования, не
 * сообщая ложного успеха.
 */
export async function copyText(text, okMsg = t('common.copied','Copied'), options = {}) {
  const s = String(text ?? '')
  // Dialogs with an existing preview can keep the manual fallback there instead of
  // opening a second copy-link modal. Default callers retain the same messages.
  const active = options.active || (() => true)
  const copied = () => { if (active()) (options.onCopied || (() => toast(okMsg)))(); return true }
  if (!active()) return false
  let ok = false
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(s); ok = true }
  } catch { /* Continue with the HTTP fallback. */ }
  if (ok) return copied()
  if (!active()) return false
  let ta
  try {
    ta = document.createElement('textarea')
    ta.value = s
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:fixed;top:-1000px;left:0;opacity:0'
    document.body.appendChild(ta)
    ta.select()
    ok = document.execCommand('copy') === true
  } catch { /* Continue with manual copying. */ }
  finally { ta?.remove() }
  if (ok) return copied()
  if (!active()) return false
  if (options.onUnavailable) { options.onUnavailable(); return false }

  modal({
    title: t('common.copy_link','Copy this link'),
    body: `<p class="dim" style="font-size:12.5px;margin-bottom:10px">${th('common.copy_instructions','This browser will not let the page copy for you — it needs an https address. Select the link and copy it.')}</p>
      <textarea class="input" id="copy-fallback" rows="3" readonly style="font-size:12px"></textarea>`,
    footer: `<button class="btn" data-close>${th('common.done','Done')}</button>`,
    onMount: (bg) => { const t = $('#copy-fallback', bg); t.value = s; t.focus(); t.select() },
  })
  return false
}

/** Copy the actual rendered PNG under the current click; false means no clipboard write occurred.
 * Browsers without a secure image clipboard must offer manual copy/download, not a success toast. */
export async function copyPng(makePng) {
  try {
    if (!globalThis.isSecureContext || !navigator.clipboard?.write || typeof ClipboardItem !== 'function') return false
    // Promise-valued items keep the image rasterization within the originating user activation.
    await navigator.clipboard.write([new ClipboardItem({'image/png':makePng()})])
    return true
  } catch { return false }
}


export function modal({ title, body, footer = '', wide = false, onMount }) {
  // Запоминаем фокус до closeModal(), чтобы диалог поверх диалога вернул
  // его к самому первому элементу, а не удаляемому узлу.
  const opener = document.activeElement
  const outer = closeModal()
  modalReturnFocus = (opener && opener !== document.body && document.contains(opener)) ? opener : outer
  const titleId = `modal-t-${++modalSeq}`
  const bg = el(`<div class="modal-bg">
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <div class="modal-h"><h3 id="${titleId}">${esc(title)}</h3><button class="x" data-close aria-label="${th('common.close','Close')}">${icon('x')}</button></div>
      <div class="modal-b"></div>
      ${footer ? `<div class="modal-f">${footer}</div>` : ''}
    </div></div>`)
  $('.modal-b', bg).innerHTML = body
  $('#modal-root').appendChild(bg)
  bg.addEventListener('mousedown', (e) => { if (e.target === bg) closeModal() })
  on(bg, '[data-close]', closeModal)
  document.addEventListener('keydown', escClose)
  // Tab не должен выходить из открытого диалога. Раньше confirmModal с
  // абзацем без фокусируемых полей оставлял фокус на кнопке позади, Tab
  // уходил в боковое меню, Enter повторно открывал окно. Escape и
  // возврат фокуса уже работали, не хватало удержания.
  bg.addEventListener('keydown', (e) => trapTab(bg, e))
  onMount?.(bg)
  // Всегда ставим фокус внутрь диалога. При отсутствии полей формы
  // confirmModal раньше оставлял фокус на элементе за фоном.
  // onMount can deliberately focus/select a field (e.g. the manual copy fallback).
  // Respect that choice. Otherwise prefer the first *visible, usable* form field.
  const targets = focusable(bg)
  const start = targets.find(n => n.closest('.modal-b') && n.matches('input:not([readonly]), select, textarea:not([readonly])')) || targets[0]
  if (!bg.contains(document.activeElement)) start?.focus()
  return bg
}

const escClose = (e) => { if (e.key === 'Escape') closeModal() }

/** Закрываем диалог и возвращаем фокус открывшему элементу. Возвращаем этот элемент либо null. */
export function closeModal() {
  const root = $('#modal-root')
  const wasOpen = !!(root && root.firstElementChild)
  if (root) {
    // Remove the real dialog synchronously (including sensitive fields, focus trap and
    // pending observers). CSS may fade only a non-interactive, empty-root backdrop.
    root.classList.toggle('motion-veil-dismissed', !!root.querySelector(':scope > .modal-bg'))
    root.innerHTML = ''
  }
  document.removeEventListener('keydown', escClose)
  const back = modalReturnFocus
  modalReturnFocus = null
  if (wasOpen && back && typeof back.focus === 'function' && document.contains(back)) {
    try { back.focus() } catch { /* Элемент удалён во время закрытия, оставляем текущий фокус. */ }
    return back
  }
  return null
}

export function confirmModal(title, msg, onYes, yesLabel = t('common.delete','Delete'), also = null) {
  // also — необязательный третий вариант { label, run } с выделенной
  // кнопкой, когда наиболее вероятен не разрушительный выбор: например
  // «Сохранить и продолжить» рядом с «Отменить изменения».
  modal({
    title,
    body: `<p class="muted" style="line-height:1.6">${esc(msg)}</p>`,
    footer: `<button class="btn ghost" data-close>${th('common.cancel','Cancel')}</button><button class="btn danger" id="yes">${esc(yesLabel)}</button>${also ? `<button class="btn" id="also">${esc(also.label)}</button>` : ''}`,
    onMount: (bg) => {
      $('#yes', bg).onclick = async () => { closeModal(); await onYes() }
      if (also) $('#also', bg).onclick = async () => { closeModal(); await also.run() }
    },
  })
}

/**
 * Собственная замена window.prompt(): одно подписанное поле в диалоге
 * возвращает обрезанное значение или null при отмене, Escape или клике снаружи.
 * Нативный prompt не оформляется темой, блокирует всю вкладку и в
 * некоторых встроенных браузерах возвращает null без показа.
 */
export function promptModal({ title, label, value = '', type = 'text', placeholder = '', okLabel = t('common.ok','OK'), hint = '' }) {
  return new Promise((resolve) => {
    let settled = false
    const done = (v) => { if (settled) return; settled = true; obs?.disconnect(); resolve(v) }
    let obs = null
    const bg = modal({
      title,
      body: `<div class="field"><label for="prompt-modal-in">${esc(label)}</label>
        <input class="input" id="prompt-modal-in" type="${esc(type)}" placeholder="${esc(placeholder)}" autocomplete="off"></div>
        ${hint ? `<p class="dim" style="font-size:12px;margin-top:8px">${esc(hint)}</p>` : ''}`,
      footer: `<button class="btn ghost" data-close>${th('common.cancel','Cancel')}</button><button class="btn primary" id="prompt-modal-ok">${esc(okLabel)}</button>`,
      onMount: (root) => {
        const input = $('#prompt-modal-in', root)
        input.value = String(value ?? '')
        const ok = () => { const v = input.value.trim(); if (!v) { input.focus(); return } done(v); closeModal() }
        $('#prompt-modal-ok', root).onclick = ok
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok() } })
      },
    })
    // Любой выход из modal() — отмена, ×, Escape, фон или замена другим диалогом
    // — удаляет узел из #modal-root. Следим за этим единожды.
    if (typeof MutationObserver === 'function' && bg?.parentNode) {
      obs = new MutationObserver(() => { if (!bg.isConnected) done(null) })
      obs.observe(bg.parentNode, { childList: true })
    }
    $('#prompt-modal-in', bg)?.select?.()
  })
}

/** Считываем все элементы управления [name] внутри контейнера в обычный объект. */
/**
 * Кнопка, обработчик которой нельзя выполнить
 * дважды одновременно. Создание предложения
 * защищено с версии 14: два клика создавали два
 * номера и путали отправку. Другие операции
 * оставались без защиты, особенно при медленном
 * Wi-Fi и отсутствии индикатора. Новый заказ
 * дублировал номер, закупку, пакет печати, лист
 * и загрузку; новый клиент делил историю
 * заказов, ценность и дебиторку между двумя
 * записями без объединения; отправка
 * дублировала предложение или счёт. В
 * finally кнопка снова доступна даже при
 * отказе, исходная подпись
 * восстанавливается. Успешная операция
 * обычно уже удаляет узел, обращение к
 * нему безопасно.
 */
export function onceClick(btn, busyLabel, fn) {
  if (!btn) return null
  btn.onclick = async () => {
    if (btn.disabled) return
    const was = btn.textContent
    btn.disabled = true
    if (busyLabel) btn.textContent = busyLabel
    try { await fn() } finally {
      btn.disabled = false
      if (busyLabel) btn.textContent = was
    }
  }
  return btn
}

export function formData(root) {
  const out = {}
  for (const f of $$('[name]', root)) {
    out[f.name] = f.type === 'checkbox' ? f.checked : f.type === 'number' ? (f.value === '' ? null : Number(f.value)) : f.value
  }
  return out
}

/** Пиктограмма из набора symbol в index.html, по умолчанию декоративная, поскольку подпись расположена рядом. */
export const icon = (name, cls = 'ico') =>
  `<svg class="${esc(cls)}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#i-${esc(name)}"></use></svg>`

/**
 * Пустое состояние или ошибка. Первый аргумент — имя спрайта из index.html,
 * отображаемого в тонированном круге. Старые текстовые символы сопоставляются со
 * спрайтом; неизвестный символ выводится текстом, а не сломанным use.
 */
const EMPTY_GLYPHS = { '⚠': 'alert', '✓': 'check', '✅': 'check', '⌕': 'search', '▤': 'estimates', '▣': 'invoices', '◉': 'customers',
  '▭': 'conversations', '◈': 'art', '✉': 'outbox', '◎': 'today', '⊛': 'reorders', '⟳': 'automations', '◲': 'roi', '▦': 'board' }
/**
 * Дополнительные действия страницы сведений в меню «Ещё ▾», вне основного ряда
 * кнопок. Раньше отправленное предложение имело пять одинаковых кнопок, карточка
 * контакта семь, включая удаление рядом с основной. Оставляем одно основное
 * действие состояния; остальные доступны в нативном details через
 * Enter/Space. Один обработчик документа закрывает при клике снаружи,
 * Escape или выборе. items содержит HTML кнопок/ссылок.
 */
export const moreMenu = (items) => `<details class="more-menu">
  <summary class="btn ghost" aria-label="${th('common.more_actions','More actions')}">${th('common.more','More')} ${icon('chevron-down')}</summary>
  <div class="more-menu-list" role="group">${items}</div>
</details>`
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', (e) => {
    for (const d of document.querySelectorAll('details.more-menu[open]')) {
      const inside = d.contains(e.target)
      if (!inside || (e.target.closest('.more-menu-list') && e.target.closest('button,a'))) d.removeAttribute('open')
    }
  })
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    for (const d of document.querySelectorAll('details.more-menu[open]')) { d.removeAttribute('open'); d.querySelector('summary')?.focus() }
  })
}

export const empty = (glyph, title, msg, action = '') => {
  const name = EMPTY_GLYPHS[glyph] || glyph
  const sprite = /^[a-z][a-z0-9-]*$/.test(String(name || ''))
  const mark = sprite ? icon(name) : esc(name)
  return `<div class="empty"><div class="big${sprite ? ` ic-${esc(name)}` : ''}" aria-hidden="true">${mark}</div><h3>${esc(title)}</h3><p>${esc(msg)}</p>${action}</div>`
}

/**
 * Загрузочный каркас соответствует раскладке и появляется сразу при входе на маршрут. Контент не пуст во время
 * запроса данных, особенно на мобильной SPA. Виды соответствуют использующим их страницам.
 */
export function skeleton(kind = 'list') {
  const line = (w) => `<div class="skel skel-line" style="width:${w}"></div>`
  if (kind === 'dashboard') return `<div class="skel-kpis">${'<div class="skel skel-kpi"></div>'.repeat(4)}</div>
    <div class="skel-kpis">${'<div class="skel skel-kpi"></div>'.repeat(4)}</div>
    <div class="skel skel-card"></div>
    <div class="cols" style="display:grid;grid-template-columns:1fr 1fr;gap:16px"><div class="skel skel-card"></div><div class="skel skel-card"></div></div>`
  if (kind === 'cards') return `<div class="skel-kpis">${'<div class="skel skel-kpi"></div>'.repeat(4)}</div><div class="skel skel-card"></div>`
  // Универсальный загрузочный каркас списка или таблицы.
  return `<div class="card"><div class="card-b">${[...Array(8)].map(() => `<div style="display:flex;gap:14px;padding:6px 0">${line('40%')}${line('20%')}${line('15%')}</div>`).join('')}</div></div>`
}

/* ---------- Маршрутизатор ---------- */

const routes = []
let lastHandler = null
export const route = (re, handler) => routes.push({ re, handler })
export const go = (hash) => { location.hash = hash }

/*
 * Экран с несохранённой работой устанавливает проверку; navigate() в app.js спрашивает перед перерисовкой. Предикат возвращает false для отказа, сам запрашивает решение
 * пользователя и повторно вызывает go() после ответа. Проверка автоматически снимается при разрешённом переходе и действует только для текущего экрана.
 */
const navGuard = createNavGuard((hash) => { location.hash = hash })
export const guardLeave = (fn) => navGuard.register(fn)
export const acceptRoute = (target) => navGuard.accept(target)

/**
 * Номер текущего перехода. Каждый вызов runRouter() получает новый номер. Экран, ожидающий
 * fetch, обязан проверить актуальность перед отрисовкой: медленный ответ покинутого
 * экрана мог записать строки в новый (#list общий для предложений и счетов) или
 * выбросить ошибку на отсутствующем элементе, заменив новый экран ошибкой.
 * routeToken() берём до первого await, routeIsCurrent(t) проверяем после.
 */
let routeGen = 0
export const routeToken = () => routeGen
export const routeIsCurrent = (token) => token === routeGen

// Some touch browsers defer :active until the tap is released. Paint the pressed
// state on primary touch pointerdown, but never implement a click or intercept a gesture.
// This is visual only: capture/passive listeners leave native activation, scrolling and
// all disabled/pending checks untouched. Cancel/blur/navigation cannot strand a class.
let touchPressWired = false, releaseTouchPress = () => {}
export function wireTouchPress() {
  if (touchPressWired) return
  touchPressWired = true
  let target = null, pointer = null
  const clear = event => {
    if (event && event.pointerId !== pointer) return
    target?.classList.remove('motion-touch-pressed')
    target = null; pointer = null
  }
  releaseTouchPress = () => clear()
  const options = {capture:true, passive:true}
  const controls = 'button.btn,a.btn[href],button.icon-btn,button.theme-toggle,.modal-h button.x,.section-link[href],.section-page[href],.section-more summary,.profile-link[href],a.create-action[href],.tabs button,.module-expander>summary'
  document.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return
    if (!event.isPrimary) { clear(); return } // multi-touch is a gesture, not a held button
    clear()
    const el = event.target?.closest?.(controls)
    if (!el || el.matches(':disabled,[aria-disabled=true]') || el.closest('[inert],[aria-disabled=true]')) return
    target = el; pointer = event.pointerId
    target.classList.add('motion-touch-pressed')
  }, options)
  for (const type of ['pointerup','pointercancel','lostpointercapture']) document.addEventListener(type,clear,options)
  document.addEventListener('contextmenu',releaseTouchPress,options)
  document.addEventListener('visibilitychange',() => { if(document.hidden)releaseTouchPress() },{passive:true})
  window.addEventListener('blur',releaseTouchPress,{passive:true})
}

// Operational routes keep time-sensitive controls and confirmations visually still.
// This set is presentation-only; it is deliberately not used for routing or access decisions.
const STEADY_WORK_SECTIONS = new Set(['scan','lookup','production','production-execution','production-rules','production-demands','production-workload','production-stats','inventory','storage','warehouse-transfers','warehouse-picks','handling-transfers','handling-units','handling-groups','quarantine','cml-dispatch','board','tv','procurement','purchasing','run','move-in'])
export const steadyWorkMotion = path => typeof path==='string' && STEADY_WORK_SECTIONS.has(path.replace(/^\//,'').split('/')[0])

export async function runRouter() {
  const gen = ++routeGen
  // Сопоставляем только путь: параметры ?query (например ?new=1 или ?sep=1) не ломают
  // маршруты с $. Обработчики читают полный location.hash самостоятельно.
  const path = (location.hash.replace(/^#/, '') || '/').split('?')[0] || '/'
  releaseTouchPress()
  document.documentElement.classList.toggle('steady-work-motion', steadyWorkMotion(path))
  if(disabledCorePath(path)){lastHandler=null;setPage(t('core.modules.disabled','Optional integration unavailable'));$('#view').innerHTML=`<div class="card card-b"><p>${esc(t('core.modules.explanation','This optional integration is not installed. Your existing records are retained.'))}</p><a class="btn" href="#/settings">${esc(t('nav.settings','Settings'))}</a></div>`;return}
  // Панель ошибки назначает #view областью alert. Снимаем это при каждом
  // переходе, иначе всё приложение стало бы живой областью и
  // полностью озвучивало каждый экран при навигации.
  $('#view')?.removeAttribute('role')
  for (const r of routes) {
    const m = path.match(r.re)
    if (m) {
      // При входе любой экран сразу показывает состояние загрузки, чтобы #view не оставался
      // пустым и не показывал предыдущий экран. Повторное обновление уже открытого экрана
      // в реальном времени (доска заказов, воронка, переключение диалогов) должно
      // происходить без вспышки; поэтому у этих экранов свои проверки отсутствия
      // контейнера, а здесь сравниваются обработчики, не пути.
      const view = $('#view')
      if (view && r.handler !== lastHandler) view.innerHTML = skeleton(path === '/' || path === '/dashboard' ? 'cards' : 'list')
      lastHandler = r.handler
      try { await r.handler(...m.slice(1)) } catch (e) {
        // Ошибка покинутого экрана не означает, что текущий экран сломан.
        if (gen !== routeGen) { console.warn('superseded view failed:', e?.message || e); return }
        lastHandler = null   // Панель ошибки заменила экран, повторная попытка запускает его заново.
        console.error(e)
        // Двенадцать экранов вызывают setPage(title, actions) до первого await.
        // Ошибка посредине render раньше оставляла активные кнопки заголовка
        // прошлого экрана над панелью без обработчиков. Очищаем оболочку
        // вместе с экраном и даём кнопку повтора: ссылка бокового меню на
        // текущий маршрут не вызывает hashchange, и без этой кнопки
        // временный 500 загонял бы пользователя в тупик.
        setPage(t('error.view_failed','Something broke'))
        const displayMessage = localizeErrorMessage(e.message)
        $('#view').innerHTML = empty('alert', t('error.view_failed','Something broke'), displayMessage,
          `<button class="btn" type="button" id="route-retry">${th('common.retry','Try again')}</button>`)
        // Также озвучиваем сбой: #view — обычный main, не живая область,
        // поэтому ошибка загрузки раньше появлялась молча.
        // bootFailed() в app.js применяет аналогичный подход:
        // role=alert панели, объявление и клавиатурный доступ к
        // единственному элементу для выхода из ошибки.
        $('#view').setAttribute('role', 'alert')
        announce(t('error.view_announcement','That screen did not load. {message}',{message:displayMessage}), true)
        const again = $('#route-retry')
        if (again) { again.onclick = () => { again.disabled = true; again.textContent = t('common.retrying','Trying…'); runRouter() }; again.focus?.() }
      }
      return
    }
  }
  lastHandler = null
  setPage(t('error.not_found_title','Not found'))
  $('#view').innerHTML = empty('search', t('error.page_not_found','Page not found'), path, `<a class="btn ghost" href="#/">${th('error.back_home','Back to Today')}</a>`)
  announce(t('error.page_announcement','Page not found: {path}',{path}), true)
  $('#view').querySelector('a.btn')?.focus?.()
}

export function setPage(title, actions = '', crumb = '') {
  $('#page-title').textContent = title
  $('#crumb').innerHTML = crumb
  $('#page-actions').innerHTML = actions
}

/*
 * Клавиатурный доступ к кликабельным строкам и
 * карточкам. В 24 местах public/js/views
 * (tr.click, .jcard, .convo-item, .autorow,
 * элементы настройки) есть только клик мышью.
 * Делегирование on()/onOnce() не даёт кнопки,
 * href, tabindex или role; клавиатурой нельзя
 * открыть предложение, счёт, заказ, клиента,
 * диалог или автоматизацию. Исправляем
 * централизованно, без изменения мыши и
 * экранов. tr/td сохраняют табличную
 * семантику, получают только tabindex;
 * role=button разрушил бы эту семантику. Не
 * перехватываем внутренние элементы:
 * checkbox в automations.js:62 и кнопка
 * Nudge в followups.js должны сами получать
 * Space/Enter. Следим за новыми строками
 * после innerHTML. Проверка typeof
 * window обязательна: bin/gate.mjs
 * импортирует модуль в Node без
 * window/document, иначе
 * ReferenceError ломает 12
 * несвязанных проверок.
 */
/*
 * Зоны .drop и .csv-drop включены по той же причине. Загрузка макета
 * заказа (board.js:350), логотипа Autopilot, CSV, DTF-обрезка и
 * сборщик листов используют кликабельные div/label со скрытым
 * файловым input. Ни скрытый input, ни div не фокусируемы; раньше
 * не было доступа через Tab/Enter/Space. Enter теперь вызывает
 * обычный клик и открывает файловый диалог.
 */
// Блок .copy — клиентская ссылка предложения, обычный div с
// cursor:pointer и onclick, ранее доступный только мышью. Без SMTP
// это особенно важно: приложение предлагает скопировать ссылку
// вручную как единственный способ отправки.
export const CLICKABLE_ROWS = '.click,.jcard[data-id],.convo-item[data-c],.autorow[data-edit],.setup-chip[data-setup],.card[data-job],.drop,.csv-drop,.copy'

const KB_INNER = 'a[href],button,input,select,textarea,label,summary,[contenteditable="true"]'
const KB_TABLE = /^(TR|TD|TH|THEAD|TBODY)$/
const KB_NATIVE = /^(A|BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/

/** Добавляем все кликабельные строки root в порядок Tab. Идемпотентно: второй проход ничего не добавляет. */
export function upgradeClickableRows(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return 0
  const found = [...root.querySelectorAll(CLICKABLE_ROWS)]
  if (typeof root.matches === 'function' && root.matches(CLICKABLE_ROWS)) found.unshift(root)
  let n = 0
  for (const node of found) {
    if (KB_NATIVE.test(node.tagName)) continue        // Элемент уже доступен самостоятельно.
    if (node.hasAttribute('tabindex')) continue       // Уже обработано или размещено намеренно.
    node.setAttribute('tabindex', '0')
    if (!KB_TABLE.test(node.tagName) && !node.hasAttribute('role')) node.setAttribute('role', 'button')
    n++
  }
  return n
}

/*
 * Связь label и элемента управления. У 170 из 177 label в public/ нет
 * for, большинство соседствует с input (например label Email и input
 * name=email) без связи. Экранный диктор читает неподписанные поля
 * как пустую строку ввода, клик по подписи не ставит фокус. Ручная
 * правка могла бы породить ошибки id и не защитила бы новые
 * шаблоны, поэтому связь создаётся при выполнении по
 * существующей структуре DOM. Label, оборачивающий поле, уже
 * связан правильно; подпись без цели оставляем, проверка
 * перечислит такие места для ручной правки.
 */
let labelSeq = 0
export function wireLabels(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return 0
  const found = [...root.querySelectorAll('label:not([for])')]
  if (typeof root.matches === 'function' && root.matches('label:not([for])')) found.unshift(root)
  let n = 0
  for (const lab of found) {
    if (lab.hasAttribute('data-psc-lab')) continue
    if (lab.querySelector('input,select,textarea')) { lab.setAttribute('data-psc-lab', 'wrap'); continue }
    let c = lab.nextElementSibling
    if (c && !/^(INPUT|SELECT|TEXTAREA)$/.test(c.tagName)) {
      const inner = typeof c.querySelectorAll === 'function' ? [...c.querySelectorAll('input,select,textarea')] : []
      c = inner.length === 1 ? inner[0] : null
    }
    // Скрытое поле отсутствует в дереве доступности; связь с ним бессмысленна и
    // скрывает реальную цель — видимую кнопку загрузки логотипа.
    if (!c || c.getAttribute('type') === 'hidden' || c.hasAttribute('hidden')) continue
    if (!c.getAttribute('id')) c.setAttribute('id', `psc-f${++labelSeq}`)
    lab.setAttribute('for', c.getAttribute('id'))
    lab.setAttribute('data-psc-lab', '1')
    n++
  }
  return n
}

/** Один проход по только что нарисованному содержимому. Экспорт нужен для тестов без наблюдателя. */
export function a11yUpgrade(root) {
  return { rows: upgradeClickableRows(root), labels: wireLabels(root) }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.__pscA11y) {
  window.__pscA11y = true

  // Enter или Space на кликабельной строке вызывает клик, ожидаемый делегированным обработчиком.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const target = e.target
    if (!target || typeof target.closest !== 'function') return
    const row = target.closest(CLICKABLE_ROWS)
    if (!row) return
    const inner = target.closest(KB_INNER)
    if (inner && inner !== row && row.contains(inner)) return   // Элемент сам обрабатывает свои клавиши.
    e.preventDefault()                                          // Space не должен прокручивать страницу.
    row.click()
  })

  const sweep = (n) => { if (n && n.nodeType === 1) { upgradeClickableRows(n); wireLabels(n) } }
  const start = () => {
    // Создаём пустые живые области при запуске. Область, вставленная с уже
    // заполненным сообщением, не озвучивается; см. liveRegion().
    liveRegion(false); liveRegion(true)
    sweep(document.body)
    if (typeof MutationObserver === 'function' && document.documentElement) {
      new MutationObserver((recs) => { for (const r of recs) for (const n of r.addedNodes) sweep(n) })
        .observe(document.documentElement, { childList: true, subtree: true })
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
}
