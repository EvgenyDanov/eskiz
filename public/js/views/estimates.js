import { enumHtml, enumText } from '../shared/display-labels.js'
import { t as salesT, th as salesH } from '../i18n.js'
import { t as tr, th as trh, tp as trp, tph as trph } from '../i18n.js'
import { duplicateEstimateModal } from '../shared/estimate-duplicate.js'
import { locationPricing, normalizeLocationItem, pickedLocation } from '../shared/location-pricing.js'
import { unsupportedScreenPrintMethods } from '../shared/capacity-scope.js'
import { recipientsPanel, bindRecipientEditor } from '../shared/billing-recipients.js'
import { api, $, $$, el, esc, money, money0, moneyShort, undoable, fmtDate, pill, setPage, empty, toast, go, on, formData, modal, closeModal, confirmModal, today , localDay, copyText, guardLeave, onOnce, onceClick, routeToken, routeIsCurrent } from '../core.js'
import { COMMON_SIZES, SIZES, sizeTotal, sizeSummary, lineUpcharges, lineAmount, lineQty, lineUpcharge, computeTotals, jobCost, margin, marginVerdict, lineBlankCost, lineBlankCostKnown, guessColors, priceForMargin, valuePerHour } from '../shared/pricing.js'
import { quoteModal } from './quote.js'
import { plainPrintSpec } from '../shared/plain-words.js'
import { fetchStock, knownStock, paintStock, stampSkus, stockLineText } from '../shared/stock.js'
import { PAGE, listState, applyList, sortTh, toggleSort, listFoot, mobileSort } from '../shared/list-tools.js'
import { intakeModal } from './intake.js'
import { matrixPickerModal } from './matrices.js'
import { takeEstimatePrefill } from './assistant.js'
import { feeLabel, feeLineSnapshot, pricePercentageFees, raiseWithFees } from '../shared/fee-presets.js'

let listFilter = 'all'

const DECORATIONS = ['Screen Print', 'DTF Transfer', 'Embroidery', 'UV DTF', 'Vinyl', 'Patch', 'Laser', 'Promo']

export async function estimatesView() {
  setPage(tr("estimates.estimates","Estimates"), `<button class="btn" id="new">${trh("estimates.newEstimateButton","+ New estimate")}</button>`)
  const ls = listState()
  let rows = [], state = 'loading'
  const L = (key,en,params) => tr('estimates.list.ui.'+key,en,params)
  const labels = {count:(shown,matched,total)=>L('count','Showing {shown} of {matched} results ({total} in selected status)',{shown,matched,total}),more:n=>L('more','Show {count} more',{count:n})}
  const cols = { number: (e) => e.estimate_number, customer: (e) => e.contact_name || '', status: (e) => e.status, total: (e) => Number(e.total) || 0, created: (e) => e.created_at || '' }
  const text = (e) => `${e.estimate_number} ${e.contact_name || ''} ${e.company || ''} ${e.items[0]?.description || ''}`
  // Отделяем отрисовку от загрузки данных: ввод в поиск, клик по заголовку и показ
  // дополнительных строк перерисовывают уже полученные записи.
  const sortOptions = [['number',tr('estimates.estimate','Estimate')],['customer',tr('estimates.customer','Customer')],['status',tr('estimates.status','Status')],['total',tr('estimates.total','Total')],['created',tr('estimates.created','Created')]]
  const paint = () => {
    const reset = $('#list-reset'); if(reset) reset.hidden=!ls.q
    if (state !== 'ready') return
    const sort = $('#list-sort'); if(sort) sort.value=ls.sort?ls.sort+':'+ls.dir:''
    const r = applyList(rows, ls, cols, text)
    $('#list').setAttribute("aria-busy","false")
    $('#list').innerHTML = !rows.length
      ? (listFilter!=='all'?empty('invoices',L('status-empty','No records with this status'),L('status-help','Select another status or show all records.'),`<button type="button" class="btn ghost" data-reset-status>${esc(L('all','Show all'))}</button>`):empty('▤', tr("estimates.noEstimates","No estimates"), tr("estimates.noEstimatesHint","Quote a job and it shows up here."), ("<a class=\"btn\" href=\"#/do/estimate\">" + trh("estimates.makeEstimate","Make an estimate") + "</a>")))
      : !r.matched ? empty('▤', tr("estimates.nothingMatches","Nothing matches"), tr("estimates.noMatch","No estimate matches “{v0}”. Try a customer name or an estimate number.",{v0:ls.q}),`<button type="button" class="btn ghost" data-reset-search>${esc(L("clear","Clear search"))}</button>`)
      : `<table class="tbl stack doc-list">
      <thead><tr>${sortTh(tr("estimates.estimate","Estimate"), 'number', ls)}${sortTh(tr("estimates.customer","Customer"), 'customer', ls)}<th>${trh("estimates.items","Items")}</th>${sortTh(tr("estimates.status","Status"), 'status', ls)}${sortTh(tr("estimates.total","Total"), 'total', ls, 'num')}${sortTh(tr("estimates.created","Created"), 'created', ls, 'num')}</tr></thead>
      <tbody>${r.rows.map((e) => `<tr class="click" data-id="${e.id}">
        <td class="mono" data-col="number" data-label="${trh("estimates.estimate","Estimate")}" style="color:var(--txt)"><a class="doc-no-link" href="#/estimates/${e.id}">${esc(e.estimate_number)}</a></td>
        <td data-col="customer" data-label="${trh("estimates.customer","Customer")}"><div style="font-weight:600">${esc(e.contact_name || '—')}</div><div class="dim" style="font-size:12px">${esc(e.company || '')}</div></td>
        <td class="muted" data-col="items" data-label="${trh("estimates.items","Items")}" style="font-size:12.5px">${esc(plainPrintSpec(e.items[0]?.description || '—'))}${e.items.length > 1 ? ` <span class="dim">+${e.items.length - 1}</span>` : ''}</td>
        <td data-col="status" data-label="${trh("estimates.status","Status")}">${pill(e.status)}</td>
        <td class="num" data-col="total" data-label="${trh("estimates.total","Total")}"><strong>${money(e.total)}</strong></td>
        <td class="num dim" data-col="created" data-label="${trh("estimates.created","Created")}" style="font-size:12px">${fmtDate(e.created_at)}</td>
      </tr>`).join('')}</tbody></table>${listFoot(r, labels)}`
  }
  // Две защиты одного запроса: побеждает последний выбор вкладки, медленный ответ Sent не рисуется
  // под Approved; ответ после ухода пользователя не меняет #list следующего экрана.
  const nav = routeToken(); let seq = 0
  const render = async () => {
    const mine=++seq; state='loading'
    $('#list').setAttribute('aria-busy','true')
    $('#list').innerHTML=`<div class="card-b dim" role="status">${esc(L('loading','Loading…'))}</div>`
    try {
      const got=await api.get(`/api/estimates?status=${listFilter}`)
      if(mine!==seq||!routeIsCurrent(nav)) return
      rows=got; ls.shown=PAGE; state='ready';paint()
    } catch {
      if(mine!==seq||!routeIsCurrent(nav)) return
      state='error'; $('#list').setAttribute('aria-busy','false')
      $('#list').innerHTML=`<div class="card-b" role="alert"><p>${esc(L('load-error','Could not load records. Try again.'))}</p><button class="btn ghost" type="button" data-list-retry>${esc(L('retry','Retry'))}</button></div>`
    }
  }

  $('#view').innerHTML = `<div class="searchbar"><div class="tabs" id="tabs" role="group" aria-label="${trh("estimates.filterEstimates","Filter estimates by status")}">
      ${['all', 'draft', 'sent', 'approved', 'declined'].map((s) => `<button type="button" data-s="${s}" class="${listFilter === s ? 'on' : ''}" aria-pressed="${listFilter === s}">${trh('estimates.'+s,s[0].toUpperCase()+s.slice(1))}</button>`).join('')}
    </div><div class="sp"></div><input class="input" id="list-q" type="search" placeholder="${trh("estimates.searchPlaceholder","Search estimates or customers")}" aria-label="${trh("estimates.searchEstimates","Search estimates")}" autocomplete="off"><button type="button" id="list-reset" class="btn ghost" hidden>${esc(L("clear","Clear search"))}</button>${mobileSort(sortOptions,ls,L("sort","Sort by"),L("default-sort","Default order"))}</div><div class="card" id="list"></div>`
  // Привязываем один раз. paint() заменяет лишь innerHTML #list; привязка внутри него
  // добавляла слушателя при каждом переключении вкладок, как и в списке клиентов.
  on($('#list'), '[data-id]', (e, t) => {if(!e.target.closest('a,button')) go(`/estimates/${t.dataset.id}`)})
  on($('#list'), '[data-sort]', (e, t) => { e.stopPropagation(); toggleSort(ls, t.dataset.sort, ['total', 'created'].includes(t.dataset.sort) ? 'desc' : 'asc'); paint(); $$('#list [data-sort]').find(b=>b.dataset.sort===t.dataset.sort)?.focus() })
  on($('#list'), '[data-more-rows]', () => { ls.shown += PAGE; paint() })
  $('#list-q').oninput = (e) => { ls.q = e.target.value; ls.shown = PAGE; paint() }
  const clearSearch=()=>{ $('#list-q').value='';ls.q='';ls.shown=PAGE;paint();$('#list-q').focus() }
  $('#list-reset').onclick=clearSearch
  on($('#list'),'[data-reset-search]',clearSearch)
  on($('#list'),'[data-reset-status]',()=>$('#tabs [data-s=all]').click())
  on($('#list'),'[data-list-retry]',render)
  $('#list-sort').onchange=e=>{const [key,dir]=e.target.value.split(':');ls.sort=key;ls.dir=dir||'desc';ls.shown=PAGE;paint()}

  on($('#tabs'), '[data-s]', (_e, t) => {
    listFilter = t.dataset.s
    // Класс сохраняется: это оформление и, в шести группах, хранилище
    // состояния. Атрибут ARIA добавляем рядом, а не вместо него.
    $$('#tabs button').forEach((b) => { const on = b.dataset.s === listFilter; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)) })
    render()
  })
  $('#new').onclick = () => go('/do/estimate')
  await render()
}

/* ---------- Редактор ---------- */

const displayLineAmount = (it, up) => { try { return money(lineAmount(it, up)) } catch { return '—' } }

const blankItem = () => ({ description: '', detail: '', decoration: 'Screen Print', sizes: { S: 0, M: 0, L: 0, XL: 0 }, unit_price: 0, taxable: true })
const blankFee = () => ({ description: '', detail: '', qty: 1, unit_price: 0, taxable: false })
// Скидка — отрицательная unit_price (см. пояснение posQty в shared/pricing.js). taxable:true
// уменьшает налоговую базу: скидка на облагаемые товары снижает налог.
const blankDiscount = () => ({ description: 'Discount', detail: '', qty: 1, unit_price: 0, taxable: true })

/*
 * Состояние несохранённого редактора предложения. Как в
 * матрице цен, пользователь может десять минут вводить
 * клиента, ставку налога, произвольное число строк одежды
 * с размерной сеткой, письмо, расчёт и заметки для
 * клиента. До сохранения на сервере ничего нет. Отмена,
 * боковое меню, g e, кнопка «Назад» и закрытие вкладки
 * прежде молча теряли всё предложение. Состояние
 * модуля, а не замыкания: однократно привязанный
 * beforeunload должен читать текущий редактор, не
 * первый открытый. matrices.js действует так
 * же по той же причине.
 */
let editorDirty = false
const markEditorDirty = () => { editorDirty = true }
/** Проверять это должны и gate, и app.js. */
if (typeof window !== 'undefined') window.__pscEstimateDirty = () => editorDirty

