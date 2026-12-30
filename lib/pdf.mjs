/**
 * Минимальный генератор PDF: только текст и линии, без внешних зависимостей.
 * Создаёт PDF 1.4 с двумя начертаниями Helvetica из base-14, встроенными в каждый PDF-ридер.
 */
import { sizeSummary, sizeTotal, lineQty, lineAmount, lineUpcharge, sizeKeys } from '../public/js/shared/pricing.js'
import { moneyFormatter, regionalDate, isRussianLocale } from '../public/js/shared/format.js'
import { qrPdfOps } from './qr.mjs'
import { isoInZone } from './shop-time.mjs'

const PAGE_W = 612
const PAGE_H = 792
const MARGIN = 54
// Правый адресный блок (BILL TO / SHIP TO) начинается при x=340 и должен заканчиваться на том же правом
// поле, что и остальные элементы, иначе длинный e-mail выйдет за край бумаги.
const ADDR_X = 340
const BLOCK_W = PAGE_W - MARGIN - ADDR_X

// Ширина продвижения символов Helvetica (на 1000 единиц) для печатного диапазона ASCII, чтобы
// выравнивание денежных сумм по правому краю и центрирование текста соответствовали замыслу.
const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584]
const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584]

// WinAnsi охватывает latin-1, но метрики base-14 здесь только для ASCII, поэтому заменяем
// знаки препинания, которые люди вставляют (типографские кавычки, тире), а не удаляем их.
const FOLD = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', '×': 'x', '→': '->', ' ': ' ' }
const fold = (s) => String(s ?? '').replace(/[—–‘’“”…•×→ ]/g, (c) => FOLD[c])

const textWidth = (s, size, bold) => {
  const t = bold ? W_BOLD : W_REG
  let w = 0
  for (const ch of fold(s)) {
    const c = ch.charCodeAt(0)
    w += c >= 32 && c <= 126 ? t[c - 32] : 556
  }
  return (w * size) / 1000
}

// Сохраняем символы, которые шрифт способен нарисовать; остальные заменяем, но не удаляем.
// Шрифт Helvetica с WinAnsiEncoding, буфер выдаётся как latin1, поэтому каждая кодовая
// точка в диапазоне 0xA0–0xFF (é ñ ü á à ç ø å …) корректно отображается своим байтом. Прежний код
// удалял всё за пределами 0x20–0x7E: "José Muñoz" печаталось как "Jos Muoz", а имена на языке,
// символов которого нет в шрифте (китайский, арабский, кириллица), оставляли всю строку BILL TO пустой.
// Пустое имя в счёте хуже неточной транслитерации: подставляем '?', чтобы строка
// не была пустой и цех видел наличие исходного текста. Типографские знаки уже заменены выше.
//
// Ещё два случая до подстановки '?', в порядке проверки:
//   · Знак евро отсутствует в latin-1 (U+20AC), но есть в WinAnsi под кодом 0x80. Цех, выставлявший счета
//     в евро, печатал "? 1.234,50" в каждом документе до введения этого сопоставления.
//   · Буква с отсутствующим в шрифте диакритическим знаком заменяется базовой: "Nguyễn" печатается
//     как "Nguyen". Некоторые буквы (Đ, ł, ı) нельзя разложить, поэтому сопоставляем вручную.
//     Заменяем только символы ВНЕ latin-1; "José" сохраняет настоящее é.
const DRAWABLE = /^[\x20-\x7E\xA0-\xFF]$/
const BY_HAND = { 'Đ': 'D', 'đ': 'd', 'Ł': 'L', 'ł': 'l', 'ı': 'i', 'Ħ': 'H', 'ħ': 'h', 'Ŧ': 'T', 'ŧ': 't', 'Œ': 'OE', 'œ': 'oe', 'Ǆ': 'DZ', 'ǆ': 'dz' }
const substitute = (c) => {
  if (c === '€') return '\x80'
  if (BY_HAND[c]) return BY_HAND[c]
  const base = c.normalize('NFD').replace(/\p{M}/gu, '')
  if (base && [...base].every((ch) => DRAWABLE.test(ch) || BY_HAND[ch])) return [...base].map((ch) => BY_HAND[ch] || ch).join('')
  return c.trim() ? '?' : ' '
}
const esc = (s) =>
  fold(s)
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, substitute)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')

/** Жадное разбиение текста по заданной ширине в пикселях. */
function wrap(text, size, bold, maxW) {
  const out = []
  for (const para of String(text ?? '').split('\n')) {
    let line = ''
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const test = line ? `${line} ${word}` : word
      if (textWidth(test, size, bold) > maxW && line) {
        out.push(line)
        line = word
      } else line = test
    }
    out.push(line)
  }
  return out
}

const clip = (s, size, bold, maxW) => {
  let t = String(s ?? '')
  if (textWidth(t, size, bold) <= maxW) return t
  while (t.length > 1 && textWidth(`${t}...`, size, bold) > maxW) t = t.slice(0, -1)
  return `${t}...`
}

class Page {
  constructor() { this.ops = [] }
  text(x, y, s, { size = 10, bold = false, color = [0.13, 0.14, 0.16], align = 'left', width = 0 } = {}) {
    let px = x
    if (align === 'right') px = x - textWidth(s, size, bold)
    else if (align === 'center') px = x + (width - textWidth(s, size, bold)) / 2
    this.ops.push(`BT ${color.join(' ')} rg /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${px.toFixed(2)} ${(PAGE_H - y).toFixed(2)} Tm (${esc(s)}) Tj ET`)
  }
  rect(x, y, w, h, color) {
    this.ops.push(`${color.join(' ')} rg ${x.toFixed(2)} ${(PAGE_H - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`)
  }
  line(x1, y1, x2, y2, color = [0.85, 0.86, 0.88], w = 0.7) {
    this.ops.push(`${color.join(' ')} RG ${w} w ${x1.toFixed(2)} ${(PAGE_H - y1).toFixed(2)} m ${x2.toFixed(2)} ${(PAGE_H - y2).toFixed(2)} l S`)
  }
  raw(ops) { this.ops.push(...ops) }
  toString() { return this.ops.join('\n') }
}

