/**
 * Преобразование вставленного текста в смету.
 *
 * Единая точка входа для произвольного текста (пересланное письмо, сообщение Slack или заметка
 * о звонке), из которого создаётся черновик сметы для реального клиента. Это то, что нужно
 * печатному цеху: вставить слова клиента и получить рассчитанную смету для проверки.
 *
 * Намеренно отделено от маршрута Autopilot. Autopilot показывает в веб-интерфейсе анимированный
 * процесс из восьми шагов и может выполнять действия (отправлять, согласовывать, выставлять счёт,
 * регистрировать аванс). Этот вариант работает без визуального сопровождения, вызывается из Slack,
 * а в будущем из почты и входящих вебхуков, и всегда останавливается на черновике. Сам ничего клиенту не отправляет.
 *
 * ИИ использует собственный ключ компании (lib/ai.mjs определяет его по организации), необязательно:
 * parseIntake при отсутствии ключа использует детерминированный анализатор, поэтому смета всё равно
 * пригодна к работе. Такой резервный режим предусмотрен архитектурой и не считается ухудшенным.
 */
import { get, run, now, getSettings, shopFormat, getUpcharges, freezeUpcharges, computeTotals, nextEstimateNumber, nextJobNumber, logActivity, sizeTotal, rollupSizes, garmentLines, sizeSummary, round2, addBusinessDays, businessDaysBetween, emitContactCreated, todayIso } from './db.mjs'
import { parseIntake } from './ai.mjs'
import { quoteScreenPrint, RUSH_TIERS } from '../public/js/shared/pricing.js'
import { resolveBook, quoteService, AXIS } from './pricebook.mjs'

/** Длительность срочного заказа, если вызывающий код её не уточняет. Совпадает со сроком, используемым priceIntake. */
const RUSH_DEFAULT_DAYS = 3
import { blankCost } from './suppliers.mjs'
import * as pipeline from './pipeline.mjs'

const money = (n) => shopFormat().money(round2(n))
const clean = (s) => String(s || '').trim()

/**
 * Найти существующего клиента или создать нового. Сначала ищем по e-mail (надёжный ключ), затем
 * по точному совпадению имени. Если в базе есть «Riverside HS», нельзя создавать копию только
 * потому, что в сообщении Slack не было адреса.
 */
export function resolveContact({ name, email, phone, notes, source = 'quote', emitAutomation = true }) {
  const em = clean(email), nm = clean(name)
  let contact = em ? get('SELECT * FROM contacts WHERE lower(email) = lower(?)', em) : null
  if (!contact && nm) contact = get('SELECT * FROM contacts WHERE lower(name) = lower(?)', nm)
  if (contact) return { contact, created: false }
  if (!em && !nm) {
    // Нет данных для идентификации клиента. Используем одну временную запись вместо создания дубликатов.
    const label = `Unassigned — from ${source === 'slack' ? 'Slack' : source}`
    const held = get('SELECT * FROM contacts WHERE lower(name) = lower(?)', label)
    if (held) return { contact: held, created: false, unassigned: true }
    const hid = Number(run('INSERT INTO contacts (name, email, phone, notes, tags, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
      label, '', '', 'Quotes raised without a named customer land here until they are assigned.', source, now(), now()).lastInsertRowid)
    return { contact: get('SELECT * FROM contacts WHERE id = ?', hid), created: true, unassigned: true }
  }
  // Даже для сообщения, содержащего только адрес, нужно осмысленное имя в списке клиентов:
  // "Jamie" полезнее множества записей "New customer".
  const fromEmail = em ? em.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim() : ''
  const id = Number(run(
    'INSERT INTO contacts (name, email, phone, notes, tags, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
    nm || fromEmail || 'New customer', em, clean(phone), clean(notes), source, now(), now()).lastInsertRowid)
  const created = get('SELECT * FROM contacts WHERE id = ?', id)
  logActivity('contact', `Customer created from ${source} — ${created.name}`, { contact_id: id })
  // Отправляем тот же сигнал создания лида, что и при ручном вводе, чтобы лиды Autopilot/quick-quote не остались без работы.
  if (emitAutomation) emitContactCreated(created)
  return { contact: created, created: true }
}

/**
 * Сформировать рассчитанные строки сметы для разобранного заказа. Вынесено отдельно для
 * предварительного просмотра без записи в базу (бот Slack показывает цену до сохранения).
 */
/**
 * priceIntake и актуальный поиск у поставщика за один await. Если заготовка уже известна
 * (или намеренно не требуется сеть), вызывающий код использует priceIntake напрямую: функция
 * остаётся чистой и синхронной, что позволяет тестировать регрессии расчёта.
 */
