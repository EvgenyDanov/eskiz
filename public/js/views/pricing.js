import { t as settingT, th as settingH } from '../i18n.js'
import { t, th, tph } from '../i18n.js'
import { enumText } from '../shared/display-labels.js'
import { feeLabel } from '../shared/fee-presets.js'
import { unitsFor } from '../shared/units.js'
import { parseMatrixPrice } from '../shared/matrix-price-input.js'
import { api, $, $$, esc, money, setPage, toast, on, go, modal, closeModal, onOnce, announce, confirmModal, guardLeave, routeToken, routeIsCurrent, shopLocale, shopSymbol } from '../core.js'

/* Pricing Matrix + margin-floor guard — the shop's whole price grid, generated from its own
   costing inputs, with the real margin of every cell and a hard flag on anything that loses money. */

const U=()=>unitsFor({locale:shopLocale()})
// The screen-print price preview is a colors/setup/press model, not an honest preview of other processes.
const SCREEN_METHOD = 'Screen Print'
let state = {}
const revisionOk=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const priceConflict=e=>e?.status===409&&e?.data?.code==='pricebook_conflict'
const conflictText=()=>t('pricing.rates-conflict','Another employee changed these rates. Your input is not saved and remains on screen. Compare or refresh before trying again.')
const reloadText=()=>t('pricing.revisions-unavailable','Current price revisions are unavailable. Reload the price book before saving.')
const lockControls=root=>{
 const nodes=[...root.querySelectorAll('input,select,button,textarea')].filter(el=>!el.disabled)
 for(const el of nodes)el.disabled=true
 return ()=>{for(const el of nodes)if(el.isConnected)el.disabled=false}
}
let focusedBookService=null,targetedRateDirty=false,bookLoad=0


/** Which price card is showing. Screen print prices on colors; embroidery on stitch count; DTF on
 *  the square inch of film. They are genuinely different charts, so they get their own tabs. */
let chart = 'screen'

export async function pricingView() {
  setPage(t("pricing.title","Pricing"))
  const requested=new URLSearchParams(location.hash.split('?')[1]||'').get('chart')
  await loadChart(['screen','embroidery','dtf','book'].includes(requested)?requested:chart)
}

async function loadChart(which) {
  // "Your matrices" is a screen of its own (list + editor + deep links), not a tab body.
  if (which === 'profiles') return go('/pricing/profiles')
  if (which === 'matrices') return go('/matrices')
  chart = which
  // Every branch below re-emits chartTabs(), which is the control that was just pressed — so the
  // press destroyed its own button and dropped focus on <body>. board.js carries this rule for
  // the board's filter chips and the gate asserts it there.
  const wasTab = document.activeElement?.dataset?.c
  const keepTab = () => { if (wasTab) $(`#pm-tabs [data-c="${CSS.escape(wasTab)}"]`)?.focus?.() }
  if (which === 'book') { await loadBook(); return keepTab() }
  const qs = which === 'screen' ? `?${new URLSearchParams({deco:SCREEN_METHOD})}` : `?chart=${which}`
  const r = await api.get(`/api/pricing/matrix${qs}`)
  if (which === 'screen') { state = { ...r.defaults }; render(r.matrix, r.defaults) }
  else { state = { ...r.defaults }; renderChart(r.matrix) }
  keepTab()
}

const chartTabs = () => `<div class="tabs" id="pm-tabs" style="margin-bottom:14px" role="tablist" aria-label="${th("pricing.tabs","Price book views")}">
  ${[...(window.__me?.can_manage===true?[['profiles','Calculation rules']]:[]),['screen', 'Screen Print'], ['embroidery', 'Embroidery'], ['dtf', 'DTF'], ['book', 'Your prices'], ['matrices', 'Your matrices']]
    .map(([k, l]) => `<button type="button" role="tab" data-c="${k}" class="${chart === k ? 'on' : ''}" aria-selected="${chart === k}" tabindex="${chart === k ? 0 : -1}">${th("pricing.tab-"+k,l)}</button>`).join('')}
</div>${window.__me?.can_manage===true&&chart!=='book'?`<div class="card pm-setup-guide" style="margin-bottom:14px"><div class="card-b row" style="gap:12px;flex-wrap:wrap;align-items:center">
 <div style="flex:1;min-width:min(100%,240px)"><strong>${th("pricing.settings-title","Set up prices for your production")}</strong><p class="dim" style="margin:5px 0 0">${th(chart==='embroidery'?"pricing.embroidery-guide":"pricing.chart-guide",chart==='embroidery'?"This is a practice calculation. Edit the existing embroidery rates per 1,000 stitches and setup charge in your price book.":"This is a practice calculation; values are not saved here. Configure formats, quantity prices and equipment in calculation rules.")}</p></div>
 <a class="btn" href="${chart==='embroidery'?'#/pricing?chart=book&service=Embroidery':'#/pricing/profiles?method='+(chart==='screen'?'screenprint':'dtf')}">${th(chart==='embroidery'?"pricing.edit-embroidery":"pricing.configure-method",chart==='embroidery'?"Set embroidery prices":"Set up this technique")}</a></div></div>`:''}`


/* ── The price book editor ────────────────────────────────────────────────────
   Every shop starts on a stock book so it can quote in its first minute. This screen exists so no
   shop is stuck with our numbers: every rate, every setup fee, and the services themselves are the
   shop's to change, and a shop can add work the stock book never heard of. */

async function loadBook() {
  const token=routeToken(),seq=++bookLoad
  const [b, fees] = await Promise.all([api.get('/api/pricebook'), api.get('/api/fee-presets').catch(() => ({ items: [], can_manage: false, unavailable: true }))])
  if(!routeIsCurrent(token)||chart!=='book'||seq!==bookLoad)return
  renderBook(b, fees)
}

let feeData = { items: [], can_manage: false }
function feePresetsCard(d) {
  const active = d.items.filter((p) => !p.archived)
  const archived = d.items.filter((p) => p.archived)
  const row = (p) => `<div class="prod-task"><div><strong>${esc(p.name)}</strong> · ${esc(feeLabel(p, money))}${p.taxable ? ' · '+th("pricing.fee-taxable","taxable") : ''}
    ${p.description ? `<p class="dim">${esc(p.description)}</p>` : ''}</div>
    ${d.can_manage ? `<div class="prod-actions"><button class="btn ghost sm" type="button" data-fee-edit="${p.id}">${th("pricing.fee-edit","Edit")}</button><button class="btn ghost sm" type="button" data-fee-toggle="${p.id}">${p.archived ? th("pricing.fee-restore","Restore") : th("pricing.fee-archive","Archive")}</button></div>` : ''}</div>`
  return `<div class="card" id="fee-presets"><div class="card-h"><h3>${th("pricing.fee-saved","Saved fees")}</h3><div class="spacer"></div>${d.can_manage ? `<button class="btn sm" id="fee-new" type="button">${th("pricing.fee-new","+ New fee")}</button>` : ''}</div>
    <div class="card-b"><p class="dim" style="font-size:12.5px;line-height:1.6">${th("pricing.fee-intro","Save flat charges or a percentage of sized items for setup, artwork or rush jobs. Pick one on an estimate, then adjust that estimate if needed. Editing this list never changes an existing quote or invoice.")}</p>
    ${d.unavailable ? `<p role="status" style="margin-top:12px;color:var(--red)">${th("pricing.fee-unavailable","Saved fees are unavailable right now. Price matrices and custom estimate fees still work.")}</p>` : active.map(row).join('') || `<p class="dim" style="margin-top:12px">${th("pricing.fee-none","No saved fees yet. Estimates still let you add a custom fee.")}</p>`}
    ${d.can_manage && archived.length ? `<details><summary>${th("pricing.fee-archived","Archived fees ({count})",{count:archived.length})}</summary>${archived.map(row).join('')}</details>` : ''}</div></div>`
}

async function refreshFeePresets() {
  feeData = await api.get('/api/fee-presets')
  const card = $('#fee-presets')
  if (card) card.outerHTML = feePresetsCard(feeData)
}

