import { t as px, th as pxh } from '../i18n.js'
import { unitsFor } from '../shared/units.js'
import { api, $, $$, esc, money, setPage, toast, on, shopLocale, routeToken, routeIsCurrent } from '../core.js'
import { nest, priceSheet, round2 } from '../shared/gangnest.js'
import { addPngDpi, canvasToPngBlob, loadImage, SHEET_SIZES } from '../shared/dtftrim.js'

/**
 * Gang Sheet Builder — the shop's own version of the builder its customers get on the website.
 *
 * Drop in as many designs as you like, set the printed size and quantity of each, and they nest onto
 * the roll live. The same nest() engine drives the customer embed, so what a shop sees here and what
 * it quotes a customer can never disagree. The export is a real print-ready PNG at 300 DPI with pHYs
 * metadata, so it drops straight into a RIP at exact physical size.
 *
 * Everything happens in the browser — the art never leaves the machine.
 */

const U=()=>unitsFor({locale:shopLocale()})
const PPI = 20            // preview pixels per inch
const EXPORT_DPI = 300
/**
 * Browsers cap a canvas dimension at 16384px — a 22"×120" sheet at 300 DPI is 36,000px tall and
 * would come back silently blank rather than throwing. So the exporter drops DPI to whatever fits,
 * never below 150 (the floor for a usable transfer), and says which DPI it actually used.
 */
const MAX_CANVAS_PX = 16384
const MIN_EXPORT_DPI = 150
const dpiForLength = (inches) => Math.min(EXPORT_DPI, Math.floor(MAX_CANVAS_PX / Math.max(1, inches)))

let designs = []          // { id, name, img, wIn, hIn, qty }
let cfg = { sheetWidth: 22, pricePerInch: 0.95, minCharge: 10 }
let seq = 0,revision=0,exporting=false

