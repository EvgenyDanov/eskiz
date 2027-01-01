import { t as settingT, th as settingH } from '../i18n.js'
import { t, th, tph } from '../i18n.js'
import { quantityBands } from '../shared/location-pricing.js'
import { parseMatrixPrice } from '../shared/matrix-price-input.js'
import { api, $, $$, esc, money, fmtDate, shopLocale, setPage, empty, toast, go, on, modal, closeModal, confirmModal , onOnce, guardLeave, onceClick } from '../core.js'

/* Custom price matrices — the shop's own price sheets, in any shape.
 *
 * The whole screen is built on one idea: this software has no opinion about what you sell. A
 * matrix is a name, a grid of labels you wrote, and prices. Screen printing by ink colour and mug
 * printing by mug size are the same object here, which is why a shop can add "Laser Engraving" or
 * "Rush Fees" without anyone shipping a release for it.
 */

let cache = null   // last /api/matrices payload — templates and limits don't change mid-session

export async function matricesView() {
  setPage(t("matrices.title","Price matrices"), `<button class="btn ghost" id="mx-new-blank">${th("matrices.blank","+ Blank matrix")}</button><button class="btn primary" id="mx-new">${th("matrices.new","＋ New matrix")}</button>`,
    `<a href="#/pricing">${th("matrices.pricing","Pricing")}</a> /`)
  $('#view').innerHTML = `<div class="stack" id="mx-list"><div class="card"><div class="card-b dim">${th("matrices.load","Loading your price matrices…")}</div></div></div>`
  await drawList()
}

async function drawList() {
  const root = $('#mx-list'), active = captureImportContext(root)
  const payload = await api.get('/api/matrices')
  if (!active()) return
  cache = payload
  const { matrices: list, templates } = cache

  $('#mx-list').innerHTML = `
    <div class="card card-b" id="mx-drop"><strong>${th("matrices.import-existing","Bring your existing price sheet")}</strong><p class="dim">${th("matrices.import-help","Drop one CSV or TSV here, or choose a file. The first row supplies column headings; the first column supplies row headings. Creates a new editable matrix. Maximum 60 rows, 40 price columns and 2 MB. Invalid sheets leave saved prices unchanged.")}</p><label class="btn ghost">${th("matrices.choose-sheet","Choose price sheet")}<input id="mx-import-new" type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" hidden></label><p id="mx-import-note" role="status" aria-live="polite"></p></div>
    <div class="card"><div class="card-b">
      <p class="dim" style="font-size:12.5px;line-height:1.6;margin:0">${settingH("settings-extra.matrices.kaec8edc8db24","A price matrix is your own price sheet. Name it anything, label the rows and columns in your own words, and type your prices in. Screen printing by ink color, mugs by size, engraving by area, banners by the square foot — same grid, your labels. Quotes let you pick which matrix a line is priced from, so one estimate can use several.")}</p>
    </div></div>

    ${list.length ? `<div class="card"><div class="card-h"><h3>${th("matrices.your","Your matrices")}</h3><div class="spacer"></div>
        <span class="dim" style="font-size:11px">${th("matrices.count","{count} matrices",{count:list.length})}</span></div>
      <table class="tbl">
        <thead><tr><th>${th("matrices.name","Name")}</th><th>${th("matrices.grid","Grid")}</th><th>${th("matrices.prices","Prices")}</th><th>${th("matrices.updated","Updated")}</th><th></th></tr></thead>
        <tbody>${list.map(rowHtml).join('')}</tbody>
      </table></div>`
      : empty('pricing', t("matrices.empty","No price matrices yet"),
        t("matrices.empty-note","Start from a template that matches something you already sell, then change every number on it — or build one from scratch."), '')}

    <div class="card"><div class="card-h"><h3>${th("matrices.from-template","Start from a template")}</h3></div>
      <div class="card-b">
        <p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:14px">${settingH("settings-extra.matrices.kc3b331519d66","These are")} <strong style="color:var(--txt-2)">${settingH("settings-extra.matrices.k5101b7eb0f72","starting points, not rules")}</strong>${settingH("settings-extra.matrices.k632f8ce68c7c",". Importing one gives you your own copy — rename it, add or delete rows and columns, and overwrite every price. Nothing links back to the template.")}</p>
        <div class="mx-tpl">${templates.map(tplHtml).join('')}</div>
      </div></div>`

  wireList()
}

const rowHtml = (m) => `<tr>
  <td data-label="${th("matrices.name","Name")}">
    <div style="font-weight:600">${esc(m.name)} ${m.isDefault ? `<span class="pill green">${th("matrices.default","default")}</span>` : ''}</div>
    ${m.description ? `<div class="dim" style="font-size:12px">${esc(m.description)}</div>` : ''}
  </td>
  <td class="muted" data-label="${th("matrices.grid","Grid")}" style="font-size:12.5px">${m.rows} × ${m.cols}
    <div class="dim" style="font-size:11px">${esc(m.rowLabel)} × ${esc(m.colLabel)} · ${m.unit === 'flat' ? th("matrices.flat","A flat charge") : th("matrices.piece","Per piece")}</div></td>
  <td class="muted" data-label="${th("matrices.prices","Prices")}" style="font-size:12.5px">${m.filled} / ${m.rows * m.cols}
    ${m.filled < m.rows * m.cols ? `<div class="dim" style="font-size:11px">${th("matrices.blank-count","Blank: {count}",{count:m.rows*m.cols-m.filled})}</div>` : ''}</td>
  <td class="dim" data-label="${th("matrices.updated","Updated")}" style="font-size:12px">${fmtDate(m.updatedAt)}</td>
  <td class="num mx-actions" data-label="">
    <button class="btn ghost sm" data-edit="${m.id}">${th("matrices.edit","Edit")}</button>
    <button class="btn ghost sm" data-dup="${m.id}" title="${th("matrices.duplicate-title","Make a copy of this matrix")}">${th("matrices.duplicate","Duplicate")}</button>
    ${m.isDefault ? '' : `<button class="btn ghost sm" data-def="${m.id}" title="${settingH("settings-extra.matrices.k779abe29d571","Pre-select this matrix on new quotes")}">${th("matrices.make-default","Make default")}</button>`}
    <button class="btn ghost sm" data-del="${m.id}" title="${th("matrices.delete-title","Delete this matrix")}" aria-label="${th("matrices.delete-name","Delete {name}",{name:m.name})}">&times;</button>
  </td></tr>`

