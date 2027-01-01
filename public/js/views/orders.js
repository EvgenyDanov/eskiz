import { enumText, enumHtml } from '../shared/display-labels.js'
import { t as salesT, th as salesH } from '../i18n.js'
import { api, $, $$, esc, money, fmtDate, setPage, toast, go, on, modal, closeModal, formData, daysOut, routeToken, routeIsCurrent, shopNumber } from '../core.js'
import { mountShipments } from '../shared/shipments.js'

/**
 * Order board — the lite edition's whiteboard. Five columns (Estimate → Paid → Mockup Approved →
 * Printing → Shipped) and one card per order, dragged by hand. Deliberately dumb: a card sits where
 * a person put it. Payments and mockup approvals nudge a card FORWARD server-side, never back, so
 * nobody's manual move gets undone by a late deposit.
 *
 * Uses pointer events rather than HTML5 drag-and-drop so it works on the tablet or phone that
 * actually lives on a shop floor — native DnD does not fire on touch at all.
 */

const stageText=(k,fallback)=>({"quote":salesT("sales-extra.orders.estimate","Estimate"),"paid":salesT("sales-extra.orders.paid","Paid"),"mockup":salesT("sales-extra.orders.mockup","Mockup"),"printing":salesT("sales-extra.orders.printing","Printing"),"shipped":salesT("sales-extra.orders.shipped","Shipped")})[k]||fallback
const STAGE_TONE = { quote: 'gray', paid: 'green', mockup: 'blue', printing: 'amber', shipped: 'green' }