export async function gangSheetView() {
  designs = []; seq = 0;revision++;exporting=false;const token=routeToken()
  setPage(px("prod-extra.gangsheet.gang-sheet-builder","Gang Sheet Builder"), ("<button class=\"btn ghost\" id=\"gs-clear\">" + pxh("prod-extra.gangsheet.clear-sheet","Clear sheet") + "</button>"))
  const s = (await api.get('/api/settings').catch(() => ({ settings: {} }))).settings || {}
  if(!routeIsCurrent(token))return
  cfg = {
    sheetWidth: Number(s.dtf_sheet_width) || 22,
    pricePerInch: Number(s.dtf_price_per_inch) || 0.95,
    minCharge: Number(s.dtf_min_charge) || 10,
  }

  $('#view').innerHTML = `<div class="gsb">
    <div class="gsb-side">
      <div class="card gsb-designs">
        <div class="card-h"><h3>${pxh("prod-extra.gangsheet.designs","Designs")}</h3><div class="spacer"></div>
          <span class="dim" style="font-size:11px">${pxh("units.roll-width","{width} roll",{width:U().show(cfg.sheetWidth)})}</span></div>
        <div class="card-b">
          <label class="csv-drop" id="gsb-drop">
            <input type="file" id="gsb-file" accept="image/png,image/webp" multiple class="sr-only">
            <div id="gsb-drop-txt">${pxh("prod-extra.gangsheet.add-pngs-drop-them-here-or-click","Add PNGs — drop them here or click")}</div>
          </label>
          <div id="gsb-list" class="gsb-list"></div>
        </div>
      </div>

      <div class="card gsb-settings" style="margin-top:14px">
        <div class="card-h"><h3>${pxh("prod-extra.gangsheet.sheet","Sheet")}</h3></div>
        <div class="card-b">
          <div class="field"><label for="gsb-size">${pxh("prod-extra.gangsheet.sheet-length","Sheet length")}</label>
            <select class="input" id="gsb-size">
              <option value="auto">${pxh("prod-extra.gangsheet.auto-only-what-s-used","Auto — only what's used")}</option>
              ${SHEET_SIZES.map((z) => `<option value="${z.h}">${esc(U().size(cfg.sheetWidth,z.h))}</option>`).join('')}
            </select></div>
          <div class="field" style="margin-top:10px"><label for="gsb-gap">${esc(U().label("units.gap-between","Gap between pieces ({unit})"))}</label>
            <input class="input" id="gsb-gap" type="number" step="${U().input(0.05)}" min="0" value="${U().input(0.25)}"></div>
          <div id="gsb-warn" class="dtf-q-row warn" style="margin-top:10px;font-size:12.5px" hidden></div>
        </div>
      </div>
    </div>

    <div class="card gsb-stage-card">
      <div class="card-h"><h3 id="gsb-lbl">${pxh("prod-extra.gangsheet.sheet-preview","Sheet preview")}</h3><div class="spacer"></div>
        <span id="gsb-price" class="dim" style="font-size:12.5px"></span></div>
      <div class="card-b gsb-stage"><canvas id="gsb-canvas" role="img" aria-labelledby="gsb-lbl"></canvas>
        <div id="gsb-empty" class="dim" style="text-align:center;padding:40px 12px;font-size:13px">${pxh("prod-extra.gangsheet.add-a-design-to-start-building-the-sheet","Add a design to start building the sheet.")}</div>
      </div>
      <div class="card-b gsb-output">
        <div id="gsb-facts" class="gs-facts" aria-live="polite"></div>
        <div class="gsb-export-actions">
          <button class="btn primary" id="gsb-export" type="button" disabled>${pxh("prod-extra.gangsheet.export-print-ready-png","Export print-ready PNG")}</button>
          <a class="btn ghost" id="gsb-dl" hidden download>${pxh("prod-extra.gangsheet.download","Download")}</a>
        </div>
        <p class="dim">${pxh("prod-extra.gangsheet.dpi-export","Exports at {dpi} DPI with real size metadata (very long sheets drop DPI to fit, and say so). Art never leaves your browser.",{dpi:EXPORT_DPI})}</p>
      </div>
    </div>
  </div>`

  const drop = $('#gsb-drop'), fileIn = $('#gsb-file')
  drop.ondragover = (e) => { e.preventDefault(); drop.style.borderColor = 'var(--accent)' }
  drop.ondragleave = () => { drop.style.borderColor = '' }
  drop.ondrop = (e) => { e.preventDefault(); drop.style.borderColor = ''; addFiles(e.dataTransfer.files) }
  fileIn.onchange = () => { const picked = [...fileIn.files]; fileIn.value = ''; addFiles(picked) }
  const dirtyDraw=()=>{invalidateExport();draw()}
  $('#gsb-size').onchange = dirtyDraw
  $('#gsb-gap').oninput = dirtyDraw
  $('#gs-clear').onclick = () => { designs = []; renderList(); dirtyDraw() }
  $('#gsb-export').onclick = exportSheet

  // One delegated binding for every row control, so adding designs never stacks handlers.
  on($('#gsb-list'), '[data-del]', (_e, t) => { designs = designs.filter((d) => d.id !== +t.dataset.del); renderList(); dirtyDraw() })
  on($('#gsb-list'), '[data-dup]', (_e, t) => {
    const d = designs.find((x) => x.id === +t.dataset.dup)
    if (d) { designs.push({ ...d, id: ++seq }); renderList(); dirtyDraw() }
  })
  $('#gsb-list').addEventListener('input', (e) => {
    const t = e.target
    const d = designs.find((x) => x.id === +t.dataset.id)
    if (!d) return
    if (t.dataset.f === 'w') { d.wIn = Math.max(0.25, Number(U().read(t.value,"length",d.wIn)) || 0); d.hIn = round2(d.wIn * (d.img.height / d.img.width));const h=$('[data-height="'+d.id+'"]');if(h)h.textContent=px('units.height-display','Height: {height}',{height:U().show(d.hIn)}) }
    if (t.dataset.f === 'qty') d.qty = Math.max(1, Math.floor(Number(t.value) || 1))
    dirtyDraw()
  })

  renderList(); draw()
}

function invalidateExport(){revision++;const dl=$('#gsb-dl');if(dl?.href.startsWith('blob:'))URL.revokeObjectURL(dl.href);if(dl){dl.hidden=true;dl.removeAttribute('href')}}

async function addFiles(files) {
  const host=$('#gsb-list');const list = [...(files || [])].slice(0, 40)
  for (const f of list) {
    // Judge by extension OR MIME: a file dragged from some apps (and some upload paths) arrives with
    // an empty `type`, and rejecting on that alone silently drops perfectly good art.
    const looksRight = /\.(png|webp)$/i.test(f.name || '') || /^image\/(png|webp)$/.test(f.type || '')
    if (!looksRight) { toast(px("prod-extra.gangsheet.bad-file","{file} isn’t a PNG",{file:f.name}), true); continue }
    try {
      const img = await loadImage(URL.createObjectURL(f));if(!host?.isConnected)return
      // Default to a sensible print width that still fits the roll.
      const wIn = Math.min(cfg.sheetWidth, 10)
      designs.push({ id: ++seq, name: f.name, img, wIn, hIn: round2(wIn * (img.height / img.width)), qty: 1 })
    } catch { toast(px("prod-extra.gangsheet.read-failed","Could not read {file}",{file:f.name}), true) }
  }
  invalidateExport();renderList(); draw()
}

