/**
 * Пользовательские ценовые матрицы — собственные прайс-листы цеха в форме, принятой в его деятельности.
 *
 * ПОЧЕМУ ЭТО ОТДЕЛЬНЫЙ МОДУЛЬ, А НЕ lib/pricebook.mjs
 * Ценовая книга — калькулятор: она знает, что такое печатная форма и число стежков, и
 * выводит цену по формуле. Это правильный инструмент для известных ей четырёх-пяти
 * способов нанесения, но неподходящий, когда цех продаёт что-то, что калькулятор не моделирует:
 * печать на кружках, лазерную гравировку разделочных досок, почасовую доплату за срочность,
 * баннеры по площади. Таким цехам не нужна формула: у них уже есть прайс-лист на бумаге
 * или в электронной таблице, и они хотят просто сохранить его в программе.
 *
 * Поэтому матрица здесь не предполагает, на что выставлена цена. Это именованная сетка:
 *
 *     name        "Mug Printing"       — любое выбранное цехом название
 *     row_label   "Quantity"           — значение строк
 *     col_label   "Mug size"           — значение столбцов
 *     rows        ["1–5", "6–11", …]    — любые подписи
 *     cols        ["11 oz", "15 oz", …] — любые подписи
 *     cells       [[18, 20], [15, 17]]  — цены в сплошной сетке, null = цена не задана
 *
 * Единственная дополнительная возможность необязательна: если подписи строк похожи на диапазоны
 * тиража ("1-11", "48–71", "500+"), rowIndexForQty может заранее выбрать строку по количеству
 * изделий, чтобы смета заполнилась сама. Матрица со строками "Small / Medium / Large" просто
 * не получает эту возможность и работает без неё.
 *
 * Всё ниже вспомогательных функций БД не имеет побочных эффектов, поэтому проверки релиза могут
 * тестировать вычисления сетки без подключения к БД.
 */
import { all, get, run, now, logActivity } from './db.mjs'

/* ── ограничения ──────────────────────────────────────────────────────────────
   Достаточно для любого реального прайса и достаточно компактно, чтобы матрица помещалась в один
   столбец JSON и один экран. Сетка 60×40 содержит 2400 цен, что больше любого полученного от
   цехов прайса, но занимает всего ~20 КБ JSON. */
export const LIMITS = { rows: 60, cols: 40, name: 60, header: 48, label: 40, description: 200 }

/** Как интерпретируется число в ячейке при добавлении в смету. */
export const UNITS = {
  piece: { key: 'piece', label: 'Per piece', hint: 'The cell is the price of ONE piece. Quote = price × quantity.' },
  flat: { key: 'flat', label: 'Flat charge', hint: 'The cell is the whole charge for the line, whatever the quantity.' },
}

const clampStr = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

/** Значение ячейки или null. Пустое, нечисловое или отрицательное значение означает, что цена не задана. */
export function cellValue(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null
  const n = Number(String(v).replace(/[$,\s]/g, ''))
  return Number.isFinite(n) && n >= 0 ? round2(n) : null
}

/* ── строки с учётом количества (необязательно) ───────────────────────────────── */

/**
 * Интерпретируем подпись строки как диапазон тиража, если она на него похожа.
 * Поддерживаются "12-24", "12–24" (короткое/длинное тире), "12 to 24", "500+", "500 or more", "up to 24", "48".
 * Подпись вообще без цифр ("Large", "Front & Back") возвращает null; это обычный случай
 * для матриц, цена которых не зависит от количества.
 */
export function parseQtyRange(label) {
  const s = String(label ?? '').trim()
  if (!s || !/\d/.test(s)) return null
  const n = (x) => Number(String(x).replace(/,/g, ''))

  let m = s.match(/^\D*(\d[\d,]*)\s*(?:\+|plus\b|or more\b|and up\b|\bup\b)/i)
  if (m) return { min: n(m[1]), max: Infinity, exact: false }

  m = s.match(/^\D*(\d[\d,]*)\s*(?:-|–|—|to|thru|through)\s*(\d[\d,]*)/i)
  if (m) return { min: n(m[1]), max: n(m[2]), exact: false }

  m = s.match(/^\s*(?:up to|under|below|max|<=?)\s*(\d[\d,]*)/i)
  if (m) return { min: 0, max: n(m[1]), exact: false }

  m = s.match(/(\d[\d,]*)/)
  // Одно число неоднозначно: цеха пишут "48" как ровно 48 и "48" как 48 и выше в начале
  // списка диапазонов. Отмечаем как точное, а rowIndexForQty интерпретирует столбец
  // из одних чисел как нижние границы диапазонов — именно так обычно читаются прайс-листы.
  return m ? { min: n(m[1]), max: n(m[1]), exact: true } : null
}