export async function estimateEditor(id) {
  const isNew = id === 'new'
  editorDirty = false
  const params = new URLSearchParams(location.hash.split('?')[1] || '')
  const { contacts } = await api.get('/api/contacts')
  const settings = (await api.get('/api/settings')).settings
  const feeResult = await api.get('/api/fee-presets').catch(() => ({ items: [], unavailable: true }))
  const feePresets = feeResult.items.filter((p) => !p.archived)
  let est = isNew
    ? { contact_id: +params.get('contact') || 0, items: [blankItem()], notes: '' } // Ничего не выбираем заранее, чтобы не рассчитать заказ для другого клиента.
    : await api.get(`/api/estimates/${id}`)
  if (isNew) Object.assign(est, takeEstimatePrefill(est)) // Черновик, предварительно заполненный помощником, если он имеется.
  let items = est.items.length ? est.items : [blankItem()]
  const selectedCustomer = contacts.find(c => c.id === est.contact_id)
  const initialBilling = isNew ? selectedCustomer?.billing_address || '' : est.billing_address || ''
  const initialShipping = isNew ? selectedCustomer?.shipping_address || initialBilling : est.shipping_address || ''
  const upcharges = () => { try { return JSON.parse(settings.size_upcharges) } catch { return {} } }

  setPage(isNew ? tr("estimates.newEstimate","New estimate") : tr("estimates.editEstimate","Edit {v0}",{v0:est.estimate_number}), `<button class="btn ghost" id="cancel">${trh("estimates.cancel","Cancel")}</button><button class="btn" id="save">${isNew ? tr("estimates.createEstimate","Create estimate") : tr("estimates.save","Save")}</button>`,
    `<a href="#/estimates">${trh("estimates.estimates","Estimates")}</a> /`)

  $('#view').innerHTML = `<div class="card" style="max-width:1000px">
    <div class="card-b">
      ${!isNew && ['approved','sent','invoiced'].includes(est.status) ? ("<p class=\"dim\">" + trh("estimates.revisionHint","Changing the customer, quoted work, price, tax, notes, turnaround, addresses or terms saves a new draft and expires the previous approval link. Send the new link for approval; earlier approval evidence stays in the history.") + "</p>") : ''}
      <div class="grid2">
        <div class="field"><label>${trh("estimates.customerRequired","Customer *")}</label>
          <select class="input" id="contact">
            <option value="" ${!est.contact_id ? 'selected' : ''}>${trh("estimates.customerChoose","Choose a customer…")}</option>
            ${contacts.map((c) => `<option value="${c.id}" ${c.id === est.contact_id ? 'selected' : ''}>${esc(c.name)}${c.company ? `, ${esc(c.company)}` : ''}</option>`).join('')}
            <option value="__new">${trh("estimates.newCustomerOption","＋ Add a new customer…")}</option>
          </select>
        </div>
        <div class="field"><label>${trh("estimates.taxRate","Tax rate (%)")}</label><input class="input" id="tax" type="number" step="0.001" value="${esc(est.tax_rate ?? settings.tax_rate)}">
          <div class="dim" id="tax-note" style="font-size:12px;margin-top:4px;display:none">${trh("estimates.wholesaleTax","Wholesale account. Sales tax off.")}</div>
        </div>
      </div>

      <div class="field"><label>${trh("estimates.lineItems","Line items")}</label>
        <div class="items" id="items">
          <div class="ih"><div>${trh("estimates.description","Description")}</div><div>${trh("estimates.detailDecoration","Detail / Decoration")}</div><div class="num">${trh("estimates.quantity","Qty")}</div><div class="num">${trh("estimates.rate","Rate")}</div><div class="num">${trh("estimates.amount","Amount")}</div><div></div></div>
          <div id="rows"></div>
        </div>
        <div class="wrap-row" style="margin-top:9px">
          <button class="btn ghost sm" id="add">${trh("estimates.garmentLine","+ Garment line")}</button>
          <button class="btn ghost sm" id="add-fee">${trh("estimates.feeLine","+ Fee / setup line")}</button>
          <button class="btn ghost sm" id="add-disc">${trh("estimates.discount","− Discount")}</button>
          <button class="btn ghost sm" id="add-matrix">${trh("estimates.matrixLine","▦ From a price matrix")}</button>
          <div class="sp"></div>
          <button class="btn ghost sm" id="read-email">${trh("estimates.readEmail","Read from email")}</button>
          <button class="btn ghost sm" id="quote-calc">${trh("estimates.priceCalculator","Price calculator")}</button>
        </div>
        ${feeResult.unavailable ? `<p role="status" style="margin-top:8px;color:var(--red)">${trh("estimates.fee-unavailable","Saved fees are unavailable. You can still add a custom fee line.")}</p>` : ''}
        <div class="totbox">
          <div><span>${trh("estimates.pieces","Pieces")}</span><span id="pcs" class="dim">0</span></div>
          <div><span>${trh("estimates.subtotal","Subtotal")}</span><span id="sub">$0.00</span></div>
          <div><span>${trh("estimates.tax","Tax")}</span><span id="taxv">$0.00</span></div>
          <div class="g"><span>${trh("estimates.total","Total")}</span><span id="tot">$0.00</span></div>
        </div>
        <div class="profit-meter" id="margin-guard" role="region" aria-label="${trh("estimates.profitMeter","Profit meter")}" hidden></div>
      </div>

      <details style="margin-bottom:18px" ${initialBilling || initialShipping ? 'open' : ''}><summary>${trh("estimates.addresses","Billing and shipping addresses")}</summary>
        <div class="grid2" style="margin-top:12px">
          <div class="field"><label for="estimate-billing-address">${trh("estimates.billingAddress","Billing address")}</label><textarea class="input" id="estimate-billing-address" rows="4" maxlength="600">${esc(initialBilling)}</textarea></div>
          <div class="field"><label for="estimate-shipping-address">${trh("estimates.shippingAddress","Shipping address")}</label><textarea class="input" id="estimate-shipping-address" rows="4" maxlength="600">${esc(initialShipping)}</textarea></div>
        </div>
        <button class="btn ghost sm" type="button" id="load-customer-addresses">${trh("estimates.useCustomerAddresses","Use customer addresses")}</button>
        <div class="dim" style="font-size:12px;margin-top:6px">${trh("estimates.addressesHint","Up to 8 lines each. Saved with this order; changing the customer loads their addresses.")}</div>
      </details>
      <div class="field"><label for="estimate-terms">${trh("estimates.terms","Terms (customer sees these)")}</label>
        <textarea class="input" id="estimate-terms" maxlength="12000">${esc(isNew ? settings.estimate_terms : est.terms_snapshot)}</textarea>
        <p class="dim">${trh("estimates.termsSaved","Saved with this quote. Changing shop defaults applies to new quotes only.")}${est.terms_snapshot_source === 'legacy_migration' ? trh("estimates.legacyTerms"," This older quote uses the terms configured when snapshot storage was introduced; its original historical terms are unknown.") : ''}</p></div>
      <div class="field"><label>${trh("estimates.notesCustomer","Notes (customer sees these)")}</label>
        <textarea class="input" id="notes" placeholder="${trh("estimates.notesPlaceholder","Turnaround, art notes…")}">${esc(est.notes || '')}</textarea></div>
    </div>
  </div>`

  const up = upcharges()

  /** Размеры строки: обычный ряд плюс уже используемые этой строкой. */
  const sizesFor = (it) => [...new Set([...COMMON_SIZES, ...Object.keys(it.sizes || {}).filter((s) => Number(it.sizes[s]) > 0)])]
    .sort((a, b) => SIZES.indexOf(a) - SIZES.indexOf(b))

  const locationBreakdown = (it, i) => {
    const p = it.decoration_pricing
    if (!p) return ''
    let result, error=''
    try { result=locationPricing(it) } catch(e) { error=e.message }
    return `${error ? `<p role="alert" style="color:var(--red)">${esc(error)}</p>` : ''}
      ${(result?.locations || p.locations).map((l,j)=>`<div class="location-price-row">
        <div><strong>${esc(l.location)}</strong> · ${esc(l.method)}<div class="dim">${esc(l.matrix?.name||tr("estimates.manualPrice","Manual price"))} · ${esc(l.matrix?.row||'')} · ${esc(l.matrix?.col||'')}</div></div>
        <span>${money(l.price)} ${l.unit==='flat'?trh("estimates.once","once"):trh("estimates.perPiece","/ piece")}</span>
        <button type="button" class="btn ghost sm" data-location-edit="${i}" data-location-index="${j}">${trh("estimates.reprice","Edit / reprice")}</button>
        <button type="button" class="btn ghost sm" data-location-remove="${i}" data-location-index="${j}" aria-label="${trh("estimates.removeLocationAria","Remove {name} decoration",{name:l.location})}">${trh("estimates.remove","Remove")}</button>
      </div>`).join('')}
      ${result ? `<p class="dim">${trh("estimates.locationTotal","{qty} pcs × {amount}",{qty:result.qty,amount:money(result.perPiece)})}${result.flat ? (" "+trh("estimates.oneTimeExtra","+ {v0} one-time decoration charges",{v0:money(result.flat)})) : ''}. ${p.customer_supplied?trh("estimates.noGarmentCharges","No garment or size charges; tax follows the quote setting."):trh("estimates.sizeTaxOnce","Size upcharges and tax are added once.")} ${trh("estimates.matrixSaved","Saved matrix prices; use Edit / reprice to load current prices.")}</p>` : ''}`
  }
  const locationPanel = (it,i) => `<div class="location-pricing" data-location-panel="${i}">
    ${it.decoration_pricing ? `<label>${trh("estimates.garmentOnlyPrice","Garment-only selling price / piece")} <input class="input" style="max-width:130px" type="number" min="0" step="0.01" data-garment-price="${i}" value="${esc(it.decoration_pricing.garment_price)}" ${it.decoration_pricing.customer_supplied?'disabled':''}></label><label><input type="checkbox" data-customer-supplied="${i}" ${it.decoration_pricing.customer_supplied?'checked':''}> ${trh("estimates.customerSupplied","Customer supplied (no garment or size charges)")}</label>` : ''}
    <div data-location-breakdown="${i}">${locationBreakdown(it,i)}</div>
    <button class="btn ghost sm" type="button" data-location-add="${i}">${trh("estimates.addLocation","+ Decoration location")}</button>
    ${!it.decoration_pricing ? ("<span class=\"dim\"> " + trh("estimates.mixDecoration","Mix screen printing, embroidery, DTF or your own methods on this garment.") + "</span>") : ''}
  </div>`
  const refreshLocation = i => {
    if (!items[i].decoration_pricing) return
    try { Object.assign(items[i],normalizeLocationItem(items[i])) } catch {}
    const panel=$(`[data-location-breakdown="${i}"]`);if(panel) panel.innerHTML=locationBreakdown(items[i],i)
    const rate=$(`.ir[data-i="${i}"] [data-f="unit_price"]`);if(rate) rate.value=items[i].unit_price
  }

  /**
   * Строка одежды с количеством и нулевой ставкой ещё никем не оценена. Пошаговый экран
   * подбирает цены из прайса по мере ввода; здесь раньше были лишь калькулятор, матрица и
   * неподписанная пиктограмма. Предлагаем тот же механизм под понятным названием в самой
   * строке и только пока ставка пуста; введённую человеком цену не заменяем.
   */
  const needsPrice = (it) => !!it.sizes && lineQty(it) > 0 && !(Number(it.unit_price) > 0) && !it.decoration_pricing && !it.matrix
  const szSum = (it, i) => {
    const extra = lineUpcharge(it, up)
    return `${trh("estimates.pieceCount","{qty} pcs",{qty:lineQty(it)})}${extra ? ` · <span style="color:var(--amber)">+${trh("estimates.sizeExtra","{amount} size upcharges",{amount:money(extra)})}</span>` : ''}${needsPrice(it) ? ` · <button type="button" class="btn secondary sm" data-autoprice="${i}">${trh("estimates.priceThisLine","Price this line")}</button>` : ''}`
  }
  const autoPrice = async (i, btn) => {
    const it = items[i]
    if (!needsPrice(it)) return
    if (!String(it.description || '').trim()) { toast(tr("estimates.sayItem","Say what the item is first, for example “Gildan 5000 tee, 2 color front”"), true); $(`.ir[data-i="${i}"] [data-f="description"]`)?.focus(); return }
    btn.disabled = true; btn.textContent = tr("estimates.priceBusy","Pricing…")
    try {
      const said = `${lineQty(it)} ${it.description} ${it.detail || ''}`.trim()
      const read = await api.post('/api/ai/intake', { text: said }).catch(() => ({}))
      const sizes = Object.fromEntries(Object.entries(it.sizes).filter(([, n]) => Number(n) > 0))
      const r = await api.post('/api/quick-price', { contact_id: +$('#contact').value || undefined, order: {
        garment: read.garment || it.description, garment_color: read.garment_color || read.color || '', sizes,
        decoration: read.decoration || it.decoration || 'Screen Print',
        locations: Array.isArray(read.locations) && read.locations.length ? read.locations : [{ name: 'Front', colors: 1 }],
        dark_garment: !!read.dark_garment } })
      const priced = r.priced?.items || []
      const main = priced.find((p) => p.sizes) || priced[0]
      if (!main || !(Number(main.unit_price) > 0)) throw new Error(tr("estimates.noPrice","Your price book has no price for this yet. Type a rate, or use the Price calculator."))
      if (!needsPrice(items[i])) return // Пока запрос выполнялся, пользователь ввёл ставку: его значение имеет приоритет.
      items[i] = { ...items[i], unit_price: main.unit_price, decoration: items[i].decoration || main.decoration || '', detail: items[i].detail || main.detail || '' }
      const extras = priced.filter((p) => p !== main)
      items.splice(i + 1, 0, ...extras)
      markEditorDirty(); draw()
      toast([tr("estimates.autoprice-result","Price from your price book: {price} each.",{price:money(main.unit_price)}),...(extras.length?[tr("estimates.autoprice-extra","Additional setup lines: {count}.",{count:extras.length})]:[]),tr("estimates.autoprice-edit","You can edit any value.")].join(" "))
    } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = tr("estimates.priceThisLine","Price this line") }
  }

  const rowHtml = (it, i) => {
    const rule = it.fee_rule
    const gridded = !!it.sizes
    const extra = lineUpcharge(it, up)
    const itemUp = lineUpcharges(it, up)
    return `<div class="ir" data-i="${i}">
      <input class="input" data-f="description" aria-label="${trh("estimates.descriptionLine","Description, line {line}",{line:i+1})}" value="${esc(it.description)}" placeholder="${gridded ? trh("estimates.exampleGarment","Gildan 5000 Tee, 2 color front") : trh("estimates.exampleSetup","Screen setup, 3 screens")}">
      <input class="input" data-f="detail" aria-label="${trh("estimates.detailLine","Detail or decoration, line {line}",{line:i+1})}" value="${esc(it.decoration_pricing ? it.decoration_pricing.notes || '' : it.detail || '')}" placeholder="${gridded ? trh("estimates.exampleBlack","Black, 2 colors front") : trh("estimates.oneTimeCharge","One-time charge")}">
      ${gridded
        ? `<div class="qtycell" data-label="${trh("estimates.quantity","Qty")}" title="${trh("estimates.setByGrid","Set by the size grid")}">${lineQty(it)}<span class="dim" style="font-size:10px"> ${trh("estimates.piecesUnit","pcs")}</span></div>`
        : `<div class="qty-wrap" data-label="${trh("estimates.quantity","Qty")}"><input class="input num" data-f="qty" ${rule ? 'readonly' : ''} type="number" min="0" aria-label="${trh("estimates.quantityLine","Quantity, line {line}",{line:i+1})}" value="${esc(it.qty)}"></div>`}
      <div class="rate-cell" data-label="${trh("estimates.rate","Rate")}">
        <input class="input num" data-f="unit_price" ${rule ? 'readonly' : ''} ${it.decoration_pricing ? ("readonly title=\"" + trh("estimates.combinedRate","Combined garment and location rate. Edit the garment rate or each location below.") + "\"") : ''} type="number"${gridded ? ' min="0"' : ''} step="0.01" aria-label="${trh("estimates.rateLine","Rate, line {line}",{line:i+1})}" value="${esc(it.unit_price)}">
        <button class="mx-btn" ${rule || it.decoration_pricing ? 'disabled' : ''} data-mx="${i}" type="button" title="${it.matrix ? trh("estimates.matrixPriced","Priced from {v0}: {v1} × {v2}. Click to change.",{v0:it.matrix.name,v1:it.matrix.row,v2:it.matrix.col}) : trh("estimates.matrixPriceHint","Price this line from one of your price matrices")}" aria-label="${trh("estimates.matrixPrice","Price from a matrix")}">▦</button>
      </div>
      <div class="amt" data-label="${trh("estimates.amount","Amount")}">${displayLineAmount(it, up)}</div>
      <button class="del" data-del="${i}" title="${trh("estimates.removeLine","Remove line")}" aria-label="${trh("estimates.removeLineAria","Remove line {line}",{line:i+1})}">&times;</button>
    </div>
    ${rule ? `<div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:10px 12px;background:var(--surface);border-bottom:1px solid var(--line)">
      <strong>${trh("estimates.fee-percent","{rate}% of sized items",{rate:rule.rate})}</strong>
      <select class="input" style="width:auto" aria-label="${trh("estimates.fee-base-line","Fee base, line {line}",{line:i+1})}" data-fee-base="${i}">
        <option value="gross">${trh("estimates.fee-gross","Before discounts")}</option><option value="net" ${rule.after_discounts ? 'selected' : ''}>${trh("estimates.fee-net","After discounts")}</option>
      </select>
      <span class="dim" data-fee-summary="${i}" aria-live="polite"></span>
      <button type="button" class="btn ghost sm" data-fee-fixed="${i}">${trh("estimates.fee-fixed","Use fixed amount")}</button>
    </div>` : ''}
    ${gridded ? `<div class="sizegrid" data-sg="${i}">
      ${sizesFor(it).map((s) => `<label class="sz ${Number(it.sizes[s]) > 0 ? 'on' : ''}">
        <span>${esc(s)}${itemUp[s] ? `<em>+${esc(moneyShort(itemUp[s]))}</em>` : ''}</span>
        <input type="number" min="0" inputmode="numeric" data-size="${esc(s)}" data-i="${i}" value="${esc(it.sizes[s] || '')}" placeholder="0" aria-label="${trh("estimates.sizeCountAria","{size} quantity, line {line}",{size:s,line:i+1})}">
        <i class="sz-stock" data-st="${esc(s)}"></i>
      </label>`).join('')}
      <button class="sz-more" data-more="${i}" title="${trh("estimates.addSize","Add another size")}" aria-label="${trh("estimates.addSizeLine","Add another size to line {line}",{line:i+1})}">+</button>
      <div class="sz-sum">${szSum(it, i)}</div>
      <div class="stock-line" data-stockline hidden></div>
    </div>
    ${locationPanel(it,i)}` : ''}`
  }

  const totals = () => {
    let t
    try {
      for (const { index, base, amount, minimumApplied } of pricePercentageFees(items, up)) {
        const it = items[index]
        it.unit_price = amount
        const row = $(`.ir[data-i="${index}"]`)
        row.querySelector('[data-f="unit_price"]').value = amount
        row.querySelector('.amt').textContent = money(amount)
        const minimum = it.fee_rule.minimum
        $(`[data-fee-summary="${index}"]`).textContent = base
          ? tr("estimates.fee-calculation-base","{amount} base",{amount:money(base)}) + (minimum ? ' · ' + tr("estimates.fee-minimum","{amount} minimum",{amount:money(minimum)}) + (minimumApplied ? ' · ' + tr("estimates.fee-minimum-applied","minimum applied") : '') : '')
          : tr("estimates.fee-no-base","No eligible sized items. No fee charged.")
      }
      t = computeTotals(items, +$('#tax').value || 0, up)
    } catch {
      for(const id of ['sub','taxv','tot']) $('#'+id).textContent='—'
      $('#margin-guard').hidden=true
      return
    }
    $('#pcs').textContent = tr("estimates.pieceCount","{qty} pcs",{qty:items.reduce((s, i) => s + (i.sizes ? sizeTotal(i.sizes) : 0), 0)})
    $('#sub').textContent = money(t.subtotal)
    $('#taxv').textContent = money(t.tax)
    $('#tot').textContent = money(t.total)
    marginGuard(t.subtotal)
  }

  /*
   * Актуальные остатки поставщика под каждым полем размера (shared/stock.js), только справочно. Не блокируют ввод или сохранение, запрашиваются после показа строки. Запрос связан с текущим описанием строки; поздний ответ после изменения описания игнорируем.
   */
  const stockText = stockLineText
  const showStock = (i) => {
    const it = items[i], grid = $(`.sizegrid[data-sg="${i}"]`)
    if (!it?.sizes || !grid) return
    paintStock(grid, knownStock(stockText(it)), it.sizes)
  }
  const refreshStock = (i, opts = {}) => {
    const it = items[i]
    if (!it?.sizes) return
    const asked = stockText(it)
    fetchStock(asked, opts).then((result) => {
      const now = items[i]
      if (!now?.sizes || stockText(now) !== asked || !$('#rows')?.isConnected) return
      stampSkus(now, result)
      showStock(i)
    })
  }
  const stockTimers = new Map()
  const refreshStockSoon = (i) => { clearTimeout(stockTimers.get(i)); stockTimers.set(i, setTimeout(() => refreshStock(i), 700)) }

  /**
   * Индикатор прибыли: проверка минимальной маржи при создании предложения,
   * основная идея Print Life. По настройкам себестоимости оцениваем
   * реальную стоимость тиража; индикатор остаётся видимым при прокрутке
   * строк и показывает достаточную, низкую или отрицательную маржу
   * относительно цели мастерской, а также минимальную цену для цели. Это
   * быстрая клиентская оценка; рентабельность и калькуляция заказа
   * авторитетны. Три случая, когда числа не показываем:
   * неподдерживаемая технология (DTF, вышивка, цены по зонам) требует
   * калькуляции заказа; при неизвестной цене заготовки называем
   * строку, не рассчитывая завышенную маржу на бесплатном
   * материале; пока ничего не оценено, индикатор скрыт.
   */
  const marginGuard = (revenue) => {
    const g = $('#margin-guard'); if (!g) return
    meterState = null
    const floor = Number(settings.target_margin_pct) || 45
    const unsupported = unsupportedScreenPrintMethods(items)
    if (unsupported.length) {
      paintMeter(g, 'off', floor, null,
        ("<span class=\"pm-pct\">—</span><span class=\"pm-verdict\">" + trh("estimates.screenOnly","Screen print only") + "</span>"),
        `<div class="pm-label">${trh("estimates.profitMeter","Profit meter")}</div><div class="mg-sub">${trh("estimates.unsupportedMargin","Use Job costing for {methods} labor and machine costs. This quick preview supports screen printing only.",{methods:unsupported.join(', ')})}</div>`)
      return
    }
    let cost = 0, priced = false, minutes = 0, pieces = 0
    const unknown = []
    for (let n = 0; n < items.length; n++) {
      const it = items[n]
      /*
       * Производственная строка имеет размерную сетку, сборы,
       * фиксированные платежи и скидки — нет. Прежнее условие пропуска
       * it.taxable === false подходило для blankFee(), но blankDiscount()
       * намеренно задаёт taxable:true, уменьшая налоговую базу. Кнопка
       * скидки создавала {qty:1,taxable:true}, что передавалось в
       * jobCost({qty:1,colors:1,garmentCost:0}) и начисляло печатный
       * труд и форму примерно на $58,63 за отрицательную строку. На
       * 24 футболках по $12 со скидкой $10 индикатор падал с 47,5%
       * до 24,5% ниже порога 45%, при действительных 45,6% выше
       * порога. Разница 21 процентный пункт и два порога от
       * самой кнопки скидки. Авторитетная lib/roi.mjs:182
       * использует if(it.sizes); рентабельность всегда была
       * правильной, редактор нет. Два экрана одного
       * предложения не должны расходиться.
       */
      // С версии 1.39 lib/roi.mjs рассчитывает также строку с технологией нанесения и обычным
      // количеством (48 шт., размеры позже), поэтому здесь используется та же проверка.
      // Строка без сетки и технологии — сбор или скидка — исключается.
      const flatProduction = !it.sizes && lineQty(it) > 0 && !!(it.decoration || it.matrix?.name) && !/screen|setup|gang sheet/i.test(it.description || '')
      if (!it.sizes && !flatProduction) continue
      const qty = it.sizes ? sizeTotal(it.sizes) : lineQty(it)
      if (qty <= 0) continue // Особенности начисления налога не устраняют производственные расходы.
      priced = true
      pieces += qty
      if (!lineBlankCostKnown(it)) unknown.push(`line ${n + 1}${String(it.description || '').trim() ? ` (“${String(it.description).trim()}”)` : ''}`)
      const colors = guessColors(`${it.description} ${it.detail || ''}`)
      // Строка обычно уже знает цену заготовки. Калькулятор цен (основной путь в
      // редактор) записывает garment_cost (quote.js), quickquote — blank_cost, часто
      // актуальную цену поставщика. Повторный расчёт по тексту Garment — 2/0 Front
      // не совпадал с GARMENT_COSTS, guessGarmentCost возвращал ноль и заготовка
      // получалась бесплатной. lib/roi.mjs:184 уже предпочитает поле; только
      // этот экран себестоимости прежде не делал этого.
      const run = jobCost({
        qty,
        colors,
        garmentCost: lineBlankCost(it),
        press: settings.press_type || 'auto', shopRate: Number(settings.shop_hourly_rate) || 75,
        utilization: (Number(settings.utilization_pct) || 30) / 100, spoilage: Number(settings.spoilage_pct) || 2,
        screenCost: 8, screens: colors,
      })
      cost += run.total
      minutes += run.minutes
    }
    if (!priced || revenue <= 0) { g.hidden = true; return }
    const m = margin(revenue, cost)
    if (unknown.length) {
      // Труд и формы известны, цена заготовки нет. Показываем известное значение как верхнюю границу маржи.
      paintMeter(g, 'unknown', floor, null,
        ("<span class=\"pm-pct\">—</span><span class=\"pm-verdict\">" + trh("estimates.noGarmentCost","No garment cost") + "</span>"),
        `<div class="pm-label">${trh("estimates.marginUnavailable","Est. margin unavailable")}</div>
        <div class="pm-walk">${trh("estimates.blankCostHint","No blank cost for {lines}. Name the garment (for example “Gildan 5000”) or add the line with the Price calculator so its blank cost is known.",{lines:unknown.join(', ')})}</div>
        <div class="mg-sub">${trh("estimates.partialCost","Labor and screens alone come to ~{amount}, so this quote keeps at most {margin}% before garments.",{amount:money(m.cost),margin:m.margin})}</div>`)
      return
    }
    const v = marginVerdict(m.margin)
    const below = m.margin < floor
    // Маржу ниже собственной цели мастерской не показываем положительным цветом, независимо от общей шкалы.
    const tone = below && v.level === 'good' ? 'warn' : v.label === 'Strong' ? 'strong' : v.level
    const walk = priceForMargin(m.cost, floor)
    meterState = { cost: m.cost, floor, walk }
    const perHour = valuePerHour(m.profit, minutes)
    const scalable = items.some((it) => it.sizes && !it.decoration_pricing && sizeTotal(it.sizes) > 0 && Number(it.unit_price) > 0)
    const raised = lastRaise && lastRaise.changes.every((c) => items[c.index] && items[c.index].unit_price === c.to)
    const walkHtml = walk === null
      ? `<div class="pm-walk">${trh("estimates.unreachableMargin","Your {floor}% target cannot be reached at any price. Set a target under 100% in Settings.",{floor})}</div>`
      : below
        ? `<div class="pm-walk pm-raise"><span>${trh("estimates.raisePrice","Raise to {amount} ({unit}/pc) to hit your {floor}% target.",{amount:money(walk),unit:money(walk/pieces),floor})}</span>
          ${scalable ? `<button type="button" class="btn sm pm-apply" data-pm-apply title="${trh("estimates.scaleHint","Scales every garment line's unit price by the same factor. Percentage fees update with garment prices. Flat fees, discounts and size upcharges stay fixed.")}">${trh("estimates.applyPrice","Apply {amount}",{amount:money(walk)})}</button>` : ''}</div>`
        : `<div class="pm-walk">${trh("estimates.walkPrice","Walk-away price at your {floor}% target: {amount} ({unit}/pc)",{floor,amount:money(walk),unit:money(walk/pieces)})}${revenue - walk >= 0.01 ? (" "+trh("estimates.priceRoom","· {v0} of room",{v0:money(revenue - walk)})) : ''}.</div>`
    paintMeter(g, tone, floor, m.margin,
      `<span class="pm-pct">${m.margin}%</span><span class="pm-verdict">${below && m.margin >= 0 ? trh("estimates.belowTarget","Below target") : enumHtml("margin",v.label)}</span>`,
      `<div class="pm-label">${trh("estimates.estMargin","Est. margin")}</div>
      <dl class="pm-stats">
        <div class="pm-stat pm-profit"><dt>${trh("estimates.profit","Profit")}</dt><dd>${money(m.profit)}</dd></div>
        <div class="pm-stat"><dt>${trh("estimates.cost","Cost")}</dt><dd>${money(m.cost)}</dd></div>
        <div class="pm-stat"><dt>${trh("estimates.revenue","Revenue")}</dt><dd>${money(m.revenue)}</dd></div>
        ${minutes > 0 ? `<div class="pm-stat"><dt>${trh("estimates.profitHour","Profit / press hr")}</dt><dd>${money0(perHour)}</dd></div>` : ''}
      </dl>
      ${walkHtml}
      ${raised ? ("<button type=\"button\" class=\"btn ghost sm pm-revert\" data-pm-revert>" + trh("estimates.undoRaise","Undo price raise") + "</button>") : ''}
      <div class="mg-sub">${trh("estimates.estimatedProfit","Estimated {profit} profit on {cost} cost",{profit:money(m.profit),cost:money(m.cost)})}${below ? (" "+trh("estimates.belowFloor","· under your {v0}% floor",{v0:floor})) : ''} ${trh("estimates.reviewCosts","Review actual costs in Job costing.")}</div>`)
  }
  // К чему применяется кнопка: себестоимость и минимальная цена, отображаемые индикатором прямо сейчас.
  let meterState = null
  // Сохраняем последнюю операцию применения цены для точной отмены, только пока после неё ничего не редактировали.
  let lastRaise = null

  /*
   * Индикатор: полукруг от -20% до 80%, чтобы реалистичные предложения помещались на шкале, а убыток был виден слева от нуля. Цвета только из CSS-переменных обеих тем. SVG рисуется один раз, затем движутся лишь стрелка и дуга значения с анимацией.
   */
  const GAUGE_MIN = -20, GAUGE_MAX = 80
  const gaugeFrac = (pct) => Math.min(1, Math.max(0, (Number(pct) - GAUGE_MIN) / (GAUGE_MAX - GAUGE_MIN)))
  const gaugeXY = (f, r) => [+(100 - r * Math.cos(Math.PI * f)).toFixed(2), +(104 - r * Math.sin(Math.PI * f)).toFixed(2)]
  const gaugeArc = (f1, f2, r) => `M ${gaugeXY(f1, r).join(' ')} A ${r} ${r} 0 0 1 ${gaugeXY(f2, r).join(' ')}`
  const gaugeSvg = (floor) => {
    const bands = [[GAUGE_MIN, 25, 'bad'], [25, 40, 'warn'], [40, 55, 'good'], [55, GAUGE_MAX, 'strong']]
    const ft = gaugeFrac(floor), [x1, y1] = gaugeXY(ft, 62), [x2, y2] = gaugeXY(ft, 92), [lx, ly] = gaugeXY(Math.min(.94, Math.max(.06, ft)), 101)
    return `<svg viewBox="0 0 200 112" aria-hidden="true" focusable="false">
      ${bands.map(([a, b, k]) => `<path class="pm-band b-${k}" d="${gaugeArc(gaugeFrac(a) + .006, gaugeFrac(b) - .006, 86)}"/>`).join('')}
      <path class="pm-track" d="${gaugeArc(0, 1, 72)}"/>
      <path class="pm-value" pathLength="100" d="${gaugeArc(0, 1, 72)}" style="stroke-dashoffset:100"/>
      ${floor < 100 ? `<line class="pm-tick" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/><text class="pm-tick-l" x="${lx}" y="${ly}">${esc(floor)}%</text>` : ''}
      <polygon class="pm-needle" points="100,23 94,9 106,9" style="transform:rotate(-90deg)"/>
    </svg>`
  }
  const paintMeter = (g, tone, floor, pct, readoutHtml, bodyHtml) => {
    g.hidden = false
    g.className = `profit-meter pm-${tone}`
    const svg = g.querySelector?.('.pm-gauge svg'), readout = g.querySelector?.('.pm-readout'), body = g.querySelector?.('.pm-body')
    const fresh = !(svg && readout && body)
    if (fresh) g.innerHTML = `<div class="pm-gauge">${gaugeSvg(floor)}<div class="pm-readout">${readoutHtml}</div></div><div class="pm-body">${bodyHtml}</div>`
    else { readout.innerHTML = readoutHtml; body.innerHTML = bodyHtml }
    const needle = g.querySelector?.('.pm-needle'), arc = g.querySelector?.('.pm-value')
    if (!needle || !arc) return
    const f = pct === null ? 0 : gaugeFrac(pct)
    const move = () => { needle.style.transform = `rotate(${(-90 + 180 * f).toFixed(1)}deg)`; arc.style.strokeDashoffset = String(+(100 - 100 * f).toFixed(2)) }
    // Свежий индикатор движется от нуля; два кадра, чтобы исходная позиция успела зафиксироваться.
    if (fresh && typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(move))
    else move()
  }
  const draw = () => {
    $('#rows').innerHTML = items.map(rowHtml).join('')
    totals()
    items.forEach((it, i) => { if (it.sizes) { showStock(i); refreshStock(i) } })
  }

  /*
   * Применение минимальной цены одним кликом, с явным уведомлением. Изменение идёт через тот же путь draw() → totals() → computeTotals, что и ручная цена: итог, налог и
   * промежуточный итог согласованы. Уведомление сообщает об изменении и предлагает отмену; кнопка отмены повышения остаётся до ручного редактирования цены.
   */
  const rowsRoot = $('#rows')
  const revertRaise = () => {
    const plan = lastRaise
    if (!plan || !rowsRoot.isConnected) return
    lastRaise = null
    if (!plan.changes.every((c) => items[c.index] && items[c.index].unit_price === c.to)) {
      draw()
      return toast(tr("estimates.pricesEdited","Those prices were edited after the raise, so they were left as they are."), true)
    }
    for (const c of plan.changes) items[c.index].unit_price = c.from
    markEditorDirty(); draw()
    toast(tr("estimates.pricesRestored","Prices put back"))
  }
  on($('#margin-guard'), '[data-pm-apply]', () => {
    const s = meterState
    if (!s || !(s.walk > 0)) return
    const plan = raiseWithFees(items, s.walk, up)
    if (!plan) return toast(tr("estimates.priceApplyFirst","Add a unit price to a garment line first, then Apply can scale it."), true)
    for (const c of plan.changes) items[c.index].unit_price = c.to
    lastRaise = plan
    markEditorDirty(); draw()
    const lines = plan.changes.length === 1 ? tr("estimates.garmentPrice","the garment price") : `${plan.changes.length} garment prices`
    undoable(tr("estimates.raisePriceResult","Raised {v0} {v1}% to hit your {v2}% target",{v0:lines,v1:Math.round((plan.factor - 1) * 1000) / 10,v2:s.floor}),
      { commit: () => {}, undo: revertRaise, delay: 8000 })
  })
  on($('#margin-guard'), '[data-pm-revert]', revertRaise)

  // Освобождённые от налога оптовые клиенты обнуляют ставку с пояснением при выборе; поле
  // можно изменить для облагаемого заказа. Привязка только к userPicked раньше была
  // недостаточной: новое предложение со страницы такого клиента заранее выбирало контакт
  // без события выбора. Пояснение обещало отсутствие налога, поле оставалось 7,75% и
  // сохранялось. Обнуляем ставку всякий раз, когда клиент освобождён, а
  // предложение не содержит намеренно сохранённой собственной ставки.
  const syncTaxExempt = (userPicked) => {
    const c = contacts.find((x) => x.id === +$('#contact').value)
    const exempt = !!(c && c.tax_exempt)
    $('#tax-note').style.display = exempt ? '' : 'none'
    if (exempt && (userPicked || est.tax_rate == null)) $('#tax').value = 0
    else if (!exempt && userPicked) $('#tax').value = settings.tax_rate
    totals()
  }
  /** Освобождён ли текущий покупатель от налога? Используется для отметки намеренного переопределения при сохранении. */
  const buyerIsExempt = () => !!contacts.find((x) => x.id === +$('#contact').value)?.tax_exempt
  const loadCustomerAddresses = () => {
    const c = contacts.find(x => x.id === +$('#contact').value)
    $('#estimate-billing-address').value = c?.billing_address || ''
    $('#estimate-shipping-address').value = c?.shipping_address || c?.billing_address || ''
    markEditorDirty()
  }
  $('#load-customer-addresses').onclick = loadCustomerAddresses
  // Новая мастерская часто начинает с предложения до создания первого клиента. Создаём клиента
  // непосредственно здесь, не отправляя на экран клиентов с потерей предложения.
  const addCustomerInline = () => {
    const prev = est.contact_id ? String(est.contact_id) : ''
    $('#contact').value = prev // Не оставляем строку добавления выбранной, пока открыт диалог.
    syncTaxExempt(false)
    modal({
      title: tr("estimates.newCustomer","New customer"),
      body: `<div class="field"><label>${trh("estimates.nameRequired","Name *")}</label><input class="input" id="nc-name" placeholder="${salesH("sales-extra.estimates.jamie-rivera","Jamie Rivera")}"></div>
        <div class="grid2"><div class="field"><label>${trh("estimates.company","Company")}</label><input class="input" id="nc-company" placeholder="${salesH("sales-extra.estimates.lakeside-high-school","Lakeside High School")}"></div>
        <div class="field"><label>${trh("estimates.email","Email")}</label><input class="input" id="nc-email" type="email" placeholder="${salesH("sales-extra.estimates.jamie-example-com","jamie@example.com")}"></div></div>
        <div class="dim" id="nc-err" role="alert" style="color:var(--red);font-size:12px;display:none;margin-top:6px"></div>`,
      footer: `<button class="btn ghost" data-close>${trh("estimates.cancel","Cancel")}</button><button class="btn" id="nc-save">${trh("estimates.createUse","Create & use")}</button>`,
      onMount: (bg) => {
        // role="alert" у div озвучивает ошибку, а aria-invalid и aria-describedby связывают
        // её с полем, чтобы пользователь экранного диктора слышал причину отказа при
        // переходе к вводу. В public/ раньше этих атрибутов не было.
        const err = (m, field = '#nc-name') => {
          const e = $('#nc-err', bg); e.textContent = m; e.style.display = ''
          const f = $(field, bg)
          if (f) { f.setAttribute('aria-invalid', 'true'); f.setAttribute('aria-describedby', 'nc-err'); f.focus() }
        }
        // Иначе повторный клик при ожидающем запросе создаёт второго клиента.
        onceClick($('#nc-save', bg), tr("estimates.createBusy","Creating…"), async () => {
          $('#nc-name', bg).removeAttribute('aria-invalid')
          const name = $('#nc-name', bg).value.trim()
          if (!name) return err(tr("estimates.customerNameRequired","A customer name is required."))
          try {
            const c = await api.post('/api/contacts', { name, company: $('#nc-company', bg).value.trim(), email: $('#nc-email', bg).value.trim() })
            contacts.push(c)
            const opt = document.createElement('option')
            opt.value = String(c.id); opt.textContent = c.name + (c.company ? `, ${c.company}` : '')
            const sel = $('#contact'); sel.insertBefore(opt, sel.querySelector('option[value="__new"]'))
            sel.value = String(c.id); est.contact_id = c.id
            markEditorDirty() // Новый клиент сохранён; его выбор в этом предложении ещё не сохранён.
            closeModal(); syncTaxExempt(true); loadCustomerAddresses(); toast(tr("estimates.addedCustomer","Added {v0}",{v0:c.name}))
          } catch (e) { err(e.message || tr("estimates.customerCreateFailed","Could not create the customer. Try again.")) }
        })
      },
    })
  }
  $('#contact').addEventListener('change', () => { if ($('#contact').value === '__new') addCustomerInline(); else { syncTaxExempt(true); loadCustomerAddresses() } })
  syncTaxExempt(false)

  // Текст и цены обновляем на месте: перерисовка прервала бы ввод, потеряв фокус.
  on($('#rows'), '[data-f]', (e, t) => {
    const i = +t.closest('[data-i]').dataset.i
    const f = t.dataset.f
    if(f==='detail' && items[i].decoration_pricing) items[i].decoration_pricing.notes=t.value
    else items[i][f] = f === 'qty' || f === 'unit_price' ? +t.value : t.value
    refreshLocation(i)
    t.closest('.ir').querySelector('.amt').textContent = displayLineAmount(items[i], up)
    if (f === 'unit_price' && items[i].sizes) { const sum = $(`.sizegrid[data-sg="${i}"] .sz-sum`); if (sum) sum.innerHTML = szSum(items[i], i) }
    if ((f === 'description' || f === 'detail') && items[i].sizes) refreshStockSoon(i)
    totals()
  }, 'input')
  on($('#rows'), '[data-stock-refresh]', (e, t) => { e.preventDefault(); const sg = t.closest('.sizegrid'); if (sg) refreshStock(+sg.dataset.sg, { refresh: true }) })

  on($('#rows'), '[data-size]', (_e, t) => {
    const i = +t.dataset.i
    const n = Math.max(0, Math.trunc(+t.value) || 0) // Целое количество изделий, как хранит сервер.
    items[i].sizes = { ...items[i].sizes, [t.dataset.size]: n }
    refreshLocation(i)
    t.closest('.sz').classList.toggle('on', n > 0)
    const row = $(`.ir[data-i="${i}"]`)
    row.querySelector('.qtycell').innerHTML = `${lineQty(items[i])}<span class="dim" style="font-size:10px"> ${trh("estimates.piecesUnit","pcs")}</span>`
    row.querySelector('.amt').textContent = displayLineAmount(items[i], up)
    const extra = lineUpcharge(items[i], up)
    t.closest('.sizegrid').querySelector('.sz-sum').innerHTML = szSum(items[i], i)
    { const known = knownStock(stockText(items[i])); if (known) stampSkus(items[i], known) } // Новый размер получает SKU из уже полученного ответа.
    showStock(i) // Повторно отмечаем размеры, теперь превышающие остатки.
    totals()
  }, 'input')

  on($('#rows'), '[data-autoprice]', (_e, t) => autoPrice(+t.dataset.autoprice, t))

  on($('#rows'), '[data-more]', (_e, t) => {
    const i = +t.dataset.more
    const shown = sizesFor(items[i])
    const next = SIZES.find((s) => !shown.includes(s))
    if (!next) return toast(tr("estimates.allSizesPresent","Every size is already on this line"))
    items[i].sizes = { ...items[i].sizes, [next]: 0 }
    markEditorDirty()
    draw()
  })

  on($('#rows'), '[data-del]', (_e, t) => {
    items.splice(+t.dataset.del, 1)
    if (!items.length) items.push(blankItem())
    markEditorDirty()
    draw()
  })

  const editLocation = (i,j) => {
    const target=items[i], current=target.decoration_pricing?.locations[j], rowRoot=$('#rows')
    const qty=lineQty(target)
    if(!qty) return toast(tr("estimates.enterQuantity","Enter the garment quantities first."),true)
    modal({title:current?tr("estimates.editLocation","Edit decoration location"):tr("estimates.newLocation","Add decoration location"),body:`
      <div class="field"><label for="location-name">${trh("estimates.location","Location")}</label><input class="input" id="location-name" maxlength="120" value="${esc(current?.location||'')}" placeholder="${trh("estimates.exampleLocation","Left sleeve, front, back…")}"></div>
      ${!target.decoration_pricing?`<div class="field"><label for="location-garment">${trh("estimates.garmentOnlyPrice","Garment-only selling price / piece")}</label><input class="input" id="location-garment" type="number" min="0" step="0.01" placeholder="${trh("estimates.garmentPriceRequired","Required — 0 for customer-supplied garments")}"><p class="dim">${trh("estimates.garmentRateHint","Enter only the garment charge. This replaces the current {price} all-in rate; each decoration is added separately. Use decoration-only matrices.",{price:money(target.unit_price)})}</p><label><input type="checkbox" id="location-supplied"> ${trh("estimates.customerSupplied","Customer supplied (no garment or size charges)")}</label></div>`:''}
      <p class="dim">Next, choose any method's matrix and its stitch count, colors, size or other column. This location applies to all ${qty} pieces on the line. Split garments into separate lines when their decorations differ.</p>`,
      footer:("<button class=\"btn ghost\" data-close>" + trh("estimates.cancel","Cancel") + "</button><button class=\"btn\" id=\"location-next\">" + trh("estimates.chooseMatrix","Choose matrix") + "</button>"),
      onMount:bg=>{
        const supplied=$('#location-supplied',bg)
        if(supplied) supplied.onchange=()=>{const f=$('#location-garment',bg);f.disabled=supplied.checked;f.value=supplied.checked?'0':''}
        $('#location-next',bg).onclick=()=>{
        const location=$('#location-name',bg).value.trim()
        const baseField=$('#location-garment',bg),base=baseField?Number(baseField.value):target.decoration_pricing.garment_price
        if(!location || (baseField&&!baseField.value.trim()) || !Number.isFinite(base)||base<0) return toast(tr("estimates.locationRequired","Enter a location and a garment-only price (0 is allowed)."),true)
        closeModal()
        matrixPickerModal({qty,lockQty:true,onPick:pick=>{
          if(!rowRoot.isConnected || $('#rows')!==rowRoot || !items.includes(target)) return
          const p=target.decoration_pricing||{version:1,customer_supplied:supplied?.checked===true,garment_price:base,notes:target.detail||'',locations:[]}
          const locations=[...p.locations], next=pickedLocation(pick,location)
          if(current)locations[j]=next;else locations.push(next)
          try { Object.assign(target,normalizeLocationItem({...target,decoration_pricing:{...p,locations}})) }
          catch(e){return toast(e.message,true)}
          delete target.matrix
          markEditorDirty();draw()
        }})
      }}
    })
  }
  on($('#rows'),'[data-location-add]',(_e,t)=>editLocation(+t.dataset.locationAdd))
  on($('#rows'),'[data-location-edit]',(_e,t)=>editLocation(+t.dataset.locationEdit,+t.dataset.locationIndex))
  on($('#rows'),'[data-location-remove]',(_e,t)=>{
    const i=+t.dataset.locationRemove,p=items[i].decoration_pricing
    p.locations.splice(+t.dataset.locationIndex,1)
    if(!p.locations.length){items[i].unit_price=p.garment_price;items[i].detail=p.notes||'';items[i].decoration='Undecorated';delete items[i].decoration_pricing}
    else refreshLocation(i)
    markEditorDirty();draw()
  })
  on($('#rows'),'[data-customer-supplied]',(_e,t)=>{
    const i=+t.dataset.customerSupplied,p=items[i].decoration_pricing;p.customer_supplied=t.checked;if(t.checked)p.garment_price=0
    refreshLocation(i);markEditorDirty();draw()
  },'change')
  on($('#rows'),'[data-garment-price]',(_e,t)=>{
    const i=+t.dataset.garmentPrice;items[i].decoration_pricing.garment_price=t.value===''?NaN:Number(t.value)
    refreshLocation(i);$(`.ir[data-i="${i}"] .amt`).textContent=displayLineAmount(items[i],up);totals()
  },'input')

  /**
   * Расчёт строки по собственной матрице мастерской. Каждая строка
   * может использовать отдельную матрицу, поэтому одно предложение
   * объединяет шелкографию на футболках, вышивку кепок и прайс
   * кружек. i указывает существующую строку; без него добавляется
   * новая. Матрица, строка и столбец сохраняются в позиции, чтобы
   * объяснять источник цены и находить все предложения,
   * рассчитанные по изменённому позже прайсу.
   */
  const priceFromMatrix = (i) => {
    const target = i === undefined ? null : items[i]
    matrixPickerModal({
      qty: target ? lineQty(target) || Number(target.qty) || 0 : 0,
      onPick: (pick) => {
        if (target) {
          target.unit_price = pick.price
          if (!target.description.trim()) target.description = pick.description
          target.detail = pick.detail
          target.matrix = pick.matrix
          // Поле технологии — значение по умолчанию из эпохи шелкографии. При расчёте по собственной матрице
          // назначение указано в её заголовках; Screen Print для кружки вводит в заблуждение.
          target.decoration = pick.matrix.decoration || ''
          // Фиксированная плата всегда строка сбора: её нельзя умножать на размерную сетку.
          if (pick.unit === 'flat' && target.sizes) { delete target.sizes; target.qty = 1; target.taxable = false }
        } else {
          /*
           * Подборщик запрашивает количество и показывает расчёт 48 шт. = $624. Но эта ветка
           * прежде теряла его: сетка blankItem() заполнена нулями. Новая строка становилась
           * 0 шт. и $0, количество и итоги не менялись, введённые 48 исчезали без
           * сообщения. Два экрана расходились на всю сумму строки, и сохранение могло
           * отправить клиенту предложение с нулевой ценой. quote.js решает это
           * заполнением сетки и пояснением; фиксированная плата действительно одна
           * единица, поэтому исправление нужно только поштучной ветке.
           */
          const picked = Math.max(0, Math.floor(Number(pick.qty) || 0))
          items.push(pick.unit === 'flat'
            ? { ...blankFee(), description: pick.description, detail: pick.detail, qty: 1, unit_price: pick.price, matrix: pick.matrix }
            : { ...blankItem(), decoration: pick.matrix.decoration || '', description: pick.description, detail: pick.detail,
                sizes: { S: 0, M: picked, L: 0, XL: 0 }, unit_price: pick.price, matrix: pick.matrix })
          markEditorDirty()
          draw()
          return toast(pick.unit === 'flat' || !picked
            ? tr("estimates.pricedFrom","Priced from {v0}",{v0:pick.matrix.name})
            : tr("estimates.pricedSpread","Priced from {v0} — now spread the {v1} pieces across sizes",{v0:pick.matrix.name,v1:picked}))
        }
        markEditorDirty()
        draw()
        toast(tr("estimates.pricedFrom","Priced from {v0}",{v0:pick.matrix.name}))
      },
    })
  }
  on($('#rows'), '[data-mx]', (_e, t) => priceFromMatrix(+t.dataset.mx))

  on(rowsRoot, '[data-fee-base]', (_e, t) => {
    items[Number(t.dataset.feeBase)].fee_rule.after_discounts = t.value === 'net'
    markEditorDirty()
    totals()
  }, 'change')
  on(rowsRoot, '[data-fee-fixed]', (_e, t) => {
    const i = Number(t.dataset.feeFixed)
    delete items[i].fee_rule
    markEditorDirty()
    draw()
    $(`.ir[data-i="${i}"] [data-f="unit_price"]`).focus()
  })
  const addLine = (mk) => { items.push(mk()); markEditorDirty(); draw(); $$('#rows .ir').pop().querySelector('input').focus() }
  $('#add').onclick = () => addLine(blankItem)
  $('#add-fee').onclick = () => {
    if (!feePresets.length) return addLine(blankFee)
    modal({
      title: tr("estimates.fee-add","Add a fee"),
      body: `<p class="dim">${trh("estimates.fee-pick","Choose a saved fee or add a custom amount. You can edit this line before saving.")}</p>
        <div class="stack" style="margin-top:12px">${feePresets.map((p) => `<button class="btn ghost" type="button" data-pick-fee="${p.id}" style="display:block;text-align:left;white-space:normal;overflow-wrap:anywhere;width:100%;line-height:1.45"><strong>${esc(p.name)}</strong> · ${esc(feeLabel(p, money))}${p.taxable ? ' · '+trh("estimates.fee-taxable","taxable") : ''}${p.description ? `<span class="dim" style="display:block;margin-top:3px">${esc(p.description)}</span>` : ''}</button>`).join('')}</div>`,
      footer: `<button class="btn ghost" data-close>${trh('estimates.cancel','Cancel')}</button><button class="btn" id="fee-custom" type="button">${trh("estimates.fee-custom","Custom fee")}</button>`,
      onMount: (bg) => {
        on(bg, '[data-pick-fee]', (_e, button) => {
          const preset = feePresets.find((p) => p.id === Number(button.dataset.pickFee))
          if (!preset) return
          closeModal(); addLine(() => feeLineSnapshot(preset))
        })
        $('#fee-custom', bg).onclick = () => { closeModal(); addLine(blankFee) }
      },
    })
  }
  $('#add-disc').onclick = () => addLine(blankDiscount)
  $('#add-matrix').onclick = () => priceFromMatrix()
  // Ступень срочности относится к документу целиком: это обещание производству,
  // jobScheduleFromEstimate при преобразовании читает estimates.rush_days. Калькулятор
  // начисляет её за изделие; здесь перестаём терять оплаченные дни.
  let rushDays = Math.max(0, Number(est.rush_days) || 0)
  $('#quote-calc').onclick = () => quoteModal(settings, (line) => {
    if (line.rush_days) rushDays = Math.max(rushDays, Number(line.rush_days) || 0)
    delete line.rush_days
    items.push(line); markEditorDirty(); draw()
  })
  $('#read-email').onclick = () => intakeModal((line, parsed) => {
    // Первое чтение заменяет пустую начальную строку, а не добавляет под ней.
    if (items.length === 1 && !items[0].description && !items[0].unit_price) items = []
    items.push(line)
    if (parsed?.notes && !$('#notes').value) $('#notes').value = parsed.notes
    markEditorDirty()
    draw()
  })
  $('#tax').oninput = totals
  $('#cancel').onclick = () => go(isNew ? '/estimates' : `/estimates/${id}`)
  $('#save').onclick = async () => {
    try {
      items = items.map(normalizeLocationItem)
      for (const { index, amount } of pricePercentageFees(items, up)) {
        if (items[index].unit_price !== amount) {
          totals()
          return toast(tr("estimates.fee-review","Review the updated fee before saving."), true)
        }
      }
    } catch (e) { return toast(e.message, true) }
    const payload = {
      contact_id: +$('#contact').value,
      items: items.filter((i) => i.description.trim() || i.unit_price),
      notes: $('#notes').value,
      terms_snapshot: $('#estimate-terms').value,
      billing_address: $('#estimate-billing-address').value,
      shipping_address: $('#estimate-shipping-address').value,
      tax_rate: +$('#tax').value,
      // Сервер не начисляет налог освобождённому клиенту без явного намерения. Ввод ставки
      // на таком клиенте означает намерение, стандартная ставка — нет.
      tax_exempt_override: buyerIsExempt() && +$('#tax').value > 0,
      rush_days: rushDays,
    }
    if (!isNew) payload.edit_revision = est.edit_revision || 0 // Не перезаписываем более позднее сохранение коллеги.
    if (!payload.contact_id) return toast(tr("estimates.estimateCustomerRequired","Choose a customer for this estimate first"), true)
    if (!payload.items.length) return toast(tr("estimates.lineRequired","Add at least one line item"), true)
    // Сохранение нового предложения — создание. Двойной клик создавал два предложения с разными
    // номерами, после чего мастерская выясняла, какое отправлено клиенту.
    const btn = $('#save'); btn.disabled = true; btn.textContent = tr("estimates.saveBusy","Saving…")
    try {
      const saved = isNew ? await api.post('/api/estimates', payload) : await api.put(`/api/estimates/${id}`, payload)
      editorDirty = false // Данные уже на сервере, при уходе спрашивать не нужно.
      toast(isNew ? tr("estimates.estimateCreated","Estimate {v0} created",{v0:saved.estimate_number}) : saved.quote_revised ? tr("estimates.draftSaved","Saved as draft. Send the new link for approval.") : tr("estimates.estimateSaved","Estimate saved"))
      go(`/estimates/${saved.id}`)
    } catch (e) {
      btn.disabled = false; btn.textContent = isNew ? tr("estimates.createEstimate","Create estimate") : tr("estimates.save","Save")
      // Коллега первым сохранил предложение. Его данные не перезаписаны; предлагаем загрузить
      // актуальную версию вместо сообщения и кнопки, которая снова приведёт к отказу.
      if (e.data?.code === 'estimate_edited_elsewhere')
        return confirmModal(tr("estimates.concurrentSave","Someone else saved this quote"), tr("estimates.concurrentSaveHint","A teammate saved changes while you had it open, so yours were not saved. Reload to see theirs, then make your changes again. Tip: copy anything long you typed before reloading."),
          () => { editorDirty = false; location.reload() }, tr("estimates.reloadQuote","Reload the quote"))
      toast(e.message, true)
    }
  }

  // Следим за каждым введённым символом: клиент, налог, описание, детали, количество, ставка,
  // все размеры и заметки. Делегирование на #view сохраняет обработку при перерисовке #rows;
  // onOnce нужен, потому что #view переотрисовывается, но не заменяется.
  onOnce($('#view'), 'input, select, textarea', markEditorDirty, 'input')
  onOnce($('#view'), 'input, select, textarea', markEditorDirty, 'change')

  // Управляемые приложением пути: отмена, боковая панель, g e, кнопка «Назад». Все
  // меняют hash, а app.js направляет каждое изменение через эту проверку.
  guardLeave((to) => {
    if (!editorDirty) return true
    confirmModal(tr("estimates.leaveQuestion","Leave without saving?"),
      isNew
        ? tr("estimates.newLost","This quote has never been saved. Leaving now discards it.")
        : tr("estimates.changesLost","The changes you made to this quote are only in this browser. Leaving now discards them."),
      () => { editorDirty = false; go(to) }, tr("estimates.discard","Discard changes"))
    return false
  })

  draw()
}