const templateTitle = template => t(`matrices.template-${template.key}-name`,template.name)
const templateDescription = template => t(`matrices.template-${template.key}-description`,template.description)
const templateColumn = template => t(`matrices.template-${template.key}-column`,template.colLabel)
const tplHtml = (t) => `<button class="mx-tpl-card" data-tpl="${esc(t.key)}" type="button" aria-label="${th("matrices.template-aria","Start a new matrix from the {name} template",{name:templateTitle(t)})}">
  <div class="mx-tpl-name">${esc(templateTitle(t))}</div>
  <div class="mx-tpl-desc">${esc(templateDescription(t))}</div>
  <div class="mx-tpl-meta">${t.rows} × ${t.cols} · ${t.rowLabel==='Quantity' ? th("matrices.quantity","Quantity") : esc(t.rowLabel)} × ${esc(templateColumn(t))}${t.sample ? ` · ${th("matrices.from-price","from {amount}",{amount:money(t.sample.price)})}` : ''}</div>
</button>`

function wireList() {
  /* #mx-list, NOT #view.
   *
   * #view is the app shell's one permanent <main>, shared by every screen, and onOnce never
   * unbinds — that is the point of it. So `[data-edit]` bound here stayed live for the rest of the
   * session, over every screen the shop opened afterwards, and `data-edit` is not a private
   * spelling: automations.js renders every rule row as <div class="autorow" data-edit="${a.id}">.
   * Its own edit handler does not stopPropagation (its DELETE handler does), so after one visit to
   * Price matrices, clicking any automation rule opened the rule dialog AND navigated the page to
   * #/matrices/<that rule's id> — an unrelated matrix, or core.js's "Page not found" underneath the
   * open dialog.
   *
   * #mx-list is rebuilt by matricesView() on each entry, so onOnce still binds exactly once per
   * screen, and drawList()'s repaints (which only replace its innerHTML) do not re-bind. */
  const root = $('#mx-list')
  const active = captureImportContext(root)
  const input = $('#mx-import-new'), note = $('#mx-import-note')
  let importing = false
  const importNew = async file => {
    if (!file || importing || !active()) return
    importing = true; input.disabled = true
    note.textContent = t("matrices.read","Reading your sheet…")
    try {
      validateSheetFile(file)
      const body = new FormData(); body.append('file', file); body.append('name', file.name.replace(/\.(csv|tsv)$/i, ''))
      const r = await api.req('POST', '/api/matrices/import', body)
      if (!active()) return
      toast(t("matrices.imported-count","Imported prices: {count}",{count:r.filled})); go(`/matrices/${r.matrix.id}`)
    } catch (e) { if (active()) note.textContent = e.message + (e.status && e.status < 500 ? '' : ' ' + t('matrices.upload-check','If the upload started, check your matrix list before retrying.')) }
    finally { importing = false; input.disabled = false }
  }
  input.onchange = e => { const file = e.target.files?.[0]; e.target.value = ''; return importNew(file) }
  const drop = $('#mx-drop')
  drop.ondragover = e => e.preventDefault()
  drop.ondrop = e => {
    e.preventDefault()
    if (importing) return
    if (e.dataTransfer.files.length !== 1) { note.textContent = t("matrices.one-file","Drop one price sheet at a time"); return }
    return importNew(e.dataTransfer.files[0])
  }

  onOnce(root, '[data-edit]', (_e, el) => go(`/matrices/${el.dataset.edit}`))
  // One create per press: these are POSTs, and a double-click made two matrices.
  onOnce(root, '[data-tpl]', async (_e, el) => {
    if (el.dataset.busy) return
    el.dataset.busy = '1'
    try {
      const { matrix } = await api.post('/api/matrices', { template: el.dataset.tpl })
      toast(t("matrices.template-added","{name} added. You can edit all values.",{name:matrix.name}))
      go(`/matrices/${matrix.id}`)
    } catch (e) { toast(e.message, true) } finally { delete el.dataset.busy }
  })
  onOnce(root, '[data-dup]', async (_e, el) => {
    if (el.dataset.busy) return
    el.dataset.busy = '1'
    try {
      const { matrix } = await api.post(`/api/matrices/${el.dataset.dup}/duplicate`)
      toast(t("matrices.copied","Copied to “{name}”",{name:matrix.name}))
      go(`/matrices/${matrix.id}`)
    } catch (e) { toast(e.message, true) } finally { delete el.dataset.busy }
  })
  onOnce(root, '[data-def]', async (_e, el) => {
    try { await api.post(`/api/matrices/${el.dataset.def}/default`); toast(t("matrices.new-quotes","New quotes start on this matrix")); drawList() }
    catch (e) { toast(e.message, true) }
  })
  onOnce(root, '[data-del]', (_e, el) => {
    const m = cache.matrices.find((x) => String(x.id) === el.dataset.del)
    confirmModal(t("matrices.delete-confirm","Delete this matrix?"),
      t("matrices.delete-details","“{name}” will be deleted (saved prices: {count}). Estimates already priced from it keep their prices — nothing on a saved quote changes.",{name:m.name,count:m.filled}),
      async () => { await api.del(`/api/matrices/${m.id}`); toast(t("matrices.name-deleted","{name} deleted",{name:m.name})); drawList() })
  })
  $('#mx-new').onclick = () => newMatrixModal()
  onceClick($('#mx-new-blank'), t("matrices.create-progress","Creating…"), async () => {
    try {
      const { matrix } = await api.post('/api/matrices', { template: 'blank' })
      go(`/matrices/${matrix.id}`)
    } catch (e) { toast(e.message, true) }
  })
}