function renderList() {
  $('#gsb-drop-txt').textContent = designs.length ? px("prod-extra.gangsheet.more-designs","Add more — designs on the sheet: {count}",{count:designs.length}) : px("prod-extra.gangsheet.add-pngs-drop-them-here-or-click","Add PNGs — drop them here or click")
  $('#gsb-list').innerHTML = designs.map((d) => `<div class="gsb-item">
    <img src="${d.img.src}" alt="">
    <div class="gsb-item-b">
      <div class="gsb-item-n" title="${esc(d.name)}">${esc(d.name)}</div>
      <div class="gsb-item-f">
        <label>${esc(U().label("units.width","Width ({unit})"))}<input class="input" type="number" step="${U().input(0.25)}" min="${U().input(0.25)}" value="${U().input(d.wIn)}" data-id="${d.id}" data-f="w"></label>
        <label>${pxh("prod-extra.gangsheet.copies","Copies")}<input class="input" type="number" step="1" min="1" value="${d.qty}" data-id="${d.id}" data-f="qty" ></label>
        <span class="dim" data-height="${d.id}">${pxh("units.height-display","Height: {height}",{height:U().show(d.hIn)})}</span>
      </div>
    </div>
    <div class="gsb-item-a">
      <button class="btn ghost sm" data-dup="${d.id}" title="${pxh("prod-extra.gangsheet.add-a-separate-copy-of-this-design-as-its-own-row","Add a separate copy of this design as its own row")}" aria-label="${pxh("prod-extra.gangsheet.add-a-separate-copy-of-this-design-as-its-own-row","Add a separate copy of this design as its own row")}: ${esc(d.name)}">＋</button>
      <button class="btn ghost sm" data-del="${d.id}" title="${pxh("prod-extra.gangsheet.remove","Remove")}" aria-label="${pxh("prod-extra.gangsheet.remove","Remove")}: ${esc(d.name)}" style="color:var(--red)">×</button>
    </div>
  </div>`).join('')
}

/** Nest with the current settings. Shared with the customer embed, so quotes always agree. */
function computed() {
  const gap = Math.max(0, Number(U().read($('#gsb-gap')?.value)) || 0)
  const items = designs.map((d, i) => ({ w: d.wIn, h: d.hIn, qty: d.qty, i }))
  const n = nest(items, { sheetWidth: cfg.sheetWidth, gap })
  // A fixed sheet length still bills for the whole sheet even if the art doesn't fill it — but it
  // must never bill for LESS than the art actually needs. Picking a 60" sheet for 149" of nested art
  // used to quote the 60" price and then export a cropped sheet with half the pieces missing.
  const pick = $('#gsb-size')?.value
  const chosen = pick && pick !== 'auto' ? Number(pick) : 0
  const overflows = chosen > 0 && n.usedHeight > chosen + 1e-6
  const billed = Math.max(chosen, n.usedHeight)
  return { n, gap, billed, chosen, overflows, price: priceSheet(billed, cfg) }
}

function renderFacts() {
  const { n, billed, chosen, overflows, price } = computed()
  const area = designs.reduce((a, d) => a + d.wIn * d.hIn * d.qty, 0)
  // Efficiency is against the length actually consumed, so it can never read over 100%.
  const eff = billed > 0 ? Math.min(100, Math.round((area / (cfg.sheetWidth * billed)) * 100)) : 0
  $('#gsb-facts').innerHTML = `
    <div><span class="dim">${pxh("prod-extra.gangsheet.pieces","Pieces")}</span><strong>${n.count}</strong></div>
    <div><span class="dim">${pxh("prod-extra.gangsheet.roll-used","Roll used")}</span><strong>${n.count?esc(U().show(Math.ceil(billed))):'—'}</strong></div>
    <div><span class="dim">${pxh("prod-extra.gangsheet.sheet-used","Sheet used")}</span><strong>${n.count?eff+'%':'—'}</strong></div>
    <div><span class="dim">${pxh("prod-extra.gangsheet.cost","Cost")}</span><strong>${n.count?money(price.subtotal):'—'}</strong></div>`
  const warn = $('#gsb-warn')
  if (warn) {
    warn.hidden = !overflows
    if (overflows) warn.textContent = px("units.sheet-overflow","This will not fit a {chosen} sheet - the art needs {billed}. Pick a longer sheet or cut the quantity; nothing is cropped and the price is for the length needed.",{chosen:U().show(chosen),billed:U().show(Math.ceil(billed))})
  }
}