// Неуправляемые пути: закрытие вкладки, перезагрузка, уход с сайта. Привязываем один раз;
// проверка говорит только когда редактор предложения действительно открыт.
if (typeof window !== 'undefined' && !window.__pscEstimateGuard) {
  window.__pscEstimateGuard = true
  window.addEventListener('beforeunload', (e) => {
    if (!editorDirty || !document.getElementById('rows')) return
    e.preventDefault(); e.returnValue = ''
  })
}

/* ---------- Подробности ---------- */

/** Соответствие статуса строке макета, видимой мастерской. */
const MOCKUP_PILL = {
  draft: ['gray', 'not sent'], sent: ['amber', 'waiting on customer'],
  approved: ['green', 'approved'], rejected: ['red', 'changes requested'],
}

/**
 * Согласование макета непосредственно в предложении. В lite нет производственной доски,
 * поэтому здесь мастерская прикладывает ожидаемый печатный вид, отправляет его на
 * письменное согласование и фиксирует ответ до изготовления формы.
 */
function mockupCard(mockups) {
  const row = (m) => {
    const [tone, label] = MOCKUP_PILL[m.status] || ['gray', m.status]
    const img = (m.mime || '').startsWith('image/')
    return `<div class="mk" data-mk="${m.id}">
      <div class="mk-thumb">${img ? `<img src="${esc(m.url)}" alt="">` : '<span>▤</span>'}</div>
      <div class="mk-body">
        <div class="row" style="gap:7px;align-items:center">
          <strong style="font-size:13px">v${m.version}</strong><span class="pill ${tone}">${trh("estimates.mockupStatus."+m.status,label)}</span>
        </div>
        <div class="dim" style="font-size:11.5px;margin-top:3px">${esc(m.original_name || '')}</div>
        ${m.notes && m.status === 'rejected' ? `<div class="mk-note">"${esc(m.notes)}"</div>` : ''}
        ${m.decided_by && m.decided_at ? `<div class="dim" style="font-size:11px;margin-top:3px">${trh("estimates.mockupDecision","{status} by {person}",{status:tr("estimates.mockupStatus."+m.status,m.status),person:m.decided_by})} · ${fmtDate(m.decided_at)}</div>` : ''}
      </div>
      <div class="mk-act">
        <button class="btn ghost sm" data-mksend="${m.id}">${m.status === 'draft' ? trh("estimates.sendApproval","Send for approval") : trh("estimates.resend","Resend")}</button>
        <button class="btn ghost sm" data-mkcopy="${m.id}" data-url="${esc(m.share_url)}">${trh("estimates.copyLink","Copy link")}</button>
        ${m.status === 'draft' || m.status === 'rejected' ? `<button class="btn ghost sm" data-mkdel="${m.id}" style="color:var(--red)">${trh("estimates.delete","Delete")}</button>` : ''}
      </div>
    </div>`
  }
  return `<div class="card"><div class="card-h"><h3>${trh("estimates.artworkMockups","Artwork & Mockups")}</h3>
      ${mockups.length ? `<span class="pill ${(MOCKUP_PILL[mockups[0].status] || ['gray'])[0]}">${trh('estimates.mockupStatus.'+mockups[0].status,(MOCKUP_PILL[mockups[0].status] || ['',mockups[0].status])[1])}</span>` : ''}
      <div class="spacer"></div><button class="btn ghost sm" id="mk-add">${trh("estimates.addMockup","+ Add mockup")}</button></div>
    <div class="card-b">
      <input type="file" id="mk-file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,application/pdf" hidden>
      ${mockups.length
        ? `<div class="mk-list">${mockups.map(row).join('')}</div>`
        : `<p class="dim" style="font-size:12.5px;margin:0;line-height:1.6">${trh("estimates.attachHint","Attach the mockup your customer should sign off on. They get a link, they approve or ask for changes in writing, and the answer lands here, so nothing goes to press on a verbal maybe.")}</p>`}
    </div></div>`
}