/** Name it and say what the rows and columns mean. Four fields — the fastest path to a real grid. */
function newMatrixModal() {
  modal({
    title: t("matrices.new-title","New price matrix"),
    body: `<p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:14px">${settingH("settings-extra.matrices.ke64f1ccec5d4","Name it whatever you call it in the shop. The row and column labels are just headings on your grid — you can change all of it later.")}</p>
      <div class="field"><label>${th("matrices.name-required","Name *")}</label><input class="input" id="mx-n-name" placeholder="${th("matrices.ph-name","e.g. Mug Printing")}" maxlength="60"></div>
      <div class="field"><label>${th("matrices.purpose","What it's for")}</label><input class="input" id="mx-n-desc" placeholder="${th("matrices.ph-purpose","Optional — a note to yourself")}" maxlength="200"></div>
      <div class="grid2">
        <div class="field"><label>${th("matrices.rows","Rows are…")}</label><input class="input" id="mx-n-rl" value="Quantity" maxlength="40"></div>
        <div class="field"><label>${th("matrices.columns","Columns are…")}</label><input class="input" id="mx-n-cl" value="Option" maxlength="40" placeholder="${th("matrices.ph-col","e.g. Mug size")}"></div>
      </div>
      <div class="field"><label>${th("matrices.each","Each price is…")}</label><select class="input" id="mx-n-unit">
        <option value="piece">${th("matrices.each-piece","Per piece — multiplied by the quantity")}</option>
        <option value="flat">${th("matrices.each-flat","A flat charge — the whole line, whatever the quantity")}</option>
      </select></div>
      <div class="dim" id="mx-n-err" role="alert" style="color:var(--red);font-size:12px;display:none;margin-top:6px"></div>`,
    footer: `<button class="btn ghost" data-close>${th("matrices.cancel","Cancel")}</button><button class="btn" id="mx-n-go">${th("matrices.create-edit","Create & edit")}</button>`,
    onMount: (bg) => {
      $('#mx-n-name', bg).focus()
      onceClick($('#mx-n-go', bg), t("matrices.create-progress","Creating…"), async () => {
        const name = $('#mx-n-name', bg).value.trim()
        if (!name) { const e = $('#mx-n-err', bg); e.textContent = t("matrices.name-error","Give the matrix a name."); e.style.display = ''; return }
        try {
          const { matrix } = await api.post('/api/matrices', {
            template: 'blank', name,
            description: $('#mx-n-desc', bg).value.trim(),
            rowLabel: $('#mx-n-rl', bg).value.trim() || 'Quantity',
            colLabel: $('#mx-n-cl', bg).value.trim() || 'Option',
            unit: $('#mx-n-unit', bg).value,
          })
          closeModal(); go(`/matrices/${matrix.id}`)
        } catch (e) { const el = $('#mx-n-err', bg); el.textContent = e.message; el.style.display = '' }
      })
    },
  })
}

/* ── the editor ───────────────────────────────────────────────────────────────
   The grid is edited live in the browser and saved in one call, so adding a column and typing
   into it is one uninterrupted motion. `m` is the working copy; nothing is written until Save. */

let m = null
let dirty = false
let importing = false
let pendingSave = null
// The canonical server prices stay numeric. Preserve the editable text separately
// until Save so an incomplete decimal or invalid value survives a grid redraw.
let draftCells = []
function resetDraftCells() {
  const comma = new Intl.NumberFormat(shopLocale()).formatToParts(1.1).find(p=>p.type==='decimal')?.value===','
  draftCells=m.cells.map(row=>row.map(price=>price===null?'':Number(price).toFixed(2).replace('.',comma?',':'.')))
}

export async function matrixEditor(id) {
  try { m = (await api.get(`/api/matrices/${id}`)).matrix }
  catch { setPage(t("matrices.one-title","Price matrix")); $('#view').innerHTML = empty('pricing', t("matrices.not-found","Matrix not found"), t("matrices.deleted-maybe","It may have been deleted."), `<a class="btn" href="#/matrices">${th("matrices.back-list","Back to matrices")}</a>`); return }
  dirty = false; importing = false; pendingSave=null; resetDraftCells()
  setPage(m.name, `<button class="btn ghost" id="mx-back">${th("matrices.back","Back")}</button><button class="btn primary" id="mx-save">${th("matrices.save","Save matrix")}</button>`,
    `<a href="#/pricing">${th("matrices.pricing","Pricing")}</a> / <a href="#/matrices">${th("matrices.title","Price matrices")}</a> /`)
  drawEditor()
}