/**
 * Строка для данного количества или -1, если строки вообще не соответствуют количествам.
 * Явные диапазоны имеют приоритет; сетка из отдельных чисел читается как возрастающие нижние границы.
 */
export function rowIndexForQty(rows, qty) {
  const n = Math.max(0, Number(qty) || 0)
  if (!n || !Array.isArray(rows) || !rows.length) return -1
  const parsed = rows.map(parseQtyRange)
  if (!parsed.some(Boolean)) return -1

  for (let i = 0; i < parsed.length; i++) {
    const p = parsed[i]
    if (p && !p.exact && n >= p.min && n <= p.max) return i
  }
  // Резервный поиск нижней границы: самая высокая строка, значение которой <= количеству.
  let best = -1, bestMin = -1
  parsed.forEach((p, i) => { if (p && p.min <= n && p.min >= bestMin) { bestMin = p.min; best = i } })
  return best
}

/* ── сетка ──────────────────────────────────────────────────────────────────── */

/**
 * Приводим массив ячеек строго к размеру nRows × nCols, сохраняя все значения, для которых есть место.
 * Благодаря этому добавление столбца и удаление строки безопасны: сетка сплошная и позиционная.
 * Изменение размера — операция над массивом, а не миграция ключей, способная незаметно потерять цены цеха.
 */
export function resizeGrid(cells, nRows, nCols) {
  const src = Array.isArray(cells) ? cells : []
  return Array.from({ length: nRows }, (_, r) =>
    Array.from({ length: nCols }, (_, c) => cellValue(Array.isArray(src[r]) ? src[r][c] : null)))
}

/** Вставить пустую строку/столбец в `index` (добавить в конец, если индекс выходит за границы). */
export function insertRow(m, index) {
  const at = Math.min(Math.max(0, Number(index) ?? m.rows.length), m.rows.length)
  const rows = [...m.rows]; rows.splice(at, 0, '')
  const cells = [...m.cells]; cells.splice(at, 0, m.cols.map(() => null))
  return { ...m, rows, cells }
}
export function insertCol(m, index) {
  const at = Math.min(Math.max(0, Number(index) ?? m.cols.length), m.cols.length)
  const cols = [...m.cols]; cols.splice(at, 0, '')
  const cells = m.cells.map((row) => { const r = [...row]; r.splice(at, 0, null); return r })
  return { ...m, cols, cells }
}
export function removeRow(m, index) {
  if (m.rows.length <= 1) return m
  const rows = m.rows.filter((_, i) => i !== index)
  const cells = m.cells.filter((_, i) => i !== index)
  return { ...m, rows, cells }
}
export function removeCol(m, index) {
  if (m.cols.length <= 1) return m
  const cols = m.cols.filter((_, i) => i !== index)
  const cells = m.cells.map((row) => row.filter((_, i) => i !== index))
  return { ...m, cols, cells }
}

/**
 * Найти цену. `row` / `col` могут быть индексом или подписью заголовка; UI передаёт индексы,
 * публичный API и интерфейсы ИИ — подписи, но оба пути должны находить одно число.
 * Возвращаем null при пустой ячейке, чтобы вызывающий код различал незаданную и нулевую цену.
 */