let salesQuery=''
export async function ordersView() {
  const token=routeToken()
  setPage(salesT("sales-extra.orders.orders","Orders"), `<button class="btn ghost" id="ob-refresh">${salesH("sales-extra.orders.refresh","Refresh")}</button>`)
  const d = await api.get('/api/orders')
  if(!routeIsCurrent(token))return

  const card = (c) => {
    // new Date('2026-08-28') is midnight UTC, so comparing it to `now` made an order due TODAY
    // overdue from the first second of the day — in every timezone, including UTC itself. This
    // was the last raw date comparison left in public/js; 629f4dc corrected core.js and every
    // view that imports from it, and missed this one because it does its own arithmetic.
    // daysOut() is the shop's own calendar day, the same predicate the job board already uses.
    const late = c.due_date && c.balance > 0 && daysOut(c.due_date) < 0
    return `<div class="jcard" data-id="${c.id}" role="button" tabindex="0" aria-label="${esc([c.invoice_number||c.estimate_number,c.contact_name,c.company].filter(Boolean).join(' · '))}">
      <div class="jc-h">
        <span class="jc-num">${esc(c.invoice_number || c.estimate_number)}</span>
        <strong class="jc-amt">${money(c.total)}</strong>
      </div>
      <div class="jc-who">${esc(c.contact_name || '—')}${c.company ? ` · ${esc(c.company)}` : ''}</div>
      <div class="jc-tags">
        ${c.invoice_status === 'void' ? `<span class="tag">${salesH("sales-extra.orders.invoice-voided","invoice voided")}</span>`
          : c.balance > 0 ? `<span class="tag ${late ? 'red' : ''}">${late ? '⚠ '+ salesT("sales-extra.orders.overdue","overdue")+' · ' : ''}${salesH("sales-extra.orders.amount-due","{amount} due",{amount:money(c.balance)})}</span>`
          : c.invoice_id ? `<span class="tag green">${salesH("sales-extra.orders.paid-alt","paid")}</span>` : `<span class="tag">${salesH("sales-extra.orders.not-invoiced","not invoiced")}</span>`}
        ${c.mockup_status === 'approved' ? `<span class="tag green">${salesH("sales-extra.orders.art-ok","art ok")}</span>` : ''}
        ${c.mockup_status === 'sent' ? `<span class="tag amber">${salesH("sales-extra.orders.art-out","art out")}</span>` : ''}
        ${c.mockup_status === 'rejected' ? `<span class="tag red">${salesH("sales-extra.orders.art-changes","art changes")}</span>` : ''}
      </div>
      ${c.shipment_count ? `<div class="jc-track">${salesH("display-labels.orders.shipments","Shipments: {count} · open for tracking",{count:c.shipment_count})}</div>` : c.tracking_number ? `<div class="jc-track">${esc(c.carrier || salesT("sales-extra.orders.tracking","Tracking"))} ${esc(c.tracking_number)}</div>` : ''}
    </div>`
  }

  const all=d.columns.flatMap(c=>c.cards)
  const searchT=(key,fallback,vars)=>salesH('sales-extra.orders.'+key,fallback,vars)
  const matches=c=>{const words=salesQuery.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);const fields=[c.invoice_number,c.estimate_number,c.contact_name,c.company,c.tracking_number,c.carrier].map(x=>String(x||'').toLocaleLowerCase());return words.every(word=>fields.some(f=>f.includes(word)))}
  const columns=()=>d.columns.map(col=>{const cards=col.cards.filter(matches);return `<div class="col" data-stage="${col.key}">
    <div class="col-h"><span class="nm">${esc(stageText(col.key,col.label))}</span><span class="ct">${cards.length}</span></div>
    <div class="col-b" data-drop="${col.key}">${cards.map(card).join('') || `<div class="col-empty">${salesQuery.trim()?searchT('no-search-results','No matches in this stage.'):enumHtml("order-hint",col.key,col.hint)}</div>`}</div>
  </div>`}).join('')
  $('#view').innerHTML = `
    <section class="sales-board-toolbar"><label class="board-filter-field" for="ob-search"><span>${searchT('search-label','Find a sales order')}</span><input type="search" class="input" id="ob-search" maxlength="160" autocomplete="off" value="${esc(salesQuery)}" aria-describedby="ob-search-help"></label>
      <button type="button" class="btn ghost" id="ob-clear">${searchT('clear-search','Clear search')}</button>
      <span id="ob-result-count" role="status" aria-live="polite" class="dim"></span>
      <p class="dim" id="ob-search-help">${searchT('search-help','Order or invoice number, customer, company or shipment.')}</p>
    </section>
    <p class="dim" style="font-size:12.5px;margin:0 0 12px;line-height:1.6">${salesH("sales-extra.orders.drag-a-card-to-move-the-job-along-tap-one-to-open-it-add-a-tracking-number-or-jump-to-the-estimate","Drag a card to move the job along; open a card to change its stage or see shipment records.")}</p>
    <div class="board" id="board">${columns()}</div>`
  const updateCount=()=>{$('#ob-result-count').textContent=salesT('sales-extra.orders.search-count','Showing {visible} of {total}',{visible:shopNumber(all.filter(matches).length),total:shopNumber(all.length)});$('#ob-clear').disabled=!salesQuery.trim()}
  const updateSearch=()=>{salesQuery=$('#ob-search').value;$('#board').innerHTML=columns();updateCount()}
  $('#ob-search').addEventListener('input',updateSearch)
  $('#ob-clear').onclick=()=>{$('#ob-search').value='';updateSearch();$('#ob-search').focus()}
  updateCount()

  const rerender=()=>{if(routeIsCurrent(token))return ordersView()}
  $('#ob-refresh').onclick = rerender

  const byId = (id) => d.columns.flatMap((c) => c.cards).find((c) => String(c.id) === String(id))
  const stages = d.columns.map((c) => ({ key: c.key, label: stageText(c.key,c.label) }))
  wireDnd(rerender, byId, stages)
  // A TAP has to open the card, and until now nothing on this board answered one.
  //
  // The touch guard in wireDnd returns before `st` is assigned, and the only call site of
  // openCard() was inside the pointerup handler behind `if (!st) return` — so on a finger the
  // whole path was dead. Browsers fire compatibility MOUSE events after a touch, not a second
  // pointerdown, and this file bound nothing to 'click'. The two sibling boards carry the
  // identical touch guard and BOTH pair it with a delegated click (board.js, pipeline.js), which
  // is why they work and this one did not — on the shop-floor tablet this screen was written for,
  // the card could not be opened, the stage could not be changed, and Shipped was a one-way door.
  on($('#board'), '.jcard', (e, t) => {
    if (dragEndedAt && Date.now() - dragEndedAt < 250) return // a drag, not a click
    openCard(byId(t.dataset.id), rerender, stages)
  })
  on($('#board'), '.jcard', (e,t)=>{
    if(!['Enter',' '].includes(e.key))return
    e.preventDefault();openCard(byId(t.dataset.id),rerender,stages)
  },'keydown')
}