export async function priceIntakeLive(order, settings = getSettings(), { timeoutMs = 6000, taxRate = null } = {}) {
  let blank = null
  try {
    blank = await blankCost(order.garment, settings, { color: order.garment_color || order.color || '', timeoutMs })
  } catch { blank = null }   // Сбой поставщика не должен прерывать составление сметы.
  return priceIntake(order, settings, { blank, taxRate })
}

export function priceIntake(order, settings = getSettings(), { blank = null, taxRate = null } = {}) {
  // Указанный тираж и неполная размерная сетка часто различаются («200 футболок, не менее 24 размера S»).
  // Сетка задаёт нижнюю границу, а не весь заказ: расчёт по ней ошибочно охватывал 24 изделия из 200
  // и использовал неверный ценовой порог, поскольку он зависит от тиража.
  const grid = sizeTotal(order.sizes)
  const stated = Number(order.total_pieces) || 0
  const pieces = Math.max(grid, stated)
  if (pieces <= 0) return null // Нечего рассчитывать: вызывающий код вместо этого задаёт уточняющий вопрос.
  // Семантика `?? ` для СОХРАНЁННОГО значения: резерв применяется только при отсутствующей или пустой настройке. `|| 25`
  // принимал реальный 0 за отсутствие значения и повторно добавлял сбор.
  const num = (v, dflt) => (v === null || v === undefined || String(v).trim() === '' ? dflt : (Number(v) || 0))
  const screenFee = num(settings.screen_fee, 25)
  // Пустой массив locations считается истинным, поэтому `||` не применял резервный вариант: заготовки продавались без оплаты нанесения.
  // Аналогично для значения colors, которое анализатор не смог преобразовать в число.
  const locations = (Array.isArray(order.locations) && order.locations.length ? order.locations : [{ name: 'Front', colors: 1 }])
    .map((l) => ({ name: l?.name || 'Front', colors: Math.max(1, Number(l?.colors) || 1) }))
  // Каждый метод нанесения тарифицируется по собственному параметру. Расчёт всех методов как шелкографии добавлял
  // строку "Screen setup — 2 screens" в сметы на вышивку, хотя в вышивке нет печатных форм, а
  // стоимость за единицу определялась числом красок вместо количества стежков.
  const book = resolveBook(settings.price_book)
  const svc = book.services[order.decoration] ? order.decoration : 'Screen Print'
  const svcAxis = book.services[svc].axis
  // Цвета НА КАЖДОЕ МЕСТО нанесения (+ форма подложки на тёмных изделиях для каждого места). Храним списком,
  // а не общей суммой: стоимость услуги, рассчитанной по числу цветов, определяется отдельно для каждого места
  // по его числу цветов. Сложение цветов с последующим умножением на число мест
  // удваивало плату (перед 3 цвета + спина 3 цвета, 500 шт. — $8.89/шт. вместо ~$6.00).
  const placementColors = locations.map((l) => Math.max(1, (Number(l.colors) || 1) + (order.dark_garment ? 1 : 0)))
  const totalColors = placementColors.reduce((n, c) => n + c, 0)
  const units = svcAxis === AXIS.STITCHES ? (Number(order.stitches) || 8000)
    : svcAxis === AXIS.AREA ? (Number(order.print_area) || 50)
    : totalColors
  let priced
  if (svcAxis === AXIS.COLORS && placementColors.length > 1) {
    // Рассчитываем каждое место независимо (placements: 1 для каждого), затем объединяем. Формы суммируются по всем местам,
    // стоимость нанесения за изделие — сумма стоимостей нанесения на каждое место.
    const parts = placementColors.map((c) => quoteService({ book, service: svc, qty: pieces, units: c, placements: 1 }))
    const perPiece = round2(parts.reduce((a, pt) => a + pt.perPiece, 0))
    const setupQty = parts.reduce((a, pt) => a + (pt.setup?.qty || 0), 0)
    const setupTotal = round2(parts.reduce((a, pt) => a + (pt.setup?.total || 0), 0))
    const s0 = parts[0]
    priced = {
      service: svc, axis: AXIS.COLORS, perPiece, qtyFactor: s0.qtyFactor,
      setup: s0.setup ? { label: s0.setup.label, qty: setupQty, unitPrice: s0.setup.unitPrice, total: setupTotal, note: s0.setup.note } : null,
      subtotal: round2(perPiece * pieces + setupTotal),
    }
  } else {
    priced = quoteService({ book, service: svc, qty: pieces, units, placements: locations.length || 1 })
  }
  // Стоимость заготовки: сначала актуальная цена поставщика, уже полученная вызывающим кодом,
  // затем значение из запроса, затем настройка цеха по умолчанию. Фиксированная цена
  // $3.20 за футболку неверна для всех, кто не использует Gildan 5000.
  const blankCostValue = Number(blank?.cost) > 0 ? Number(blank.cost)
    : Number(order.garment_cost) > 0 ? Number(order.garment_cost)
    : (Number(settings.default_garment_cost) > 0 ? Number(settings.default_garment_cost) : 3.2)
  const markup = num(settings.default_markup, 2) || 2
  const garment = Math.round(blankCostValue * markup * 100) / 100
  // Сохраняем прежнюю структуру шелкографического расчёта для вызывающих участков, читающих q.totalColors.
  // Доплата за срочность, которую раньше пропускали все автоматические способы расчёта.
  //
  // priceIntake записывал "RUSH." в видимую клиенту строку и планировал заказ на три рабочих
  // дня вместо десяти (см. сроки ниже), но рассчитывал изделие как для обычного
  // десятидневного тиража. rush:true и rush:false выдавали побайтово одинаковые итоги. На 300 футболок по
  // $9.40 получалась смета $2,870.00 вместо $4,280.00 по опубликованному трёхдневному тарифу цеха:
  // недобор $1,410.00 с каждой сметы и $2,820.00 с заказа на следующий день. Тарифы уже существовали
  // и применялись только на экране ручной сметы в views/quote.js:118.
  //
  // Умножается только стоимость за единицу. Подготовка и печатные формы — разовые затраты, не зависящие
  // от скорости изготовления тиража; так же работает quoteScreenPrint.
  const rushDays = Number(order.rush_days) || RUSH_DEFAULT_DAYS
  const rushMult = order.rush ? (RUSH_TIERS.find((t) => t.days === rushDays)?.mult ?? 1.5) : 1
  const q = { ...quoteScreenPrint({ garmentCost: blankCostValue, markup, qty: pieces, locations, screenFee, darkGarment: order.dark_garment }),
    perPiece: Math.round((garment + priced.perPiece) * rushMult * 100) / 100, imprintPerPiece: priced.perPiece, service: svc, setup: priced.setup,
    rushApplied: rushMult > 1, rushMult,
    blank: blank ? { ...blank, marked_up: garment } : { cost: blankCostValue, source: 'default', live: false, marked_up: garment } }
  const sizes = grid === pieces && grid > 0 ? order.sizes : { S: 0, M: pieces, L: 0, XL: 0 }
  let items = [{
    description: `${order.garment} — ${(order.locations || []).map((l) => `${l.colors}/0 ${l.name}`).join(' + ') || 'print'}`,
    detail: `${order.dark_garment ? 'Dark garment, underbase incl. ' : ''}${order.rush ? `RUSH +${Math.round((rushMult - 1) * 100)}%. ` : ''}${stated > grid && grid > 0 ? `Sizes given for ${grid} of ${pieces} — confirm the breakdown. ` : ''}`.trim(),
    decoration: order.decoration, sizes, unit_price: q.perPiece, taxable: true,
    // Храним число цветов структурированно, а не только сокращением в описании, чтобы планировщик
    // мощности читал число, а не разбирал "3/0 Front". Для старых смет оставляем разбор строки.
    colors: Math.max(0, Number(q.totalColors) || (order.locations || []).reduce((s, l) => s + (Number(l?.colors) || 0), 0)),
    blank_source: q.blank.source, blank_cost: q.blank.cost, blank_sku: q.blank.sku || null,
  }]
  // Строка подготовки использует профессиональный термин конкретной услуги:
  // "Screen setup" для шелкографии, "Digitizing" для вышивки; для DTF строки нет.
  if (q.setup && q.setup.total > 0) {
    items.push({ description: `${q.setup.label} — ${q.setup.qty} ${q.setup.qty === 1 ? (q.setup.label === 'Screen setup' ? 'screen' : 'design') : (q.setup.label === 'Screen setup' ? 'screens' : 'designs')}`,
      detail: q.setup.note || 'One-time', qty: q.setup.qty, unit_price: q.setup.unitPrice, taxable: false })
  }
  // Действующая ставка налога: 0 для освобождённого покупателя (перепродажа), иначе ставка цеха. Передаётся
  // вызывающим кодом после определения контакта: автоматические способы раньше всегда использовали ставку цеха
  // и начисляли освобождённым от налога клиентам то, чего они не должны.
  const effTaxRate = taxRate == null ? (num(settings.tax_rate, 0)) : (Number(taxRate) || 0)
  // Фиксируем на строках таблицу надбавок, по которой они рассчитаны, до вычисления итогов,
  // иначе при следующем изменении тарифа сохранённый промежуточный итог и напечатанные строки разойдутся.
  // См. freezeUpcharges в lib/db.mjs.
  items = freezeUpcharges(items)
  const totals = computeTotals(items, effTaxRate, getUpcharges())
  // rushDays передаётся вместе с ценой, чтобы заказ планировался по тому же тарифу, по которому рассчитан.
  // Повторный расчёт ниже по цепочке раньше приводил к расхождению.
  return { pieces, quote: q, items, totals, taxRate: effTaxRate, rushDays: order.rush ? rushDays : 0 }
}