export function lookupPrice(matrix, { row, col, qty } = {}) {
  if (!matrix) return null
  const ri = resolveIndex(matrix.rows, row, () => rowIndexForQty(matrix.rows, qty))
  const ci = resolveIndex(matrix.cols, col, () => (matrix.cols.length === 1 ? 0 : -1))
  if (ri < 0 || ci < 0) return null
  const price = cellValue(matrix.cells?.[ri]?.[ci])
  if (price === null) return null
  return {
    price, rowIndex: ri, colIndex: ci,
    row: matrix.rows[ri], col: matrix.cols[ci],
    unit: matrix.unit,
    // Стоимость строки с учётом количества; 'flat' по определению не зависит от количества.
    amount: matrix.unit === 'flat' ? price : round2(price * Math.max(0, Number(qty) || 0)),
  }
}

/**
 * Индекс по точной подписи, затем по подписи без учёта регистра, затем по индексу; иначе резервное значение.
 *
 * Сначала подписи. При приоритете индекса числовой заголовок читался как позиция: в матрице
 * со столбцами "1", "2", "3", "4" (число красок, типичная шелкографическая таблица) запрос
 * col "2" выбирал ТРЕТИЙ столбец, то есть цену трёх цветов в смете на два, при вызовах
 * публичного API и интерфейсов ИИ, передающих подписи. Число JSON всегда индекс. Числовая строка —
 * индекс только при отсутствии заголовка с таким текстом: строка запроса не может передать число,
 * и поиск по индексам с экрана сметы поступает в этом виде.
 */
function resolveIndex(headers, value, fallback) {
  const list = Array.isArray(headers) ? headers : []
  if (value !== null && value !== undefined && String(value).trim() !== '') {
    const inRange = (n) => Number.isInteger(n) && n >= 0 && n < list.length
    if (typeof value === 'number' && inRange(value)) return value
    const exact = list.indexOf(String(value))
    if (exact >= 0) return exact
    const ci = list.findIndex((h) => String(h).trim().toLowerCase() === String(value).trim().toLowerCase())
    if (ci >= 0) return ci
    const asNum = Number(value)
    if (inRange(asNum) && String(value).trim() === String(asNum)) return asNum
  }
  return fallback ? fallback() : -1
}

/* ── импорт ─────────────────────────────────────────────────────────────────── */

/**
 * Преобразуем вставленную или загруженную сетку в структуру матрицы. В отличие от прежнего
 * импортера, привязанного к услуге, сохраняем заголовки как ТЕКСТ: "11 oz Mug" и "Both Sides"
 * остаются, потому что столбцы цеха не всегда числа, а их преобразование в числа делало прежний
 * импорт бесполезным для всего, кроме шелкографии.
 *
 * Формат: первая строка — заголовки столбцов (первая ячейка угловая; может быть пустой);
 * последующие строки — заголовок строки и её цены. Разделитель запятая или табуляция.
 */