function editFeePreset(p = null) {
  modal({
    title: p ? t("pricing.fee-edit-title","Edit {name}",{name:p.name}) : t("pricing.fee-new-title","New saved fee"),
    body: `<div class="field"><label for="fee-name">${th("pricing.fee-name","Fee name")}</label><input class="input" id="fee-name" maxlength="80" value="${esc(p?.name || '')}" placeholder="${th("pricing.fee-name-example","e.g. Screen setup")}"></div>
      <div class="field"><label for="fee-kind">${th("pricing.fee-charge","Charge")}</label><select class="input" id="fee-kind">
        <option value="flat">${th("pricing.fee-flat","Flat amount")}</option><option value="percent" ${p?.kind === 'percent' ? 'selected' : ''}>${th("pricing.fee-percent","Percentage of sized items")}</option>
      </select></div>
      <div id="fee-flat"><div class="field"><label for="fee-amount">${th("pricing.fee-flat","Flat amount")}</label><input class="input" id="fee-amount" type="number" min="0" max="1000000" step="0.01" value="${esc(p?.amount ?? '')}"></div>
      </div>
      <div id="fee-percent" hidden>
        <div class="field"><label for="fee-rate">${th("pricing.fee-rate","Rate (%)")}</label><input class="input" id="fee-rate" type="number" inputmode="decimal" min="0.01" max="100" step="0.01" placeholder="15" value="${esc(p?.rate ?? '')}"></div>
        <div class="field"><label for="fee-min">${th("pricing.fee-minimum","Minimum charge (optional)")}</label><input class="input" id="fee-min" type="number" inputmode="decimal" min="0" max="1000000" step="0.01" placeholder="0" value="${esc(p?.minimum ?? '')}"></div>
        <label><input id="fee-after" type="checkbox" ${p?.after_discounts ? 'checked' : ''}> ${th("pricing.fee-subtract","Subtract discounts first")}</label>
        <p class="dim" style="margin:8px 0 14px">${th("pricing.fee-basis-hint","Counts lines with sizes, including decoration and size charges. Excludes other lines and tax. No fee applies when the base is zero.")}</p>
      </div>
      <div class="field"><label for="fee-description">${th("pricing.fee-description","Customer description (optional)")}</label><textarea class="input" id="fee-description" maxlength="240" rows="3">${esc(p?.description || '')}</textarea></div>
      <label><input type="checkbox" id="fee-taxable" ${p?.taxable ? 'checked' : ''}> ${th("pricing.fee-taxable-check","Taxable fee")}</label>
      <p class="dim" style="margin-top:10px">${th("pricing.fee-future","New prices apply only when a fee is added to a future estimate.")}</p>`,
    footer: `<button class="btn ghost" data-close>${th("pricing.fee-cancel","Cancel")}</button><button class="btn" id="fee-save">${th("pricing.fee-save","Save fee")}</button>`,
    onMount: (bg) => {
      const kind = $('#fee-kind', bg)
      const showFields = () => {
        $('#fee-flat', bg).hidden = kind.value !== 'flat'
        $('#fee-percent', bg).hidden = kind.value !== 'percent'
      }
      kind.onchange = showFields
      showFields()
      $('#fee-name', bg).focus()
      $('#fee-save', bg).onclick = async () => {
        const button = $('#fee-save', bg)
        button.disabled = true
        const price = kind.value === 'percent'
          ? { rate: $('#fee-rate', bg).value, minimum: $('#fee-min', bg).value || 0, after_discounts: $('#fee-after', bg).checked }
          : { amount: $('#fee-amount', bg).value }
        const input = { name: $('#fee-name', bg).value, kind: kind.value, ...price,
          description: $('#fee-description', bg).value, taxable: $('#fee-taxable', bg).checked }
        try {
          if (p) await api.put(`/api/fee-presets/${p.id}`, input)
          else await api.post('/api/fee-presets', input)
          closeModal(); await refreshFeePresets(); toast(t("pricing.fee-saved-update","Saved fee updated"))
        } catch (e) { toast(e.message, true); button.disabled = false }
      }
    },
  })
}

const AXIS_HELP = {
  colors: 'Price rises per ink color.',
  stitches: 'Price rises per 1,000 stitches.',
  area: 'Price rises per square inch printed.',
  flat: 'One rate per piece, per placement.',
}

// Only built-in service identifiers are localized; names of user-defined services are retained.
const axisText = (axis,fallback) => axis==='colors'?t('pricing.axis-name-colors','Ink colors'):axis==='stitches'?t('pricing.axis-name-stitches','Stitch count'):axis==='area'?U().label('units.area-axis','Printed area ({unit})','area'):axis==='flat'?t('pricing.axis-name-flat','Flat rate'):fallback
const serviceName = s => s.custom ? s.name : enumText('decoration',s.name)
function serviceCard(s) {
  const su = s.setup || {}
  const fieldId = f => esc(`pb-${encodeURIComponent(s.name)}-${f}`)
  const n = (v) => (v === null || v === undefined ? '' : v)
  return `<div class="card pb-svc" data-svc="${esc(s.name)}" data-rate-revision="${esc(s.rate_revision||'')}" data-matrix-revision="${esc(s.matrix_revision||'')}">
    <div class="card-h"><h3>${esc(serviceName(s))}</h3>
      ${s.custom ? `<span class="pill">${th("pricing.yours","yours")}</span>` : s.edited ? `<span class="pill amber">${th("pricing.edited","edited")}</span>` : `<span class="pill">${th("pricing.stock","stock")}</span>`}
      <div class="spacer"></div>
      <span class="dim" style="font-size:11px">${esc(axisText(s.axis,s.axisLabel))}</span></div>
    <div class="card-b">
      <p class="dim" style="font-size:12px;margin-bottom:12px">${th("pricing.axis-help","{help} Prices below are per piece at 48 pieces; bigger runs get the quantity break automatically.",{help:s.axis==="area"?U().label("units.area-help","Price rises per {unit} printed.","area"):t("pricing.axis-"+s.axis,AXIS_HELP[s.axis]||"")})}</p>
      <div class="grid2">
        <div class="field"><label for="${fieldId('base')}">${th("pricing.base","Base rate ({currency}/piece)",{currency:shopSymbol()})}</label>
          <input class="input" id="${fieldId('base')}" data-f="base" type="number" step="0.01" value="${n(s.base)}"></div>
        <div class="field"><label for="${fieldId('perUnit')}">${s.axis === 'stitches' ? th("pricing.per-stitches","Per 1,000 stitches ({currency})",{currency:shopSymbol()}) : s.axis === 'area' ? th("units.area-rate","Per {unit} ({currency})",{unit:U().unit("areaRate"),currency:shopSymbol()}) : s.axis === 'colors' ? th("pricing.per-color","Each extra color ({currency})",{currency:shopSymbol()}) : th("pricing.per-unit","Per extra unit ({currency})",{currency:shopSymbol()})}</label>
          <input class="input" id="${fieldId('perUnit')}" data-f="perUnit" type="number" step="${s.axis==="area"&&U().metric?"any":"0.01"}" value="${s.axis==="area"?U().input(s.perUnit,"areaRate"):n(s.perUnit)}"></div>
      </div>
      <div class="grid2">
        <div class="field"><label for="${fieldId('minPerPiece')}">${th("pricing.minimum","Minimum per piece ({currency})",{currency:shopSymbol()})}</label>
          <input class="input" id="${fieldId('minPerPiece')}" data-f="minPerPiece" type="number" step="0.01" value="${n(s.minPerPiece)}"></div>
        <div class="field"><label for="${fieldId('setupFee')}">${th("pricing.setup","Setup fee ({currency})",{currency:shopSymbol()})}</label>
          <input class="input" id="${fieldId('setupFee')}" data-f="setupFee" type="number" step="0.01" value="${n(su.fee)}"></div>
      </div>
      <div class="grid2">
        <div class="field"><label for="${fieldId('setupLabel')}">${th("pricing.setup-label","Setup is called")}</label>
          <input class="input" id="${fieldId('setupLabel')}" data-f="setupLabel" type="text" value="${esc(n(su.label))}" placeholder="${th("pricing.ph-setup","leave blank for no setup line")}"></div>
        <div class="field"><label for="${fieldId('setupPer')}">${th("pricing.charged","Charged per")}</label>
          <select class="input" id="${fieldId('setupPer')}" data-f="setupPer">
            <option value="design" ${su.per === 'design' ? 'selected' : ''}>${th("pricing.design","Design (once per artwork)")}</option>
            <option value="color" ${su.per === 'color' ? 'selected' : ''}>${th("pricing.color","Color (once per screen)")}</option>
          </select></div>
      </div>
      <div class="row" style="gap:10px;align-items:center;margin-top:4px">
        <button class="btn sm pb-save" type="button">${th("pricing.save-service","Save {name}",{name:serviceName(s)})}</button>
        ${s.edited ? `<button class="btn ghost sm pb-reset" type="button" data-custom="${s.custom ? '1' : '0'}">${s.custom ? th("pricing.remove-service","Delete this service") : th("pricing.reset-service","Reset to stock")}</button>` : ''}
        <button class="btn ghost sm" type="button" data-pb-refresh hidden>${th('pricing.compare-rates','Compare saved rates')}</button><span class="dim pb-note" role="status" aria-live="polite" aria-atomic="true" style="font-size:11.5px"></span>
      </div>
    </div></div>`
}

