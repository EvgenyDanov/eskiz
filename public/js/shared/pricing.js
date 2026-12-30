import { locationPricing } from './location-pricing.js'
/**
 * Общая логика расчёта цен и размеров. Импортируется и браузером (как URL
 * модуля), и server.mjs (как путь к файлу). Единый источник истины: сумму в
 * редакторе и записываемый счёт рассчитывает один код.
 */

// 6XL и удлинённые размеры не экзотика: спецодежда и корпоративные клиенты
// заказывают их ежедневно. Пока их не было в списке, предложение удаляло их, API
// v1 отклонял, а в листе комплектации итог учитывал размеры без соответствующих
// строк. COMMON_SIZES определяет размеры по умолчанию, остальные доступны
// через добавление размера, импорт или API. YXL расположен среди детских
// размеров, а не в конце. Раньше sizeKeys помещал неизвестный YXL после
// всех известных, и детский ряд YS/YM/YL/YXL печатался с YXL после
// взрослого 4XL в листе комплектации, накладной и предложении.
// Комплектовщик мог принять его за взрослый размер.
export const SIZES = ['YXS', 'YS', 'YM', 'YL', 'YXL', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', 'LT', 'XLT', '2XLT', '3XLT', '4XLT', 'OSFA']

/**
 * Допустимый ключ размерной сетки: цифры, затем буквы, без других символов.
 * 6XL, LT, 2XLT и OSFA допустимы; кавычки, скобки и обработчики событий — нет.
 * Прежняя проверка SIZES.includes(k) была важна для безопасности: ключи
 * выводятся через innerHTML в редакторе, PDF, публичном предложении и на
 * странице оплаты. Неограниченный ключ позволил бы сотруднику внедрить
 * хранимую XSS, срабатывающую у владельца. Расширение набора
 * размеров не расширяет допустимый набор символов.
 */
export const SIZE_KEY = /^[0-9]{0,2}[A-Z]{1,4}$/

/**
 * Все размеры, присутствующие в сетке: сначала известные в каноническом
 * порядке, затем остальные допустимые сохранённые размеры. Раньше
 * SIZES.filter((s) => sizes[s] > 0) одновременно упорядочивал и незаметно
 * отбрасывал неизвестные, хотя итог продолжал учитывать их. Лист
 * комплектации мог содержать строки на 70 изделий при собственном
 * промежуточном итоге 80 и заказе на 105. Сортируем по SIZES, не
 * фильтруем по нему. COMMON_SIZES — размеры, показываемые по
 * умолчанию; редкие размеры остаются доступны.
 */
export const COMMON_SIZES = ['S', 'M', 'L', 'XL', '2XL', '3XL']

/** Стандартные доплаты за большие размеры одежды, рассчитываемые за штуку. */
export const DEFAULT_UPCHARGES = { '2XL': 2, '3XL': 3, '4XL': 4, '5XL': 5 }

// Резервный расчёт был нужен потому, что строковый приём n + 'e2' возвращает NaN для очень
// больших или малых чисел. Но Math.round(Infinity * 100) / 100 возвращает Infinity.
// Возможность с суммой 1e400 записала Inf в столбец, а SUM() оставил без значения
// показатели открытой воронки и взвешенные KPI всей мастерской, не только
// карточки. Денежная функция должна возвращать только конечное число.
export const round2 = (n) => {
  n = Number(n) || 0
  const v = Number(Math.round(n + 'e2') + 'e-2')
  if (Number.isFinite(v)) return v
  const w = Math.round(n * 100) / 100
  return Number.isFinite(w) ? w : 0
}

/**
 * Число десятичных знаков валюты: 2 для USD, EUR, GBP; 0 для JPY,
 * KRW, ISK. Раньше итоги округлялись до сотых для любых валют:
 * налог 7,75% на 13 × ¥1150 давал ¥16108,63, отображаемые как
 * ¥16109, но хранимые с дробью. Оплатить было невозможно: ¥16109
 * превышали остаток, ¥16108 оставляли ¥0,63, а эквайринг
 * отклонял дробные иены. Теперь расчёт использует младшую
 * единицу валюты по Intl. Преднамеренно не больше двух
 * знаков: KWD и BHD прежде хранились до сотых, платёжные
 * шлюзы получают целые сотые, сохраняем совместимость.
 * Неизвестный код возвращает 2, как резервное
 * форматирование долларов в format.js.
 */
const DIGITS = new Map()
export function currencyDigits(currency) {
  const c = String(currency || '')
  if (!/^[A-Z]{3}$/.test(c)) return 2
  if (DIGITS.has(c)) return DIGITS.get(c)
  let d = 2
  try { d = Math.max(0, Math.min(2, new Intl.NumberFormat('en', { style: 'currency', currency: c }).resolvedOptions().maximumFractionDigits)) } catch { d = 2 }
  DIGITS.set(c, d)
  return d
}

/**
 * Источник денежной точности текущей мастерской. Браузер задаёт её из валюты через
 * setShopFormat() в core.js, сервер использует настройки текущей мастерской в
 * lib/db.mjs: общий процесс отвечает отдельно для каждого запроса. Без
 * настройки — прежние два знака, без изменения поведения.
 */
let digitsSource = () => 2
export function setMoneyDigits(source) {
  digitsSource = typeof source === 'function' ? source : () => source
}
export function moneyDigits() {
  let d
  try { d = Number(digitsSource()) } catch { d = 2 }
  return d === 0 || d === 1 ? d : 2
}

/**
 * Округляем до младшей единицы валюты мастерской. При двух знаках используем
 * round2 с прежними результатами: расчёты в долларах не изменяются.
 */
export const roundMoney = (n, digits = moneyDigits()) => {
  if (digits !== 0 && digits !== 1) return round2(n)
  n = Number(n) || 0
  const v = Number(Math.round(n + 'e' + digits) + 'e-' + digits)
  const out = Number.isFinite(v) ? v : (Number.isFinite(Math.round(n * 10 ** digits) / 10 ** digits) ? Math.round(n * 10 ** digits) / 10 ** digits : 0)
  return Object.is(out, -0) ? 0 : out
}

export const upchargeFor = (size, upcharges) => Number((upcharges || DEFAULT_UPCHARGES)[size]) || 0

/**
 * Таблица доплат, использовавшаяся при расчёте конкретной
 * строки. Суммы строк не хранятся и пересчитываются средствами
 * отображения, а промежуточный итог, налог и итог документа
 * фиксируются при записи. Повышение доплат через настройки
 * раньше задним числом меняло строки уже выданных предложений
 * и счетов, не меняя итоги. На рабочем экземпляре PUT
 * /api/settings изменил строку выданного счёта с $1006 до
 * $1032, хотя итог оставался $1006: лишние $26 в документе
 * клиента, которые мастерская не вправе была требовать.
 * Записанный документ теперь хранит использованную
 * таблицу. Старые строки без снимка опираются на
 * текущую таблицу, как прежде; обновление не
 * меняет цены само по себе.
 */
export const lineUpcharges = (item, upcharges) => (
  item?.decoration_pricing?.customer_supplied === true ? {} :
  item && item.size_upcharges && typeof item.size_upcharges === 'object' && !Array.isArray(item.size_upcharges)
    ? item.size_upcharges : upcharges
)

/** Общее число изделий в размерной сетке. */
export function sizeTotal(sizes) {
  if (!sizes) return 0
  return Object.values(sizes).reduce((s, n) => s + (Number(n) || 0), 0)
}

export const sizeKeys = (sizes) => [
  ...SIZES.filter((s) => Number(sizes?.[s]) > 0),
  ...Object.keys(sizes || {}).filter((s) => !SIZES.includes(s) && Number(sizes[s]) > 0),
]

/** Строка вида «40 S / 90 M / 110 L / 60 XL»: в порядке размеров, без нулевых и без потери значений. */
export function sizeSummary(sizes) {
  if (!sizes) return ''
  return sizeKeys(sizes).map((s) => `${sizes[s]} ${s}`).join(' / ')
}

/** Число изделий по размерам, объединённое по всем строкам заказа: нужно для печатного и упаковочного участков. */
export function rollupSizes(items) {
  const out = {}
  for (const it of items || []) {
    for (const [s, n] of Object.entries(it.sizes || {})) {
      if (Number(n) > 0) out[s] = (out[s] || 0) + Number(n)
    }
  }
  return out
}

/**
 * Размерные строки заказа отдельно для каждой модели одежды.
 * rollupSizes() подходит для общей загрузки и количества, но не
 * для закупки и подбора заготовок. Объединение футболок
 * {S20,M40,L30,XL10} и толстовок {M10,L20,XL20} в
 * {S20,M50,L50,XL30} теряет модели; закупка тогда заказывала 150
 * футболок и ни одной толстовки. garment — описание до длинного
 * тире, в нём артикул модели (например Gildan 18500 Heavy
 * Blend Hoodie — Black — 2/0 Front).
 */
export function garmentLines(items) {
  return (items || [])
    .filter((i) => i && i.sizes && sizeTotal(i.sizes) > 0)
    .map((i) => ({
      description: String(i.description || ''),
      garment: String(i.description || '').split('—')[0].trim(),
      sizes: i.sizes,
      // Артикул поставщика для каждого размера, если предложение разрешило его по актуальным остаткам; заказ закупки
      // использует эти данные. Поле присутствует только если задано, старые строки сохраняют структуру.
      ...(i.skus && Object.keys(i.skus).length ? { skus: i.skus, sku_color: i.sku_color || '', sku_source: i.sku_source || '' } : {}),
    }))
}

/**
 * Количество строки. Для строк с размерной сеткой выводится из неё, чтобы qty не расходилось с
 * сеткой; у плоских строк подготовки и макетов остаётся собственное qty.
 */
/**
 * Количество изделий не бывает отрицательным. Размерная сетка уже игнорирует qty <= 0; плоские
 * строки прежде принимали -50 и из-за опечатки давали отрицательный промежуточный итог и
 * счёт. Скидка выражается отрицательной unit_price, а не количеством.
 */
const posQty = (n) => Math.max(0, Number(n) || 0)

export function lineQty(item) {
  // quantity принимается как альтернативное имя qty: API-клиент с естественным названием не
  // должен незаметно получать строку с нулевой стоимостью в документе клиента.
  return item?.sizes && sizeTotal(item.sizes) > 0 ? sizeTotal(item.sizes) : posQty(item?.qty ?? item?.quantity)
}

/**
 * Полная сумма строки с доплатами по размерам. Базовая ставка действует на
 * каждое изделие; для 2XL и больших размеров добавляются доплаты.
 */
export function lineAmount(item, upcharges) {
  const locations = locationPricing(item)
  const price = locations ? locations.perPiece : Number(item?.unit_price) || 0
  if (item?.sizes && sizeTotal(item.sizes) > 0) {
    const up = lineUpcharges(item, upcharges)
    let total = 0
    for (const [s, n] of Object.entries(item.sizes)) {
      const qty = Number(n) || 0
      if (qty > 0) total += qty * (price + upchargeFor(s, up))
    }
    return roundMoney(total + (locations?.flat || 0))
  }
  return roundMoney(posQty(item?.qty ?? item?.quantity) * price + (locations?.flat || 0))
}

/** Сумма доплат строки, показываемая клиенту для объяснения отличия от qty × rate. */
export function lineUpcharge(item, upcharges) {
  if (!item?.sizes) return 0
  const up = lineUpcharges(item, upcharges)
  let total = 0
  for (const [s, n] of Object.entries(item.sizes)) total += (Number(n) || 0) * upchargeFor(s, up)
  return roundMoney(total)
}

/**
 * Итоги документа. taxable === false освобождает строку от
 * налога (например подготовка или работа в некоторых
 * юрисдикциях). Налоговая база не ниже нуля: скидка —
 * обычная строка отрицательной суммы, а необлагаемая
 * подготовка, оцифровка или срочность могут сочетаться со
 * скидкой. $500 необлагаемой оцифровки + $240 облагаемых
 * кепок − $300 скидки при 8,25% давали
 * {subtotal:440,tax:-4.95,total:435.05}: положительная
 * ставка и отрицательный налог. representableTotals и
 * nonNegativeTotals проверяли промежуточный и полный
 * итоги, но оставляли саму налоговую базу без защиты.
 * pdf.mjs отображал отрицательный налог, он попадал
 * в PDF, /p/estimate, страницу оплаты и
 * QuickBooks, уменьшая выручку и искажая
 * начисление. Нужно ли пропорционально
 * распределять скидку между облагаемыми и
 * необлагаемыми строками, зависит от юрисдикции и
 * здесь не решается. Отрицательную налоговую
 * базу ограничиваем нулём.
 */
export function computeTotals(items, taxRate, upcharges) {
  const digits = moneyDigits()
  const subtotal = roundMoney((items || []).reduce((s, i) => s + lineAmount(i, upcharges), 0), digits)
  const taxable = Math.max(0, roundMoney((items || []).reduce((s, i) => (i.taxable === false ? s : s + lineAmount(i, upcharges)), 0), digits))
  const tax = roundMoney(taxable * (Number(taxRate) || 0) / 100, digits)
  return { subtotal, tax, total: roundMoney(subtotal + tax, digits) }
}

/* ---------- Расчёт предложения ---------- */

/**
 * Коэффициенты срочности на основе опубликованных прайс-листов Raygun и US
 * Colorworks: надбавка зависит от оставшихся дней, а не фиксирована. Работа за один
 * день без доплаты может поглотить почти всю маржу нанесения.
 */
export const RUSH_TIERS = [
  { days: 0, label: 'Standard (10+ days)', mult: 1.0 },
  { days: 7, label: '7 day', mult: 1.25 },
  { days: 4, label: '4 day', mult: 1.35 },
  { days: 3, label: '3 day', mult: 1.5 },
  { days: 2, label: '2 day', mult: 1.75 },
  { days: 1, label: 'Next day', mult: 2.0 },
]

/**
 * Расчёт шелкографии по отраслевой модели: стоимость одежды с наценкой,
 * нанесение по тиражу и числу красок в каждой зоне, единоразовая плата
 * за формы. darkGarment добавляет белую подложку в каждую зону:
 * одноцветный принт на чёрном требует дополнительной краски;
 * если забыть, мастерская оплачивает разницу.
 */
export function quoteScreenPrint({ garmentCost = 0, markup = 2.0, qty = 0, locations = [], screenFee = 25, rushMult = 1, darkGarment = false }) {
  const garment = round2(garmentCost * markup)
  const inkColors = (l) => (Number(l.colors) || 0) + (darkGarment ? 1 : 0) // Подложка учитывается как краска.
  const totalColors = locations.reduce((s, l) => s + inkColors(l), 0)
  const imprintPerPiece = round2(locations.reduce((s, l) => s + imprintRate(qty, inkColors(l)), 0))
  const base = round2(garment + imprintPerPiece)
  const mult = Number(rushMult) || 1
  const perPiece = round2(base * mult)
  const screens = round2(totalColors * screenFee)
  return {
    perPiece, garment, imprintPerPiece, screens, totalColors,
    underbase: !!darkGarment,
    subtotal: round2(perPiece * qty + screens),
    rushMult: mult,
    rushApplied: mult > 1,
  }
}

/**
 * Наценка и маржа — разные величины: при наценке 50% маржа составляет около
 * 33%. Возвращаем обе, чтобы интерфейс показывал обе.
 */
export function markupVsMargin(cost, price) {
  const c = Number(cost) || 0
  const p = Number(price) || 0
  return {
    markupPct: c > 0 ? Math.round(((p - c) / c) * 1000) / 10 : 0,
    marginPct: p > 0 ? Math.round(((p - c) / p) * 1000) / 10 : 0,
  }
}

/**
 * Выручка за час = выручка делённая на продуктивные часы. Метрика показывает, что
 * размер заказа, а не цена штуки, влияет на выручку: десять мелких заказов дают
 * $480/ч, один большой со скидкой — $3000/ч за те же часы.
 */
export function valuePerHour(revenue, minutes) {
  const h = (Number(minutes) || 0) / 60
  return h > 0 ? Math.round((Number(revenue) || 0) / h) : 0
}

/**
 * Цена нанесения за штуку калибрована по опубликованным прайсам рынка за 2025 год: контрактный US
 * Colorworks (1 краска: $2,20 при 24, $1,41 при 72, $0,93 при 500) задаёт нижнюю границу,
 * QRSTs в рознице (белая краска $12,75 при 24 и $9,65 при 300 вместе с изделием) —
 * верхнюю, после вычитания заготовки около $3 и наценки. Значения между ними.
 */
export function imprintRate(qty, colors) {
  if (!colors) return 0
  const q = Number(qty) || 0
  const tier = q >= 500 ? 0 : q >= 250 ? 1 : q >= 144 ? 2 : q >= 72 ? 3 : q >= 48 ? 4 : q >= 24 ? 5 : 6
  //            500+   250+   144+   72+    48+    24+    1+
  const first = [1.05, 1.25, 1.45, 1.75, 2.15, 2.60, 3.75][tier]
  const extra = [0.28, 0.34, 0.42, 0.50, 0.62, 0.75, 0.95][tier]
  return round2(first + Math.max(0, colors - 1) * extra)
}

/** Ценовые уровни тиража рядом с предложением: «при 100 заплатите столько-то» помогает увеличить заказ. */
export function priceBreaks(input, tiers = [24, 48, 72, 144, 288, 500]) {
  return tiers.map((qty) => ({ qty, ...quoteScreenPrint({ ...input, qty }) }))
}

/* ---------- Себестоимость заказа ---------- */

/**
 * Фактические нормы времени печати из таблиц журнала Screen Printing Magazine, по числу
 * красок 1–6. Подготовка — минуты на весь заказ, тираж — минуты на изделие. Поэтому малые
 * тиражи могут быть убыточными: ручная шестицветная печать требует 72 минуты
 * подготовки до первой футболки, а печать одной занимает 0,86 минуты.
 */
export const PRESS_TIME = {
  manual: { setup: [12, 24, 36, 48, 60, 72], run: [0.50, 0.55, 0.60, 0.67, 0.75, 0.86] },
  auto: { setup: [12, 25, 40, 54, 70, 87], run: [0.15, 0.15, 0.15, 0.15, 0.15, 0.15] },
}

/**
 * Количество форм для оценки времени печати — сумма по
 * всем зонам с ограничением по правилу
 * lib/capacity.mjs. colorsFromItems в
 * lib/capacity.mjs суммирует зоны, его используют
 * планирование и рентабельность. Калькулятор цен
 * ранее брал только Math.max(...locations), то есть
 * время более сложной стороны при печати с двух
 * сторон. На тираже 300, перед 4/0 и спина 2/0,
 * калькулятор показывал себестоимость $1439,70 и
 * маржу 55,4%, а рентабельность $1577,20 и 51,1%:
 * разница $137,50 в момент выбора цены. Цена
 * неизменна, поскольку quoteScreenPrint уже
 * суммирует ставки зон; неверной была
 * маржа. Подложка тёмного изделия —
 * настоящая печатная форма и
 * учитывается по каждой зоне.
 */
export const pressColors = (locations, darkGarment = false) => {
  const locs = Array.isArray(locations) && locations.length ? locations : [{ colors: 1 }]
  const n = locs.reduce((sum, l) => sum + (Number(l?.colors) || 1) + (darkGarment ? 1 : 0), 0)
  return Math.min(12, Math.max(1, n))
}

export const pressMinutes = (qty, colors, press = 'auto') => {
  const t = PRESS_TIME[press] || PRESS_TIME.auto
  const c = Math.max(1, Number(colors) || 1)
  const q = Number(qty) || 0
  if (c <= 6) { const i = c - 1; return round2(t.setup[i] + q * t.run[i]) }
  // Печать в 7–12 красок существует, особенно имитационный процесс. За пределами таблицы на шесть красок продолжаем
  // последним шагом на краску, а не ограничиваем шестью, что занижало время и завышало маржу.
  const setup = t.setup[5] + (t.setup[5] - t.setup[4]) * (c - 6)
  const run = t.run[5] + Math.max(0, t.run[5] - t.run[4]) * (c - 6)
  return round2(setup + q * run)
}

/**
 * Реальные затраты мастерской на заказ. Ключевой параметр
 * utilization: печать занимает лишь 24–33% общего времени,
 * остальное — подготовка, перерывы, согласования и упаковка.
 * Расчёт по базовой часовой ставке создаёт бумажную маржу 40%
 * при фактических убытках, поэтому эффективная ставка
 * труда здесь shopRate / utilization.
 */
export function jobCost({ qty = 0, colors = 1, garmentCost = 0, press = 'auto', shopRate = 75, utilization = 0.3, spoilage = 2, screenCost = 8, screens = 0 }) {
  const pieces = Number(qty) || 0
  const spoil = 1 + (Number(spoilage) || 0) / 100
  const garment = round2(pieces * garmentCost * spoil)
  const minutes = pressMinutes(pieces, colors, press)
  const effectiveRate = (Number(shopRate) || 0) / Math.max(0.05, Number(utilization) || 0.3)
  const labor = round2((minutes / 60) * effectiveRate)
  const screenMats = round2((screens || colors) * screenCost)
  const total = round2(garment + labor + screenMats)
  return { garment, labor, screenMats, minutes, effectiveRate: round2(effectiveRate), total, perPiece: pieces ? round2(total / pieces) : 0 }
}

/** Маржа предложения. profit — сумма прибыли; margin — её доля в процентах. */
export function margin(revenue, cost) {
  const r = Number(revenue) || 0
  const c = Number(cost) || 0
  const profit = round2(r - c)
  return { revenue: round2(r), cost: round2(c), profit, margin: r > 0 ? Math.round((profit / r) * 1000) / 10 : 0 }
}

/**
 * Коэффициенты цены и затрат технологий относительно шелкографии: у вышивки значимо время
 * стежков, у DTF и винила — материалы. Они позволяют сравнивать матрицы технологий.
 */
export const DECO_MULT = { 'Screen Print': 1, 'DTF Transfer': 1.1, 'UV DTF': 1.15, Embroidery: 1.45, Vinyl: 1.2, Patch: 1.3, Laser: 1.25 }

/**
 * Матрица цен рассчитывает полную сетку тираж × число красок по
 * параметрам мастерской (стоимость одежды, наценка, форма,
 * часовая ставка и utilization) и фактическую маржу каждой
 * ячейки. Отмечаем ячейки ниже заданного целевого порога:
 * мастерская видит убыточные малые тиражи до запроса
 * клиента, вместо обычной таблицы цен.
 */
export function pricingMatrix({
  garmentCost = 4, markup = 2, screenFee = 25, shopRate = 75, utilization = 0.3, spoilage = 2,
  press = 'auto', targetMargin = 45, decoration = 'Screen Print', decoMult = null,
  qtys = [12, 24, 48, 72, 144, 288, 500], colorCounts = [1, 2, 3, 4, 5, 6],
} = {}) {
  // decoMult позволяет мастерской переопределить коэффициент услуги собственным правилом. Иначе
  // используется общий стандарт, прежние вызывающие модули и незаданные услуги не меняются.
  const decoAdj = Number((decoMult && decoMult[decoration])) || DECO_MULT[decoration] || 1
  const rows = qtys.map((qty) => ({
    qty,
    cells: colorCounts.map((colors) => {
      const q = quoteScreenPrint({ garmentCost, markup, qty, locations: [{ name: 'Front', colors }], screenFee })
      const perPiece = round2(q.perPiece * decoAdj)
      // Симметричная калькуляция: мастерская выставляет подготовку форм отдельной строкой (q.screens =
      // colors × screenFee), выручка должна включать её, а затраты — материалы формы и труд подготовки,
      // уже входящий в pressMinutes. Учёт только одной стороны искажал маржу: 12 изделий в 3 краски
      // давали -51% при учёте труда без выручки за подготовку вместо примерно -3,5%.
      const revenue = round2(perPiece * qty + q.screens)
      const cost = jobCost({ qty, colors, garmentCost, press, shopRate, utilization, spoilage, screens: colors })
      const m = margin(revenue, cost.total)
      return {
        colors, perPiece, revenue, cost: cost.total, margin: m.margin,
        verdict: marginVerdict(m.margin).level, label: marginVerdict(m.margin).label,
        belowFloor: m.margin < targetMargin,
      }
    }),
  }))
  return { qtys, colorCounts, rows, targetMargin, decoration }
}

/**
 * Приблизительная стоимость заготовки по тексту строки для мгновенного отображения маржи в редакторе без запроса. Серверный каталог — достоверный источник; клиентская оценка приблизительна.
 */
const GARMENT_COSTS = [
  [/gildan\s*18500|18500|heavy blend hood/i, 16.50], [/gildan\s*5000|g500\b|heavy cotton/i, 3.20],
  [/comfort colors|1717/i, 6.50], [/bella.*3001cvc|3001cvc/i, 5.20], [/bella.*3001|\b3001\b/i, 4.10],
  [/next level|6210|6010/i, 5.25], [/independent|hoodie|hood\b/i, 18.00], [/champion/i, 12.00],
  [/richardson|trucker|yupoong|flexfit|\bcap\b|\bhat\b/i, 7.50], [/polo/i, 14.00], [/apron/i, 11.00],
  [/tank/i, 5.60], [/crew|sweat/i, 13.00], [/tote|bag/i, 3.00], [/port|sport-?tek|district/i, 6.00],
  [/tee|t-?shirt|shirt/i, 3.60],
]
export function guessGarmentCost(text) { const t = String(text || ''); for (const [re, c] of GARMENT_COSTS) if (re.test(t)) return c; return 0 }

/**
 * Стоимость заготовки строки предложения: явные сведения важнее
 * текста. Калькулятор записывает garment_cost в каждую строку
 * редактора, lib/quickquote.mjs записывает blank_cost, часто
 * актуальную цену поставщика. Угадывание по описанию
 * игнорировало обе, а описания калькулятора Garment — 2/0 Front
 * или DTF Transfer — 12×16″ print не совпадали с
 * GARMENT_COSTS, возвращая нулевую стоимость заготовки. Текст
 * используем только при отсутствии собственной цены строки.
 * Это правило lib/roi.mjs вынесено сюда, чтобы редактор
 * и рентабельность не расходились.
 */
export function lineBlankCost(it) {
  if(it?.matrix?.customerSupplied===true)return 0
  const stamped = Number(it?.garment_cost) > 0 ? Number(it.garment_cost)
    : Number(it?.blank_cost) > 0 ? Number(it.blank_cost)
    : 0
  return stamped > 0 ? stamped : guessGarmentCost(it?.description)
}
export function guessColors(text) {
  const t = String(text || '')
  const m = t.match(/(\d+)\s*(?:\/\s*\d+\s*)?colou?rs?/i) || t.match(/\b(\d)\s*\/\s*\d\b/)
  return Math.min(8, Math.max(1, Number(m && m[1]) || 1))
}

/** Отраслевой ориентир маржи: ниже 25% — зона риска, 45% и выше — хороший розничный заказ. */
export function marginVerdict(pct) {
  if (pct < 0) return { level: 'bad', label: 'LOSING MONEY' }
  if (pct < 25) return { level: 'bad', label: 'Too thin' }
  if (pct < 40) return { level: 'warn', label: 'Tight' }
  if (pct < 55) return { level: 'good', label: 'Healthy' }
  return { level: 'good', label: 'Strong' }
}

// Округляем вверх до цента. Проход 1e4 убирает артефакты плавающей точки: 55 / 0.55 = 100.00000000000001 становится
// $100,00, а не $100,01. Минимальная приемлемая цена не должна быть выше необходимого ни на цент.
const ceilCents = (n) => round2(Math.ceil(Math.round(Number(n) * 1e6) / 1e4) / 100)

/**
 * Минимальная выручка с точностью до цента, при которой cost
 * даёт targetPct маржи по той же формуле margin(): прибыль /
 * выручка. На каждом экране результат имеет маржу не ниже
 * целевой. priceForMargin(55,45) → 100 (45 прибыли из 100).
 * null возвращается, если нет корректной цены: цель 100% и
 * выше, отрицательная или нечисловая себестоимость,
 * нечисловая цель. При нулевой себестоимости для
 * достижимой цели возвращаем 0; вызывающий код
 * выбирает сообщение. Отрицательная цель допустима:
 * это цена с заданным убытком.
 */
export function priceForMargin(cost, targetPct) {
  if (cost == null || targetPct == null || cost === '' || targetPct === '') return null
  const c = Number(cost), t = Number(targetPct)
  if (!Number.isFinite(c) || !Number.isFinite(t) || c < 0 || t >= 100) return null
  if (c === 0) return 0
  return ceilCents(c / (1 - t / 100))
}

/**
 * План повышения промежуточного итога предложения до target,
 * масштабируя единичные цены строк одежды одним коэффициентом. Чистая
 * функция возвращает изменения, не правит items: редактор применяет
 * их своим пересчётом и может точно отменить. Масштабируются только
 * размерные строки одежды с положительной ценой. Сборы, скидки и
 * доплаты за размеры фиксированы; согласованная скидка не
 * уменьшается незаметно. Строки с ценой, производной от цен
 * зон, также не меняем. Новая цена округляется вверх до
 * цента, гарантируя достижение цели. null — изменение не
 * требуется или нечего масштабировать.
 */
export function raiseToSubtotal(items, target, upcharges) {
  const list = Array.isArray(items) ? items : []
  const goal = Number(target)
  if (target == null || !Number.isFinite(goal)) return null
  let current
  try { current = computeTotals(list, 0, upcharges).subtotal } catch { return null } // Недопустимая строка: редактор уже отображает «—».
  if (current >= goal) return null
  let base = 0
  const scalable = []
  list.forEach((it, index) => {
    if (!it?.sizes || it.decoration_pricing) return
    const qty = sizeTotal(it.sizes), price = Number(it.unit_price) || 0
    if (qty > 0 && price > 0) { scalable.push({ index, price }); base += qty * price }
  })
  if (!(base > 0)) return null
  const factor = 1 + (goal - current) / base
  return { factor, changes: scalable.map(({ index, price }) => ({ index, from: price, to: ceilCents(price * factor) })) }
}

/**
 * Знает ли предложение стоимость заготовки? lineBlankCost() возвращает 0 и для бесплатной, и
 * для неизвестной заготовки; расчёт при неизвестной цене равнозначен бесплатной.
 * Известной считается явная garment_cost/blank_cost (включая явно заданный 0), матрица с
 * материалом заказчика или описание, распознанное таблицей одежды.
 */
export function lineBlankCostKnown(it) {
  if (it?.matrix?.customerSupplied === true) return true
  for (const f of ['garment_cost', 'blank_cost']) {
    const v = it?.[f]
    if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0) return true
  }
  return lineBlankCost(it) > 0
}

