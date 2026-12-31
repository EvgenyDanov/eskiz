import {coreOnlyUI} from '../shared/core-mode.js'
import { t as salesT, th as salesH } from '../i18n.js'
import { unitsFor } from '../shared/units.js'
import { api, $, esc, money, setPage, toast, go, on, copyText, guardLeave, confirmModal, shopLocale } from '../core.js'
import { customerPicker } from '../shared/customer-picker.js'
import { plainPrintSpec } from '../shared/plain-words.js'
import { fetchStock, knownStock, paintStock, stampSkus } from '../shared/stock.js'

/**
 * Make an estimate — the guided way.
 *
 * The estimate editor is a spreadsheet: a blank row, a Rate box that starts at $0.00, and the
 * shop's own pricing hidden behind "Price calculator" and "From a price matrix". Someone who just
 * wants to quote 48 hoodies has to know all of that first. This asks three plain questions —
 * who, what, how it's decorated — and prices it live with the same engine every other quoting path
 * uses (POST /api/quick-price → priceIntakeLive). The editor is still one click away for anything
 * unusual, and the estimate this makes is an ordinary one the editor can open.
 */

const SIZE_ROW = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL']
const MORE_SIZES = ['4XL', '5XL', 'YS', 'YM', 'YL', 'YXL', 'OSFA']
const SPOTS = ['Front', 'Back', 'Left Chest', 'Right Chest', 'Left Sleeve', 'Right Sleeve', 'Hood', 'Yoke']
// What a decoration method is called on the button, when the shop's price book uses trade names.
const FRIENDLY = { 'Screen Print': 'Screen print', 'DTF Transfer': 'DTF transfer', 'UV DTF': 'UV DTF' }

const spotText = value => ({"Front":salesT("sales-extra.do-estimate.front","Front"),"Back":salesT("sales-extra.do-estimate.back","Back"),"Left Chest":salesT("sales-extra.do-estimate.left-chest","Left Chest"),"Right Chest":salesT("sales-extra.do-estimate.right-chest","Right Chest"),"Left Sleeve":salesT("sales-extra.do-estimate.left-sleeve","Left Sleeve"),"Right Sleeve":salesT("sales-extra.do-estimate.right-sleeve","Right Sleeve"),"Hood":salesT("sales-extra.do-estimate.hood","Hood"),"Yoke":salesT("sales-extra.do-estimate.yoke","Yoke")})[value] || value
const methodText = value => ({"Screen Print":salesT("sales-extra.do-estimate.screen-print","Screen Print"),"DTF Transfer":salesT("sales-extra.do-estimate.dtf-transfer","DTF Transfer"),"Embroidery":salesT("sales-extra.do-estimate.embroidery","Embroidery"),"UV DTF":salesT("sales-extra.do-estimate.uv-dtf","UV DTF"),"Vinyl":salesT("sales-extra.do-estimate.vinyl","Vinyl"),"Patch":salesT("sales-extra.do-estimate.patch","Patch"),"Laser":salesT("sales-extra.do-estimate.laser","Laser"),"Promo":salesT("sales-extra.do-estimate.promo","Promo")})[value] || value
let state = null
let priceTimer = null
let priceSeq = 0

const blankOrder = () => ({
  garment: '', garment_color: '', sizes: {}, total_pieces: 0, decoration: 'Screen Print',
  locations: [{ name: 'Front', colors: 1 }], dark_garment: false,
})