function renderBook(b, fees) {
  feeData = fees
  const app = $('#view')
  const target=new URLSearchParams(location.hash.split('?')[1]||'').get('service')
  const selected=b.services.find(s=>!s.custom&&s.name===target)
  focusedBookService=selected?.name||null;targetedRateDirty=false;mxDirty=false
  if(selected){
    const embroidery=selected.name==='Embroidery'
    setPage(embroidery?t('pricing.embroidery-settings','Embroidery settings'):serviceName(selected))
    app.innerHTML=`<div class="stack"><div class="row" style="gap:10px;justify-content:space-between;align-items:center;flex-wrap:wrap"><div><h2>${esc(serviceName(selected))}</h2><p class="dim">${th(embroidery?'pricing.embroidery-current':'pricing.book-guide',embroidery?'Rates for the existing embroidery price book. Other services and saved documents are unchanged.':'These are existing service and quote rates.')}</p></div><a class="btn ghost" href="#/pricing/profiles">${th('pricing.settings-back','Decoration settings')}</a></div>
    ${serviceCard(selected)}<div class="card" id="pm-matrix-card"><div class="card-b dim">${th('pricing.load-matrix','Loading your price matrix…')}</div></div></div>`
    wireBook(b);guardPricebookLeave();loadMatrix(selected.name);return
  }
  app.innerHTML = `<div class="stack">
    ${chartTabs()}
    <div class="card"><div class="card-h"><h3>${th("pricing.book","Your prices")}</h3><div class="spacer"></div>
      <span class="dim" data-pb-service-count style="font-size:11px">${th("pricing.services","{count} services",{count:b.services.length})}</span></div>
      <div class="card-b">
        <p class="dim" style="font-size:12.5px;line-height:1.6">${th("pricing.book-guide","These are existing service and quote rates. Edit only the values you want to use; existing saved documents and calculation profiles are unchanged.")}</p>
        <p class="dim" style="font-size:12.5px;line-height:1.6;margin-top:10px">${settingH("settings-extra.pricing.k2563358a18f6","Sell something this calculator has never modelled — mug printing, laser engraving, banners by the square foot? Build a")} <a href="#/matrices">${settingH("settings-extra.pricing.ke3be5b721bc0","price matrix of your own")}</a>${settingH("settings-extra.pricing.k209d504cae66",": any name, your row and column headings, your prices.")}</p>
      </div></div>

    ${feePresetsCard(fees)}
    <div class="card" id="pm-matrix-card"><div class="card-b dim" style="font-size:12.5px">${th("pricing.load-matrix","Loading your price matrix…")}</div></div>

    ${b.services.map(serviceCard).join('')}
    <div class="card"><div class="card-h"><h3>${th("pricing.add-service","Add a service")}</h3></div>
      <div class="card-b">
        <p class="dim" style="font-size:12.5px;margin-bottom:12px">${settingH("settings-extra.pricing.k8719652d20de","Puff embroidery, sublimation, foil, rhinestones — anything you sell.")}</p>
        <div class="grid2">
          <div class="field"><label for="pb-new-name">${th("pricing.name","Name")}</label><input class="input" id="pb-new-name" placeholder="${th("pricing.ph-service","e.g. Puff Embroidery")}"></div>
          <div class="field"><label for="pb-new-axis">${th("pricing.prices-on","Prices on")}</label><select class="input" id="pb-new-axis">
            ${b.axes.map((a) => `<option value="${a.key}">${esc(axisText(a.key,a.label))}</option>`).join('')}
          </select></div>
        </div>
        <div class="grid2">
          <div class="field"><label for="pb-new-base">${th("pricing.base","Base rate ({currency}/piece)",{currency:shopSymbol()})}</label><input class="input" id="pb-new-base" type="number" step="0.01" value="5.00"></div>
          <div class="field"><label for="pb-new-fee">${th("pricing.setup","Setup fee ({currency})",{currency:shopSymbol()})}</label><input class="input" id="pb-new-fee" type="number" step="0.01" value="0"></div>
        </div>
        <button class="btn sm" id="pb-add" type="button">${th("pricing.add","Add service")}</button>
      </div></div>
  </div>`
  wireBook(b)
  loadMatrix()
}

/**
 * The matrix redraw after a save used to be an unconditional `setTimeout(() => loadMatrix(), 600)`.
 * On a grid of up to 8 quantity bands × 14 colour counts, carrying straight on to the next cell
 * after clicking Save is the natural motion — and 600 ms in, the grid was rebuilt from the server
 * and that half-typed cell silently reverted. For a keyboard user it also destroyed focus on every
 * save. The redraw only exists to repaint the pm-custom markers, so it can wait until the shop has
 * stopped typing in the grid.
 */
function reloadMatrixUnlessTyping() {
  const card=$('#pm-matrix-card'),seq=mxLoad,service=mxState.service
  setTimeout(() => {
    const a = document.activeElement
    if (!card?.isConnected||$('#pm-matrix-card')!==card||seq!==mxLoad||service!==mxState.service||mxDirty||mxBusy||a&&a.closest?.('.pm-editable')) return
    loadMatrix()
  }, 600)
}