/* ---------- Прайсы вышивки и DTF ---------- */

/**
 * Общая кривая объёмных скидок вышивки и DTF. Цена нанесения падает с ростом
 * тиража, поскольку подготовка (запяливание, выборка винила, размещение на
 * листе) распределяется на большее число изделий; заготовка и прессование
 * не дешевеют. Коэффициент применяется только к нанесению, не обнуляя
 * стоимость изделия. Значения по опубликованным контрактным прайсам:
 * почти полная цена до дюжины, около 15% скидки при двух дюжинах,
 * 30% при шести дюжинах и 40% при 144 и больше.
 */
export const QTY_BREAKS = [
  { min: 1, factor: 1.00 },
  { min: 12, factor: 0.92 },
  { min: 24, factor: 0.85 },
  { min: 48, factor: 0.78 },
  { min: 72, factor: 0.70 },
  { min: 144, factor: 0.62 },
  { min: 288, factor: 0.58 },
]
export const qtyBreakFactor = (qty, breaks = QTY_BREAKS) =>
  [...breaks].reverse().find((b) => Number(qty) >= b.min)?.factor ?? 1

/**
 * Вышивка тарифицируется по числу стежков, а не цветов: нить дешева
 * по сравнению с машинным временем. Цена на 1000 стежков за
 * изделие, минимальная цена за штуку и единоразовая оцифровка
 * изображения в файл стежков. Строки — тиражи, столбцы —
 * число стежков, как в прайсе мастерской.
 */