function drawEditor() {
  $('#view').innerHTML = `<div class="stack" style="max-width:1180px">
    <div class="card"><div class="card-b">
      <div class="grid2">
        <div class="field"><label>${th("matrices.name","Name")}</label><input class="input" id="mx-name" value="${esc(m.name)}" maxlength="60"></div>
        <div class="field"><label>${th("matrices.purpose","What it's for")}</label><input class="input" id="mx-desc" value="${esc(m.description)}" placeholder="${th("matrices.ph-purpose2","Optional note to yourself")}" maxlength="200"></div>
      </div>
      <div class="grid3">
        <div class="field"><label>${th("matrices.rows","Rows are…")}</label><input class="input" id="mx-rl" value="${esc(m.rowLabel)}" maxlength="40"></div>
        <div class="field"><label>${th("matrices.columns","Columns are…")}</label><input class="input" id="mx-cl" value="${esc(m.colLabel)}" maxlength="40"></div>
        <div class="field"><label>${th("matrices.each","Each price is…")}</label><select class="input" id="mx-unit">
          <option value="piece" ${m.unit === 'piece' ? 'selected' : ''}>${th("matrices.piece","Per piece")}</option>
          <option value="flat" ${m.unit === 'flat' ? 'selected' : ''}>${th("matrices.flat","A flat charge")}</option>
        </select></div>
      </div>
      <div class="grid2"><label class="field">${th("matrices.type","Decoration / project type")}<input class="input" id="mx-method" value="${esc(m.decoration||'')}" maxlength="60" placeholder="${settingH("settings-extra.matrices.kdfee91c0b8a3","Screen Print, DTF, Embroidery, Laser…")}"></label><label class="field"><input id="mx-contract" type="checkbox" ${m.customerSupplied?'checked':''}> ${th("matrices.customer-supplied","Customer-supplied garments (zero blank cost)")}</label></div>
      <p class="dim" style="font-size:12px;margin:0">${m.unit === 'flat'
        ? th("matrices.flat-help","A flat charge is the whole line total, whatever the quantity — right for setup fees, art charges and rush tiers.")
        : th("matrices.piece-help","A per-piece price is multiplied by the line quantity on the quote.")}</p>
    </div></div>

    <div class="card"><div class="card-h"><h3>${th("matrices.the-grid","The grid")}</h3><div class="spacer"></div>
        <span class="dim" style="font-size:11px" id="mx-count"></span></div>
      <div class="card-b">
        <p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:12px">${th("matrices.grid-help","Type over any heading to rename it, and type your prices into the cells. Leave a cell blank if you do not price that combination — the quote screen will say so rather than invent a number.")}${qtyAware() ? ' '+th('matrices.qty-bands-help','Your row headings read as quantity bands, so quotes will pick the right row from the line quantity automatically.') : ''}</p>
        <div class="tbl-wrap"><table class="mx-grid" id="mx-table"></table></div>
        <div class="wrap-row" style="margin-top:12px">
          <button class="btn ghost sm" id="mx-add-row">${th("matrices.add-row","+ Add row")}</button>
          <button class="btn ghost sm" id="mx-add-col">${th("matrices.add-col","+ Add column")}</button>
          <div class="sp"></div>
          <label class="btn ghost sm" style="cursor:pointer">${th("matrices.import-sheet","Import a price sheet")}<input type="file" id="mx-file" accept=".csv,.tsv,text/csv,text/plain" style="display:none"></label>
          <button class="btn ghost sm" id="mx-paste">${th("matrices.paste","Paste a grid")}</button>
        </div>
        <div id="mx-note" role="status" aria-live="polite" class="dim" style="font-size:12px;margin-top:10px"></div>
      </div></div>

    <div class="card"><div class="card-h"><h3>${th("matrices.danger","Danger zone")}</h3></div>
      <div class="card-b wrap-row">
        <button class="btn ghost sm" id="mx-dup">${th("matrices.duplicate-matrix","Duplicate this matrix")}</button>
        ${m.isDefault ? `<span class="pill green">${th("matrices.default-msg","This is the default for new quotes")}</span>` : `<button class="btn ghost sm" id="mx-def">${th("matrices.make-def-msg","Make it the default for new quotes")}</button>`}
        <div class="sp"></div>
        <button class="btn ghost sm" id="mx-del" style="color:var(--red)">${th("matrices.delete","Delete matrix")}</button>
      </div></div>
  </div>`
  drawGrid()
  wireEditor()
}

/** True when the row headings read like quantity bands, which unlocks auto-row-pick on quotes. */
const qtyAware = () => m.rows.filter((r) => /\d/.test(r)).length >= Math.max(2, Math.ceil(m.rows.length / 2))

function drawGrid() {
  const t = $('#mx-table')
  t.innerHTML = `
    <thead><tr>
      <th class="mx-corner">${esc(m.rowLabel)} &darr; / ${esc(m.colLabel)} &rarr;</th>
      ${m.cols.map((c, ci) => `<th class="mx-head">
        <input class="mx-h" data-col="${ci}" value="${esc(c)}" maxlength="48" aria-label="${th("matrices.col-heading","Heading for column {col} of {total}",{col:ci+1,total:m.cols.length})}">
        <button class="mx-x" data-delcol="${ci}" title="${th("matrices.delete-col","Delete this column")}" type="button" aria-label="${th("matrices.remove-col","Delete the {name} column",{name:c})}">&times;</button>
      </th>`).join('')}
    </tr></thead>
    <tbody>${m.rows.map((r, ri) => `<tr>
      <th class="mx-head mx-rowhead">
        <input class="mx-h" data-row="${ri}" value="${esc(r)}" maxlength="48" aria-label="${th("matrices.row-heading","Heading for row {row} of {total}",{row:ri+1,total:m.rows.length})}">
        <button class="mx-x" data-delrow="${ri}" title="${th("matrices.delete-row","Delete this row")}" type="button" aria-label="${th("matrices.remove-row","Delete the {name} row",{name:r})}">&times;</button>
      </th>
      ${m.cols.map((_c, ci) => `<td class="mx-cell">
        <input class="mx-in" data-r="${ri}" data-c="${ci}" type="text" inputmode="decimal" autocomplete="off" spellcheck="false"
          value="${esc(draftCells[ri][ci])}" placeholder="—" ${parseMatrixPrice(draftCells[ri][ci])===null?'aria-invalid="true"':''}
          aria-label="${esc(r)}, ${esc(m.cols[ci])}"></td>`).join('')}
    </tr>`).join('')}</tbody>`
  countCells()
}

function countCells() {
  const prices = draftCells.flat().map(parseMatrixPrice)
  const filled = prices.filter(v=>v!==null&&v!=='').length
  const invalid = prices.filter(v=>v===null).length
  const total = m.rows.length * m.cols.length
  const el = $('#mx-count')
  if (el) el.textContent = `${m.rows.length} × ${m.cols.length} · ${t("matrices.priced-count","Prices entered: {filled} of {total}",{filled,total})}${invalid?' · '+t("matrices.invalid-prices-count","Invalid prices: {count}",{count:invalid}):''}${dirty ? ' · '+t("matrices.unsaved","unsaved") : ''}`
}