export async function doEstimateView() {
  clearTimeout(priceTimer)
  state = { step: 1, contact: null, order: blankOrder(), services: [], priced: null, created: null, moreSizes: false }
  setPage(salesT("sales-extra.do-estimate.make-an-estimate","Make an estimate"), '', `<a href="#/">${salesH("sales-extra.do-estimate.home","Home")}</a> /`)
  // Leaving with a half-built order loses it, and nothing was saved yet — ask once.
  guardLeave((to) => {
    const typed = state && state.step === 2 && !state.created && (state.order.garment || piecesOf(state.order))
    if (!typed) return true
    confirmModal(salesT("sales-extra.do-estimate.leave-this-estimate","Leave this estimate?"), salesT("sales-extra.do-estimate.nothing-has-been-saved-yet-leaving-now-throws-away-what-you-picked","Nothing has been saved yet. Leaving now throws away what you picked."), () => { state.step = 0; go(to) }, salesT("sales-extra.do-estimate.leave","Leave"))
    return false
  })
  const pb = await api.get('/api/pricebook').catch(() => null)
  state.services = (pb?.services || []).map((s) => ({ name: s.name, axis: s.axis }))
  if (!state.services.length) state.services = [{ name: 'Screen Print', axis: 'colors' }]
  const params = new URLSearchParams(location.hash.split('?')[1] || '')
  const preset = +params.get('contact')
  if (preset) {
    const { contacts } = await api.get('/api/contacts')
    const c = contacts.find((x) => x.id === preset)
    if (c) { state.contact = c; state.step = 2 }
  }
  draw()
}

const piecesOf = (o) => Math.max(Object.values(o.sizes).reduce((a, n) => a + (Number(n) || 0), 0), Number(o.total_pieces) || 0)
const sizesUnknown = (o) => !Object.values(o.sizes).some((n) => Number(n) > 0) && Number(o.total_pieces) > 0
const flatQuantity = (it) => {
  if (!it.sizes) return it
  const { sizes, ...rest } = it
  const qty = Object.values(sizes).reduce((a, n) => a + (Number(n) || 0), 0)
  return { ...rest, qty, detail: [rest.detail, salesT("sales-extra.do-estimate.sizes-to-come","Sizes to come")].filter(Boolean).join(' · ') }
}
const axisOf = (name) => state.services.find((s) => s.name === name)?.axis || 'colors'

function stepper() {
  const steps = [salesT("sales-extra.do-estimate.who-is-it-for","Who is it for?"), salesT("sales-extra.do-estimate.what-do-they-want","What do they want?"), salesT("sales-extra.do-estimate.send-it","Send it")]
  return `<ol class="guide-steps" aria-label="${salesH("sales-extra.do-estimate.steps","Steps")}">${steps.map((s, i) => {
    const n = i + 1, cls = n < state.step ? 'done' : n === state.step ? 'on' : ''
    return `<li class="${cls}"${n === state.step ? ' aria-current="step"' : ''}><span class="gs-n">${n < state.step ? '✓' : n}</span>${s}</li>`
  }).join('')}</ol>`
}

function draw() {
  // The editor escape hatch belongs to the questions, not to the estimate that already exists.
  setPage(salesT("sales-extra.do-estimate.make-an-estimate","Make an estimate"), state.step === 3 ? '' : `<a class="btn ghost" href="#/estimates/new">${salesH("sales-extra.do-estimate.use-the-full-editor","Use the full editor")}</a>`, `<a href="#/">${salesH("sales-extra.do-estimate.home","Home")}</a> /`)
  $('#view').innerHTML = `<div class="guide">${stepper()}<div id="g-body"></div></div>`
  if (state.step === 1) return drawWho()
  if (state.step === 2) return drawWhat()
  return drawSend()
}

/* ---------- 1. who ---------- */
function drawWho() {
  $('#g-body').innerHTML = `<section class="guide-card">
    <h2 class="guide-q">${salesH("sales-extra.do-estimate.who-is-this-estimate-for","Who is this estimate for?")}</h2>
    <p class="guide-hint">${salesH("sales-extra.do-estimate.start-typing-their-name-new-customer-add-them-right-here","Start typing their name. New customer? Add them right here.")}</p>
    <div id="g-picker"></div>
  </section>`
  customerPicker($('#g-picker'), (c) => { state.contact = c; state.step = 2; draw() })
}