export function embroideryMatrix({
  garmentCost = 4, markup = 2, ratePer1k = 1, minCharge = 5, digitizingFee = 25,
  qtys = [6, 12, 24, 48, 72, 144, 288], stitchCounts = [4000, 6000, 8000, 10000, 12000, 15000],
} = {}) {
  const blank = round2(garmentCost * markup)
  const rows = qtys.map((qty) => {
    const f = qtyBreakFactor(qty)
    return {
      qty, factor: f,
      cells: stitchCounts.map((stitches) => {
        const run = Math.max(minCharge, (stitches / 1000) * ratePer1k) * f
        const perPiece = round2(blank + run)
        return {
          stitches, perPiece, decoration: round2(run), blank,
          // Полная сумма, которую клиент платит за этот тираж, включая оцифровку.
          runTotal: round2(perPiece * qty + digitizingFee),
        }
      }),
    }
  })
  return {
    kind: 'embroidery', rows, qtys, stitchCounts,
    inputs: { garmentCost, markup, ratePer1k, minCharge, digitizingFee }, blank,
  }
}

/**
 * DTF тарифицируется по квадратному дюйму печатной плёнки плюс плата за нанесение каждого изделия, то есть труд
 * термопереноса. Строки — тиражи, столбцы — распространённые размеры печати в квадратных дюймах.
 */