function wireEditor() {
  const root = $('#view') // persistent: bind with onOnce, never on()

  // Header + cell edits patch the working copy in place — redrawing would blur the field mid-type.
  onOnce(root, '.mx-in', (_e, el) => {
    draftCells[+el.dataset.r][+el.dataset.c] = el.value
    if(parseMatrixPrice(el.value)===null)el.setAttribute('aria-invalid','true')
    else el.removeAttribute('aria-invalid')
    markDirty()
  }, 'input')
  onOnce(root, '.mx-h[data-col]', (_e, el) => { m.cols[+el.dataset.col] = el.value; markDirty() }, 'input')
  onOnce(root, '.mx-h[data-row]', (_e, el) => { m.rows[+el.dataset.row] = el.value; markDirty() }, 'input')

  onOnce(root, '[data-delrow]', (_e, el) => {
    if (m.rows.length <= 1) return toast(t("matrices.need-row","A matrix needs at least one row"))
    const i = +el.dataset.delrow
    m.rows.splice(i, 1); m.cells.splice(i, 1); draftCells.splice(i, 1)
    markDirty(); drawGrid()
  })
  onOnce(root, '[data-delcol]', (_e, el) => {
    if (m.cols.length <= 1) return toast(t("matrices.need-column","A matrix needs at least one column"))
    const i = +el.dataset.delcol
    m.cols.splice(i, 1); m.cells.forEach((row) => row.splice(i, 1)); draftCells.forEach(row=>row.splice(i,1))
    markDirty(); drawGrid()
  })

  $('#mx-add-row').onclick = () => {
    m.rows.push(nextRowLabel())
    m.cells.push(m.cols.map(() => null)); draftCells.push(m.cols.map(()=>''))
    markDirty(); drawGrid()
    $$('.mx-h[data-row]').pop()?.select()
  }
  $('#mx-add-col').onclick = () => {
    m.cols.push(`${m.colLabel} ${m.cols.length + 1}`)
    m.cells.forEach((row) => row.push(null)); draftCells.forEach(row=>row.push(''))
    markDirty(); drawGrid()
    $$('.mx-h[data-col]').pop()?.select()
  }

  // A quantity-banded matrix should suggest the next band, not "Row 9".
  function nextRowLabel() {
    const last = m.rows[m.rows.length - 1] || ''
    const mm = String(last).match(/(\d[\d,]*)\s*[-–—+]?\s*(\d[\d,]*)?/)
    if (!mm) return `${m.rowLabel} ${m.rows.length + 1}`
    const high = Number(String(mm[2] || mm[1]).replace(/,/g, ''))
    return Number.isFinite(high) ? `${high + 1}+` : `${m.rowLabel} ${m.rows.length + 1}`
  }

  for (const id of ['mx-name', 'mx-desc', 'mx-rl', 'mx-cl', 'mx-method']) $(`#${id}`).oninput = markDirty
  $('#mx-unit').onchange = markDirty
  $('#mx-contract').onchange = markDirty

  $('#mx-save').onclick = save

  // `dirty` was tracked, displayed (" · unsaved") and then never acted on. Back went straight to
  // the list and every price typed since the last Save was gone — no prompt, no undo, and this
  // grid is the one screen where a shop types for ten minutes before saving once.
  const leaveEditor = (to) => {
    if (importing) return toast(t("matrices.wait-import","Wait for the price sheet to finish importing"))
    if(pendingSave)return toast(t('matrices.wait-save','Wait for the matrix to finish saving'))
    if (!dirty) return go(to)
    confirmModal(t("matrices.leave","Leave without saving?"),
      settingT("settings-extra.matrices.kff926bdf7aba","The prices you typed are only in this browser. Leaving now discards them."),
      () => { dirty = false; go(to) }, settingT("settings-extra.matrices.kf9bfa3dc7c8f","Discard changes"))
  }
  $('#mx-back').onclick = () => leaveEditor('/matrices')

  /* The paths the app DOES control: the sidebar, the tabbar, the `g` keyboard shortcuts and the
   * browser's Back button. Every one of them is a hash change, and a hash change fires no
   * beforeunload — so the listener below never saw any of them. This is the choke point that does.
   * Refusing owns re-issuing the navigation once the shop has answered. */
  guardLeave((to) => {
    if (importing) { toast(t("matrices.wait-import","Wait for the price sheet to finish importing")); return false }
    if(pendingSave){toast(t('matrices.wait-save','Wait for the matrix to finish saving'));return false}
    if (!dirty) return true
    confirmModal(t("matrices.leave","Leave without saving?"),
      settingT("settings-extra.matrices.kff926bdf7aba","The prices you typed are only in this browser. Leaving now discards them."),
      () => { dirty = false; go(to) }, settingT("settings-extra.matrices.kf9bfa3dc7c8f","Discard changes"))
    return false
  })
  onceClick($('#mx-dup'), t('matrices.copying','Copying…'), async () => {
    try {
      const { matrix } = await api.post(`/api/matrices/${m.id}/duplicate`)
      toast(t("matrices.copied","Copied to “{name}”",{name:matrix.name})); go(`/matrices/${matrix.id}`)
    } catch (e) { toast(e.message, true) }
  })
  const defBtn = $('#mx-def')
  // Update in place. This used to re-run matrixEditor(), which refetched and redrew the grid —
  // every price typed and not yet saved was gone, with no prompt.
  onceClick(defBtn, t("matrices.save-progress","Saving…"), async () => {
    try {
      await api.post(`/api/matrices/${m.id}/default`)
      m.isDefault = true
      toast(t("matrices.new-quotes","New quotes start on this matrix"))
      const tag = document.createElement('span'); tag.className = 'pill green'; tag.textContent = t('matrices.default-msg','This is the default for new quotes')
      defBtn.replaceWith(tag)
    } catch (e) { toast(e.message, true) }
  })
  $('#mx-del').onclick = () => confirmModal(t("matrices.delete-confirm","Delete this matrix?"),
    t("matrices.delete-editor-details","“{name}” will be deleted. Estimates already priced from it keep their prices.",{name:m.name}),
    async () => { await api.del(`/api/matrices/${m.id}`); toast(t("matrices.deleted","Deleted")); go('/matrices') })

  $('#mx-file').onchange = e => {
    const file = e.target.files?.[0]; e.target.value = ''
    if (!file || importing || pendingSave) return
    try { validateSheetFile(file) } catch (e) { $('#mx-note').textContent = e.message; return }
    const id = m.id, active = captureImportContext($('#mx-table'))
    confirmModal(t("matrices.replace","Replace saved prices?"), replacementWarning(), async () => {
      if (!active()) return
      const body = new FormData(); body.append('file', file); body.append('replace', String(id))
      await importSheet(() => api.req('POST', '/api/matrices/import', body))
    }, settingT("settings-extra.matrices.kd8b26562f44d","Replace saved grid"))
  }

  $('#mx-paste').onclick = () => pasteModal()
}