function draw() {
  const { n, billed, price } = computed()
  const c = $('#gsb-canvas'), empty = $('#gsb-empty')
  if (!c) return
  $('#gsb-export').disabled=exporting||!n.count
  empty.hidden = n.count > 0
  c.hidden = n.count === 0
  renderFacts()
  $('#gsb-lbl').textContent = n.count ? px("units.sheet-caption","Pieces: {count} · {length} of roll",{count:n.count,length:U().show(Math.ceil(billed))}) : px("prod-extra.gangsheet.sheet-preview","Sheet preview")
  $('#gsb-price').textContent = n.count ? px("units.price-roll","{price} · {width} roll",{price:money(price.subtotal),width:U().show(cfg.sheetWidth)}) : ''
  if (!n.count) return

  const W = Math.round(cfg.sheetWidth * PPI)
  const H = Math.round(Math.max(4, billed) * PPI)
  c.width = W; c.height = H
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#f2f5f9'; ctx.fillRect(0, 0, W, H)
  // Roll edges + a foot ruler, so the length reads at a glance.
  ctx.strokeStyle = '#c8d0da'; ctx.setLineDash([4, 4]); ctx.strokeRect(0.5, 0.5, W - 1, H - 1); ctx.setLineDash([])
  ctx.fillStyle = '#98a2b3'; ctx.font = '9px sans-serif'
  const rulerStep = U().metric ? Number(U().read(25)) : 12
  for (let ft = 1; ft * rulerStep < billed; ft++) {
    const y = ft * rulerStep * PPI
    ctx.strokeStyle = '#dde3ec'; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke()
    ctx.fillText(U().metric ? U().show(ft*rulerStep) : `${ft} ft`, 3, y - 3)
  }
  for (const p of n.placements) {
    const d = designs[p.i]
    if (d) ctx.drawImage(d.img, p.x * PPI, p.y * PPI, p.w * PPI, p.h * PPI)
  }
}

/** Render the nested sheet at full print resolution and stamp it with real DPI. */
async function exportSheet() {
  const { n, billed } = computed()
  if(exporting)return
  if (!n.count) return toast(px("prod-extra.gangsheet.add-a-design-first","Add a design first"), true)
  const ticket=revision,btn = $('#gsb-export');exporting=true;btn.disabled = true; btn.textContent = px('prod-extra.gangsheet.building','Building…')
  try {
    const dpi = dpiForLength(billed)
    if (dpi < MIN_EXPORT_DPI) {
      const maxIn = Math.floor(MAX_CANVAS_PX / MIN_EXPORT_DPI)
      throw new Error(px("units.sheet-export-limit","A {length} sheet is too long to export in one file. Split it into sheets of {max} or less.",{length:U().show(Math.ceil(billed)),max:U().show(maxIn)}))
    }
    const W = Math.round(cfg.sheetWidth * dpi)
    const H = Math.round(billed * dpi)
    const c = document.createElement('canvas'); c.width = W; c.height = H
    const ctx = c.getContext('2d')
    ctx.clearRect(0, 0, W, H) // transparent background — it's a transfer, not a poster
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'
    for (const p of n.placements) {
      const d = designs[p.i]
      if (d) ctx.drawImage(d.img, p.x * dpi, p.y * dpi, p.w * dpi, p.h * dpi)
    }
    // Verify the canvas actually allocated — an over-large one comes back zero-sized, not thrown.
    if (c.width !== W || c.height !== H) throw new Error(px("prod-extra.gangsheet.sheet-too-large","The browser could not build a sheet that large — split it into two sheets"))
    const blob = await addPngDpi(await canvasToPngBlob(c), dpi)
    if(!btn.isConnected||ticket!==revision)return
    const dl = $('#gsb-dl')
    if (dl.href.startsWith('blob:')) URL.revokeObjectURL(dl.href)
    dl.href = URL.createObjectURL(blob)
    dl.download = `gangsheet-${cfg.sheetWidth}x${Math.ceil(billed)}in-${dpi}dpi.png`
    dl.hidden = false
    toast(dpi < EXPORT_DPI
      ? px("units.sheet-built-reduced","Sheet built - {size} at {dpi} DPI (lowered to fit this length)",{size:U().size(cfg.sheetWidth,Math.ceil(billed)),dpi})
      : px("units.sheet-built","Sheet built - {size} at {dpi} DPI",{size:U().size(cfg.sheetWidth,Math.ceil(billed)),dpi}))
  } catch (e) { if(btn.isConnected&&ticket===revision)toast(e.message, true) }
  finally{if(btn.isConnected){exporting=false;btn.disabled = !computed().n.count; btn.textContent = px("prod-extra.gangsheet.export-print-ready-png","Export print-ready PNG")}}
}