/** Which column the pointer is over — by x-range, so a drop below a short column still lands. */
function columnAt(x) {
  const cols = $$('.col')
  const hit = cols.find((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x <= r.right })
  if (hit) return hit
  return cols.reduce((best, c) => {
    const r = c.getBoundingClientRect()
    const dist = Math.min(Math.abs(x - r.left), Math.abs(x - r.right))
    return !best || dist < best.dist ? { c, dist } : best
  }, null)?.c
}

let st = null
// When the last real drag finished, so the click that a mouse fires after a drop is not read as a
// tap and does not open the card that was just moved. Same guard board.js uses.
let dragEndedAt = 0

function wireDnd(rerender, byId, stages) {
  $('#board').addEventListener('pointerdown', (e) => {
    const c = e.target.closest('.jcard')
    if (!c || e.button !== 0) return
    // A finger scrolls the board; it does not drag a card. columnAt() picks the target column
    // purely from clientX, so a sideways swipe to reach the Shipped column committed a stage
    // change — and PUT /api/orders/:id/stage moves an order BACKWARDS as happily as forwards, with
    // no confirm and no undo. This is the one screen written for a phone, and it was the one
    // missing the guard that board.js and pipeline.js both carry. Tapping opens the order, via
    // the delegated click in ordersView() — this handler is drag only, and returning here used to
    // take the tap with it.
    if (e.pointerType === 'touch') return
    const r = c.getBoundingClientRect()
    st = { card: c, id: c.dataset.id, from: c.closest('.col'), x0: e.clientX, y0: e.clientY,
      ox: e.clientX - r.left, oy: e.clientY - r.top, w: r.width, moved: false, ghost: null, col: null }
  })

  // #board is rebuilt every render but window is not — bind the move/up pair once, or each revisit
  // stacks another copy and one drag fires several PUTs.
  if (wireDnd.bound) { wireDnd.rerender = rerender; wireDnd.byId = byId; wireDnd.stages = stages; return }
  wireDnd.bound = true
  wireDnd.rerender = rerender
  wireDnd.byId = byId
  wireDnd.stages = stages

  window.addEventListener('pointermove', (e) => {
    if (!st) return
    if (!st.moved) {
      if (Math.hypot(e.clientX - st.x0, e.clientY - st.y0) < 5) return // tolerate a shaky tap
      st.moved = true
      const g = st.card.cloneNode(true)
      g.className = 'jcard ghost'
      g.style.width = `${st.w}px`
      document.body.appendChild(g)
      st.ghost = g
      st.card.classList.add('drag')
      document.body.classList.add('dragging')
    }
    e.preventDefault()
    st.ghost.style.left = `${e.clientX - st.ox}px`
    st.ghost.style.top = `${e.clientY - st.oy}px`
    st.col = columnAt(e.clientX)
    $$('.col').forEach((c) => c.classList.toggle('over', c === st.col))
  })

  window.addEventListener('pointerup', async () => {
    if (!st) return
    const s = st
    st = null
    s.ghost?.remove()
    s.card.classList.remove('drag')
    document.body.classList.remove('dragging')
    $$('.col').forEach((c) => c.classList.remove('over'))

    // Barely moved → the delegated click in ordersView() owns tapping now, for mouse and finger
    // alike. Opening it here as well would open the card twice on every mouse click.
    if (!s.moved) return
    dragEndedAt = Date.now()
    const stage = s.col?.dataset.stage
    if (!stage || s.col === s.from) return
    try {
      await api.put(`/api/orders/${s.id}/stage`, { stage })
      wireDnd.rerender()
    } catch (e) { toast(e.message, true); wireDnd.rerender() }
  })
}