export async function estimateDetailView(id) {
  const nav = routeToken()
  const [e, cfg] = await Promise.all([api.get(`/api/estimates/${id}`), api.get('/api/settings')])
  if (!routeIsCurrent(nav)) return
  // 402 означает, что тариф не включает согласование макета. Считаем отсутствием карточки, а не ошибкой.
  const mockups = await api.get(`/api/estimates/${id}/mockups`).catch(() => null)
  const up = (() => { try { return JSON.parse(cfg.settings.size_upcharges) } catch { return {} } })()
  const canConvert = e.status === 'approved' && !e.invoice
  const pieces = e.items.reduce((s, i) => s + (i.sizes ? sizeTotal(i.sizes) : 0), 0)

  // Для PUT и DELETE сервер проверяет превращение предложения в счёт, а e.status
  // не читает. Прежняя блокировка по approved означала, что клик клиента по
  // публичной ссылке (иногда ошибочному из двух предложений) убирал
  // единственное редактирование и удаление предложения без счёта и заказа.
  // Ничто не возвращает статус draft, повторная отправка намеренно не
  // сбрасывает согласованный статус; допустимое сервером исправление не имело
  // кнопки. e.invoice уже предоставляется с тем же status != void, что
  // проверяют маршруты. Оставляем выделенной одну следующую операцию для
  // текущего состояния, редкие действия рядом; пять равноправных
  // кнопок раньше не давали понять, что делать дальше.
  const next = e.status === 'draft' ? 'send' : e.status === 'sent' ? 'approve' : canConvert ? 'convert' : ''
  const cls = (id) => (next === id ? 'btn' : 'btn ghost')
  setPage(e.estimate_number, `
    ${window.__me?.can_manage!==false?`<a class="btn ghost" href="#/work-order/estimate/${id}">${trh('order-workspace.entry','Order workspace')}</a>`:''}
    ${!e.invoice ? `<button class="btn ghost" id="edit">${trh("estimates.edit","Edit")}</button>` : ''}
    ${e.status === 'draft' || e.status === 'sent' ? `<button class="${cls('send')}" id="send">${e.status === 'sent' ? trh("estimates.resend","Resend") : trh("estimates.sendCustomer","Send to customer")}</button>` : ''}
    ${e.status === 'sent' ? `<button class="${cls('approve')}" id="approve">${trh("estimates.markApproved","Mark approved")}</button>` : ''}
    ${canConvert ? `<button class="btn" id="convert">${window.__EDITION === 'lite' ? trh("estimates.convertInvoice","Convert to invoice") : trh("estimates.convertInvoiceJob","Convert to invoice + job")}</button>` : ''}
    ${e.invoice ? `<a class="btn ghost" href="#/invoices/${e.invoice.id}">${trh("estimates.viewInvoice","View invoice")}</a>` : ''}
    ${(e.voided_invoices || []).map((v) => `<a class="btn ghost" href="#/invoices/${v.id}" title="${esc(v.void_reason || 'cancelled')}">${trh("estimates.voidedInvoice","{number} · voided",{number:v.invoice_number})}</a>`).join('')}
    <button class="btn ghost" id="dup">${trh("estimates.duplicate","Duplicate")}</button>
    <a class="btn ghost" href="/api/estimates/${id}/pdf" target="_blank">PDF</a>`,
    `<a href="#/estimates">${trh("estimates.estimates","Estimates")}</a> /`)

  $('#view').innerHTML = `<div class="cols">
    <div class="card">
      <div class="card-h">
        <h3>${esc(e.estimate_number)}</h3>${pill(e.status)}<div class="spacer"></div>
        <a class="dim" href="#/contacts/${e.contact_id}" style="font-size:13px">${esc(e.contact_name || '')} →</a>
      </div>
      <table class="tbl stack doc-lines">
        <thead><tr><th>${trh("estimates.description","Description")}</th><th class="num">${trh("estimates.quantity","Qty")}</th><th class="num">${trh("estimates.rate","Rate")}</th><th class="num">${trh("estimates.amount","Amount")}</th></tr></thead>
        <tbody>${e.items.map((i) => {
          const extra = lineUpcharge(i, up)
          return `<tr>
          <td><div style="font-weight:600">${esc(plainPrintSpec(i.description))}</div>
            <div class="dim" style="font-size:12px">${esc([i.detail,i.decoration ? enumText("decoration",i.decoration) : ''].filter(Boolean).join(' · '))}</div>
            ${i.sizes ? `<div class="sizetags">${sizeSummary(i.sizes).split(' / ').map((s) => `<span class="tag">${esc(s)}</span>`).join('')}</div>` : ''}</td>
          <td class="num" data-label="${trh("estimates.quantity","Qty")}">${lineQty(i)}</td><td class="num" data-label="${trh("estimates.rate","Rate")}">${money(i.unit_price)}${extra ? `<div class="dim" style="font-size:10.5px">+${trh("estimates.sizeExtra","{amount} size upcharges",{amount:money(extra)})}</div>` : ''}${
            // Внутреннее происхождение цены: мастерская может отследить сумму до
            // исходной таблицы. В документах клиента этого нет.
            i.matrix ? `<div class="dim" style="font-size:10.5px" title="${trh("estimates.matrixSourceTitle","Priced from your {matrix} matrix",{matrix:i.matrix.name})}">▦ ${esc(i.matrix.name)}</div>` : ''}</td>
          <td class="num" data-label="${trh("estimates.amount","Amount")}"><strong>${money(lineAmount(i, up))}</strong></td>
        </tr>`}).join('')}</tbody>
      </table>
      <div class="card-b">
        <div class="totbox" style="margin-top:0">
          ${pieces ? `<div><span>${trh("estimates.pieces","Pieces")}</span><span>${pieces}</span></div>` : ''}
          <div><span>${trh("estimates.subtotal","Subtotal")}</span><span>${money(e.subtotal)}</span></div>
          <div><span>${trh("estimates.tax","Tax")}</span><span>${money(e.tax)}</span></div>
          <div class="g"><span>${trh("estimates.total","Total")}</span><span>${money(e.total)}</span></div>
        </div>
        ${e.billing_address || e.shipping_address ? `<details style="margin-top:16px"><summary>${trh("estimates.orderAddresses","Order addresses")}</summary><div class="grid2" style="margin-top:10px">${[[trh("estimates.billingAddress","Billing address"),e.billing_address],[trh("estimates.shipTo","Ship to"),e.shipping_address]].map(([label,value]) => `<div><strong>${label}</strong><div style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(value || tr("estimates.notSet","Not set"))}</div></div>`).join('')}</div></details>` : ''}
        ${e.notes ? `<div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--line)">
          <div class="dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px;margin-bottom:4px">${trh("estimates.notes","Notes")}</div>
          <div class="muted" style="font-size:13px;white-space:pre-wrap">${esc(e.notes)}</div></div>` : ''}
      </div>
    </div>

    <div class="stack">
      <div class="card"><div class="card-h"><h3>${trh("estimates.status","Status")}</h3></div><div class="card-b">
        <div class="tl">
          <div class="tl-i"><div class="tx">${trh("estimates.created","Created")}</div><div class="dt">${fmtDate(e.created_at)}</div></div>
          <div class="tl-i ${e.sent_at ? '' : 'gray'}"><div class="tx">${e.sent_at ? trh("estimates.sentCustomer","Sent to customer") : trh("estimates.notSentYet","Not sent yet")}</div><div class="dt">${e.sent_at ? fmtDate(e.sent_at) : '—'}</div></div>
          <div class="tl-i ${e.approved_at ? '' : 'gray'}"><div class="tx">${e.approved_at ? trh("estimates.approved","Approved") : trh("estimates.awaitingApproval","Awaiting approval")}</div><div class="dt">${e.approved_at ? fmtDate(e.approved_at) : '—'}</div></div>
          <div class="tl-i ${e.invoice ? '' : 'gray'}"><div class="tx">${e.invoice ? `Invoiced — ${esc(e.invoice.invoice_number)}` : trh("estimates.notInvoiced","Not invoiced")}</div><div class="dt">${e.invoice ? fmtDate(e.invoice.created_at) : '—'}</div></div>
        </div>
      </div></div>

      ${e.approval_history?.length ? `<details class="card"><summary class="card-h">${trh("estimates.approvalHistory","Approval history")}</summary><div class="card-b">${e.approval_history.map(h => `<div style="margin-bottom:12px"><strong>${trh("estimates.revisionSummary","Revision {version} · {amount}",{version:h.commercial_revision+1,amount:money(h.snapshot.total)})}</strong><p class="dim">${esc(({staff:tr("estimates.staffApproved","Marked approved by staff"),staff_conversion:tr("estimates.conversionApproved","Recorded during conversion"),customer_link:tr("estimates.linkApproved","Approved using customer link"),customer_payment:tr("estimates.paymentApproved","Approved by paying online"),legacy_record:tr("estimates.historyApproval","Historical approval record")})[h.source] || tr("estimates.approvalRecord","Approval record"))}${h.approved_at ? ` · ${fmtDate(h.approved_at)}` : trh("estimates.unknownDate"," · original date unknown")}${h.actor ? ` · ${esc(h.actor)}` : ''}${h.revoked_at ? (" "+trh("estimates.revokedDate","· superseded {v0}",{v0:fmtDate(h.revoked_at)})) : trh("estimates.currentAcceptance"," · current acceptance")}</p><details><summary>${trh("estimates.acceptedDetails","Accepted quote details")}</summary><p>${esc(h.snapshot.contact_name || '')}</p>${h.snapshot.items.map(i => `<p><strong>${esc(i?.description || '')}</strong><br>${esc(i?.detail || '')}<br>${lineQty(i || {})} × ${money(i?.unit_price || 0)}${i?.sizes ? `<br>${esc(sizeSummary(i.sizes))}` : ''}</p>`).join('')}<p>${trh("estimates.revisionTotals","Tax: {tax} · Total: {total}",{tax:money(h.snapshot.tax),total:money(h.snapshot.total)})}</p>${h.snapshot.billing_address ? `<p style="white-space:pre-wrap">${trh("estimates.billTo","Bill to:")}<br>${esc(h.snapshot.billing_address)}</p>` : ''}${h.snapshot.shipping_address ? `<p style="white-space:pre-wrap">${trh("estimates.shipToColon","Ship to:")}<br>${esc(h.snapshot.shipping_address)}</p>` : ''}${h.snapshot.notes ? `<p style="white-space:pre-wrap">${esc(h.snapshot.notes)}</p>` : ''}<p style="white-space:pre-wrap">${esc(h.snapshot.terms_snapshot)}</p>${h.snapshot.terms_snapshot_source === 'legacy_migration' ? ("<p class=\"dim\">" + trh("estimates.unknownTerms","Original historical terms are unknown. These terms were frozen from shop settings when snapshot storage was introduced.") + "</p>") : ''}</details></div>`).join('')}</div></details>` : ''}
      ${mockups ? mockupCard(mockups) : ''}

      <div class="card"><div class="card-h"><h3>${trh("estimates.customerLink","Customer Link")}</h3></div><div class="card-b">
        <p class="dim" style="font-size:12.5px;margin-bottom:9px">${trh("estimates.approveHere","Customers approve here. No login, no account.")}</p>
        <div class="copy" id="share" aria-label="${trh("estimates.copyApprovalLink","Copy the customer approval link")}">${esc(location.origin + e.share_url)}</div>
        <div class="row" style="margin-top:10px">
          <a class="btn ghost sm" href="${esc(e.share_url)}" target="_blank">${trh("estimates.openCustomerView","Open customer view")}</a>
          ${!e.invoice ? `<button class="btn danger sm" id="del">${trh("estimates.delete","Delete")}</button>` : ''}
        </div>
      </div></div>
    </div>
  </div>`

  $('#share').onclick = () => copyText(location.origin + e.share_url, tr("estimates.linkCopied","Link copied"))

  // Макеты: привязываемся к созданной текущим рендером карточке, а не к #view; посещения не накапливают обработчики.
  if (mockups) {
    $('#mk-add').onclick = () => $('#mk-file').click()
    $('#mk-file').onchange = async () => {
      const file = $('#mk-file').files[0]
      if (!file) return
      const btn = $('#mk-add'); btn.disabled = true; btn.textContent = tr("estimates.uploadBusy","Uploading…")
      try {
        const fd = new FormData(); fd.append('file', file)
        const r = await fetch(`/api/estimates/${id}/mockups`, { method: 'POST', body: fd })
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error || tr("estimates.uploadFailed","Upload failed"))
        toast(tr("estimates.mockupAdded","Mockup v{v0} added",{v0:d.version}))
        estimateDetailView(id)
      } catch (ex) { toast(ex.message, true); btn.disabled = false; btn.textContent = tr("estimates.addMockup","+ Add mockup") }
    }
    const list = $('.mk-list', $('#view'))
    if (list) {
      on(list, '[data-mksend]', async (_ev, t) => {
        t.disabled = true; t.textContent = tr("estimates.sendBusy","Sending…")
        try {
          const r = await api.post(`/api/mockups/${t.dataset.mksend}/send`, {})
          toast(r.email_live && r.emailed_to ? tr("estimates.sentTo","Sent to {v0}",{v0:r.emailed_to}) : tr("estimates.sentCopy","Marked sent. Copy the link and send it yourself"))
          estimateDetailView(id)
        } catch (ex) { toast(ex.message, true); t.disabled = false; t.textContent = tr("estimates.sendApproval","Send for approval") }
      })
      on(list, '[data-mkcopy]', (_ev, t) => copyText(location.origin + t.dataset.url, tr("estimates.approvalCopied","Approval link copied")))
      on(list, '[data-mkdel]', (_ev, t) => confirmModal(tr("estimates.deleteMockupQuestion","Delete this mockup?"), tr("estimates.mockupLinkStops","The customer will no longer be able to open its approval link."), async () => {
        try { await api.del(`/api/mockups/${t.dataset.mkdel}`); toast(tr("estimates.deleted","Deleted")); estimateDetailView(id) }
        catch (ex) { toast(ex.message, true) }
      }, tr("estimates.delete","Delete")))
    }
  }
  $('#edit')?.addEventListener('click', () => go(`/estimates/${id}/edit`))
  $('#view').insertAdjacentHTML('beforeend',recipientsPanel(e,'estimate',!e.invoice && window.__me?.can_manage!==false))
  bindRecipientEditor(e,'estimate',()=>estimateDetailView(id))
  onceClick($('#send'), tr("estimates.sendBusy","Sending…"), async () => {
    const r = await api.post(`/api/estimates/${id}/send`,{recipient_revision:e.recipient_revision})
    // Сообщаем точно: без подключения почты ничего не отправлено, мастерская передаёт ссылку сама.
    toast(r.email_live && r.emailed_to ? tr("estimates.emailedTo","Emailed to {v0}",{v0:r.emailed_to}) : tr("estimates.noEmail","Marked sent. No email connected yet, copy the customer link to send it"))
    estimateDetailView(id)
  })
  $('#approve')?.addEventListener('click', async () => {
    try {
      await api.post(`/api/estimates/${id}/approve`, { commercial_revision: e.commercial_revision })
      toast(tr("estimates.markedApproved","Marked approved"))
      estimateDetailView(id)
    } catch (error) { toast(error.message, true) }
  })
  $('#convert')?.addEventListener('click', () => convertModal(e))
  $('#dup')?.addEventListener('click', () => duplicateEstimateModal(e, $('#dup')))
  // Дублирование всегда учитывало отказы; удалению нужна та же защита. Теперь предложение
  // может содержать заказ, и 409 активного заказа — важное сообщение. Без catch
  // исключение выходило из confirmModal и диалог оставался неподвижным.
  $('#del')?.addEventListener('click', () => confirmModal(tr("estimates.deleteEstimateQuestion","Delete estimate?"), tr("estimates.deleteEstimateDetail","{v0} will be permanently removed.",{v0:e.estimate_number}), async () => {
    try {
      await api.del(`/api/estimates/${id}`)
      toast(tr("estimates.estimateDeleted","Estimate deleted"))
      go('/estimates')
    } catch (ex) { toast(ex.message, true) }
  }))
}