export function parseSheet(text) {
  text = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '')
  if (Buffer.byteLength(text, 'utf8') > 2_000_000) throw new Error('Price sheets must be under 2 MB.')
  // Выбираем один разделитель по заголовку, вне полей в кавычках. Не меняем разделитель
  // для каждой строки: табуляция внутри заголовка CSV в кавычках — данные, а не новый формат файла.
  let quoted = false, delimiter = ','
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') { if (quoted && text[i + 1] === '"') i++; else quoted = !quoted }
    else if (!quoted && text[i] === '\t') delimiter = '\t'
    else if (!quoted && text[i] === '\n') break
  }
  const records = [], fields = []
  let value = '', inQuote = false, closed = false
  const field = () => {
    fields.push(value.trim()); value = ''; closed = false
    if (fields.length > LIMITS.cols + 1) throw new Error(`Price sheets support at most ${LIMITS.cols} price columns.`)
  }
  const row = () => {
    field()
    if (fields.some(v => v !== '')) records.push(fields.splice(0))
    else fields.length = 0
    if (records.length > LIMITS.rows + 1) throw new Error(`Price sheets support at most ${LIMITS.rows} price rows. Split the sheet before importing.`)
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuote) {
      if (ch === '"') { if (text[i + 1] === '"') { value += '"'; i++ } else { inQuote = false; closed = true } }
      else value += ch
    } else if (ch === delimiter) field()
    else if (ch === '\n') row()
    else if (closed) { if (!/\s/.test(ch)) throw new Error('Unexpected text after a closing quote. Check the CSV quoting.') }
    else if (ch === '"') {
      if (value.trim()) throw new Error('A quoted field must start with a quote. Check the CSV quoting.')
      value = ''; inQuote = true
    } else value += ch
  }
  if (inQuote) throw new Error('An opening quote has no closing quote. Check the CSV quoting.')
  if (value || fields.length || closed) row()
  if (records.length < 2) throw new Error('Need a header row of column names and at least one price row.')
  const head = records[0]
  if (head.length < 2) throw new Error('The first row needs at least one column name after the corner cell.')
  const label = (v, where, max = LIMITS.header) => {
    const normalized = v.replace(/\s+/g, ' ').trim()
    if (!normalized) throw new Error(`${where} needs a heading; empty headings can misalign prices.`)
    if (normalized.length > max) throw new Error(`${where} exceeds ${max} characters. Shorten the heading before importing.`)
    return normalized
  }
  const cols = head.slice(1).map((v, i) => label(v, `Column ${i + 2}`))
  const unique = (items, kind) => {
    if (new Set(items.map(v => v.toLowerCase())).size !== items.length) throw new Error(`Duplicate ${kind} headings. Give each heading a distinct name.`)
  }
  unique(cols, 'column')
  const rows = [], cells = []
  for (const [index, parts] of records.slice(1).entries()) {
    if (parts.length !== head.length) throw new Error(`Row ${index + 2} has ${parts.length} fields; expected ${head.length}. Keep blank prices as empty fields.`)
    rows.push(label(parts[0], `Row ${index + 2}`))
    cells.push(parts.slice(1).map((v, ci) => {
      if (!v) return null
      const n = v.replace(/^\$\s*/, '')
      if (!/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)$/.test(n)) throw new Error(`Invalid price at row ${index + 2}, column ${ci + 2}. Use a non-negative number or leave it blank.`)
      const price = cellValue(v)
      if (price === null || price > Number.MAX_SAFE_INTEGER / 100) throw new Error(`Price at row ${index + 2}, column ${ci + 2} is too large.`)
      return price
    }))
  }
  unique(rows, 'row')
  const filled = cells.flat().filter(v => v !== null).length
  if (!filled) throw new Error('No prices found. Use plain numbers like 4.25.')
  return { cols, rows, cells, filled, cornerLabel: head[0] ? label(head[0], 'Corner', LIMITS.label) : '' }
}

/* ── начальные шаблоны ─────────────────────────────────────────────────────────
   Реалистичные и обоснованные числа, чтобы цех мог составить смету в день установки; все значения
   изменяются до последней ячейки. Это начальная точка, не правило. Цех, который импортирует
   "Screen Printing" и изменяет все 48 ячеек, использует возможность именно по назначению. */