/**
 * Полный процесс: текст на входе, черновик сметы на выходе.
 *
 * Возвращаем `{ ok: false, reason: 'no_quantity' }` вместо догадки, если сообщение не содержит
 * тиража. Вымышленная смета хуже честного уточняющего вопроса: количество — единственное поле,
 * без которого невозможно рассчитать цену.
 */
export async function quickQuote({ text, contact_name, contact_email, contact_phone, source = 'quote', createJob = false, beforeCommit = () => {}, emitAutomation = true }) {
  const body = clean(text)
  if (body.length < 8) return { ok: false, reason: 'too_short' }

  const order = await parseIntake(body)          // Собственный ключ ИИ цеха при наличии, иначе детерминированный анализатор.
  const settings = getSettings()

  // Выполнить весь внешний анализ и расчёт цены до создания записей. Slack повторно проверяет права сотрудника
  // на этой границе: отзыв доступа во время ожидания поставщика или модели препятствует записи.
  const priced = await priceIntakeLive(order, settings)
  if (!priced) return { ok: false, reason: 'no_quantity', order }
  beforeCommit()
  const { contact, created, unassigned } = resolveContact({
    name: contact_name, email: contact_email, phone: contact_phone,
    notes: order.notes || '', source, emitAutomation,
  })

  if (contact.tax_exempt) {
    priced.taxRate = 0
    priced.totals = computeTotals(priced.items, 0, getUpcharges())
  }

  const estNum = nextEstimateNumber()
  // rushDays передаётся вместе с ценой (см. priceIntake), чтобы производственный заказ планировался и отмечался
  // по тому же тарифу, который оплачивал клиент. Сохранение в смете позволяет маршруту конвертации
  // сделать то же самое для сметы, отправленной сотрудником и согласованной клиентом позже.
  const estId = Number(run(
    'INSERT INTO estimates (contact_id, estimate_number, status, items, subtotal, tax, total, tax_rate, notes, rush_days, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    contact.id, estNum, 'draft', JSON.stringify(priced.items),
    priced.totals.subtotal, priced.totals.tax, priced.totals.total, priced.taxRate, order.notes || '',
    priced.rushDays || 0, now()).lastInsertRowid)
  logActivity('estimate', `Estimate ${estNum} drafted from ${source} — ${money(priced.totals.total)}`, { contact_id: contact.id })
  try { pipeline.syncFromEstimate(get('SELECT * FROM estimates WHERE id = ?', estId), 'created') } catch (e) { console.error('pipeline sync:', e.message) }

  let job = null
  if (createJob) {
    // Правило срока как в Autopilot: дата, которую на самом деле указал клиент, важнее стандартного
    // времени изготовления. due_hint уже нормализуется в ISO и не бывает в прошлом.
    const today = todayIso()
    const hint = /^\d{4}-\d{2}-\d{2}$/.test(String(order.due_hint || '')) && String(order.due_hint) >= today ? order.due_hint : null
    const days = priced.rushDays || 10
    const dueDate = hint || addBusinessDays(today, days)
    const turnaround = hint ? Math.max(1, businessDaysBetween(today, dueDate)) : days
    const grid = rollupSizes(priced.items)
    const jobId = Number(run(
      'INSERT INTO jobs (contact_id, estimate_id, job_number, title, status, stage, decoration, garment, sizes, line_sizes, quantities, due_date, turnaround_days, approval_gated, rush, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      contact.id, estId, nextJobNumber(), `${priced.pieces} ${order.garment}`, 'active', 'new',
      order.decoration, order.garment, JSON.stringify(grid), JSON.stringify(garmentLines(priced.items)), sizeSummary(grid),
      dueDate, turnaround, 0, priced.rushDays > 0 ? 1 : 0, order.notes || '', now(), now()).lastInsertRowid)
    job = get('SELECT * FROM jobs WHERE id = ?', jobId)
  }

  return {
    ok: true, order, contact, contact_created: created, unassigned: !!unassigned, job,
    estimate: get('SELECT * FROM estimates WHERE id = ?', estId),
    pieces: priced.pieces, total: priced.totals.total, per_piece: priced.quote.perPiece,
    ai: order.source === 'model' ? 'model' : 'parser',
  }
}