function convertModal(e) {
  // Условия оплаты счёта отдельны от срока производства. В lite нет производственного
  // участка. Сервер всё равно создаёт строку заказа для связи записей, но мастерская не
  // должна получать уведомление о ней и переходить на доску заказов, которой в меню
  // этой редакции нет. Это был самый неудобный тупик сценария lite.
  const lite = window.__EDITION === 'lite'
  modal({
    title: lite ? tr("estimates.convertInvoice","Convert to invoice") : tr("estimates.convertInvoiceJob","Convert to invoice + job"),
    body: `<p class="muted" style="margin-bottom:15px;line-height:1.6">${lite
        ? trh("estimates.convertInvoiceHint","This creates an invoice for {amount} linked to this estimate, ready to send and take payment on.",{amount:money(e.total)})
        : trh("estimates.convertJobHint","This creates invoice for {amount}, opens a production job on the board, and links all three together.",{amount:money(e.total)})}</p>
      <div class="field"><label>${lite ? trh("estimates.orderName","Order name") : trh("estimates.jobTitle","Job title")}</label><input class="input" name="title" value="${esc(plainPrintSpec(e.items[0]?.description || salesT("sales-extra.estimates.custom-order","Custom order")))}"></div>
      <div class="field"><label for="convert-payment-term">${trh("estimates.paymentTerms","Payment terms")}</label><select class="input" id="convert-payment-term" name="payment_term">${[
        ['due_on_receipt', tr("estimates.dueReceipt","Due on receipt")], ['net_15', tr("estimates.net15","Net 15")], ['net_30', tr("estimates.net30","Net 30")], ['net_45', tr("estimates.net45","Net 45")],
      ].map(([value, label]) => `<option value="${value}" ${value === (e.customer_payment_term || 'net_15') ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></div>
      <div class="field"><label for="convert-payment-due">${trh("estimates.overrideDue","Override payment due date (optional)")}</label><input class="input" id="convert-payment-due" name="payment_due_date" type="date">
        <div class="dim" style="font-size:12px;margin-top:4px">${trh("estimates.paymentHint","Terms count calendar days from invoice creation. An override sets this invoice’s due date only.")}</div></div>
      ${lite ? '' : `<div class="field"><label for="convert-production-due">${trh("estimates.productionDue","Production due")}</label><input class="input" id="convert-production-due" name="production_due_date" type="date">
        <div class="dim" style="font-size:12px;margin-top:4px">Leave blank to use this quote’s turnaround${e.rush_days ? (" "+tr("estimates.businessDays","({v0} business days)",{v0:e.rush_days})) : trh("estimates.defaultBusinessDays"," (10 business days)")}. Payment terms do not change when the job must be ready.</div></div>`}`,
    footer: `<button class="btn ghost" data-close>${trh("estimates.cancel","Cancel")}</button><button class="btn" id="go">${lite ? trh("estimates.createInvoice","Create invoice") : trh("estimates.createInvoiceJob","Create invoice + job")}</button>`,
    onMount: (bg) => {
      $('#go', bg).onclick = async () => {
        const btn = $('#go', bg); btn.disabled = true; btn.textContent = tr("estimates.createBusy","Creating…")
        try {
          const r = await api.post(`/api/estimates/${e.id}/convert`, { ...formData(bg), commercial_revision: e.commercial_revision })
          closeModal()
          // Autopilot и быстрый расчёт Slack создают заказ одновременно с предложением, поэтому преобразование
          // использует его, не создавая вторую карточку для одного заказа. Сообщаем, что произошло.
          toast(lite ? tr("estimates.createdInvoice","Created {v0}",{v0:r.invoice_number})
            : r.job_reused ? tr("estimates.createdExistingJob","Created {v0} — linked to {v1}, already on the board",{v0:r.invoice_number,v1:r.job_number})
              : tr("estimates.createdOrderInvoice","Created {v0} and {v1}",{v0:r.invoice_number,v1:r.job_number}))
          go(lite ? `/invoices/${r.invoice_id}` : `/jobs/${r.job_id}`)
        } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = lite ? tr("estimates.createInvoice","Create invoice") : tr("estimates.createInvoiceJob","Create invoice + job") }
      }
    },
  })
}