function markDirty() { dirty = true; countCells() }

// The same promise for the paths the app does not control: tab close, reload, and navigating off
// the origin entirely. NOT the browser's Back button — that is a hash change, it fires no
// beforeunload, and it is the guardLeave above that catches it. Bound once, and it only speaks
// while the grid is actually on screen.
if (typeof window !== 'undefined' && !window.__pscMxGuard) {
  window.__pscMxGuard = true
  window.addEventListener('beforeunload', (e) => {
    if ((!dirty && !importing && !pendingSave) || !document.getElementById('mx-table')) return
    e.preventDefault()
    e.returnValue = ''
  })
}

function validateSheetFile(file) {
  if (!/\.(csv|tsv)$/i.test(file.name)) throw new Error(t('matrices.file-type','Choose a CSV or TSV price sheet'))
  if (file.size > 2e6) throw new Error(t('matrices.file-limit','Price sheets must be under 2 MB'))
}

// A late response must never repaint a different matrix, route or signed-in shop.
function captureImportContext(node) {
  const route = location.hash, account = window.__me
  return () => node?.isConnected && location.hash === route && window.__me === account
}

function replacementWarning() {
  return t("matrices.replace-warning","This immediately replaces the saved grid in “{name}”. Existing estimates keep their prices. Name and other saved settings stay the same.",{name:m.name})+(dirty ? ' '+t("matrices.replace-dirty","Your unsaved edits will be discarded only if the import succeeds.") : '')
}

async function importSheet(request, onSuccess = () => {}) {
  if (importing || pendingSave) return false
  const note = $('#mx-note'), active = captureImportContext($('#mx-table'))
  const controls = $$('#view input, #view select, #view button, #mx-save')
  const disabled = controls.map(el => el.disabled)
  importing = true; controls.forEach(el => { el.disabled = true })
  note.textContent = t("matrices.read","Reading your sheet…")
  try {
    const r = await request()
    if (!active()) return false
    onSuccess()
    m = r.matrix; dirty = false; resetDraftCells()
    drawEditor()
    $('#mx-note').textContent = t("matrices.imported-saved","Imported and saved prices: {count}. Quotes use these prices now.",{count:r.filled})
    return true
  } catch (e) {
    if (active()) note.textContent = `${e.message} ${[400, 403, 404, 413].includes(e.status) ? t('matrices.import-unchanged','Saved prices and your unsaved edits are unchanged.') : t('matrices.import-unconfirmed','Your unsaved edits are still here. The save could not be confirmed; check the saved matrix before retrying.')}`
    return false
  } finally {
    controls.forEach((el, i) => { el.disabled = disabled[i] })
    importing = false
  }
}

function pasteModal() {
  if (importing || pendingSave) return
  const id = m.id, active = captureImportContext($('#mx-table'))
  modal({
    title: settingT("settings-extra.matrices.k8aba6e769bf6","Paste a price grid"), wide: true,
    body: `<p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:12px">${settingH("units.matrix-example","Copy a grid from your spreadsheet: first row = column headings, first column = row headings. Headings can be any names, e.g. mug sizes, both sides, or 1-11.")}</p>
      <textarea class="input" id="mx-paste-text" rows="10" style="font-family:var(--mono,monospace);font-size:12px" placeholder="${settingH("units.matrix-placeholder","Quantity,11 oz Mug,15 oz Mug\n1-11,18.00,20.00\n12-23,13.00,14.50")}"></textarea>
      <p class="dim" style="font-size:11.5px;margin-top:8px">${esc(replacementWarning())}</p>
      <div class="dim" id="mx-paste-err" role="alert" style="color:var(--red);font-size:12px;display:none;margin-top:6px"></div>`,
    footer: `<button class="btn ghost" data-close>${th("matrices.cancel","Cancel")}</button><button class="btn" id="mx-paste-go">${settingH("settings-extra.matrices.kd8b26562f44d","Replace saved grid")}</button>`,
    onMount: (bg) => {
      $('#mx-paste-go', bg).onclick = async () => {
        const text = $('#mx-paste-text', bg).value
        if (!text.trim()) { const e = $('#mx-paste-err', bg); e.textContent = t("matrices.paste-first","Paste your grid first."); e.style.display = ''; return }
        if (!active() || importing) return
        const button = $('#mx-paste-go', bg); button.disabled = true
        const ok = await importSheet(() => api.post('/api/matrices/import', { text, replace: id }), () => { if (bg.isConnected) closeModal() })
        if (!ok && active() && bg.isConnected) {
          const el = $('#mx-paste-err', bg); el.textContent = $('#mx-note').textContent; el.style.display = ''
          button.disabled = false
        }
      }
    },
  })
}

function validatedDraftCells() {
  return draftCells.map((row,ri)=>row.map((raw,ci)=>{
    const price=parseMatrixPrice(raw)
    if(price!==null)return price===''?null:price
    const input=$(`#mx-table .mx-in[data-r="${ri}"][data-c="${ci}"]`)
    input?.setAttribute('aria-invalid','true')
    input?.focus();input?.scrollIntoView({block:'nearest',inline:'nearest'})
    throw Error(t('matrices.invalid-price','Check the price in row {row}, column {col}: enter a non-negative number with up to two decimal digits.',{row:m.rows[ri],col:m.cols[ci]}))
  }))
}