let bookBound = false
let bookData = null
function wireBook(b) {
  bookData = b
  if (bookBound) return
  bookBound = true
  onOnce($('#view'), '#pm-tabs button', (e, el) => leaveMatrix(() => loadChart(el.dataset.c)))
  onOnce($('#view'), '#fee-new', () => editFeePreset())
  onOnce($('#view'), '[data-fee-edit]', (_e, el) => {
    const preset = feeData.items.find((p) => p.id === Number(el.dataset.feeEdit))
    if (preset) editFeePreset(preset)
  })
  onOnce($('#view'), '[data-fee-toggle]', async (_e, el) => {
    const preset = feeData.items.find((p) => p.id === Number(el.dataset.feeToggle))
    if (!preset) return
    el.disabled = true
    try { await api.put(`/api/fee-presets/${preset.id}`, { archived: !preset.archived }); await refreshFeePresets(); toast(preset.archived ? t("pricing.fee-restored","Fee restored") : t("pricing.fee-archived-toast","Fee archived")) }
    catch (e) { toast(e.message, true); el.disabled = false }
  })

  const readCard = (card) => {
    const g = (f) => card.querySelector(`[data-f="${f}"]`)?.value
    const label = (g('setupLabel') || '').trim()
    const service=bookData.services.find(x=>x.name===card.dataset.svc)
    return {
      axis: service?.axis,unitSize:service?.unitSize,pressFee:service?.pressFee,
      base: g('base'), perUnit: service?.axis==='area'?U().read(g('perUnit'),'areaRate',service.perUnit):g('perUnit'), minPerPiece: g('minPerPiece'),
      setup: { label: label || null, fee: g('setupFee'), per: g('setupPer'),note:service?.setup?.note },
    }
  }
  const rememberService=fresh=>{
    const i=bookData.services.findIndex(s=>s.name===fresh.name)
    if(i>=0)bookData.services[i]=fresh
  }
  const dirtyService=(_e,el)=>{if(el.closest('.pb-svc')?.dataset.svc===focusedBookService)targetedRateDirty=true}
  onOnce($('#view'),'.pb-svc input, .pb-svc select',dirtyService,'input')
  onOnce($('#view'),'.pb-svc input, .pb-svc select',dirtyService,'change')
  onOnce($('#view'), '.pb-save', async (_e, el) => {
    const card=el.closest('.pb-svc'),name=card.dataset.svc,note=card.querySelector('.pb-note'),revision=card.dataset.rateRevision,compare=card.querySelector('[data-pb-refresh]')
    if(!revisionOk(revision)){note.textContent=reloadText();compare.hidden=false;return}
    const payload=readCard(card),unlock=lockControls(card)
    note.textContent=t("pricing.saving","Saving…");compare.hidden=true
    try {
      const result=await api.put('/api/pricebook',{services:{[name]:payload},expected:{services:{[name]:revision}}})
      if(!card.isConnected)return
      card.dataset.rateRevision=result.rate_revisions?.[name]||''
      card.dataset.matrixRevision=result.matrix_revisions?.[name]||''
      if(name===focusedBookService)targetedRateDirty=false
      try{
        const fresh=(await api.get('/api/pricebook')).services.find(s=>s.name===name)
        if(fresh&&card.isConnected){
          rememberService(fresh);card.outerHTML = serviceCard(fresh)
          const again=$(`.pb-svc[data-svc="${CSS.escape(name)}"] .pb-note`, $('#view'))
          if(again)again.textContent=t("pricing.service-saved","{name} saved — your quotes use this now.",{name:serviceName(fresh)})
        }
      }catch{if(card.isConnected)note.textContent=t('pricing.saved-reload','Rates saved. Reload the price book to verify the current values.')}
      if(card.isConnected)note.textContent=t("pricing.service-saved","{name} saved — your quotes use this now.",{name})
      announce(t("pricing.service-saved","{name} saved — your quotes use this now.",{name}))
      if(name===mxState.service&&!mxDirty&&!mxBusy&&$('#pm-matrix-card'))loadMatrix(name)
    } catch(err) {
      if(!card.isConnected)return
      const msg=priceConflict(err)?conflictText():err.message
      note.textContent=msg
      if(priceConflict(err))compare.hidden=false
      announce(t("pricing.service-not-saved","{name} was not saved. {error}",{name,error:msg}),true)
    } finally {unlock()}
  })
  onOnce($('#view'),'[data-pb-refresh]',async (_e,el)=>{
    const card=el.closest('.pb-svc'),name=card.dataset.svc,note=card.querySelector('.pb-note'),unlock=lockControls(card)
    try{
      const data=await api.get('/api/pricebook'),fresh=data.services.find(s=>s.name===name)
      if(!card.isConnected)return
      if(!fresh){note.textContent=t('pricing.service-disappeared','This service no longer exists. Your unsaved fields remain on screen.');return}
      const field=key=>card.querySelector('[data-f="'+key+'"]'),value=key=>field(key)?.value,label=key=>field(key)?.labels?.[0]?.textContent?.trim()||key,charged=per=>t('pricing.'+(per==='color'?'color':'design'),per)
      const rows=[['base',fresh.base],['perUnit',fresh.axis==='area'?U().input(fresh.perUnit,'areaRate'):fresh.perUnit],['minPerPiece',fresh.minPerPiece],['setupFee',fresh.setup?.fee],['setupLabel',fresh.setup?.label],['setupPer',charged(fresh.setup?.per)]].map(([key,remote])=>[label(key),key==='setupPer'?charged(value(key)):value(key),remote])
      rows.unshift([t('pricing.prices-on','Prices on'),axisText(bookData.services.find(s=>s.name===name)?.axis,''),axisText(fresh.axis,fresh.axisLabel)])
      modal({title:t('pricing.compare-rates','Compare saved rates'),body:`<p class="dim">${th('pricing.compare-rates-hint','Your input is not saved. Reloading will replace only the rate fields on this card; select Cancel to keep your draft.')}</p><div class="tbl-wrap"><table class="table"><thead><tr><th>${th('pricing.rate-field','Parameter')}</th><th>${th('pricing.rate-draft','Your input')}</th><th>${th('pricing.rate-current','Saved now')}</th></tr></thead><tbody>${rows.map(([label,local,remote])=>`<tr><th scope="row">${esc(label)}</th><td>${esc(local??'—')}</td><td>${esc(remote??'—')}</td></tr>`).join('')}</tbody></table></div>`,footer:`<button class="btn ghost" data-close>${th('pricing.fee-cancel','Cancel')}</button><button class="btn" type="button" id="pb-use-saved">${th('pricing.use-saved-rates','Load saved rates')}</button>`,onMount:bg=>{
        $('#pb-use-saved',bg).onclick=()=>{if(!card.isConnected)return closeModal();rememberService(fresh);card.outerHTML = serviceCard(fresh);if(name===focusedBookService)targetedRateDirty=false;closeModal();if(name===mxState.service&&!mxDirty&&!mxBusy)loadMatrix(name)}
      }})
    }catch(err){if(card.isConnected)note.textContent=err.message}finally{unlock()}
  })
  // One click, next to Save, destroyed a custom service AND every price in its matrix out of
  // settings.price_book — 48 cells, measured — with no confirm, no undo and no restore route
  // anywhere in the product. Six comparable deletes in this app confirm first; this was one of
  // three that did not.
  onOnce($('#view'), '.pb-reset', (e, el) => {
    const card=el.closest('.pb-svc'),name=card.dataset.svc,revision=card.dataset.matrixRevision,token=routeToken()
    if(!revisionOk(revision))return toast(reloadText(),true)
    const custom = el.dataset.custom === '1'
    confirmModal(
      custom ? t("pricing.delete-service-confirm","Delete “{name}”?",{name}) : t("pricing.reset-service-confirm","Reset {name} to stock rates?",{name}),
      custom
        ? t("pricing.service-delete-detail","“{name}” and its prices will be deleted. Existing estimates and invoices keep their prices. This cannot be undone.",{name})
        : t("pricing.reset-service-detail","Every rate you changed on {name} returns to stock. Custom services are unaffected. This cannot be undone.",{name}),
      async () => {
        if(!card.isConnected||!routeIsCurrent(token))return
        const unlock=lockControls(card),note=card.querySelector('.pb-note')
        try {
          await api.del(`/api/pricebook?name=${encodeURIComponent(name)}&expected_revision=${encodeURIComponent(revision)}`)
          toast(custom?t("pricing.service-deleted","{name} deleted",{name}):t("pricing.service-reset","{name} reset",{name}))
          if(!card.isConnected||!routeIsCurrent(token))return
          // Reset changes the whole selected service and its matrix. Its prior
          // displayed tokens cannot be used until an explicit fresh read.
          card.dataset.rateRevision='';card.dataset.matrixRevision=''
          if(name===focusedBookService)targetedRateDirty=false
          const matrixSelected=name===mxState.service
          if(matrixSelected){
            ++mxLoad;mxState.revision='';mxState.bandsRevision=''
            if(mxDirty&&$('#mx-note'))$('#mx-note').textContent=t('pricing.matrix-reset-draft','Saved rates for this matrix were reset. Your unsaved cell values remain on screen; refresh before saving.')
          }
          try{
            const fresh=(await api.get('/api/pricebook')).services.find(s=>s.name===name)
            if(!card.isConnected||!routeIsCurrent(token))return
            // Do not call loadBook: the other service cards can contain unsaved
            // edits, even when this particular reset was explicitly confirmed.
            if(fresh){rememberService(fresh);card.outerHTML = serviceCard(fresh)}
            else{
              bookData.services=bookData.services.filter(s=>s.name!==name);card.remove()
              const selector=$('#mx-svc');if(selector)[...selector.options].find(o=>o.value===name)?.remove()
              const count=$('[data-pb-service-count]');if(count)count.textContent=t("pricing.services","{count} services",{count:document.querySelectorAll('.pb-svc').length})
            }
            if(matrixSelected&&name===mxState.service&&!mxDirty&&!mxBusy)await loadMatrix(name)
          }catch{
            if(card.isConnected&&routeIsCurrent(token)){
              note.textContent=t('pricing.reset-reload-failed','The reset succeeded, but current rates could not be loaded. Compare the saved rates before editing again.')
              card.querySelector('[data-pb-refresh]').hidden=false
              // The matrix read may still succeed independently. Otherwise loadMatrix
              // displays only its refresh action, never an old writable grid.
              if(matrixSelected&&name===mxState.service&&!mxDirty&&!mxBusy)await loadMatrix(name)
            }
          }
        } catch(err){
          toast(priceConflict(err)?conflictText():err.message,true)
          if(priceConflict(err)&&card.isConnected)card.querySelector('[data-pb-refresh]').hidden=false
        }finally{unlock()}
      },
      custom ? t('pricing.delete-action','Delete') : t('pricing.reset-action','Reset'))
  })
  onOnce($('#view'), '#mx-svc', (_e, el) => leaveMatrix(() => loadMatrix(el.value)), 'change')
  onOnce($('#view'), '#mx-colors', (_e, el) => leaveMatrix(() => loadMatrix(null, Number(el.value) || 8)), 'change')
  onOnce($('#view'),'#pb-mx-refresh',()=>leaveMatrix(()=>loadMatrix()))
  onOnce($('#view'), '#mx-save', async () => {
    const card=$('#pm-matrix-card'),note=$('#mx-note'),service=mxState.service,revision=mxState.revision,seq=mxLoad
    if(mxBusy||!card)return
    if(!revisionOk(revision)){note.textContent=reloadText();return}
    let cells
    try{cells=collectMatrixCells()}catch(err){note.textContent=err.message;announce(err.message,true);return}
    const unlock=lockControls(card);mxBusy=true;note.textContent=t("pricing.saving","Saving…")
    try {
      const r=await api.put('/api/pricebook',{matrices:{[service]:cells},expected:{matrices:{[service]:revision}}})
      if(!card.isConnected||mxState.service!==service||seq!==mxLoad)return
      mxState.revision=r.matrix_revisions?.[service]||'';mxState.bandsRevision=r.bands_revision||''
      const svc=[...document.querySelectorAll('.pb-svc')].find(el=>el.dataset.svc===service)
      if(svc&&svc.dataset.rateRevision===r.rate_revisions?.[service])svc.dataset.matrixRevision=mxState.revision
      mxDirty = false
      note.innerHTML = `<span style="color:var(--accent)">${th("pricing.matrix-saved-count","Saved. Custom cells: {count} — your quotes use these now.",{count:r.cells})}</span>`
      announce(note.textContent);reloadMatrixUnlessTyping()
    } catch(err){
      if(card.isConnected){note.textContent=priceConflict(err)?t('pricing.matrix-conflict','The current matrix or rates changed. Your values remain on screen. Refresh only after saving your draft values separately.'):err.message;announce(note.textContent,true)}
    } finally {mxBusy=false;unlock()}
  })
  // The id is namespaced to this screen, and must stay that way. This is delegated on #view — the
  // app shell's one permanent <main>, which onOnce never unbinds — and matrices.js renders its OWN
  // <input type="file"> for a different importer inside that same #view. `change` bubbles, so
  // while both spelled the id mx-file, importing a sheet into a CUSTOM matrix ALSO ran this
  // handler: it POSTed the file to /api/pricebook/import under the last-viewed price-book service
  // and overwrote that service's matrix and the shop's global quantity bands. A mug sheet's
  // headings parse cleanly as units and bands, so it succeeded silently, and the shop's real
  // screen-print price book was gone. bin/gate.mjs now fails the build for any id delegated on the
  // shell that another screen also renders.
  onOnce($('#view'), '#pb-mx-file', async (_e, el) => {
    const file=el.files&&el.files[0];if(!file)return
    const card=$('#pm-matrix-card'),note=$('#mx-note'),service=mxState.service,revision=mxState.revision,bandsRevision=mxState.bandsRevision,seq=mxLoad
    if(mxBusy||!card){el.value='';return}
    if(mxDirty||!revisionOk(revision)||!revisionOk(bandsRevision)){note.textContent=mxDirty?t('pricing.import-dirty','Save or discard your unsaved matrix edits before importing.'):reloadText();el.value='';return}
    const unlock=lockControls(card);mxBusy=true;note.textContent=t("pricing.reading","Reading your sheet…")
    try{
      const fd=new FormData();fd.append('file',file);fd.append('service',service)
      const r=await api.req('POST','/api/pricebook/import',fd)
      if(!card.isConnected||mxState.service!==service||mxState.revision!==revision||mxDirty||seq!==mxLoad)return
      const result=await api.put('/api/pricebook',{matrices:{[service]:r.cells},...(r.bands?{bands:r.bands}:{}),expected:{matrices:{[service]:revision},...(r.bands?{bands:bandsRevision}:{})}})
      if(!card.isConnected||mxState.service!==service||seq!==mxLoad)return
      // An import changes cells not displayed in the previous grid. Its revision
      // cannot authorize that old grid: keep it locked and invalidate until the
      // fresh server read has actually rendered the imported data.
      mxState.revision='';mxState.bandsRevision=''
      const cols=(r.unnamed_columns||[]).filter(Boolean)
      let msg,tone='var(--accent)'
      if(r.skipped>0){
        const which=cols.length?' '+t('pricing.import-columns','Columns: {columns}.',{columns:cols.join(', ')}):''
        msg=t("pricing.import-partial","Imported prices: {filled}. Skipped: {skipped}. Column headings must be numbers of colors, stitches or sizes.",{filled:r.filled,skipped:r.skipped})+which
        tone='var(--amber)';announce(msg, true)
      }else{
        msg=t("pricing.import-success","Imported prices: {count} from your sheet.",{count:r.filled});announce(msg)
      }
      note.textContent=msg
      const loaded=await loadMatrix(service,undefined,{text:msg,tone})
      if(loaded&&card.isConnected&&mxState.revision===result.matrix_revisions?.[service]){
        const svc=[...document.querySelectorAll('.pb-svc')].find(el=>el.dataset.svc===service)
        if(svc&&svc.dataset.rateRevision===result.rate_revisions?.[service])svc.dataset.matrixRevision=mxState.revision
      }
    }catch(err){if(card.isConnected){note.textContent=priceConflict(err)?conflictText():err.message;announce(note.textContent,true)}}
    finally{mxBusy=false;unlock();el.value=''}
  }, 'change')
  onOnce($('#view'), '#pb-add', async () => {
    const name = $('#pb-new-name').value.trim()
    if (!name) return toast(t("pricing.give-name","Give the service a name"))
    const key=name.slice(0,40),token=routeToken(),source=$('#pb-new-name')
    if(!revisionOk(bookData?.bands_revision))return toast(reloadText(),true)
    const existing={[key]:{axis:$('#pb-new-axis').value,base:$('#pb-new-base').value,perUnit:0,minPerPiece:$('#pb-new-base').value,setup:{label:Number($('#pb-new-fee').value)>0?'Setup':null,fee:$('#pb-new-fee').value,per:'design'}}}
    try{await api.put('/api/pricebook',{services:existing,expected:{services:{[key]:null}}});toast(t("pricing.service-added","{name} added",{name}));if(source.isConnected&&routeIsCurrent(token))loadBook()}
    catch(err){toast(priceConflict(err)?t('pricing.service-name-conflict','A service or saved rates already use this name. Choose a different name.'):err.message,true)}
  })
}