export function dtfMatrix({
  garmentCost = 4, markup = 2, pricePerSqIn = 0.035, pressFee = 1.25, minCharge = 1.5,
  qtys = [6, 12, 24, 48, 72, 144, 288],
  sizes = [
    { label: '4" × 4"', sqIn: 16 }, { label: '4" × 10"', sqIn: 40 }, { label: '8" × 10"', sqIn: 80 },
    { label: '10" × 12"', sqIn: 120 }, { label: '11" × 14"', sqIn: 154 }, { label: '12" × 16"', sqIn: 192 },
  ],
} = {}) {
  const blank = round2(garmentCost * markup)
  const rows = qtys.map((qty) => {
    const f = qtyBreakFactor(qty)
    return {
      qty, factor: f,
      cells: sizes.map((sz) => {
        // На плёнку действует объёмная скидка; термоперенос — труд на штуку без этой скидки.
        const film = Math.max(minCharge, sz.sqIn * pricePerSqIn) * f
        const perPiece = round2(blank + film + pressFee)
        return { ...sz, perPiece, film: round2(film), press: round2(pressFee), blank, runTotal: round2(perPiece * qty) }
      }),
    }
  })
  return { kind: 'dtf', rows, qtys, sizes, inputs: { garmentCost, markup, pricePerSqIn, pressFee, minCharge }, blank }
}