async function save() {
  if (importing || pendingSave) return
  const note = $('#mx-note'),active=captureImportContext($('#mx-table'))
  let payload
  try {
    // All values must be valid before a single request is sent. A custom matrix
    // uses null only for a blank cell; zero stays an actual zero price.
    payload = {
      name: $('#mx-name').value.trim(),
      decoration:$('#mx-method').value.trim(),customerSupplied:$('#mx-contract').checked,
      description: $('#mx-desc').value.trim(),
      rowLabel: $('#mx-rl').value.trim(),
      colLabel: $('#mx-cl').value.trim(),
      unit: $('#mx-unit').value,
      rows: [...m.rows], cols: [...m.cols], cells: validatedDraftCells(),
    }
  } catch(e) { note.innerHTML=`<span style="color:var(--red)">${esc(e.message)}</span>`;toast(e.message,true);return }
  const ticket={};pendingSave=ticket
  const controls=$$('#view input, #view select, #view button, #mx-save, #mx-back')
  const disabled=controls.map(el=>el.disabled);controls.forEach(el=>{el.disabled=true})
  note.textContent=t("matrices.save-progress","Saving…")
  try {
    const r=await api.put(`/api/matrices/${m.id}`,payload)
    if(!active()||pendingSave!==ticket)return
    m=r.matrix;dirty=false;resetDraftCells()
    // The server may have de-duplicated headings or renamed a blank one, so redraw from its answer.
    drawEditor()
    $('#mx-note').innerHTML=("<span style=\"color:var(--accent)\">"+settingH("settings-extra.matrices.k8d35dbb12112","Saved — quotes use these prices now.")+"</span>")
    toast(t("matrices.saved","Matrix saved"))
  }catch(e){if(active())note.innerHTML=`<span style="color:var(--red)">${esc(e.message)}</span>`}
  finally{
    controls.forEach((el,i)=>{el.disabled=disabled[i]})
    if(pendingSave===ticket)pendingSave=null
  }
}

/* ── the quote-side picker ────────────────────────────────────────────────────
   Exported for the estimate editor: pick a matrix, a row and a column, see the price, use it.
   `onPick` receives the priced line so the caller decides whether to fill a line or add one. */