/* ---------- editable price matrix — the shop's OWN cell prices win over the calculator ---------- */
let mxState={service:null,colors:8,revision:'',bandsRevision:''},mxBusy=false,mxLoad=0
async function loadMatrix(service,colors,notice=null){
 const card=$('#pm-matrix-card');if(!card)return false
 const seq=++mxLoad,unlock=lockControls(card),current=()=>seq===mxLoad&&card.isConnected&&$('#pm-matrix-card')===card
 if(service)mxState.service=service
 if(colors)mxState.colors=colors
 // Never allow a revision on a partially loaded or failed matrix.
 mxState.revision='';mxState.bandsRevision=''
 try{
  const qs=new URLSearchParams({colors:String(mxState.colors)})
  if(mxState.service)qs.set('service',mxState.service)
  const r=await api.get(`/api/pricebook/matrix?${qs}`)
  if(!current())return false
  mxState.service=r.matrix.service
  renderMatrix(card,r)
  mxState.revision=r.matrix_revision||'';mxState.bandsRevision=r.bands_revision||''
  if(notice){const note=$('#mx-note',card);if(note){note.textContent=notice.text;note.style.color=notice.tone}}
  return true
 }catch{
  if(current()){
   mxState.revision='';mxState.bandsRevision=''
   card.innerHTML=`<div class="card-b dim">${notice?'<p role="status">'+esc(notice.text)+'</p>':''}<p role="alert">${th('pricing.matrix-reload-failed','Could not load the current matrix. Refresh before editing.')}</p><button type="button" class="btn ghost sm" id="pb-mx-refresh">${th('pricing.refresh-matrix','Refresh matrix')}</button></div>`
  }
  return false
 }finally{if(seq===mxLoad)unlock()}
}