export const TEMPLATES = [
  {
    key: 'screen-print',
    name: 'Screen Printing',
    description: 'Print-only pricing by ink colour. Add the garment as its own line.',
    rowLabel: 'Quantity', colLabel: 'Ink colours', unit: 'piece',
    rows: ['1–11', '12–23', '24–47', '48–71', '72–143', '144–287', '288–499', '500+'],
    cols: ['1 colour', '2 colours', '3 colours', '4 colours', '5 colours', '6 colours'],
    cells: [
      [8.00, 9.50, 11.00, 12.50, 14.00, 15.50],
      [5.50, 6.75, 8.00, 9.25, 10.50, 11.75],
      [4.00, 4.85, 5.70, 6.55, 7.40, 8.25],
      [3.00, 3.70, 4.40, 5.10, 5.80, 6.50],
      [2.55, 3.15, 3.75, 4.35, 4.95, 5.55],
      [2.10, 2.60, 3.10, 3.60, 4.10, 4.60],
      [1.80, 2.25, 2.70, 3.15, 3.60, 4.05],
      [1.55, 1.95, 2.35, 2.75, 3.15, 3.55],
    ],
  },
  {
    key: 'dtf',
    name: 'DTF Transfers',
    description: 'Printed and pressed, priced by the size of the transfer.',
    rowLabel: 'Quantity', colLabel: 'Transfer size', unit: 'piece',
    rows: ['1–11', '12–23', '24–47', '48–71', '72–143', '144–287', '288–499', '500+'],
    cols: ['3" × 3"', '4" × 4"', '8" × 10"', '11" × 14"', '12" × 18"'],
    cells: [
      [4.00, 4.75, 8.50, 12.00, 15.00],
      [3.25, 3.90, 7.00, 10.00, 12.50],
      [2.75, 3.30, 6.00, 8.50, 10.75],
      [2.40, 2.90, 5.25, 7.50, 9.50],
      [2.15, 2.60, 4.75, 6.75, 8.50],
      [1.90, 2.30, 4.25, 6.00, 7.60],
      [1.70, 2.05, 3.80, 5.40, 6.85],
      [1.50, 1.85, 3.40, 4.85, 6.15],
    ],
  },
  {
    key: 'embroidery',
    name: 'Embroidery',
    description: 'Priced by stitch count. Digitizing is a separate one-time line.',
    rowLabel: 'Quantity', colLabel: 'Stitch count', unit: 'piece',
    rows: ['1–11', '12–23', '24–47', '48–71', '72–143', '144–287', '288–499', '500+'],
    cols: ['Up to 5,000', 'Up to 8,000', 'Up to 10,000', 'Up to 12,000', 'Up to 15,000'],
    cells: [
      [9.00, 11.50, 13.50, 15.50, 18.50],
      [7.00, 9.00, 10.50, 12.00, 14.50],
      [5.75, 7.25, 8.50, 9.75, 11.75],
      [5.00, 6.25, 7.25, 8.25, 10.00],
      [4.50, 5.60, 6.50, 7.40, 9.00],
      [4.10, 5.10, 5.90, 6.70, 8.15],
      [3.80, 4.70, 5.45, 6.20, 7.50],
      [3.50, 4.35, 5.05, 5.75, 7.00],
    ],
  },
  {
    key: 'heat-press',
    name: 'Heat Press & Vinyl',
    description: 'Cut vinyl and heat-applied graphics, including names and numbers.',
    rowLabel: 'Quantity', colLabel: 'Job type', unit: 'piece',
    rows: ['1–11', '12–23', '24–47', '48–71', '72–143', '144+'],
    cols: ['1 colour', '2 colours', '3 colours', 'Names & numbers'],
    cells: [
      [7.00, 10.00, 13.00, 12.00],
      [5.50, 8.00, 10.50, 9.50],
      [4.50, 6.50, 8.50, 8.00],
      [3.90, 5.60, 7.30, 7.00],
      [3.50, 5.00, 6.50, 6.25],
      [3.10, 4.40, 5.75, 5.50],
    ],
  },
  {
    key: 'drinkware',
    name: 'Mugs & Drinkware',
    description: 'All-in per-piece pricing — the blank and the decoration together.',
    rowLabel: 'Quantity', colLabel: 'Drinkware', unit: 'piece',
    rows: ['1–5', '6–11', '12–23', '24–47', '48–95', '96+'],
    cols: ['11 oz mug', '15 oz mug', '20 oz tumbler', '30 oz tumbler', 'Water bottle'],
    cells: [
      [18.00, 20.00, 26.00, 32.00, 28.00],
      [15.00, 17.00, 23.00, 28.00, 25.00],
      [13.00, 14.50, 20.00, 25.00, 22.00],
      [11.50, 13.00, 18.00, 22.50, 20.00],
      [10.25, 11.50, 16.50, 20.50, 18.25],
      [9.00, 10.25, 15.00, 18.50, 16.50],
    ],
  },
  {
    key: 'patches',
    name: 'Custom Patches',
    description: 'Embroidered patches by finished size. Mould or setup billed separately.',
    rowLabel: 'Quantity', colLabel: 'Patch size', unit: 'piece',
    rows: ['1–24', '25–49', '50–99', '100–249', '250–499', '500–999', '1000+'],
    cols: ['2"', '2.5"', '3"', '3.5"', '4"'],
    cells: [
      [4.50, 5.25, 6.00, 6.90, 7.80],
      [3.40, 3.95, 4.55, 5.20, 5.90],
      [2.60, 3.05, 3.50, 4.00, 4.55],
      [2.05, 2.40, 2.75, 3.15, 3.60],
      [1.65, 1.90, 2.20, 2.50, 2.85],
      [1.35, 1.55, 1.80, 2.05, 2.35],
      [1.10, 1.30, 1.50, 1.70, 1.95],
    ],
  },
  {
    key: 'laser',
    name: 'Laser Engraving',
    description: 'Engraving time by engraved area. Add the blank as its own line.',
    rowLabel: 'Quantity', colLabel: 'Engraved area', unit: 'piece',
    rows: ['1–11', '12–23', '24–47', '48–99', '100+'],
    cols: ['Small (≤2 sq in)', 'Medium (≤6 sq in)', 'Large (≤12 sq in)'],
    cells: [
      [8.00, 12.00, 18.00],
      [6.50, 9.75, 14.50],
      [5.50, 8.25, 12.25],
      [4.75, 7.10, 10.50],
      [4.10, 6.15, 9.10],
    ],
  },
  {
    key: 'blank',
    name: 'New price matrix',
    description: 'An empty grid. Name the rows and columns whatever your shop actually sells.',
    rowLabel: 'Quantity', colLabel: 'Option', unit: 'piece',
    rows: ['1–11', '12–23', '24–47', '48+'],
    cols: ['Option A', 'Option B', 'Option C'],
    cells: [[null, null, null], [null, null, null], [null, null, null], [null, null, null]],
  },
]