/** Tap a card: stage, tracking number, and a way into the estimate or invoice. */
function openCard(c, rerender, stages) {
  if (!c) return
  const opts = (stages && stages.length ? stages : wireDnd.stages || [])
  modal({
    title: `${c.estimate_number}${c.invoice_number ? ` · ${c.invoice_number}` : ''}`,
    body: `<div class="dim" style="font-size:13px;margin-bottom:14px">${esc(c.contact_name || '')}${c.company ? ` · ${esc(c.company)}` : ''} — ${money(c.total)}${c.invoice_status === 'void' ? salesT("sales-extra.orders.invoice-voided-alt"," · invoice voided") : c.balance > 0 ? ` · ${salesH("sales-extra.orders.amount-still-due","{amount} still due",{amount:money(c.balance)})}` : c.invoice_id ? salesT("sales-extra.orders.paid-in-full"," · paid in full") : ''}</div>
      ${opts.length ? `<div class="field"><label for="ob-stage">${salesH("sales-extra.orders.stage","Stage")}</label>
        <select class="input" id="ob-stage" name="stage">
          ${opts.map((o) => `<option value="${esc(o.key)}"${c.stage === o.key ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}
        </select>
        <div class="dim" style="font-size:11.5px;margin-top:4px">${salesH("sales-extra.orders.moving-a-card-back-is-allowed-this-is-the-only-way-to-do-it-on-a-touch-screen-where-a-card-cannot-be","Moving a card back is allowed — this is the only way to do it on a touch screen, where a card cannot be dragged.")}</div></div>` : ''}
      <p class="dim">${salesH("sales-extra.orders.save-the-stage-separately-shipment-records-below-do-not-move-this-card","Save the stage separately. Shipment records below do not move this card.")}</p>
      <div id="ob-shipments"></div>`,
    footer: `<button class="btn ghost" data-close>${salesH("sales-extra.orders.close","Close")}</button>
      ${window.__me?.can_manage!==false?`<a class="btn ghost" href="#/work-order/estimate/${c.id}">${salesH('order-workspace.entry','Order workspace')}</a>`:''}
      <a class="btn ghost" href="#/estimates/${c.id}">${salesH("sales-extra.orders.open-estimate","Open estimate")}</a>
      ${c.invoice_id ? `<a class="btn ghost" href="#/invoices/${c.invoice_id}">${salesH("sales-extra.orders.open-invoice","Open invoice")}</a>` : ''}
      <button class="btn" id="ob-save">${salesH("sales-extra.orders.save-stage","Save stage")}</button>`,
    onMount: (bg) => {
      mountShipments($('#ob-shipments',bg),{
        key:`order:${c.id}`,endpoint:`/api/orders/${c.id}/shipments`,
        load:()=>api.get(`/api/orders/${c.id}/shipments`),
      })
      $('#ob-save', bg).onclick = async () => {
        const btn = $('#ob-save', bg); btn.disabled = true; btn.textContent = salesT("sales-extra.orders.saving","Saving…")
        try {
          const stage = $('#ob-stage',bg)?.value
          if (stage && stage !== c.stage) await api.put(`/api/orders/${c.id}/stage`, { stage })
          if (bg.isConnected) { closeModal(); rerender() }
        } catch (e) { if(bg.isConnected) {toast(e.message, true); btn.disabled = false; btn.textContent = salesT("sales-extra.orders.save-stage","Save stage")} }
      }
      // Modal links are plain hashes; close so the board isn't left underneath.
      bg.querySelectorAll('a[href^="#/"]').forEach((a) => a.addEventListener('click', () => closeModal()))
    },
  })
}