function renderMatrix(card, r) {
  const m = r.matrix
  const focused=new URLSearchParams(location.hash.split('?')[1]||'').get('service')===m.service
  const isColors = m.axis === 'colors'
  // Every one of these cells is a real sell price the app quotes from — "your number beats the
  // calculator" — and up to 8 quantity bands × 14 colour counts is 112 of them. Unlabelled, a
  // screen reader calls each one "edit text, blank", with no way to know whether you are typing
  // the 24-piece 3-colour price or the 500-piece 1-colour price. matrices.js labels the identical
  // grid; this one, the one the price book itself uses, never did.
  const colName = (c) => (isColors ? t('pricing.matrix-colors','Colors: {count}',{count:c}) : String(c))
  const commaDecimal = new Intl.NumberFormat(shopLocale()).formatToParts(1.1).find(p=>p.type==='decimal')?.value===','
  const priceText = n => Number(n).toFixed(2).replace('.',commaDecimal?',':'.')
  const head = m.cols.map((c) => `<th scope="col">${isColors ? th('pricing.count-colors','{count} col.',{count:c}) : esc(String(c))}</th>`).join('')
  const body = m.rows.map((row) => `<tr>
    <th class="pm-qty" scope="row">${row.qty}+</th>
    ${row.cells.map((price, i) => `<td class="pm-cell ${row.custom[i] ? 'pm-custom' : ''}">
      <input class="pm-in" data-cell="${bandKey(m, row.qty)}|${m.cols[i]}" type="text" inputmode="decimal" autocomplete="off" spellcheck="false"
        aria-label="${th("pricing.matrix-cell","{qty}+ pieces, {column}",{qty:row.qty,column:colName(m.cols[i])})}"
        value="${row.custom[i] ? priceText(price) : ''}" placeholder="${priceText(price)}"></td>`).join('')}
  </tr>`).join('')
  card.innerHTML = `<div class="card-h"><h3>${th("pricing.matrix","Your price matrix")}</h3><div class="spacer"></div>
      <span class="dim" style="font-size:11px">${th("pricing.override","your number beats the calculator")}</span></div>
    <div class="card-b">
      <p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:12px">${m.axis==='stitches'?th('pricing.embroidery-matrix-help','Quantity by stitch count. Enter your own price to override the existing price-book calculation; a blank cell uses the calculated rate.'):settingH("settings-extra.pricing.ke246e3090e29","Type your real price into any cell and that exact number is what quotes use for that quantity and color count, even if it doesn't match the calculator. Leave a cell blank to let the calculator fill it. Or upload your existing price sheet.")}</p>
      <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px">
        ${!focused?`<div class="field" style="margin:0"><label for="mx-svc" style="font-size:11px">${th("pricing.service","Service")}</label>
          <select class="input" id="mx-svc">${r.services.map((sv) => `<option value="${esc(sv)}" ${sv === m.service ? 'selected' : ''}>${esc(serviceName(bookData?.services?.find(x=>x.name===sv)||{name:sv,custom:true}))}</option>`).join('')}</select></div>`:''}
        ${isColors ? `<div class="field" style="margin:0"><label for="mx-colors" style="font-size:11px">${th("pricing.press-colors","Colors on your press")}</label>
          <input class="input" id="mx-colors" type="number" min="1" max="14" value="${m.cols.length}" style="width:90px"></div>` : ''}
        <div class="spacer"></div>
        <label class="btn ghost sm" style="cursor:pointer">${th("pricing.upload","Upload price sheet")}<input type="file" id="pb-mx-file" accept=".csv,text/csv,text/plain" style="display:none"></label>
        <button class="btn ghost sm" id="pb-mx-refresh" type="button">${th('pricing.refresh-matrix','Refresh matrix')}</button>
        <button class="btn sm" id="mx-save" type="button">${th("pricing.save-matrix","Save matrix")}</button>
      </div>
      <p class="pm-matrix-scroll-hint dim">${th('pricing.matrix-scroll-hint','Scroll the table sideways to see more columns.')}</p>
      <div class="tbl-wrap pm-matrix-scroll" tabindex="0" role="region" aria-label="${th('pricing.matrix','Your price matrix')}"><table class="pm-table pm-editable" style="--pm-cols:${m.cols.length}">
        <thead><tr><th>${th("pricing.qty","Qty")} &darr; / ${isColors ? th("pricing.colors","Colors") : th("pricing.units","Units")} &rarr;</th>${head}</tr></thead>
        <tbody>${body}</tbody></table></div>
      <div id="mx-note" class="dim" role="status" aria-live="polite" aria-atomic="true" style="font-size:12px;margin-top:10px"></div>
    </div>`
  // The card is rebuilt from the server on every load, so the freshly drawn grid is clean and the
  // listeners go on the cells this render just made.
  mxDirty = false
  for (const i of card.querySelectorAll('.pm-in')) i.addEventListener('input', () => { mxDirty = true; i.removeAttribute('aria-invalid') })

  /* The paths the app DOES control: the sidebar, the tabbar, the `g` keyboard shortcuts and the
   * browser's Back button. Every one of them is a hash change, and a hash change fires no
   * beforeunload — so the listener below never saw any of them. This is the choke point that does.
   * Refusing owns re-issuing the navigation once the shop has answered. */
  guardPricebookLeave()
}

/* -------------------------------------------------------------------------------------------------
 * The grid holds up to 8 quantity bands × 14 colour counts = 112 real sell prices, and nothing is
 * on the server until Save matrix. Three controls sitting directly above it — the Service select,
 * the "Colours on your press" box and every tab in #pm-tabs — called loadMatrix()/loadChart(),
 * which overwrite the card from the SERVER. A shop that went down the grid typing its real rates
 * and then changed the Service to check the embroidery sheet lost the lot: no confirm, no toast,
 * no undo. These are the numbers every quote, Autopilot and the Slack quick-quote price from, and
 * the card itself says "your number beats the calculator".
 *
 * views/matrices.js already ships this guard for its own grid, and reloadMatrixUnlessTyping()
 * above shows the shape was known — it just only covered the redraw the SAVE schedules.
 * ---------------------------------------------------------------------------------------------- */
function guardPricebookLeave(){
  guardLeave(to=>{
    if (!mxDirty && !targetedRateDirty) return true
    confirmModal(t("pricing.leave-prices","Leave these prices?"),t('pricing.leave-all-rates','Unsaved rate or matrix changes will be discarded.'),()=>{mxDirty=false;targetedRateDirty=false;go(to)},t("pricing.discard","Discard changes"))
    return false
  })
}
let mxDirty = false

/** Run `next` — but not over prices the shop has typed and not saved. */
function leaveMatrix(next) {
  if (!mxDirty) return next()
  confirmModal(t("pricing.leave-prices","Leave these prices?"),
    t("pricing.change-text","The prices you typed into the grid have not been saved. Changing this discards them."),
    () => { mxDirty = false; next() }, t("pricing.discard","Discard changes"))
}

// The band-min for a qty (mirrors the server key) — the matrix rows are already band mins, so use qty.
const bandKey = (m, qty) => qty

function collectMatrixCells() {
  const cells = {}
  let invalid=null
  document.querySelectorAll('#pm-matrix-card .pm-in').forEach((i) => {
    const v=parseMatrixPrice(i.value)
    if(v===null){i.setAttribute('aria-invalid','true');invalid ||= i}
    else {i.removeAttribute('aria-invalid');cells[i.dataset.cell]=v}
  })
  // Validate ALL cells before writing anything. A malformed cell must not be sent
  // as NaN (JSON null, which would clear a real price) or quietly lose a comma.
  if(invalid){invalid.focus();invalid.scrollIntoView({block:'nearest',inline:'nearest'});throw Error(t('pricing.matrix-cell-invalid','Check {cell}: enter a non-negative price with up to two decimal digits.',{cell:invalid.getAttribute('aria-label')}))}
  return cells
}

function wireTabs() {
  on($('#pm-tabs'), '[data-c]', (_e, t) => loadChart(t.dataset.c))
}

/**
 * The embroidery and DTF cards. Same shape as the screen-print grid — quantity down the side, the
 * thing that actually drives the price across the top — but no margin colouring, because these are
 * sell-price cards a shop reads off to a customer rather than a costing model.
 */
function pmGroup(title, fields) { return `<fieldset class="pm-group"><legend>${title}</legend><div class="pm-group-grid">${fields.join('')}</div></fieldset>` }

function publishPricingPreview(html, resultOnly) {
  const view = $('#view')
  if (!resultOnly) { view.innerHTML = html; return }
  const fresh = document.createElement('template'); fresh.innerHTML = html
  const result = view.querySelector('#pm-result')
  const next = fresh.content.querySelector('#pm-result')
  if (result && next) result.replaceWith(next)
  const margin = view.querySelector('#pm-margin-floor')
  const nextMargin = fresh.content.querySelector('#pm-margin-floor')
  if (margin && nextMargin) margin.textContent = nextMargin.textContent
}