// Начальные договорные шаблоны — независимые копии. Цены для проверки, а не рекомендуемая скидка.
for (const key of ['screen-print','dtf','embroidery']) {
  const base=TEMPLATES.find(t=>t.key===key)
  base.decoration=key==='screen-print'?'Screen Print':key==='dtf'?'DTF':'Embroidery'
  TEMPLATES.splice(3,0,{...base,customerSupplied:true,key:`contract-${key}`,name:`Contract — ${base.name}`,
    description:'Customer-supplied garments. Decoration only; review every sample price and your spoilage policy before quoting.',
    rows:[...base.rows],cols:[...base.cols],cells:base.cells.map(r=>[...r])})
}

export const templateSummaries = () => TEMPLATES.map((t) => ({
  key: t.key, name: t.name, description: t.description,
  rowLabel: t.rowLabel, colLabel: t.colLabel, unit: t.unit,
  rows: t.rows.length, cols: t.cols.length,
  sample: t.cells.flat().filter((v) => v !== null).length ? { row: t.rows[0], col: t.cols[0], price: t.cells[0][0] } : null,
}))

/* ── сохранение ─────────────────────────────────────────────────────────────── */

const parseJson = (v, d) => { try { const x = JSON.parse(v); return x ?? d } catch { return d } }

/** Преобразование строки БД в структуру, которую использует остальная часть приложения. */
export function hydrate(row) {
  if (!row) return null
  const rows = parseJson(row.grid_rows, [])
  const cols = parseJson(row.grid_cols, [])
  return {
    id: row.id,
    customerSupplied:!!row.customer_supplied, decoration:row.decoration||'',
    name: row.name,
    description: row.description || '',
    rowLabel: row.row_label || 'Quantity',
    colLabel: row.col_label || 'Option',
    unit: row.unit === 'flat' ? 'flat' : 'piece',
    isDefault: !!row.is_default,
    rows, cols,
    cells: resizeGrid(parseJson(row.cells, []), rows.length, cols.length),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** Привести данные клиента к сохраняемой матрице. Выбрасывает исключение при непригодных данных. */
export function sanitize(input = {}, base = null) {
  const name = clampStr(input.name ?? base?.name, LIMITS.name)
  if (!name) throw new Error('Give the matrix a name.')

  // Если вызывающий код передаёт поле неверного типа, сообщаем об этом, а не отвечаем "saved".
  //
  // Опасным полем было `cells`: `input.cells ?? base?.cells` принимало всё, что не null, а
  // resizeGrid() возвращает сетку из null для любого значения, кроме массива массивов. Поэтому клиент,
  // преобразовавший сетку в строку (вставка CSV, ячейка электронной таблицы, сопоставление Zapier), отправлял
  // {"cells":"18,20,26"} и получал 200 с очищенным прайсом. Для `rows` и `cols` была менее заметная
  // часть той же ошибки: поля молча игнорировались, и не выполненное переименование сообщалось
  // как успешное. Только null и отсутствие поля означают «оставить как есть», как указано в документации.
  gridArray('cells', input.cells)
  gridArray('rows', input.rows)
  gridArray('cols', input.cols)

  let rows = Array.isArray(input.rows) ? input.rows : base?.rows
  let cols = Array.isArray(input.cols) ? input.cols : base?.cols
  rows = (rows || []).slice(0, LIMITS.rows).map((r, i) => clampStr(r, LIMITS.header) || `Row ${i + 1}`)
  cols = (cols || []).slice(0, LIMITS.cols).map((c, i) => clampStr(c, LIMITS.header) || `Column ${i + 1}`)
  if (!rows.length) throw new Error('A matrix needs at least one row.')
  if (!cols.length) throw new Error('A matrix needs at least one column.')
  // Повторяющиеся заголовки сделали бы поиск по подписи неоднозначным в API и интерфейсах ИИ.
  rows = dedupe(rows)
  cols = dedupe(cols)

  if(input.customerSupplied!==undefined&&typeof input.customerSupplied!=='boolean')throw new Error('customerSupplied must be true or false')
  const cells = resizeGrid(Array.isArray(input.cells) ? input.cells : base?.cells, rows.length, cols.length)
  return {
    name, rows, cols, cells,
    customerSupplied:input.customerSupplied??base?.customerSupplied??false,
    decoration:clampStr(input.decoration??base?.decoration??'',60),
    description: clampStr(input.description ?? base?.description ?? '', LIMITS.description),
    rowLabel: clampStr(input.rowLabel ?? base?.rowLabel ?? 'Quantity', LIMITS.label) || 'Quantity',
    colLabel: clampStr(input.colLabel ?? base?.colLabel ?? 'Option', LIMITS.label) || 'Option',
    unit: readUnit(input.unit, base?.unit),
  }
}

/** Отклонить переданное поле сетки неверного типа. null/undefined всё ещё означают «сохранить текущее». */
function gridArray(field, v) {
  if (v === undefined || v === null || Array.isArray(v)) return
  throw new Error(`${field} must be an array — send null or leave it out to keep the current ${field}.`)
}

/**
 * Единица прайс-листа определяет, умножается ли цена ячейки на количество или взимается один раз.
 * Раньше использовалось `(input.unit ?? base.unit) === 'flat' ? 'flat' : 'piece'`, поэтому любое значение,
 * отличное от точной строки 'flat' в нижнем регистре, преобразовывалось в 'piece' с ответом 200,
 * включая 'Flat' из подписи списка и 'FLAT' из столбца таблицы. Прайс разовой подготовки
 * цеха незаметно становился поштучным и умножал однократную плату на тираж заказа.
 */
function readUnit(v, current) {
  if (v === undefined || v === null) return current === 'flat' ? 'flat' : 'piece'
  const u = String(v).trim().toLowerCase()
  if (u !== 'piece' && u !== 'flat') throw new Error(`unit must be "piece" or "flat" (got ${JSON.stringify(v)}).`)
  return u
}

const dedupe = (list) => {
  const seen = new Map()
  return list.map((h) => {
    const k = h.toLowerCase()
    if (!seen.has(k)) { seen.set(k, 1); return h }
    const n = seen.get(k) + 1; seen.set(k, n)
    return clampStr(`${h} (${n})`, LIMITS.header)
  })
}

export function listMatrices() {
  return all('SELECT * FROM price_matrices ORDER BY is_default DESC, lower(name) ASC').map(hydrate)
}

export function getMatrix(id) {
  return hydrate(get('SELECT * FROM price_matrices WHERE id = ?', Number(id) || 0))
}

/** Матрица для новой сметы: выбранная цехом по умолчанию, иначе первая созданная. */
export function defaultMatrix() {
  return hydrate(get('SELECT * FROM price_matrices WHERE is_default = 1')
    || get('SELECT * FROM price_matrices ORDER BY id ASC LIMIT 1'))
}

export function createMatrix(input) {
  const m = sanitize(input)
  const first = !get('SELECT id FROM price_matrices LIMIT 1')
  const ts = now()
  const r = run(
    `INSERT INTO price_matrices (name, description, row_label, col_label, unit, grid_rows, grid_cols, cells, is_default, created_at, updated_at, customer_supplied, decoration)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    m.name, m.description, m.rowLabel, m.colLabel, m.unit,
    JSON.stringify(m.rows), JSON.stringify(m.cols), JSON.stringify(m.cells),
    // Первая созданная цехом матрица становится основной, чтобы сметы рассчитывались без
    // дополнительного решения. Все последующие изменения — явный выбор.
    first || input.isDefault ? 1 : 0, ts, ts, m.customerSupplied?1:0,m.decoration)
  const id = Number(r.lastInsertRowid)
  if (input.isDefault && !first) setDefaultMatrix(id)
  logActivity('note', `Price matrix created — ${m.name} (${m.rows.length} × ${m.cols.length})`)
  return getMatrix(id)
}

export function updateMatrix(id, input) {
  const existing = getMatrix(id)
  if (!existing) return null
  const m = sanitize(input, existing)
  run(`UPDATE price_matrices SET name=?, description=?, row_label=?, col_label=?, unit=?, grid_rows=?, grid_cols=?, cells=?, customer_supplied=?,decoration=?,updated_at=? WHERE id=?`,
    m.name, m.description, m.rowLabel, m.colLabel, m.unit,
    JSON.stringify(m.rows), JSON.stringify(m.cols), JSON.stringify(m.cells), m.customerSupplied?1:0,m.decoration,now(), existing.id)
  if (input.isDefault) setDefaultMatrix(existing.id)
  return getMatrix(existing.id)
}

/** Копия с названием, позволяющим отличить её от оригинала без предварительного переименования. */
export function duplicateMatrix(id, name) {
  const src = getMatrix(id)
  if (!src) return null
  const copy = createMatrix({ ...src, name: name || uniqueName(`${src.name} (copy)`), isDefault: false })
  return copy
}

function uniqueName(base) {
  const taken = new Set(all('SELECT name FROM price_matrices').map((r) => String(r.name).toLowerCase()))
  if (!taken.has(base.toLowerCase())) return clampStr(base, LIMITS.name)
  for (let n = 2; n < 100; n++) {
    const candidate = clampStr(base.replace(/\)$/, ` ${n})`), LIMITS.name)
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return clampStr(base, LIMITS.name)
}

export function deleteMatrix(id) {
  const m = getMatrix(id)
  if (!m) return false
  run('DELETE FROM price_matrices WHERE id = ?', m.id)
  // Удаление основной матрицы не должно оставлять цех без неё, иначе выбор в смете будет пустым.
  if (m.isDefault) {
    const next = get('SELECT id FROM price_matrices ORDER BY id ASC LIMIT 1')
    if (next) run('UPDATE price_matrices SET is_default = 1 WHERE id = ?', next.id)
  }
  logActivity('note', `Price matrix deleted — ${m.name}`)
  return true
}

export function setDefaultMatrix(id) {
  const m = getMatrix(id)
  if (!m) return null
  run('UPDATE price_matrices SET is_default = 0 WHERE is_default = 1')
  run('UPDATE price_matrices SET is_default = 1, updated_at = ? WHERE id = ?', now(), m.id)
  return getMatrix(m.id)
}

/** Установить начальный шаблон как новую матрицу. */
export function createFromTemplate(key, overrides = {}) {
  const t = TEMPLATES.find((x) => x.key === key)
  if (!t) throw new Error('No such template.')
  return createMatrix({ ...t, name: uniqueName(overrides.name || t.name), ...overrides })
}

/** Сводка для экрана списка: достаточно для выбора, без передачи всех цен в браузер. */
export const summary = (m) => ({
  id: m.id, name: m.name, description: m.description, unit: m.unit,
  rowLabel: m.rowLabel, colLabel: m.colLabel,
  rows: m.rows.length, cols: m.cols.length,
  filled: m.cells.flat().filter((v) => v !== null).length,
  isDefault: m.isDefault, updatedAt: m.updatedAt,
})