export async function matrixPickerModal({ qty = 0, onPick, lockQty = false } = {}) {
  const route=location.hash,account=window.__me
  const active=()=>location.hash===route && window.__me===account
  let payload
  try { payload = await api.get('/api/matrices') } catch { return toast(t("matrices.load-failed","Could not load your price matrices"), true) }
  if(!active()) return
  if (!payload.matrices.length) {
    return modal({
      title: t("matrices.empty","No price matrices yet"),
      body: `<p class="dim" style="font-size:13px;line-height:1.6">${settingH("settings-extra.matrices.k0a34c4ad926f","A price matrix is your own price sheet — your rows, your columns, your prices. Set one up and every quote can pull from it.")}</p>`,
      footer: `<button class="btn ghost" data-close>${settingH("settings-extra.matrices.ka0e63d7c7125","Not now")}</button><button class="btn" id="mx-goto">${settingH("settings-extra.matrices.k2336ae1d49c7","Set one up")}</button>`,
      onMount: (bg) => { $('#mx-goto', bg).onclick = () => { closeModal(); go('/matrices') } },
    })
  }

  const start = payload.matrices.find((x) => x.isDefault) || payload.matrices[0]
  let loaded = null, loadSequence = 0

  modal({
    title: settingT("settings-extra.matrices.k133ea2500120","Price from a matrix"), wide: true,
    body: `<div class="grid2">
        <div class="field"><label>${th("matrices.matrix","Matrix")}</label><select class="input" id="mp-matrix">
          ${payload.matrices.map((x) => `<option value="${x.id}" ${x.id === start.id ? 'selected' : ''}>${esc(x.name)}${x.isDefault ? ' — '+th('matrices.default','default') : ''}</option>`).join('')}
        </select></div>
        <div class="field"><label>${th("matrices.quantity","Quantity")}</label><input class="input" id="mp-qty" ${lockQty ? 'readonly' : ''} type="number" min="0" value="${Math.max(0, Number(qty) || 0)}"></div>
      </div>
      <div class="grid2">
        <div class="field"><label id="mp-rl">${th("matrices.row","Row")}</label><select class="input" id="mp-row"></select></div>
        <div class="field"><label id="mp-cl">${th("matrices.column","Column")}</label><select class="input" id="mp-col"></select></div>
      </div>
      <div id="mp-out" class="mx-out"></div>
      <div class="field"><label>${th("matrices.line-desc","Line description")}</label><input class="input" id="mp-desc" placeholder="${th("matrices.ph-description","What the customer sees on the quote")}"></div>`,
    footer: `<button class="btn ghost" data-close>${th("matrices.cancel","Cancel")}</button><button class="btn" id="mp-use">${settingH("settings-extra.matrices.k2de2e8c09958","Use this price")}</button>`,
    onMount: (bg) => {
      const load = async (id) => {
        const sequence=++loadSequence
        loaded=null;$('#mp-use',bg).disabled=true
        let response
        try { response=await api.get(`/api/matrices/${id}`) } catch { if(sequence===loadSequence) toast(t("matrices.load-cell-fail","Could not load that matrix. Select it again."),true);return }
        if(sequence!==loadSequence || !bg.isConnected || !active())return
        loaded=response.matrix
        $('#mp-use',bg).disabled=false
        delete $('#mp-row',bg).dataset.touched
        $('#mp-rl', bg).textContent = loaded.rowLabel
        $('#mp-cl', bg).textContent = loaded.colLabel
        const q = Number($('#mp-qty', bg).value) || 0
        // A quantity-banded matrix pre-selects its own row, which is the whole point of typing
        // "1-11" / "48-71" as headings. A matrix of sizes or sides just starts at the first row.
        const suggested = suggestRow(loaded.rows, q)
        $('#mp-row', bg).innerHTML = loaded.rows.map((r, i) => `<option value="${i}" ${i === suggested ? 'selected' : ''}>${esc(r)}</option>`).join('')
        $('#mp-col', bg).innerHTML = loaded.cols.map((c, i) => `<option value="${i}">${esc(c)}</option>`).join('')
        show()
      }
      const show = () => {
        if(!loaded)return
        const ri = +$('#mp-row', bg).value, ci = +$('#mp-col', bg).value
        const q = Number($('#mp-qty', bg).value) || 0
        const price = loaded.cells[ri]?.[ci]
        const out = $('#mp-out', bg)
        if (price === null || price === undefined) {
          out.className = 'mx-out empty'
          out.innerHTML = `<div>${settingH("settings-extra.matrices.k804869573aa9","No price set for")} <strong>${esc(loaded.rows[ri])}</strong> × <strong>${esc(loaded.cols[ci])}</strong>${settingH("settings-extra.matrices.k3b624e0cf913",". Fill that cell in on the matrix, or pick another combination.")}</div>`
        } else {
          const amount = loaded.unit === 'flat' ? price : price * q
          out.className = 'mx-out'
          out.innerHTML = `<div class="mx-out-price">${money(price)}<span>${loaded.unit === 'flat' ? ' '+th('matrices.flat','A flat charge') : ' / '+th('matrices.piece-unit','piece')}</span></div>
            <div class="mx-out-sub">${esc(loaded.name)} · ${esc(loaded.rows[ri])} × ${esc(loaded.cols[ci])}${loaded.unit === 'flat' ? '' : ` · ${th("matrices.piece-quantity","{count} pcs",{count:q})} = <strong>${money(amount)}</strong>`}</div>`
        }
        const d = $('#mp-desc', bg)
        if (!d.dataset.touched) d.value = `${loaded.name} — ${loaded.cols[ci]}`
      }
      $('#mp-matrix', bg).onchange = (e) => load(e.target.value)
      $('#mp-row', bg).onchange = show
      $('#mp-col', bg).onchange = show
      $('#mp-qty', bg).oninput = () => {
        if(!loaded)return
        // Re-suggest the band as the quantity changes, unless the user has picked a row by hand.
        const sel = $('#mp-row', bg)
        if (!sel.dataset.touched) {
          const s = suggestRow(loaded.rows, Number($('#mp-qty', bg).value) || 0)
          if (s >= 0) sel.value = String(s)
        }
        show()
      }
      $('#mp-row', bg).addEventListener('change', (e) => { e.target.dataset.touched = '1' })
      $('#mp-desc', bg).addEventListener('input', (e) => { e.target.dataset.touched = '1' })

      $('#mp-use', bg).onclick = () => {
        if(!active() || !loaded || String(loaded.id)!==$('#mp-matrix',bg).value)return
        const ri = +$('#mp-row', bg).value, ci = +$('#mp-col', bg).value
        const price = loaded.cells[ri]?.[ci]
        if (price === null || price === undefined) return toast(t("matrices.no-cell-price","That cell has no price yet"), true)
        closeModal()
        onPick?.({
          price, unit: loaded.unit,
          quantity_tiers: /qty|quantit|pieces/i.test(loaded.rowLabel) && quantityBands(loaded.rows)?.findIndex(b=>Number($('#mp-qty',bg).value)>=b.min&&(b.max===null||Number($('#mp-qty',bg).value)<=b.max))===ri && quantityBands(loaded.rows)?.map((band,index)=>({...band,row:loaded.rows[index],price:loaded.cells[index]?.[ci]??null})),
          qty: Number($('#mp-qty', bg).value) || 0,
          description: $('#mp-desc', bg).value.trim() || loaded.name,
          detail: `${loaded.rows[ri]} · ${loaded.cols[ci]}`,
          matrix: { id: loaded.id, name: loaded.name, customerSupplied:loaded.customerSupplied,decoration:loaded.decoration,row: loaded.rows[ri], col: loaded.cols[ci] },
        })
      }
      load(start.id)
    },
  })
}

/**
 * Which row a quantity falls in — the browser-side twin of rowIndexForQty in lib/matrices.mjs.
 * Duplicated deliberately: the picker re-suggests on every keystroke, and a round trip per digit
 * would make typing a quantity feel broken. The server stays authoritative for stored prices.
 */
function suggestRow(rows, qty) {
  if (!qty || !rows?.length) return 0
  const parsed = rows.map((label) => {
    const s = String(label)
    if (!/\d/.test(s)) return null
    const n = (x) => Number(String(x).replace(/,/g, ''))
    let mm = s.match(/^\D*(\d[\d,]*)\s*(?:\+|plus\b|or more\b|and up\b)/i)
    if (mm) return { min: n(mm[1]), max: Infinity, exact: false }
    mm = s.match(/^\D*(\d[\d,]*)\s*(?:-|–|—|to|thru|through)\s*(\d[\d,]*)/i)
    if (mm) return { min: n(mm[1]), max: n(mm[2]), exact: false }
    mm = s.match(/^\s*(?:up to|under|below|max|<=?)\s*(\d[\d,]*)/i)
    if (mm) return { min: 0, max: n(mm[1]), exact: false }
    mm = s.match(/(\d[\d,]*)/)
    return mm ? { min: n(mm[1]), max: n(mm[1]), exact: true } : null
  })
  if (!parsed.some(Boolean)) return 0
  for (let i = 0; i < parsed.length; i++) {
    const p = parsed[i]
    if (p && !p.exact && qty >= p.min && qty <= p.max) return i
  }
  let best = 0, bestMin = -1
  parsed.forEach((p, i) => { if (p && p.min <= qty && p.min >= bestMin) { bestMin = p.min; best = i } })
  return best
}