// A recalculation is a read-only preview. Updating the whole page on blur erased the
// caret in the next field, and a slow older response could display the wrong price.
function wirePreview(read, redraw) {
  const controls = $('#view .pm-controls'), status = $('#pm-preview-status')
  let revision = 0
  const recompute = async () => {
    const request = ++revision, q = read(controls)
    status.textContent = t('pricing.recalculating','Recalculating preview…')
    controls.setAttribute('aria-busy','true')
    try {
      const r = await api.get(`/api/pricing/matrix?${q}`)
      if (!controls.isConnected || request !== revision) return
      state = Object.fromEntries([...q].filter(([key]) => key !== 'chart'))
      redraw(r.matrix, r.defaults)
      status.textContent = t('pricing.preview-only','Preview only. These changes do not save prices.')
    } catch (e) {
      if (!controls.isConnected || request !== revision) return
      status.textContent = t('pricing.preview-error','Could not update the preview. Check the values and try again.')
      toast(e.message, true)
    } finally { if (controls.isConnected && request === revision) controls.removeAttribute('aria-busy') }
  }
  controls.querySelectorAll('[name]').forEach(el => { el.onchange = recompute })
}
const pmStatus=()=>`<p class="pm-preview-status" id="pm-preview-status" role="status">${th('pricing.preview-only','Preview only. These changes do not save prices.')}</p>`

function renderChart(m, resultOnly = false) {
  const emb = m.kind === 'embroidery'
  const cols = emb ? m.stitchCounts.map((s) => new Intl.NumberFormat(shopLocale()).format(s)) : m.sizes.map((z) => {if(!U().metric)return z.label;const n=String(z.label).match(/[0-9]+(?:\.[0-9]+)?/g);return n?.length===2?U().size(Number(n[0]),Number(n[1])):U().show(z.sqIn,'area')})
  const controls = emb
    ? [num('garment', th("pricing.control-1","Blank cost {currency}",{currency:shopSymbol()}), th("pricing.control-12","per piece")), num('markup', th("pricing.control-2","Markup ×"), th("pricing.control-13","on the blank")),
       num('rate_1k', th("pricing.control-3","Per 1,000 stitches {currency}",{currency:shopSymbol()}), th("pricing.control-14","your stitch rate"), '0.05'),
       num('min_charge', th("pricing.control-4","Minimum {currency}",{currency:shopSymbol()}), th("pricing.control-15","per piece floor"), '0.5'),
       num('digitizing', th("pricing.control-5","Digitizing {currency}",{currency:shopSymbol()}), th("pricing.control-16","one-time setup"), '1')]
    : [num('garment', th("pricing.control-1","Blank cost {currency}",{currency:shopSymbol()}), th("pricing.control-12","per piece")), num('markup', th("pricing.control-2","Markup ×"), th("pricing.control-13","on the blank")),
       num('per_sq_in', th("units.area-price","Price / {unit} {currency}",{unit:U().unit("areaRate"),currency:shopSymbol()}), th("pricing.control-17","printed film"), '0.005'),
       num('press_fee', th("pricing.control-7","Pressing {currency}",{currency:shopSymbol()}), th("pricing.control-18","per piece labor"), '0.25'),
       num('min_charge', th("pricing.control-4","Minimum {currency}",{currency:shopSymbol()}), th("pricing.control-15","per piece floor"), '0.5')]

  const markup = `<div class="stack" style="max-width:1040px">
    ${chartTabs()}
    <div class="card">
      <div class="card-h"><h3>${th("pricing.chart-title","{method} price card",{method:emb?t("pricing.tab-embroidery","Embroidery"):"DTF"})}</h3><div class="spacer"></div>
        <span class="pill">${th("pricing.breaks","quantity breaks built in")}</span></div>
      <div class="card-b">
        <p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:14px">${emb
          ? th("pricing.embroidery-explain","Embroidery is priced by stitch count, not colors. Set the rate per 1,000 stitches. Digitizing is a one-time charge on the first order.")
          : th("units.dtf-price-explain","DTF is sold by the {unit} of printed film, plus pressing labor per piece. Set your area rate and pressing fee.",{unit:U().unit("areaRate")})}
          ${th("pricing.price-card-helper","Decoration price drops as the run grows; the blank and the pressing don't.")}</p>
        <div class="pm-controls">${pmGroup(th("pricing.group-product","Blank and markup"),controls.slice(0,2))}${pmGroup(th("pricing.group-operation","Decoration and setup"),controls.slice(2))}</div>
        ${pmStatus()}
      </div>
    </div>

    <div class="card" id="pm-result">
      <div class="card-h"><h3>${th("pricing.per-piece","Per-piece price")}</h3><div class="spacer"></div>
        <span class="dim" style="font-size:11.5px">${th("pricing.blank-included","blank {money} included",{money:money(m.blank)})}</span></div>
      <div class="card-b">
        <div class="tbl-wrap"><table class="pm-table">
          <thead><tr><th>${th("pricing.qty","Qty")} ↓ / ${emb ? th("pricing.stitches","Stitches") : th("pricing.size","Size")} →</th>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
          <tbody>${m.rows.map((r) => `<tr>
            <th class="pm-qty">${r.qty}+<div class="dim" style="font-weight:400;font-size:10px">${th("pricing.off","{pct}% off deco",{pct:Math.round((1-r.factor)*100)})}</div></th>
            ${r.cells.map((c) => `<td class="pm-cell">
              <div class="pm-price">${money(c.perPiece)}</div>
              <div class="pm-margin">${emb ? th("pricing.stitch-cost","{amount} stitching",{amount:money(c.decoration)}) : th("pricing.film-cost","{amount} film",{amount:money(c.film)})}</div>
            </td>`).join('')}
          </tr>`).join('')}</tbody>
        </table></div>
        <p class="dim" style="font-size:11.5px;margin-top:12px;line-height:1.6">${emb
          ? th("pricing.digitizing-note","Add {amount} digitizing once per new design. Re-orders of the same file skip it.",{amount:money(m.inputs.digitizingFee)})
          : th("pricing.pressing-note","Every price includes {amount} pressing per piece.",{amount:money(m.inputs.pressFee)})}
          ${th("pricing.instant-preview-note","Change any number above and the card re-prices instantly. These are sell prices — nothing here is saved until you edit your defaults in Settings.")}</p>
      </div>
    </div>
  </div>`

  publishPricingPreview(markup,resultOnly)
  if (resultOnly) return
  wirePreview(controls => {
    const q = new URLSearchParams({ chart })
    controls.querySelectorAll('[name]').forEach(el => q.set(el.name, el.name==='per_sq_in'?U().read(el.value,'areaRate',state[el.name]):el.value))
    return q
  }, matrix => renderChart(matrix,true))
  wireTabs()
}

function num(name, label, hint, step = '0.1') {
  return `<div class="pm-input"><label for="pm-${name}">${label}</label>
    <input class="input" id="pm-${name}" aria-describedby="pm-${name}-hint" name="${name}" type="number" inputmode="decimal" step="${name==="per_sq_in"&&U().metric?"any":step}" value="${esc(name==="per_sq_in"?U().input(state[name],"areaRate"):state[name]??"")}">
    <div class="pm-hint" id="pm-${name}-hint">${hint}</div></div>`
}