function build(pages) {
  const objs = []
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
  pages.forEach((p, i) => {
    const pageId = 5 + i * 2
    const contentId = pageId + 1
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`
    const body = p.toString()
    objs[contentId] = `<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`
  })

  let pdf = '%PDF-1.4\n'
  const offsets = []
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'latin1')
    pdf += `${i} 0 obj\n${objs[i]}\nendobj\n`
  }
  const xrefAt = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${objs.length}\n0000000000 65535 f \n`
  for (let i = 1; i < objs.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

// Денежные суммы в валюте и локали самого цеха из настроек, передаваемых каждому генератору здесь.
// `charset: 'latin1'`, потому что шрифт не отображает ₹ или ₩: для этих валют печатаем код ISO.
// Отрицательные суммы читаются как -$40.00, а не $-40.00; скидки отображаются в печатном документе.
const moneyFor = (settings) => moneyFormatter({ currency: settings?.currency, locale: settings?.locale, charset: 'latin1' })
// PDF на WinAnsi: для России цифровая дата DD.MM.YYYY и код RUB
// сохраняют смысл без кириллических глифов. Остальные регионы — прежний PDF.
const documentDay = (value, settings, fallback = '-') => {
  if (!value) return fallback
  if (isRussianLocale(settings?.locale)) return regionalDate(value, settings) ?? fallback
  return String(value).slice(0, 10)
}

const INK = [0.13, 0.14, 0.16]
const MUTED = [0.42, 0.45, 0.5]
const ACCENT = [0.02, 0.71, 0.51]

// Почтовые адреса должны оставаться полными. В отличие от обрезаемых реквизитов контакта, переносим
// даже неразрывное название здания или ориентир. Измеряем после тех же замен, которые рисует PDF;
// резервируем целый em для символов вне ASCII, ширины которых нет в небольшой таблице метрик.
function postalLines(address) {
  if (!String(address ?? '').trim()) return []
  const width = (value) => {
    const drawn = fold(value).replace(/[^\x20-\x7E\xA0-\xFF]/g, substitute)
    let units = 0
    for (const ch of drawn) {
      const code = ch.charCodeAt(0)
      units += code >= 32 && code <= 126 ? W_REG[code - 32] : 1000
    }
    return units * 8.5 / 1000
  }
  const lines = []
  for (const paragraph of String(address).replace(/\r\n?/g, '\n').split('\n')) {
    let line = ''
    for (const word of paragraph.trim().split(/\s+/).filter(Boolean)) {
      if (line && width(`${line} ${word}`) <= BLOCK_W) { line += ` ${word}`; continue }
      if (line) { lines.push(line); line = '' }
      for (const ch of word) {
        if (line && width(line + ch) > BLOCK_W) { lines.push(line); line = '' }
        line += ch
      }
    }
    lines.push(line)
  }
  return lines
}

function recipientBlock(p, y, label, contact, address) {
  p.text(ADDR_X, y, label, { size: 8, bold: true, color: MUTED })
  p.text(ADDR_X, y + 15, clip(contact?.name || '—', 11, true, BLOCK_W), { size: 11, bold: true })
  let baseline = y + 29
  let last = y + 15
  const draw = (line) => {
    p.text(ADDR_X, baseline, line, { size: 8.5, color: MUTED })
    last = baseline
    baseline += 11.5
  }
  if (contact?.company) draw(clip(contact.company, 8.5, false, BLOCK_W))
  if (contact?.attention) draw(clip(`Attn: ${contact.attention}`,8.5,false,BLOCK_W))
  for (const line of postalLines(address)) draw(line)
  for (const value of [contact?.email, contact?.phone].filter(Boolean)) draw(clip(value, 8.5, false, BLOCK_W))
  return Math.max(y + 62, last + 10)
}

/**
 * Создать смету или счёт.
 * @param {'ESTIMATE'|'INVOICE'} kind
 */
export function renderDocument(kind, { doc, contact, settings, items, payments = [], upcharges, payUrl = '' }) {
  const fmt = moneyFor(settings)
  const money = fmt.money
  const pages = []
  const COLS = { desc: MARGIN, qty: 372, price: 452, total: PAGE_W - MARGIN }
  // Межколоночный промежуток 12pt и место для самого широкого количества в строке ("1,000,000" при 9.5pt).
  const DESC_W = COLS.qty - COLS.desc - textWidth('1,000,000', 9.5, false) - 12
  const bodyW = PAGE_W - MARGIN * 2

  const newPage = (continued) => {
    const p = new Page()
    pages.push(p)
    p.rect(0, 0, PAGE_W, 6, ACCENT)
    p.text(MARGIN, 52, settings.shop_name, { size: 17, bold: true })
    p.text(MARGIN, 68, settings.shop_tagline, { size: 8.5, color: MUTED })
    p.text(PAGE_W - MARGIN, 46, kind + (continued ? ' (cont.)' : ''), { size: 20, bold: true, align: 'right', color: ACCENT })
    p.text(PAGE_W - MARGIN, 64, kind === 'ESTIMATE' ? doc.estimate_number : doc.invoice_number, { size: 10, align: 'right', color: MUTED })
    return p
  }

  let p = newPage(false)
  let y = 96

  // Блок данных цеха / адресный блок плательщика.
  for (const [i, ln] of [settings.shop_address, settings.shop_phone, settings.shop_email].filter(Boolean).entries()) {
    p.text(MARGIN, y + i * 12, ln, { size: 8.5, color: MUTED })
  }

  // Сохранённое пустое значение намеренно; данные контакта берут только старые вызывающие участки без строкового снимка.
  const billingAddress = typeof doc.billing_address === 'string' ? doc.billing_address : contact?.billing_address
  y = recipientBlock(p, y, 'BILL TO', contact, billingAddress)

  // Полоса реквизитов.
  p.rect(MARGIN, y, bodyW, 30, [0.96, 0.97, 0.98])
  const meta = [['Date', documentDay(doc.created_at, settings, '')]]
  if (kind === 'INVOICE') meta.push(['Due', doc.due_date || '—'], ['Status', String(doc.status || '').toUpperCase()])
  else meta.push(['Status', String(doc.status || '').toUpperCase()], ['Valid', '30 days'])
  /* Собственный номер закупочного заказа клиента. invoices.po_number — действительный столбец, заполняемый
   * в форме счёта, сохраняемый через PUT /api/invoices/:id и отображаемый на трёх экранах, а также
   * публичной странице оплаты, но ранее не в печатном документе. Бухгалтерия B2B-клиента не
   * оплатит счёт без своего номера заказа: документ вернётся как исключение, а срок задолженности
   * перейдёт в интервал 31–60 дней из-за поля, которое цех уже заполнил. */
  if (kind === 'INVOICE' && doc.po_number) meta.push(['PO', String(doc.po_number)])
  // Полоса имеет ширину 504pt от MARGIN+14, поэтому для четырёх ячеек нужен меньший шаг, чем для трёх.
  const step = meta.length > 3 ? 118 : 160
  meta.forEach(([k, v], i) => {
    const x = MARGIN + 14 + i * step
    p.text(x, y + 12, k.toUpperCase(), { size: 7, bold: true, color: MUTED })
    p.text(x, y + 23, clip(String(v ?? ''), 9, false, step - 10), { size: 9 })
  })
  y += 52

  // Заголовок таблицы.
  const header = () => {
    p.text(COLS.desc, y, 'DESCRIPTION', { size: 7.5, bold: true, color: MUTED })
    p.text(COLS.qty, y, 'QTY', { size: 7.5, bold: true, color: MUTED, align: 'right' })
    p.text(COLS.price, y, 'RATE', { size: 7.5, bold: true, color: MUTED, align: 'right' })
    p.text(COLS.total, y, 'AMOUNT', { size: 7.5, bold: true, color: MUTED, align: 'right' })
    y += 6
    p.line(MARGIN, y, PAGE_W - MARGIN, y, [0.8, 0.82, 0.85])
    y += 16
  }
  header()

  for (const it of items) {
    const detailLines = it.detail ? wrap(it.detail, 8, false, 300) : []
    // Размерная сетка — часть, которую клиент проверяет особенно тщательно; печатаем её полностью, а не сводку.
    const sizeLines = it.sizes ? wrap(sizeSummary(it.sizes), 8, false, 300) : []
    const extra = lineUpcharge(it, upcharges)
    const rowH = 16 + detailLines.length * 10 + sizeLines.length * 10
    if (y + rowH > PAGE_H - 130) {
      p = newPage(true)
      y = 96
      header()
    }
    /* Ширина обрезки была задана литералом 300 и не согласовывалась с COLS.qty. DESCRIPTION
     * начинается при x=54, поэтому 300 позволяет дойти до 350.7; QTY выравнивается СПРАВА в 372, значит "12000"
     * начинается в 345.6 и перекрывается на 5.1pt. При 1200 изделиях промежуток всего 0.2pt, то есть почти ноль.
     * С ростом тиража ситуация ухудшается, и столкновение приходится на заказы, которые клиент
     * проверяет наиболее внимательно. Резервируем место для максимально возможного количества в строке. */
    p.text(COLS.desc, y, clip(it.description || 'Item', 9.5, true, DESC_W), { size: 9.5, bold: true })
    let dy = y + 11
    detailLines.forEach((ln) => { p.text(COLS.desc, dy, ln, { size: 8, color: MUTED }); dy += 10 })
    sizeLines.forEach((ln) => { p.text(COLS.desc, dy, ln, { size: 8, color: ACCENT }); dy += 10 })
    // …и простое "12000" в документе по одежде похоже на артикул детали.
    p.text(COLS.qty, y, lineQty(it) ? fmt.number(lineQty(it)) : '', { size: 9.5, align: 'right' })
    p.text(COLS.price, y, money(it.unit_price), { size: 9.5, align: 'right' })
    if (extra) p.text(COLS.price, y + 10, `+${money(extra)} sizes`, { size: 7, align: 'right', color: MUTED })
    p.text(COLS.total, y, money(lineAmount(it, upcharges)), { size: 9.5, align: 'right', bold: true })
    y += rowH
    // Оставляем свободное место под размерной сеткой и перед заглавными буквами следующей строки.
    p.line(MARGIN, y - 10, PAGE_W - MARGIN, y - 10, [0.92, 0.93, 0.94], 0.5)
  }

  // Итоги.
  //
  // Разрыв страницы раньше определялся фиксированной догадкой `if (y > PAGE_H - 200)` ДО вычисления
  // строк, без проверки внутри цикла. Высота блока не фиксирована в 200: добавляется
  // строка 14pt на каждый ЗАРЕГИСТРИРОВАННЫЙ ПЛАТЁЖ, а счёт с оплатами — обычное явление
  // для любого цеха, принимающего аванс.
  //
  // При прежнем коде десять строк и два платежа помещали BALANCE DUE на page-y 682, прямо
  // поверх заголовка TERMS при 674 с пересекающей его линией. Со строкой NOTES
  // и восемью платежами строки пересекали NOTES, текст примечания, TERMS и текст условий,
  // а BALANCE DUE попадал в нижний колонтитул поверх "Page 1 of 1". При двенадцати платежах
  // генератор выдавал четыре текстовые операции при PDF y = -12 и -30, ниже нижнего края
  // бумаги, включая BALANCE DUE и его сумму. Всё так же одна страница, "Page 1 of 1".
  //
  // Поэтому сначала формируем строки, измеряем их, затем выполняем разрыв, и повторяем разрыв в цикле,
  // чтобы блок длиннее целой страницы (счёт за месяц) продолжался на следующей странице, а не уходил
  // за край листа. Такой же подход уже есть в листе комплектации и упаковочной накладной.
  y += 8
  const tx = PAGE_W - MARGIN
  const rows = [['Subtotal', money(doc.subtotal ?? doc.amount_due)]]
  // Показываем строку налога везде, где есть налог (в сметах и счетах), чтобы Subtotal + Tax = Total.
  // Ставку берём из документа, а не из текущих настроек цеха: изменение ставки не должно
  // задним числом менять подпись налога на уже отправленных сметах.
  // `> 0` вместо `!= 0` полностью скрывало ОТРИЦАТЕЛЬНЫЙ налог. Необлагаемая подготовка и облагаемая
  // скидка делают налоговую базу отрицательной: subtotal $400.00, tax -$8.25, total $391.75; при этом
  // документ печатал Subtotal $400.00 сразу над Total $391.75, не показывая $8.25.
  // Клиент подписывал такой документ. money() уже отображает отрицательную сумму как -$8.25.
  if (Math.abs(Number(doc.tax) || 0) > 0.005) rows.push([`Tax (${doc.tax_rate ?? settings.tax_rate}%)`, money(doc.tax)])
  if(kind==='INVOICE') for(const c of doc.credits || []) if(!c.cancelled_at) rows.push([clip(`Credit — ${c.reason}${c.tax_cents ? ` (tax ${money(c.tax_cents/100)})` : ''}`,9,false,180),`-${money((c.subtotal_cents+c.tax_cents)/100)}`])
  rows.push(['TOTAL', money(kind === 'ESTIMATE' ? doc.total : doc.amount_due)])
  if (kind === 'INVOICE') {
    /* Название итоговой строки рисуется при tx-230 без обрезки, поэтому длинный способ оплаты пересекал
     * сумму рядом и выходил за край: POST /api/invoices/:id/payments принимает
     * `req.body?.method` без ограничения длины и списка допустимых значений (в форме приложения выбор
     * из пяти вариантов; в API такого ограничения нет). Поле payments.note, подписанное в форме "Check
     * #1042, deposit, etc.", ранее вообще не попадало в печатный документ, поэтому номер чека,
     * который цех заполнил, был на трёх экранах, но ни на одном листе бумаги. */
    for (const pay of payments) {
      const ref = [pay.method, pay.note].filter(Boolean).join(' — ')
      const amt = pay.amount < 0 ? money(-pay.amount) : `-${money(pay.amount)}`
      rows.push([clip(`${pay.amount < 0 ? 'Returned' : 'Payment'} — ${ref} ${documentDay(pay.created_at, settings, '')}`, 9, false, 230 - textWidth(amt, 9, false) - 12), amt])
    }
    rows.push(['BALANCE DUE', money((doc.amount_due || 0) - (doc.amount_paid || 0))])
  }
  // Полоса условий/примечаний закреплена при PAGE_H - 118, а линия нижнего колонтитула при PAGE_H - 44;
  // ничего внутри блока не должно пересекать PAGE_H - 126.
  const strongRow = (k) => k === 'TOTAL' || k === 'BALANCE DUE'
  const TOTALS_BOTTOM = PAGE_H - 126
  const rowHeight = (k) => (strongRow(k) ? 22 : 14)
  /* QR для оплаты: сканируемый код собственной ссылки на оплату счёта, рисуемый векторными прямоугольниками
   * СЛЕВА от итогов на странице с BALANCE DUE (столбец итогов начинается при tx-230,
   * поэтому x 54..136 свободны). Только пока по действующему счёту действительно остался долг: оплаченный
   * или аннулированный счёт не должен предлагать ещё один платёж. */
  const QR_W = 82, QR_BLOCK = QR_W + 18
  const balanceDue = (Number(doc.amount_due) || 0) - (Number(doc.amount_paid) || 0)
  const showQr = kind === 'INVOICE' && !!payUrl && doc.status !== 'void' && balanceDue > 0.005
  const blockH = rows.reduce((h, [k]) => h + rowHeight(k), 0)
  if (y + Math.max(blockH, showQr ? QR_BLOCK : 0) > TOTALS_BOTTOM) { p = newPage(true); y = 96 + 8 }
  let qrPage = p, qrTop = y - 8
  rows.forEach(([k, v]) => {
    const strong = strongRow(k)
    // …и повторяем проверку для каждой строки, чтобы BALANCE DUE не отделялся от линии над ним.
    if (y + rowHeight(k) > TOTALS_BOTTOM) { p = newPage(true); y = 96; qrPage = p; qrTop = y - 8 }
    if (strong) { p.line(tx - 230, y - 5, tx, y - 5, [0.8, 0.82, 0.85]); y += 4 }
    p.text(tx - 230, y, k, { size: strong ? 10.5 : 9, bold: strong, color: strong ? INK : MUTED })
    p.text(tx, y, v, { size: strong ? 11.5 : 9, bold: strong, align: 'right', color: strong && k === 'BALANCE DUE' ? ACCENT : INK })
    y += strong ? 18 : 14
  })
  if (showQr) {
    qrPage.raw(qrPdfOps(payUrl, MARGIN, qrTop, QR_W, PAGE_H))
    qrPage.text(MARGIN, qrTop + QR_W + 12, 'Scan to pay', { size: 8.5, bold: true, align: 'center', width: QR_W })
  }

  // Условия и примечания закреплены на последней странице.
  /* Полоса примечаний и условий, с учётом фактически доступного пространства.
   *
   * `ty += 48` фиксированно резервировало место для блока из одной–трёх строк, и TERMS затем
   * нужно ещё 11 + 3 x 9.5 = 39.5. При наличии примечаний и настоящего трёхстрочного блока условий
   * третье условие попадало на page-y 752, НИЖЕ линии колонтитула при 748 и в полосу текста
   * колонтитула, поверх "Ink & Iron Print Co. — (555) 010-2233". Комментарий к блоку итогов
   * двадцатью строками выше устанавливает ограничение, которое этот блок сам нарушал.
   *
   * На это место попадает ПОСЛЕДНЕЕ условие, обычно о допустимом браке и доплате за срочность,
   * то есть о денежных условиях документа, согласуемого клиентом.
   *
   * Обе части также обрезались через .slice(0, 3) без многоточия, поэтому длинные примечания или условия
   * теряли конец без указания на странице. Теперь у обрезанного текста есть соответствующее обозначение. */
  const terms = kind === 'ESTIMATE' ? (doc.terms_snapshot ?? settings.estimate_terms) : settings.invoice_terms
  const BAND_TOP = PAGE_H - 118
  const BAND_BOTTOM = PAGE_H - 52 // Отступ 8pt от линии нижнего колонтитула при PAGE_H - 44.
  const allNotes = doc.notes ? wrap(doc.notes, 8.5, false, bodyW) : []
  const allTerms = terms ? wrap(terms, 8, false, bodyW) : []
  const noteLines = allNotes.slice(0, 3)
  const termLines = allTerms.slice(0, 3)
  const notesH = (n) => (n ? 12 + n * 10 + 6 : 0)
  const lastTermsAt = () => BAND_TOP + notesH(noteLines.length) + 11 + Math.max(0, termLines.length - 1) * 9.5
  // Уменьшаем до нужного размера: сначала строка условий, затем строка примечаний, потом снова условия,
  // чтобы у условий по возможности осталось две строки и ни одна часть не опустела.
  while (lastTermsAt() > BAND_BOTTOM) {
    if (termLines.length > 2) termLines.pop()
    else if (noteLines.length > 1) noteLines.pop()
    else if (termLines.length > 1) termLines.pop()
    else break
  }
  /** Отмечаем блок, потерявший конец текста, чтобы страница не создавала впечатление полноты. */
  const marked = (drawn, all, size) => {
    if (!drawn.length || drawn.length >= all.length) return drawn
    const out = drawn.slice()
    out[out.length - 1] = clip(`${out[out.length - 1]} …`, size, false, bodyW)
    return out
  }

  let ty = BAND_TOP
  if (noteLines.length) {
    p.text(MARGIN, ty, 'NOTES', { size: 7.5, bold: true, color: MUTED })
    marked(noteLines, allNotes, 8.5).forEach((ln, i) => p.text(MARGIN, ty + 12 + i * 10, ln, { size: 8.5 }))
    ty += notesH(noteLines.length)
  }
  p.text(MARGIN, ty, 'TERMS', { size: 7.5, bold: true, color: MUTED })
  marked(termLines, allTerms, 8).forEach((ln, i) => p.text(MARGIN, ty + 11 + i * 9.5, ln, { size: 8, color: MUTED }))

  pages.forEach((pg, i) => {
    pg.line(MARGIN, PAGE_H - 44, PAGE_W - MARGIN, PAGE_H - 44, [0.9, 0.91, 0.92])
    pg.text(MARGIN, PAGE_H - 32, `${settings.shop_name}${settings.shop_phone ? ` — ${settings.shop_phone}` : ''}`, { size: 7.5, color: MUTED })
    pg.text(PAGE_W - MARGIN, PAGE_H - 32, `Page ${i + 1} of ${pages.length}`, { size: 7.5, color: MUTED, align: 'right' })
  })

  return build(pages)
}

/**
 * Шапка документа комплектации на одной странице: акцентная полоса, название/слоган цеха и крупный заголовок.
 * Общая для упаковочной накладной и листа комплектации, чтобы оба сохраняли единый стиль.
 */
function fulfillmentHeader(p, settings, title, ref) {
  p.rect(0, 0, PAGE_W, 6, ACCENT)
  p.text(MARGIN, 52, settings.shop_name, { size: 17, bold: true })
  if (settings.shop_tagline) p.text(MARGIN, 68, settings.shop_tagline, { size: 8.5, color: MUTED })
  p.text(PAGE_W - MARGIN, 46, title, { size: 20, bold: true, align: 'right', color: ACCENT })
  if (ref) p.text(PAGE_W - MARGIN, 64, ref, { size: 10, align: 'right', color: MUTED })
}

/**
 * Рисуем размерную сетку (размеры вверху, количество снизу), начиная от y.
 * Показываем только размеры с количеством; последний столбец — TOTAL. Возвращаем новое значение y.
 * При установленном `check` каждый размер получает ячейку с рамкой для отметки ✓ вручную в цехе.
 */
function sizeGrid(p, x, y, sizes, { check = false, maxW = PAGE_W - MARGIN - x } = {}) {
  // sizeKeys, а не SIZES.filter: SUBTOTAL рядом с этими строками суммирует каждый ключ
  // сетки, поэтому фильтрация здесь выводила неполную строку для комплектовщика, но учитывала её в итоге.
  const present = sizeKeys(sizes)
  if (!present.length) { p.text(x, y + 14, 'No sizes on file', { size: 9, color: MUTED }); return y + 26 }
  const cols = [...present, 'TOTAL']
  // Столбцы 46pt без проверки ширины выталкивали TOTAL за правый край листа шириной 612pt
  // при полном детско-взрослом ряду (12 размеров + TOTAL = 598pt при 504pt рабочей ширины). TOTAL —
  // число, по которому клиент сверяет коробку, поэтому сетка сужается до доступной ширины вместо выхода за край.
  const cw = Math.min(46, maxW / cols.length)
  const rowH = check ? 30 : 22
  const gridW = cols.length * cw
  // Полоса заголовка.
  p.rect(x, y, gridW, 18, [0.96, 0.97, 0.98])
  cols.forEach((s, i) => p.text(x + i * cw, y + 12, s, { size: 8.5, bold: true, color: s === 'TOTAL' ? INK : MUTED, align: 'center', width: cw }))
  y += 18
  // Строка количества.
  const total = sizeTotal(sizes)
  cols.forEach((s, i) => {
    const v = s === 'TOTAL' ? total : sizes[s]
    p.text(x + i * cw, y + 15, String(v), { size: s === 'TOTAL' ? 11 : 10.5, bold: s === 'TOTAL', color: INK, align: 'center', width: cw })
  })
  if (check) {
    // Ячейка с рамкой под каждым размером для отметки комплектовщика при отборе.
    present.forEach((s, i) => p.rect(x + i * cw + cw / 2 - 6, y + 20, 12, 12, [0.9, 0.91, 0.92]))
    present.forEach((s, i) => p.rect(x + i * cw + cw / 2 - 5.2, y + 20.8, 10.4, 10.4, [1, 1, 1]))
  }
  y += rowH
  // Линии столбцов и внешняя рамка.
  for (let i = 0; i <= cols.length; i++) p.line(x + i * cw, y - rowH - 18, x + i * cw, y, [0.88, 0.89, 0.91], 0.5)
  p.line(x, y - rowH - 18, x + gridW, y - rowH - 18, [0.8, 0.82, 0.85])
  p.line(x, y, x + gridW, y, [0.8, 0.82, 0.85])
  return y
}

/**
 * Упаковочная накладная: содержимое коробки без денежных сумм. Printavo включает её в Standard и Premium.
 * @param {{ job:object, contact:object, settings:object, items:Array }} args
 */
export function packingSlip({ job, contact, settings, items = [] }) {
  const pages = []
  const ref = job?.job_number ? `Job ${job.job_number}` : ''
  let p = new Page()
  pages.push(p)
  fulfillmentHeader(p, settings, 'PACKING SLIP', ref)

  let y = 96
  // Блок данных цеха.
  for (const [i, ln] of [settings.shop_address, settings.shop_phone, settings.shop_email].filter(Boolean).entries()) {
    p.text(MARGIN, y + i * 12, ln, { size: 8.5, color: MUTED })
  }

  const shippingAddress = typeof job?.shipping_address === 'string'
    ? job.shipping_address
    : contact?.shipping_address || contact?.billing_address || contact?.address
  y = recipientBlock(p, y, 'SHIP TO', contact, shippingAddress)

  // Полоса реквизитов: производственный заказ / ссылка на заказ / дата.
  const bodyW = PAGE_W - MARGIN * 2
  p.rect(MARGIN, y, bodyW, 30, [0.96, 0.97, 0.98])
  /* Два из трёх реквизитов читали столбцы, которых никогда не было. В `jobs` нет po_number,
   * order_ref или reference, поэтому PO / REF печаталось как "—" на всех упаковочных накладных
   * продукта, хотя собственный номер заказа клиента, по которому бухгалтерия сверяла
   * коробку, находится в invoices.po_number, где его заполнил цех. И shipped_at нет,
   * столбец называется ship_date, а DATE была датой ОФОРМЛЕНИЯ заказа. Для обычного заказа — на
   * семьдесят дней устаревшая дата на документе, который подписывает получатель. */
  const meta = [
    ['Job', job?.job_number || '—'],
    ['PO / Ref', job?.po_number || '—'],
    ['Date', documentDay(job?.ship_date || job?.created_at || isoInZone(settings?.timezone), settings)],
  ]
  meta.forEach(([k, v], i) => {
    const x = MARGIN + 14 + i * 160
    p.text(x, y + 12, k.toUpperCase(), { size: 7, bold: true, color: MUTED })
    // clip(), как в идентичной полосе листа комплектации тремя сотнями строк ниже.
    // Это была единственная ячейка реквизитов в продукте без обрезки, при этом PO / Ref — наиболее
    // вероятное длинное значение: закупочный заказ школьного округа из 40 символов заканчивался при x=431,
    // где DATE начинается при 388, поэтому дата отгрузки на подписываемом получателем документе перекрывалась.
    // Проверка правого поля этого не выявляла, потому что 431 находится внутри границы 558.
    // Значение 140 оставляет тот же промежуток 20pt, что и лист комплектации с шагом 170pt.
    p.text(x, y + 23, clip(v, 9, false, 140), { size: 9 })
  })
  y += 52

  // Содержимое — один блок на вид изделия: описание и его размерная сетка. Без цен.
  p.text(MARGIN, y, 'CONTENTS', { size: 7.5, bold: true, color: MUTED })
  y += 6
  p.line(MARGIN, y, PAGE_W - MARGIN, y, [0.8, 0.82, 0.85])
  y += 18

  /**
   * Вся отгрузка на необходимом количестве листов.
   *
   * Раньше использовалось `if (y > PAGE_H - 150) break // single page by design; overflow is rare on a slip`.
   * Переполнение не редкость: в заказе школы, магазина команды или компании регулярно семь-восемь
   * моделей. Накладная без предупреждения прекращала вывод после шести блоков изделий, без отметки
   * о продолжении, в документе, который клиент подписывает в поле "RECEIVED BY". `grand` учитывал
   * только нарисованные блоки, поэтому TOTAL UNITS занижал содержимое коробки; когда y пересекало
   * тот же порог, проверка ниже скрывала TOTAL UNITS целиком, не оставляя цифры для сверки.
   * Отгрузочный документ с пропущенной частью содержимого хуже отсутствия документа: клиент
   * подписывает то, что перечислено.
   */
  const BOTTOM = PAGE_H - 150
  const room = (need) => {
    if (y + need <= BOTTOM) return
    p = new Page()
    pages.push(p)
    fulfillmentHeader(p, settings, 'PACKING SLIP', `${ref}${ref ? ' ' : ''}(cont.)`)
    y = 96
    p.text(MARGIN, y, 'CONTENTS', { size: 7.5, bold: true, color: MUTED })
    y += 6
    p.line(MARGIN, y, PAGE_W - MARGIN, y, [0.8, 0.82, 0.85])
    y += 18
  }

  // Итог относится ко ВСЕЙ КОРОБКЕ: рассчитывается по каждому изделию, а не только по тем, которые
  // поместились. Даже если позже вернётся ограничение, контрольная цифра останется верной.
  const grand = items.reduce((sum, it) => sum + sizeTotal(it.sizes), 0)
  for (const it of items) {
    const detailLines = it.detail ? Math.min(2, wrap(it.detail, 8, false, bodyW).length) : 0
    // Заголовок, подробности и соответствующая сетка остаются вместе на одном листе.
    room(12 + detailLines * 10 + 58)
    p.text(MARGIN, y, clip(it.description || 'Item', 10.5, true, bodyW), { size: 10.5, bold: true })
    y += 4
    if (it.detail) { wrap(it.detail, 8, false, bodyW).slice(0, 2).forEach((ln, i) => p.text(MARGIN, y + 9 + i * 10, ln, { size: 8, color: MUTED })); y += 9 + detailLines * 10 }
    else y += 8
    y = sizeGrid(p, MARGIN, y, it.sizes, { maxW: bodyW })
    y += 18
  }

  // Общее количество изделий.
  room(34)
  p.line(PAGE_W - MARGIN - 200, y, PAGE_W - MARGIN, y, [0.8, 0.82, 0.85])
  y += 4
  p.text(PAGE_W - MARGIN - 200, y + 12, 'TOTAL UNITS', { size: 9, bold: true, color: MUTED })
  p.text(PAGE_W - MARGIN, y + 12, String(grand), { size: 12, bold: true, align: 'right' })
  y += 30

  // Строка получателя и даты закреплена рядом с нижним колонтитулом.
  let ry = PAGE_H - 96
  p.text(MARGIN, ry, 'RECEIVED BY', { size: 7.5, bold: true, color: MUTED })
  p.line(MARGIN + 78, ry + 2, MARGIN + 300, ry + 2, [0.6, 0.62, 0.65])
  p.text(MARGIN + 320, ry, 'DATE', { size: 7.5, bold: true, color: MUTED })
  p.line(MARGIN + 352, ry + 2, PAGE_W - MARGIN, ry + 2, [0.6, 0.62, 0.65])

  // Нижний колонтитул на каждом листе с номером: открывающий коробку должен узнать, если одной страницы не хватает.
  pages.forEach((pg, i) => {
    pg.line(MARGIN, PAGE_H - 44, PAGE_W - MARGIN, PAGE_H - 44, [0.9, 0.91, 0.92])
    pg.text(MARGIN, PAGE_H - 32, `${settings.shop_name}${settings.shop_phone ? ` — ${settings.shop_phone}` : ''}`, { size: 7.5, color: MUTED })
    pg.text(PAGE_W - MARGIN, PAGE_H - 32,
      `Packing slip — no charge${pages.length > 1 ? ` · page ${i + 1} of ${pages.length}` : ''}`,
      { size: 7.5, color: MUTED, align: 'right' })
  })

  return build(pages)
}

/**
 * Лист комплектации для цеха: крупный номер заказа, список размеров с отметками, нанесение и срок.
 *
 * `lines` — размерные сетки заказа по видам изделий ([{ description, garment, sizes }]); отдельный блок PICK LIST
 * со своим промежуточным итогом на каждый вид, затем общий итог. Нельзя комплектовать по объединённой сетке,
 * если в заказе две модели: "50 L" требовало со склада 50 изделий L, хотя только 30 были футболками,
 * а 20 — худи. `sizes` сохраняется для вызывающих участков, у которых есть только общая
 * плоская сетка.
 * @param {{ job:object, settings:object, sizes?:object, lines?:Array }} args
 */
export function pickTicket({ job, settings, sizes = {}, lines = null }) {
  const blocks = (Array.isArray(lines) && lines.length ? lines : [{ garment: job?.garment || '', sizes }])
    // sizeKeys, а не SIZES.some: фильтр должен задавать тот же вопрос, на который отвечает генератор ниже,
    // иначе блок может исчезнуть, а его строки вообще не напечатаются. SIZES — КАНОНИЧЕСКИЙ ряд размеров одежды;
    // в нём нет размеров, в которых заказывают кепки и сумки: 'SM' и 'LXL' для облегающих кепок,
    // 'OS' для шоппера. Все пути записи принимают их (SIZE_KEY пропускает, sizeTotal учитывает,
    // sizeKeys рисует), поэтому заказ 120 кепок { SM: 60, LXL: 60 } закупали количеством
    // 120 в PO, показывали 120 в упаковочной накладной и производственном наряде, но его PICK
    // TICKET печатал "UNITS 0" и "No sizes on file". Именно по этому документу склад комплектует заказ.
    .filter((b) => b && sizeKeys(b.sizes).length > 0)
  const grand = blocks.reduce((s, b) => s + sizeTotal(b.sizes), 0)
  return pickTicketPage({ job, settings, blocks, grand })
}

/**
 * Один лист комплектации на стольких страницах, сколько требуется заказу.
 *
 * Раньше код заканчивался `build([p])`, то есть одной страницей, при записи по 30pt на строку размеров
 * на листе 792pt. renderDocument() и customerStatement() в этом же файле вызывают newPage(), когда
 * заканчивается место; документ, по которому склад комплектует заказы, этого не делал.
 *
 * Измерения на реальном школьном заказе из 506 изделий четырёх моделей: 32 из 85 текстовых операций
 * отрисовывались при PDF y = 2 до -436, у нижнего края бумаги и ниже. Четвёртый вид товара и
 * общий TOTAL не были видны, а линия PICKED BY перекрывала оставшееся на странице название модели.
 * Склад комплектует 254 из 506 изделий, и ничто на листе не указывает, что отсутствует страница.
 * Ошибка появлялась уже на двух видах одежды по восьми размерам: терялся TOTAL.
 *
 * Заголовок вида изделия остаётся хотя бы с первой строкой: название модели не остаётся внизу страницы,
 * когда её размеры находятся на обороте.
 */
function pickTicketPage({ job, settings, blocks, grand }) {
  const pages = []
  const bodyW = PAGE_W - MARGIN * 2
  const c = { size: MARGIN, qty: MARGIN + 140, chk: PAGE_W - MARGIN - 40 }
  // Линия PICKED BY расположена при PAGE_H - 96, а нижний колонтитул под ней, поэтому содержимое заканчивается выше.
  const BOTTOM = PAGE_H - 120

  const columnHeads = (p, y) => {
    p.text(MARGIN, y, 'PICK LIST', { size: 7.5, bold: true, color: MUTED })
    y += 8
    p.text(c.size, y, 'SIZE', { size: 7.5, bold: true, color: MUTED })
    p.text(c.qty, y, 'QTY', { size: 7.5, bold: true, color: MUTED })
    p.text(c.chk, y, 'PICKED', { size: 7.5, bold: true, color: MUTED })
    y += 6
    p.line(MARGIN, y, PAGE_W - MARGIN, y, [0.8, 0.82, 0.85])
    return y + 4
  }

  let p = new Page()
  pages.push(p)
  fulfillmentHeader(p, settings, 'PICK TICKET', '')

  let y = 100
  // Большой номер производственного заказа, чтобы он читался издалека в цехе.
  p.text(MARGIN, y, 'JOB', { size: 9, bold: true, color: MUTED })
  p.text(MARGIN, y + 34, job?.job_number || '—', { size: 34, bold: true })
  y += 60

  // Полоса реквизитов: нанесение и срок.
  p.rect(MARGIN, y, bodyW, 30, [0.96, 0.97, 0.98])
  const meta = [
    ['Decoration', job?.decoration || job?.print_method || '—'],
    ['Due', (job?.due_date || '—')],
    ['Units', String(grand)],
  ]
  meta.forEach(([k, v], i) => {
    const x = MARGIN + 14 + i * 170
    p.text(x, y + 12, k.toUpperCase(), { size: 7, bold: true, color: MUTED })
    p.text(x, y + 23, clip(v, 9, false, 150), { size: 9 })
  })
  y += 56

  y = columnHeads(p, y)

  /** Начать новый лист, если `need` пунктов содержимого не помещаются над полосой колонтитула. */
  const room = (need) => {
    if (y + need <= BOTTOM) return
    p = new Page()
    pages.push(p)
    fulfillmentHeader(p, settings, 'PICK TICKET', `${job?.job_number || ''} (cont.)`)
    y = columnHeads(p, 100)
  }

  if (!blocks.length) {
    p.text(MARGIN, y + 20, 'No sizes on file', { size: 10, color: MUTED })
    y += 30
  } else {
    for (const b of blocks) {
      // Указываем название вида изделия над его собственной сеткой. Иначе комплектовщик с документом на две модели
      // не знает, к какой складской полке относится строка.
      if (blocks.length > 1 || b.garment || b.description) {
        room(20 + 30) // Сохранить заголовок хотя бы с первой строкой.
        p.text(MARGIN, y + 12, clip(b.description || b.garment || '—', 10, true, PAGE_W - MARGIN * 2), { size: 10, bold: true })
        y += 20
      }
      for (const s of sizeKeys(b.sizes)) {
        const rowH = 30
        room(rowH)
        p.text(c.size, y + 20, s, { size: 13, bold: true })
        p.text(c.qty, y + 20, String(b.sizes[s]), { size: 13 })
        // Флажок: внешняя рамка и белая заливка, чтобы напечаталась чистая ячейка для отметки.
        p.rect(c.chk, y + 8, 16, 16, [0.6, 0.62, 0.65])
        p.rect(c.chk + 1, y + 9, 14, 14, [1, 1, 1])
        y += rowH
        p.line(MARGIN, y, PAGE_W - MARGIN, y, [0.92, 0.93, 0.94], 0.5)
      }
      if (blocks.length > 1) {
        room(28)
        y += 4
        p.text(c.size, y + 12, 'SUBTOTAL', { size: 9, bold: true, color: MUTED })
        p.text(c.qty, y + 12, String(sizeTotal(b.sizes)), { size: 11, bold: true })
        y += 24
      }
    }
    // Строка общего итога — цифра для сверки комплектовщиком, поэтому не должна выходить за лист.
    room(36)
    y += 4
    p.line(MARGIN, y, PAGE_W - MARGIN, y, [0.8, 0.82, 0.85])
    y += 6
    p.text(c.size, y + 12, 'TOTAL', { size: 11, bold: true, color: MUTED })
    p.text(c.qty, y + 12, String(grand), { size: 13, bold: true })
    y += 26
  }

  // Строка комплектовщика и даты на последнем листе: подписывается один раз за всю комплектацию.
  const ry = PAGE_H - 96
  p.text(MARGIN, ry, 'PICKED BY', { size: 7.5, bold: true, color: MUTED })
  p.line(MARGIN + 68, ry + 2, MARGIN + 290, ry + 2, [0.6, 0.62, 0.65])
  p.text(MARGIN + 320, ry, 'DATE', { size: 7.5, bold: true, color: MUTED })
  p.line(MARGIN + 352, ry + 2, PAGE_W - MARGIN, ry + 2, [0.6, 0.62, 0.65])

  // Номер в колонтитуле каждого листа: комплектовщик со страницей 2 из 3 должен знать о существовании третьей.
  pages.forEach((pg, i) => {
    pg.line(MARGIN, PAGE_H - 44, PAGE_W - MARGIN, PAGE_H - 44, [0.9, 0.91, 0.92])
    pg.text(MARGIN, PAGE_H - 32, `${settings.shop_name}${settings.shop_phone ? ` — ${settings.shop_phone}` : ''}`, { size: 7.5, color: MUTED })
    pg.text(PAGE_W - MARGIN, PAGE_H - 32,
      `${job?.job_number ? `Pick ticket — ${job.job_number}` : 'Pick ticket'}${pages.length > 1 ? ` · page ${i + 1} of ${pages.length}` : ''}`,
      { size: 7.5, color: MUTED, align: 'right' })
  })

  return build(pages)
}

/**
 * Сверка с клиентом: все открытые и недавние счета в одном документе с разбивкой по срокам задолженности.
 * Документ, который нужен бухгалтеру: пользователи InkSoft сообщают, что "can't generate an
 * accurate AR aging report"; здесь он доступен одним нажатием из карточки клиента.
 *
 * @param {{ contact:object, settings:object, invoices:Array, asOf?:string }} args
 *   Строки invoices должны содержать invoice_number, created_at, due_date, status, amount_due, amount_paid.
 */
// asOf по умолчанию использует местную дату цеха (settings.timezone), а не дату UTC; документ
// датируется и учитывает сроки по календарю цеха, как и остальные документы.
export function customerStatement({ contact, settings, invoices = [], asOf = isoInZone(settings?.timezone) }) {
  const money = moneyFor(settings).money
  const pages = []
  const bal = (i) => Math.round(((Number(i.amount_due) || 0) - (Number(i.amount_paid) || 0)) * 100) / 100
  const daysPast = (i) => {
    const ref = i.due_date || String(i.created_at || '').slice(0, 10)
    if (!ref) return 0
    return Math.floor((new Date(`${asOf}T00:00:00Z`) - new Date(`${ref}T00:00:00Z`)) / 864e5)
  }
  const buckets = { current: 0, d30: 0, d60: 0, d90: 0, d90p: 0 }
  for (const i of invoices) {
    const b = bal(i)
    if (b <= 0) continue
    const d = daysPast(i)
    if (d <= 0) buckets.current += b
    else if (d <= 30) buckets.d30 += b
    else if (d <= 60) buckets.d60 += b
    else if (d <= 90) buckets.d90 += b
    else buckets.d90p += b
  }
  const totalDue = Math.round((buckets.current + buckets.d30 + buckets.d60 + buckets.d90 + buckets.d90p) * 100) / 100

  const COLS = { date: MARGIN, num: MARGIN + 78, due: MARGIN + 190, status: MARGIN + 268, total: 420, paid: 480, bal: PAGE_W - MARGIN }
  let p
  let y
  const newPage = (continued) => {
    p = new Page()
    pages.push(p)
    fulfillmentHeader(p, settings, 'STATEMENT', `as of ${documentDay(asOf, settings)}${continued ? ' (cont.)' : ''}`)
    y = 96
    if (!continued) {
      // Название компании и TOTAL DUE расположены на одной базовой линии, без обрезки: имя клуба из 77 символов
      // доходило до x=490, когда пятизначная задолженность начиналась при 452; название клиента
      // и сумма его долга печатались друг поверх друга в единственном документе, задача которого —
      // указать именно эту сумму.
      const forW = PAGE_W - MARGIN * 2 - textWidth(money(totalDue), 19, true) - 18
      p.text(MARGIN, y, 'FOR', { size: 8, bold: true, color: MUTED })
      p.text(MARGIN, y + 15, clip(contact?.company || contact?.name || 'Customer', 11.5, true, forW), { size: 11.5, bold: true })
      if (contact?.company && contact?.name) p.text(MARGIN, y + 29, clip(contact.name, 9, false, forW), { size: 9, color: MUTED })
      if (contact?.email) p.text(MARGIN, y + 42, clip(contact.email, 9, false, forW), { size: 9, color: MUTED })
      p.text(PAGE_W - MARGIN, y, 'TOTAL DUE', { size: 8, bold: true, color: MUTED, align: 'right' })
      p.text(PAGE_W - MARGIN, y + 22, money(totalDue), { size: 19, bold: true, align: 'right', color: totalDue > 0 ? INK : ACCENT })
      y += 62
      // Полоса распределения задолженности по срокам.
      const cells = [['CURRENT', buckets.current], ['1-30 DAYS', buckets.d30], ['31-60', buckets.d60], ['61-90', buckets.d90], ['90+', buckets.d90p]]
      const cw = (PAGE_W - MARGIN * 2) / cells.length
      p.rect(MARGIN, y, PAGE_W - MARGIN * 2, 34, [0.96, 0.97, 0.98])
      cells.forEach(([label, v], i) => {
        const late = i >= 3 && v > 0
        p.text(MARGIN + i * cw, y + 13, label, { size: 7.5, bold: true, color: MUTED, align: 'center', width: cw })
        p.text(MARGIN + i * cw, y + 27, money(v), { size: 10, bold: v > 0, color: late ? [0.8, 0.25, 0.2] : INK, align: 'center', width: cw })
      })
      y += 48
    }
    // Заголовок таблицы.
    p.text(COLS.date, y, 'DATE', { size: 8, bold: true, color: MUTED })
    p.text(COLS.num, y, 'INVOICE', { size: 8, bold: true, color: MUTED })
    p.text(COLS.due, y, 'DUE', { size: 8, bold: true, color: MUTED })
    p.text(COLS.status, y, 'STATUS', { size: 8, bold: true, color: MUTED })
    p.text(COLS.total, y, 'TOTAL', { size: 8, bold: true, color: MUTED, align: 'right' })
    p.text(COLS.paid, y, 'PAID', { size: 8, bold: true, color: MUTED, align: 'right' })
    p.text(COLS.bal, y, 'BALANCE', { size: 8, bold: true, color: MUTED, align: 'right' })
    y += 6
    p.line(MARGIN, y, PAGE_W - MARGIN, y, [0.8, 0.82, 0.85])
    y += 14
  }
  newPage(false)

  for (const i of invoices) {
    if (y > PAGE_H - 120) newPage(true)
    const b = bal(i)
    const late = !i.payment_review && b > 0 && daysPast(i) > 0
    p.text(COLS.date, y, documentDay(i.created_at, settings, ''), { size: 9 })
    p.text(COLS.num, y, String(i.invoice_number || ''), { size: 9, bold: true })
    p.text(COLS.due, y, i.due_date || '—', { size: 9, color: late ? [0.8, 0.25, 0.2] : INK })
    p.text(COLS.status, y, i.payment_review ? 'REVIEW' : String(i.status || '').toUpperCase(), { size: 8, color: b > 0 ? (late ? [0.8, 0.25, 0.2] : MUTED) : ACCENT })
    p.text(COLS.total, y, money(i.amount_due), { size: 9, align: 'right' })
    p.text(COLS.paid, y, money(i.amount_paid), { size: 9, align: 'right', color: MUTED })
    p.text(COLS.bal, y, money(b), { size: 9, bold: b > 0, align: 'right', color: b > 0 ? INK : MUTED })
    y += 16
  }
  if (!invoices.length) p.text(MARGIN, y, 'No invoices on file.', { size: 9.5, color: MUTED })

  // Нижний колонтитул на каждой странице.
  pages.forEach((pg, i) => {
    pg.line(MARGIN, PAGE_H - 44, PAGE_W - MARGIN, PAGE_H - 44, [0.9, 0.91, 0.92])
    pg.text(MARGIN, PAGE_H - 32, `${settings.shop_name}${settings.shop_phone ? ` — ${settings.shop_phone}` : ''}`, { size: 7.5, color: MUTED })
    pg.text(PAGE_W - MARGIN, PAGE_H - 32, `Statement — page ${i + 1} of ${pages.length}`, { size: 7.5, color: MUTED, align: 'right' })
  })

  return build(pages)
}