/* ---------- 2. what ---------- */
function drawWhat() {
  const U=unitsFor({locale:shopLocale()})
  const o = state.order
  const c = state.contact
  const deco = o.decoration
  const axis = axisOf(deco)
  const colorAxis = axis === 'colors'
  $('#g-body').innerHTML = `<div class="guide-split">
    <section class="guide-card">
      <div class="guide-who">${salesH("sales-extra.do-estimate.for","For")} <strong>${esc(c.name)}</strong>${c.company ? ` · ${esc(c.company)}` : ''} <button type="button" class="linkbtn" id="g-change">${salesH("sales-extra.do-estimate.change","Change")}</button></div>

      <details class="guide-paste" id="g-paste">
        <summary>${salesH("sales-extra.do-estimate.got-an-email-or-text-from-them-paste-it-and-we-ll-fill-this-in","Got an email or text from them? Paste it and we’ll fill this in.")}</summary>
        <label class="sr-only" for="g-paste-text">${salesH("sales-extra.do-estimate.their-message","Their message")}</label>
        <textarea class="input" id="g-paste-text" rows="5" placeholder="${salesH("sales-extra.do-estimate.e-g-need-48-navy-gildan-18500-hoodies-6-s-14-m-16-l-8-xl-4-2xl-2-color-front-and-1-color-back","e.g. Need 48 navy Gildan 18500 hoodies, 6 S 14 M 16 L 8 XL 4 2XL, 2 color front and 1 color back")}"></textarea>
        <button type="button" class="btn secondary" id="g-paste-go">${salesH("sales-extra.do-estimate.fill-it-in-for-me","Fill it in for me")}</button>
      </details>

      <h2 class="guide-q">${salesH("sales-extra.do-estimate.what-are-they-getting","What are they getting?")}</h2>
      <div class="grid2">
        <div class="field"><label for="g-garment">${salesH("sales-extra.do-estimate.item","Item")}</label><input class="input" id="g-garment" value="${esc(o.garment)}" placeholder="${salesH("sales-extra.do-estimate.gildan-5000-t-shirt","Gildan 5000 T-shirt")}" autocomplete="off"></div>
        <div class="field"><label for="g-color">${salesH("sales-extra.do-estimate.color","Color")}</label><input class="input" id="g-color" value="${esc(o.garment_color)}" placeholder="${salesH("sales-extra.do-estimate.black","Black")}" autocomplete="off"></div>
      </div>

      <h2 class="guide-q">${salesH("sales-extra.do-estimate.how-many-of-each-size","How many of each size?")}</h2>
      <div class="size-grid" id="g-sizes">${[...SIZE_ROW, ...(state.moreSizes ? MORE_SIZES : [])].map((s) => `<label class="size-box"><span>${s}</span>
        <input class="input" type="number" min="0" inputmode="numeric" data-size="${s}" value="${o.sizes[s] || ''}" placeholder="0" aria-label="${salesH("sales-extra.do-estimate.size-quantity","{size} quantity",{size:s})}"><i class="sz-stock" data-st="${s}"></i></label>`).join('')}</div>
      <div class="stock-line" id="g-stock" data-stockline hidden></div>
      <div class="guide-row">
        ${state.moreSizes ? '' : `<button type="button" class="linkbtn" id="g-more-sizes">${salesH("sales-extra.do-estimate.more-sizes-4xl-youth","＋ More sizes (4XL, youth…)")}</button>`}
        <span class="spacer"></span>
        <label class="guide-total" for="g-total">${salesH("sales-extra.do-estimate.don-t-know-sizes-yet-total-pieces","Don’t know sizes yet? Total pieces")} <input class="input" id="g-total" type="number" min="0" inputmode="numeric" value="${o.total_pieces || ''}" placeholder="0"></label>
      </div>

      <h2 class="guide-q">${salesH("sales-extra.do-estimate.how-is-it-decorated","How is it decorated?")}</h2>
      <div class="choice-row" id="g-deco" role="radiogroup" aria-label="${salesH("sales-extra.do-estimate.decoration","Decoration")}">${state.services.map((s) => `<button type="button" class="choice${s.name === deco ? ' on' : ''}" role="radio" aria-checked="${s.name === deco}" data-deco="${esc(s.name)}">${esc(methodText(s.name))}</button>`).join('')}</div>

      <h2 class="guide-q">${salesH("sales-extra.do-estimate.where-does-it-go","Where does it go?")}</h2>
      <div class="spots" id="g-spots">${o.locations.map((l, i) => `<div class="spot">
        <label class="sr-only" for="g-spot-${i}">${salesH("sales-extra.do-estimate.print-location-number","Print location {number}",{number:i+1})}</label>
        <select class="input" id="g-spot-${i}" data-spot="${i}">${SPOTS.map((s) => `<option value="${esc(s)}"${s === l.name ? ' selected' : ''}>${esc(spotText(s))}</option>`).join('')}</select>
        ${colorAxis ? `<label class="spot-colors">${salesH("sales-extra.do-estimate.ink-colors","Ink colors")}
          <select class="input" data-colors="${i}" aria-label="${salesH("sales-extra.do-estimate.ink-colors-for-location-number","Ink colors for location {number}",{number:i+1})}">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option${n === l.colors ? ' selected' : ''}>${n}</option>`).join('')}</select></label>` : ''}
        ${o.locations.length > 1 ? `<button type="button" class="del" data-rm-spot="${i}" aria-label="${salesH("sales-extra.do-estimate.remove-location-number","Remove location {number}",{number:i+1})}">&times;</button>` : ''}
      </div>`).join('')}</div>
      <button type="button" class="btn ghost sm" id="g-add-spot">${salesH("sales-extra.do-estimate.add-another-spot","＋ Add another spot")}</button>
      ${axis === 'stitches' ? `<div class="field narrow guide-extra"><label for="g-stitches">${salesH("sales-extra.do-estimate.stitch-count","Stitch count")} <span class="dim" style="font-weight:400">${salesH("sales-extra.do-estimate.optional","optional")}</span></label>
        <input class="input" id="g-stitches" type="number" min="0" step="500" inputmode="numeric" placeholder="8000" value="${o.stitches || ''}">
        <p class="guide-hint">${salesH("sales-extra.do-estimate.embroidery-is-priced-by-stitches-a-left-chest-logo-is-usually-5-000-8-000-a-full-back-can-be-20-000","Embroidery is priced by stitches. A left-chest logo is usually 5,000–8,000; a full back can be 20,000 or more. Leave it blank to price a typical logo.")}</p></div>` : ''}
      ${axis === 'area' ? `<div class="field narrow guide-extra"><label for="g-area">${esc(U.label("units.print-area","Print area ({unit})","area"))} <span class="dim" style="font-weight:400">${salesH("sales-extra.do-estimate.optional","optional")}</span></label>
        <input class="input" id="g-area" type="number" min="0" step="${U.metric?"any":"1"}" inputmode="decimal" placeholder="${U.input(50,"area")}" value="${U.input(o.print_area,"area")}">
        <p class="guide-hint">${salesH("units.area-example","Width × height of the print. A {small} chest print is {smallArea}; a {large} front print is {largeArea}. Leave blank for a typical print.",{small:U.size(4,4),smallArea:U.show(16,"area"),large:U.size(12,14),largeArea:U.show(168,"area")})}</p></div>` : ''}
      ${colorAxis ? `<label class="guide-check"><input type="checkbox" id="g-dark"${o.dark_garment ? ' checked' : ''}> ${salesH("sales-extra.do-estimate.dark-shirt-adds-a-white-underbase","Dark shirt (adds a white underbase)")}</label>` : ''}
    </section>

    <div class="price-dock" id="g-dock" hidden><span class="price-dock-v" id="g-dock-v"></span><button type="button" class="btn primary" id="g-dock-go">${salesH("sales-extra.do-estimate.create","Create →")}</button></div>
    <aside class="guide-card price-card" aria-live="polite">
      <h2 class="guide-q">${salesH("sales-extra.do-estimate.price","Price")}</h2>
      <div id="g-price"></div>
      <button type="button" class="btn primary big" id="g-create" disabled>${salesH("sales-extra.do-estimate.create-estimate","Create estimate →")}</button>
      <p class="guide-hint center">${salesH("sales-extra.do-estimate.you-can-change-anything-after","You can change anything after.")}</p>
    </aside>
  </div>`

  $('#g-change').onclick = () => { state.step = 1; draw() }
  // Live distributor stock under the size boxes (shared/stock.js). Advisory: it is asked for after
  // typing settles, an answer for text that has since changed is dropped, and nothing waits on it.
  const showStock = () => { const grid = $('#g-sizes'); if (grid) paintStock(grid, knownStock(o.garment, o.garment_color), o.sizes) }
  const askStock = (opts = {}) => {
    const garment = o.garment, color = o.garment_color
    fetchStock(garment, { color, ...opts }).then(() => { if (o.garment === garment && o.garment_color === color) showStock() })
  }
  let stockTimer = 0
  const askStockSoon = () => { clearTimeout(stockTimer); stockTimer = setTimeout(askStock, 700) }
  // On #g-stock, which this render just made — never on a container that outlives the redraw.
  on($('#g-stock'), '[data-stock-refresh]', (e) => { e.preventDefault(); askStock({ refresh: true }) })
  showStock(); if (o.garment) askStock()
  $('#g-garment').oninput = (e) => { o.garment = e.target.value; reprice(); askStockSoon() }
  $('#g-color').oninput = (e) => { o.garment_color = e.target.value; reprice(); askStockSoon() }
  // Blank = not sent, so the price book's own default applies.
  const optional = (id, key) => { const box = $(id); if (box) box.oninput = () => { const n = Math.floor(+box.value || 0); if (n > 0) o[key] = n; else delete o[key]; reprice() } }
  optional('#g-stitches', 'stitches');
  const areaBox=$('#g-area'); if(areaBox)areaBox.oninput=()=>{const v=Number(U.read(areaBox.value,'area',o.print_area));const n=U.metric?v:Math.floor(v);if(n>0&&Number.isFinite(n))o.print_area=n;else delete o.print_area;reprice()}
  on($('#g-sizes'), '[data-size]', (_e, t) => { const n = Math.max(0, Math.floor(+t.value || 0)); if (n) o.sizes[t.dataset.size] = n; else delete o.sizes[t.dataset.size]; reprice(); showStock() }, 'input')
  $('#g-total').oninput = (e) => { o.total_pieces = Math.max(0, Math.floor(+e.target.value || 0)); reprice() }
  $('#g-more-sizes')?.addEventListener('click', () => { state.moreSizes = true; drawWhat() })
  // Bound to elements this render just made: #g-body outlives every redraw, and a listener on it
  // would fire once more for each one.
  on($('#g-deco'), '[data-deco]', (_e, t) => { o.decoration = t.dataset.deco; drawWhat() })
  on($('#g-spots'), '[data-spot]', (_e, t) => { o.locations[+t.dataset.spot].name = t.value; reprice() }, 'change')
  on($('#g-spots'), '[data-colors]', (_e, t) => { o.locations[+t.dataset.colors].colors = +t.value; reprice() }, 'change')
  on($('#g-spots'), '[data-rm-spot]', (_e, t) => { o.locations.splice(+t.dataset.rmSpot, 1); drawWhat() })
  $('#g-add-spot').onclick = () => {
    const used = new Set(o.locations.map((l) => l.name))
    o.locations.push({ name: SPOTS.find((s) => !used.has(s)) || 'Back', colors: 1 })
    drawWhat()
  }
  $('#g-dark')?.addEventListener('change', (e) => { o.dark_garment = e.target.checked; reprice() })
  $('#g-paste-go').onclick = () => fillFromText($('#g-paste-text').value)
  $('#g-create').onclick = create
  $('#g-dock-go').onclick = create
  reprice(true)
}

/** Read a pasted message with the same parser Autopilot and the assistant use, then show it. */
async function fillFromText(text) {
  if (String(text || '').trim().length < 8) return toast(salesT("sales-extra.do-estimate.paste-their-message-first","Paste their message first"), true)
  const btn = $('#g-paste-go'); btn.disabled = true; btn.textContent = salesT("sales-extra.do-estimate.reading","Reading…")
  try {
    const r = await api.post('/api/ai/intake', { text })
    const o = state.order
    if (r.garment) o.garment = r.garment
    if (r.garment_color || r.color) o.garment_color = r.garment_color || r.color
    const sizes = {}
    for (const [k, v] of Object.entries(r.sizes || {})) if (Number(v) > 0) sizes[k] = Math.floor(Number(v))
    o.sizes = sizes
    if (Object.keys(sizes).some((k) => MORE_SIZES.includes(k))) state.moreSizes = true
    o.total_pieces = Number(r.total_pieces) > 0 ? Math.floor(Number(r.total_pieces)) : 0
    if (r.decoration && state.services.some((s) => s.name === r.decoration)) o.decoration = r.decoration
    if (Array.isArray(r.locations) && r.locations.length) o.locations = r.locations.slice(0, 8).map((l) => ({ name: SPOTS.includes(l.name) ? l.name : 'Front', colors: Math.max(1, Math.min(8, Number(l.colors) || 1)) }))
    o.dark_garment = !!r.dark_garment
    toast(salesT("sales-extra.do-estimate.filled-in-from-their-message-check-it-over","Filled in from their message. Check it over."))
    drawWhat()
  } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = salesT("sales-extra.do-estimate.fill-it-in-for-me","Fill it in for me") }
}

function reprice(now = false) {
  clearTimeout(priceTimer)
  const box = $('#g-price'), createBtn = $('#g-create')
  if (!box) return
  if (!piecesOf(state.order)) {
    state.priced = null
    box.innerHTML = `<p class="price-empty">${salesH("sales-extra.do-estimate.enter-how-many-they-want-and-the-price-shows-up-here","Enter how many they want and the price shows up here.")}</p>`
    createBtn.disabled = true
    return
  }
  box.classList.add('busy')
  priceTimer = setTimeout(async () => {
    const seq = ++priceSeq
    try {
      const r = await api.post('/api/quick-price', { order: state.order, contact_id: state.contact?.id })
      if (seq !== priceSeq || !$('#g-price')) return
      state.priced = r.priced
      paintPrice()
    } catch (err) {
      if (seq !== priceSeq || !$('#g-price')) return
      state.priced = null
      $('#g-price').classList.remove('busy')
      $('#g-price').innerHTML = `<p class="price-empty bad">${salesH("sales-extra.do-estimate.could-not-price-this-error","Could not price this: {error}",{error:err.message})}</p>`
      $('#g-create').disabled = true
    }
  }, now ? 0 : 350)
}

function paintPrice() {
  const p = state.priced, box = $('#g-price')
  box.classList.remove('busy')
  if (!p) { box.innerHTML = `<p class="price-empty">${salesH("sales-extra.do-estimate.enter-how-many-they-want-and-the-price-shows-up-here","Enter how many they want and the price shows up here.")}</p>`; $('#g-create').disabled = true; return }
  box.innerHTML = `<div class="price-big">${money(p.totals.total)}</div>
    <div class="price-sub">${salesH("sales-extra.do-estimate.count-pcs-price-each","{count} pcs · {price} each",{count:p.pieces,price:money(p.per_piece)})}${p.totals.tax ? ' · '+salesH("sales-extra.do-estimate.incl-tax-tax","incl. {tax} tax",{tax:money(p.totals.tax)}) : ''}</div>
    <ul class="price-lines">${p.items.map((i) => {
      const qty = i.qty || Object.values(i.sizes || {}).reduce((a, n) => a + (Number(n) || 0), 0)
      return `<li><span>${esc(plainPrintSpec(i.description))}${i.sizes && sizesUnknown(state.order) ? ` <span class="dim">${salesH("sales-extra.do-estimate.sizes-to-come-alt","· sizes to come")}</span>` : ''}</span><span>${qty} × ${money(i.unit_price)}</span></li>`
    }).join('')}</ul>
    ${p.blank?.source === 'default' && !coreOnlyUI() ? `<p class="guide-hint">${salesH("sales-extra.do-estimate.blank-cost-is-your-shop-default-connect-a-supplier-in-setup-for-live-prices","Blank cost is your shop default. Connect a supplier in Setup for live prices.")}</p>` : ''}`
  $('#g-create').disabled = false
  // On a phone the price card is below the whole form; the dock keeps the total in sight.
  $('#g-dock').hidden = false
  $('#g-dock-v').textContent = salesT("sales-extra.do-estimate.total-count-pcs","{total} · {count} pcs",{total:money(p.totals.total),count:p.pieces})
}

async function create() {
  if (!state.priced) return
  const btn = $('#g-create'); btn.disabled = true; btn.textContent = salesT("sales-extra.do-estimate.creating","Creating…")
  const o = state.order
  // The engine names the garment; the colour the shop typed belongs on the customer's line too, as
  // its own dash segment: that is where the purchase order looks for the color to buy.
  let items = state.priced.items.map((it, i) => (i === 0 && o.garment_color && !String(it.description).toLowerCase().includes(o.garment_color.toLowerCase())
    ? { ...it, description: it.description.replace(/ — /, () => ` — ${o.garment_color} — `) } : it))
  // "Don't know sizes yet": the pricing engine needs a grid to price, so it parks every piece in M,
  // and that reached the customer's estimate, the invoice and the job ticket as "48 M". Nobody
  // ordered 48 mediums. Send the line as a plain quantity and say the sizes are still to come.
  if (sizesUnknown(o)) items = items.map(flatQuantity)
  // The exact distributor SKU per size, when stock resolved for this item and colour — the purchase
  // order built from the job reads them. Only on the garment line, and only for a real size grid.
  else { const main = items.find((it) => it.sizes); const known = knownStock(o.garment, o.garment_color); if (main && known?.state === 'ok') stampSkus(main, known) }
  try {
    const est = await api.post('/api/estimates', { contact_id: state.contact.id, items })
    state.created = est
    state.step = 3
    draw()
  } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = salesT("sales-extra.do-estimate.create-estimate","Create estimate →") }
}

/* ---------- 3. send ---------- */
function drawSend() {
  const e = state.created
  let c = state.contact
  const first = esc(String(c.name || '').split(' ')[0] || 'them')
  $('#g-body').innerHTML = `<section class="guide-card guide-done">
    <div class="done-badge" aria-hidden="true">✓</div>
    <h2 class="guide-q">${salesH("sales-extra.do-estimate.number-is-ready-amount","{number} is ready · {amount}",{number:e.estimate_number,amount:money(e.total)})}</h2>
    ${c.email
      ? `<p class="guide-hint" id="g-send-hint">${salesH("sales-extra.do-estimate.send-it-to-email-the-customer-receives-a-link-to-view-and-approve-it","Send it to {email}. The customer receives a link to view and approve it.",{email:c.email})}</p>`
      : `<p class="guide-hint" id="g-send-hint">${salesH("sales-extra.do-estimate.name-has-no-email-on-file-add-an-address-to-send-the-estimate","{name} has no email on file. Add an address to send the estimate.",{name:c.name})}</p>
         <div class="field narrow"><label for="g-email">${salesH("sales-extra.do-estimate.their-email","Their email")}</label><input class="input" id="g-email" type="email" autocomplete="off" placeholder="name@example.com"></div>`}
    <div class="guide-actions" id="g-send-row">
      <button type="button" class="btn primary big" id="g-send">${salesH("sales-extra.do-estimate.send-it-to-name","Send it to {name} →",{name:String(c.name||"").split(" ")[0]||salesT("sales-extra.do-estimate.them","them")})}</button>
      <a class="btn ghost big" href="#/estimates/${e.id}">${salesH("sales-extra.do-estimate.look-it-over-first","Look it over first")}</a>
    </div>
    <div id="g-sent"></div>
  </section>`
  // Say what the button will do BEFORE it is pressed. With no shop email connected nothing can go
  // out, and the click used to answer "Marked as sent… nothing went out" only afterwards.
  api.get('/api/notify/status').then((n) => {
    const btn = $('#g-send')
    if (!btn || btn.disabled || n?.shop_email) return
    emailOff = true
    btn.textContent = salesT("sales-extra.do-estimate.mark-sent-copy-link","Mark sent & copy link →")
    const hint = $('#g-send-hint')
    if (hint) hint.innerHTML = `${salesH("sales-extra.do-estimate.your-shop-email-is-not-connected-yet-copy-the-link-and-send-it-yourself","Your shop email is not connected yet. Copy the link and send it yourself.")} <a href="#/setup">${salesH("sales-extra.do-estimate.connect-email","Connect email")}</a>`
    $('#g-email')?.closest('.field')?.remove()
  }).catch(() => {})
  let emailOff = false
  $('#g-send').onclick = async () => {
    const btn = $('#g-send'), label = btn.textContent
    const emailBox = $('#g-email')
    if (emailBox && !emailBox.value.trim()) { toast(salesT("sales-extra.do-estimate.type-their-email-first","Type their email first"), true); emailBox.focus(); return }
    btn.disabled = true; btn.textContent = salesT("sales-extra.do-estimate.sending","Sending…")
    try {
      if (emailBox) state.contact = c = await api.put(`/api/contacts/${c.id}`, { email: emailBox.value.trim() })
      const fresh = await api.get(`/api/estimates/${e.id}`)
      const r = await api.post(`/api/estimates/${e.id}/send`, { recipient_revision: fresh.recipient_revision })
      const emailed = r.email_live && r.emailed_to
      // The server answers with a path; a link someone pastes into a text has to be whole.
      const link = r.share_url ? new URL(r.share_url, location.origin).href : ''
      $('#g-send-hint')?.remove()
      $('#g-send-row').innerHTML = `<a class="btn ghost" href="#/estimates/${e.id}">${salesH("sales-extra.do-estimate.open-number","Open {number}",{number:e.estimate_number})}</a>`
      emailBox?.closest('.field')?.remove()
      const canManage = window.__me?.can_manage !== false
      $('#g-sent').innerHTML = `<div class="sent-box">
        <p><strong>${emailed ? `${salesH("sales-extra.do-estimate.emailed-to-email","Emailed to {email}.",{email:r.emailed_to})}` : salesT("sales-extra.do-estimate.marked-as-sent","Marked as sent.")}</strong> ${emailed ? '' : `${salesH("sales-extra.do-estimate.your-shop-email-is-not-connected-so-nothing-was-sent-copy-the-link-and-send-it-yourself","Your shop email is not connected, so nothing was sent. Copy the link and send it yourself.")} <a href="#/setup">${salesH("sales-extra.do-estimate.connect-email","Connect email")}</a>`}</p>
        ${emailed ? '' : `<div class="copy-row"><input class="input" readonly value="${esc(link)}" aria-label="${salesH("sales-extra.do-estimate.customer-link","Customer link")}"><button type="button" class="btn secondary" id="g-copy">${salesH("sales-extra.do-estimate.copy-link","Copy link")}</button></div>`}
        ${canManage && !coreOnlyUI() ? `<p class="guide-hint">${salesH("sales-extra.do-estimate.want-us-to-nudge-them-if-they-go-quiet","Want us to nudge them if they go quiet?")} <a href="#/auto-follow-ups">${salesH("sales-extra.do-estimate.turn-on-automatic-follow-ups","Turn on automatic follow-ups →")}</a></p>` : ''}
        <div class="guide-actions"><a class="btn primary" href="#/do/estimate">${salesH("sales-extra.do-estimate.make-another-estimate","Make another estimate")}</a><a class="btn ghost" href="#/">${salesH("sales-extra.do-estimate.back-to-home","Back to Home")}</a></div>
      </div>`
      $('#g-copy')?.addEventListener('click', () => copyText(link, salesT("sales-extra.do-estimate.link-copied","Link copied")))
      if (emailOff && link) copyText(link, salesT("sales-extra.do-estimate.marked-sent-link-copied","Marked sent. Link copied"))
    } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = label }
  }
}

// Exposed for the headless view test.
export const _test = { piecesOf, sizesUnknown, flatQuantity, get state() { return state } }