function render(matrix, defaults, resultOnly = false) {
  const cellClass = (c) => c.belowFloor ? 'pm-cell below' : `pm-cell ${c.verdict}`
  const markup = `<div class="stack" style="max-width:1040px">
    ${chartTabs()}
    <div class="card">
      <div class="card-h"><h3>${th("pricing.pricing-matrix","Pricing matrix")}</h3><span class="pill green" id="pm-margin-floor">${th("pricing.margin-floor","margin floor {pct}%",{pct:matrix.targetMargin})}</span><div class="spacer"></div><button class="btn ghost sm" id="rate-wizard">◱ ${th("pricing.wizard","True shop rate")}</button></div>
      <div class="card-b">
        <p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:14px">${settingH("settings-extra.pricing.kea9f528ebe06","Your whole price grid, generated from")} <strong style="color:var(--txt-2)">${settingH("settings-extra.pricing.k4d040d3f6466","your")}</strong> ${settingH("settings-extra.pricing.kbc9ad145c660","costing — garment, markup, real press time, and the load-bearing")} <strong style="color:var(--txt-2)">${settingH("settings-extra.pricing.k9fd63bf710e1","press-utilization %")}</strong>${settingH("settings-extra.pricing.k4013e68c036c",". Every cell shows the true margin, and anything under your floor is flagged")} <span style="color:var(--red);font-weight:600">${settingH("settings-extra.pricing.k6db7d803e74f","before")}</span> ${settingH("settings-extra.pricing.k485e9007c670","a customer ever asks. Change an assumption and the whole grid re-prices live — no spreadsheet.")}</p>
        <div class="pm-controls">
          ${pmGroup(th("pricing.group-product","Blank and markup"),[
          num('garment', th("pricing.control-1","Blank cost {currency}",{currency:shopSymbol()}), th("pricing.control-12","per piece")),
          num('markup', th("pricing.control-2","Markup ×"), th("pricing.control-13","on the blank"))])}
          ${pmGroup(th("pricing.group-operation-margin","Production costs and target"),[
          num('rate', th("pricing.control-8","Shop rate {currency}/hr",{currency:shopSymbol()}), th("pricing.control-19","loaded")),
          num('util', th("pricing.control-9","Utilization %"), th("pricing.control-20","press-on time"), '1'),
          num('screen_fee', th("pricing.control-10","Screen fee {currency}",{currency:shopSymbol()}), th("pricing.control-21","per color"), '1'),
          num('target', th("pricing.control-11","Margin floor %"), th("pricing.control-22","flag below"), '1')])}
        </div>
        ${pmStatus()}
      </div>
    </div>

    <div class="card" id="pm-result">
      <div class="card-h"><h3>${th("pricing.true-margin","{decoration} · per-piece price & true margin",{decoration:enumText("decoration",matrix.decoration)})}</h3>
        <div class="spacer"></div>
        <span class="pm-legend"><span class="sw good"></span>${th("pricing.healthy","Healthy")} <span class="sw warn"></span>${th("pricing.tight","Tight")} <span class="sw bad"></span>${th("pricing.loss","Losing money")}</span></div>
      <div class="card-b">
        <div class="tbl-wrap"><table class="pm-table">
          <thead><tr><th>${th("pricing.header-screen","Qty ↓ / Colors →")}</th>${matrix.colorCounts.map((c) => `<th>${th("pricing.count-colors","{count} col.",{count:c})}</th>`).join('')}</tr></thead>
          <tbody>${matrix.rows.map((r) => `<tr>
            <th class="pm-qty">${r.qty}</th>
            ${r.cells.map((c) => `<td class="${cellClass(c)}" title="${esc(c.belowFloor ? t('pricing.below-floor-tip','Below your {target}% floor — {margin}',{target:matrix.targetMargin,margin:enumText('margin',c.label)}) : enumText('margin',c.label))}">
              <div class="pm-price">${money(c.perPiece)}</div>
              <div class="pm-margin">${c.margin}%${c.belowFloor ? ' ⚠' : ''}</div>
            </td>`).join('')}
          </tr>`).join('')}</tbody>
        </table></div>
        <p class="dim" style="font-size:11.5px;margin-top:12px;line-height:1.6">${settingH("settings-extra.pricing.k525323a8711f","Margin is figured against real job cost — blanks +")} <strong style="color:var(--txt-2)">${settingH("settings-extra.pricing.k5adee6fa3e7f","press time costed at your rate ÷ utilization")}</strong> ${settingH("settings-extra.pricing.kae640712f420","+ screens + spoilage. That utilization divide is why a 12-piece, 6-color run shows red: the setup eats the run. Most shops price these at a loss and never know.")}</p>
      </div>
    </div>
  </div>`

  publishPricingPreview(markup,resultOnly)
  if (resultOnly) return
  wirePreview(controls => { const q = new URLSearchParams([...controls.querySelectorAll('[name]')].map(el => [el.name,el.value])); q.set('deco',SCREEN_METHOD); return q }, (matrix, defaults) => render(matrix,defaults,true))
  $('#rate-wizard').onclick = () => openRateWizard()
  wireTabs()
}

/**
 * The "True Shop Hourly Rate" wizard — Print Life's signature move. Most shops price off a made-up
 * rate; this derives the real one from actual monthly cost ÷ actual productive hours, then writes
 * it to settings so the whole pricing engine and every margin verdict recalculate from truth.
 */
function openRateWizard() {
  const f = (name, label, val, hint) => `<div class="field"><label for="rate-${name}">${label}</label>
    <input class="input" id="rate-${name}" aria-describedby="rate-${name}-hint" name="${name}" type="number" required min="${name==='staff'?1:name==='hours'?0.01:0}" step="${name==='staff'?1:'any'}" placeholder="${val}" inputmode="${name==='staff'?'numeric':'decimal'}">
    <div class="dim" id="rate-${name}-hint" style="font-size:12px;margin-top:3px">${hint}</div></div>`
  modal({
    title: t("pricing.wizard-title","Calculate your true shop rate"), wide: true,
    body: `<p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:14px">${settingH("settings-extra.pricing.k6e6bd2f90e25","Add up what the shop actually costs to run each month and the hours you actually work. We divide one by the other — that is the real rate your pricing should be built on, not a number you guessed.")}</p><p class="pm-example-note">${th("pricing.example-values","Enter actual values. Use 0 for a cost you do not have; gray examples are only hints.")}</p>
      <fieldset class="pm-rate-group"><legend>${th("pricing.monthly-costs","Monthly expenses")}</legend><div class="grid2">
        ${f('rent', th("pricing.control-23","Rent + facilities / mo")+` (${esc(shopSymbol())})`, 2800, th("pricing.control-24","Lease, insurance, utilities"))}
        ${f('wages', th("pricing.control-25","Total wages / mo")+` (${esc(shopSymbol())})`, 9000, th("pricing.control-26","Everyone who touches production"))}
      </div>
      <div class="grid2">
        ${f('other', th("pricing.control-27","Equipment + software / mo")+` (${esc(shopSymbol())})`, 1200, th("pricing.control-28","Presses, RIP, subscriptions, maintenance"))}
        ${f('owner', th("pricing.control-29","Owner pay / mo")+` (${esc(shopSymbol())})`, 4000, th("pricing.control-30","Pay yourself — it belongs in the rate"))}
      </div></fieldset>
      <fieldset class="pm-rate-group"><legend>${th("pricing.working-time","Working time")}</legend><div class="grid2">
        ${f('staff', th("pricing.control-31","Production people"), 3, th("pricing.control-32","Bodies on the floor"))}
        ${f('hours', th("pricing.control-33","Hours each / week"), 40, th("pricing.control-34","Actual worked hours"))}
      </div></fieldset>
      <div id="rate-out" class="rate-out" role="status" aria-live="polite"></div>`,
    footer: `<button class="btn ghost" data-close>${th("pricing.cancel","Cancel")}</button><button class="btn" id="apply-rate" disabled>${th("pricing.use-rate","Use this rate")}</button>`,
    onMount: (bg) => {
      const button = $('#apply-rate', bg), result = $('#rate-out', bg), fields = $$('input[name]', bg)
      let saving = false
      const calc = () => {
        if (saving) return
        const complete = fields.every(el => el.value.trim()!=='' && el.validity.valid && Number.isFinite(Number(el.value)))
        if (!complete) {
          bg.__rate = null; button.disabled = true
          result.textContent = t('pricing.rate-incomplete','Enter all expenses and positive working time to calculate the rate.')
          return
        }
        const v = (n) => Number($(`[name=${n}]`, bg).value)
        const monthly = v('rent') + v('wages') + v('other') + v('owner')
        const workedHours = v('staff') * v('hours') * 4.33
        const rate = workedHours > 0 ? monthly / workedHours : 0
        if (!Number.isFinite(rate) || rate <= 0 || !Number.isSafeInteger(Math.round(rate)) || Math.round(rate) <= 0) {
          bg.__rate = null; button.disabled = true
          result.textContent = t('pricing.rate-positive','The hourly rate must be a positive number. Check monthly expenses and working time.')
          return
        }
        button.disabled = false
        result.innerHTML = `<div class="rate-big">${money(Math.round(rate))}<span>${settingH("settings-extra.pricing.k5bf90e68c0e4","/ loaded hour")}</span></div>
          <div class="dim" style="font-size:12px;line-height:1.6">${th("pricing.rate-result","{monthly}/mo ÷ {hours} worked hours. The pricing engine then divides this by your utilization percentage.",{monthly:money(monthly),hours:Math.round(workedHours)})} ${th("pricing.rate-rounded","The applied rate is rounded to a whole currency unit.")}</div>`
        bg.__rate = Math.round(rate)
      }
      $$('[name]', bg).forEach((el) => { el.oninput = calc })
      calc()
      button.onclick = async () => {
        if (saving || button.disabled || !Number.isSafeInteger(bg.__rate) || bg.__rate <= 0) return
        const rate = bg.__rate; saving = true; button.disabled = true; fields.forEach(el => {el.disabled = true})
        try {
          await api.put('/api/settings', { shop_hourly_rate: rate })
          closeModal(); toast(t("pricing.rate-saved","Shop rate set to {rate}/hr — matrix recalculated",{rate:money(rate)}))
          pricingView()
        } catch (e) { toast(e.message, true); saving = false; fields.forEach(el => {el.disabled = false}); calc() }
      }
    },
  })
}