import {updRegisterTitle} from './upd-register.js'
import {coreOnlyUI} from '../shared/core-mode.js'
import {invoiceUnitLabel,financeWorkflowStyles} from './direct-invoice.js'
import { t as tr, th as htr, tp as ptr, tph as phtr } from '../i18n.js'
import {icon,  api, $, $$, esc, money, fmtDate, pill, setPage, empty, toast, go, on, onOnce, modal, closeModal, confirmModal, formData, daysOut, copyText, onceClick, moreMenu, shopSymbol, routeToken, routeIsCurrent } from '../core.js'
import { isCurrencyCode, moneyFormatter } from '../shared/format.js'
import { plainPrintSpec } from '../shared/plain-words.js'
import { lineQty, lineAmount, lineUpcharge, sizeTotal, sizeSummary } from '../shared/pricing.js'
import { recipientsPanel, bindRecipientEditor } from '../shared/billing-recipients.js'
import { mountCollections } from '../shared/payment-collections.js'
import { PAGE, listState, applyList, sortTh, toggleSort, listFoot, mobileSort } from '../shared/list-tools.js'
import { invoiceTermsChanges, invoiceTermsExpected } from '../shared/invoice-terms.js'

let filter = 'all'

export async function invoicesView() {
  financeWorkflowStyles()
  setPage(tr("invoices.title", "Invoices"), `${window.__me?.role==='owner'&&window.__me?.can_edit_profile===true?`<a class="btn ghost" href="#/invoices/upd-register">${esc(updRegisterTitle())}</a>`: ''}<a class="btn primary" href="#/invoices/new">${icon('file-plus')} ${htr("invoices.new", "New invoice").replace(/^[+＋]\s*/,'')}</a>`)
  const ls = listState()
  let rows = [], state = 'loading'
  const L = (key,en,params) => tr('invoices.list.ui.'+key,en,params)
  const labels = {count:(shown,matched,total)=>L('count','Showing {shown} of {matched} results ({total} in selected status)',{shown,matched,total}),more:n=>L('more','Show {count} more',{count:n})}
  // A voided invoice is a cancelled demand, not money owed — and the void dialog's own copy
  // promises "it stops counting toward money owed". Every balance query on the server was
  // taught that; this one client-side sum was missed, so the list header read $14,154.10 over
  // a dashboard reading $11,568.10 — the difference being exactly one voided invoice — and the
  // Void tab cheerfully totalled "$2,586 outstanding" above a list of nothing but voids.
  const owes = (r) => r.status !== 'paid' && r.status !== 'void'
  const balOf = (i) => (i.status === 'void' ? 0 : i.amount_due - i.amount_paid)
  const cols = { number: (i) => i.invoice_number, customer: (i) => i.contact_name || '', status: (i) => i.status, total: (i) => Number(i.amount_due) || 0,
    paid: (i) => Number(i.amount_paid) || 0, balance: balOf, due: (i) => i.due_date || '' }
  const text = (i) => `${i.invoice_number} ${i.contact_name || ''} ${i.company || ''} ${i.estimate_number || ''}`
  const sortOptions = [['number',tr('invoices.list.invoice','Invoice')],['customer',tr('invoices.list.customer','Customer')],['status',tr('invoices.list.status','Status')],['total',tr('invoices.list.total','Total')],['paid',tr('invoices.list.paid','Paid')],['balance',tr('invoices.list.balance','Balance')],['due',tr('invoices.list.due','Due')]]
  const paint = () => {
    const reset = $('#list-reset'); if(reset) reset.hidden=!ls.q
    if (state !== 'ready') return
    const sort = $('#list-sort'); if(sort) sort.value=ls.sort?ls.sort+':'+ls.dir:''
    const matches=applyList(rows,{...ls,sort:'',shown:Infinity},cols,text).rows
    const totalOpen = matches.filter(owes).reduce((s, r) => s + r.amount_due - r.amount_paid, 0)
    $('#sum').innerHTML = matches.length ? `<span class="dim">${phtr("invoices.list.count", matches.length, {one:"{count} invoice", other:"{count} invoices"})} · <strong style="color:var(--amber)">${money(totalOpen)}</strong> ${htr("invoices.list.outstanding", "outstanding")}</span>` : ''
    const r = applyList(rows, ls, cols, text)
    $('#list').setAttribute("aria-busy","false")
    $('#list').innerHTML = !rows.length
      ? (filter!=='all'?empty('invoices',L('status-empty','No records with this status'),L('status-help','Select another status or show all records.'),`<button type="button" class="btn ghost" data-reset-status>${esc(L('all','Show all'))}</button>`):empty('invoices', tr("invoices.empty.title", "No invoices"), tr("invoices.empty.help", "Create an invoice directly or from a quote."), `<a class="btn" href="#/invoices/new">${htr("invoices.direct.title", "New invoice")}</a>`))
      : !r.matched ? empty('invoices', tr("invoices.empty.match", "Nothing matches"), tr("invoices.empty.search", "No invoice matches \"{query}\". Try a customer name or an invoice number.", {query:ls.q}),`<button type="button" class="btn ghost" data-reset-search>${esc(L("clear","Clear search"))}</button>`)
      : `<table class="tbl stack doc-list">
      <thead><tr>${sortTh(tr("invoices.list.invoice", "Invoice"), 'number', ls)}${sortTh(tr("invoices.list.customer", "Customer"), 'customer', ls)}${sortTh(tr("invoices.list.status", "Status"), 'status', ls)}${sortTh(tr("invoices.list.total", "Total"), 'total', ls, 'num')}${sortTh(tr("invoices.list.paid", "Paid"), 'paid', ls, 'num')}${sortTh(tr("invoices.list.balance", "Balance"), 'balance', ls, 'num')}${sortTh(tr("invoices.list.due", "Due"), 'due', ls, 'num')}</tr></thead>
      <tbody>${r.rows.map((i) => {
        // Same rule per row: a cancelled invoice is not owing and cannot be late.
        const bal = balOf(i)
        const late = owes(i) && daysOut(i.due_date) < 0
        return `<tr class="click" data-id="${i.id}" data-owes="${bal > 0 ? 1 : 0}">
          <td class="mono" data-col="number" data-label="${htr("invoices.list.invoice", "Invoice")}" style="color:var(--txt)"><a class="doc-no-link" href="#/invoices/${i.id}">${esc(i.invoice_number)}</a></td>
          <td data-col="customer" data-label="${htr("invoices.list.customer", "Customer")}"><div style="font-weight:600">${esc(i.contact_name || '—')}</div><div class="dim" style="font-size:12px">${esc(i.company || '')}</div></td>
          <td data-col="status" data-label="${htr("invoices.list.status", "Status")}">${i.payment_review ? `<span class="pill amber">${htr("invoices.list.review", "Review payment")}</span>` : pill(late ? 'overdue' : i.status)}</td>
          <td class="num" data-col="total" data-label="${htr("invoices.list.total", "Total")}">${money(i.amount_due)}</td>
          <td class="num muted" data-col="paid" data-label="${htr("invoices.list.paid", "Paid")}">${money(i.amount_paid)}</td>
          <td class="num" data-col="balance" data-label="${htr("invoices.list.balance", "Balance")}"><strong style="${bal > 0 ? 'color:var(--amber)' : 'color:var(--txt-3)'}">${money(bal)}</strong></td>
          <td class="num" data-col="due" data-label="${htr("invoices.list.due", "Due")}" style="font-size:12px"><span class="${late ? '' : 'dim'}" style="${late ? 'color:var(--red);font-weight:600' : ''}">${fmtDate(i.due_date)}</span></td>
        </tr>`
      }).join('')}</tbody></table>${listFoot(r, labels)}`
  }
  const nav = routeToken(); let seq = 0 // newest tab click wins; a late answer never paints another screen
  const render = async () => {
    const mine=++seq; state='loading'
    $('#list').setAttribute('aria-busy','true')
    $('#list').innerHTML=`<div class="card-b dim" role="status">${esc(L('loading','Loading…'))}</div>`
    $('#sum').textContent=''
    try {
      const got=await api.get(`/api/invoices?status=${filter}`)
      if(mine!==seq||!routeIsCurrent(nav)) return
      rows=got; ls.shown=PAGE; state='ready';paint()
    } catch {
      if(mine!==seq||!routeIsCurrent(nav)) return
      state='error'; $('#list').setAttribute('aria-busy','false')
      $('#list').innerHTML=`<div class="card-b" role="alert"><p>${esc(L('load-error','Could not load records. Try again.'))}</p><button class="btn ghost" type="button" data-list-retry>${esc(L('retry','Retry'))}</button></div>`
    }
  }

  $('#view').innerHTML = `<section class="finance-list-tools card card-b" aria-label="${htr("invoices.filter.label", "Filter invoices by status")}"><div class="finance-list-status">
      <div class="tabs" id="tabs" role="group" aria-label="${htr("invoices.filter.label", "Filter invoices by status")}">${['all', 'unpaid', 'overdue', 'partial', 'paid', 'void'].map((s) => `<button type="button" data-s="${s}" class="${filter === s ? 'on' : ''}" aria-pressed="${filter === s}">${htr('invoices.filter.'+s,s[0].toUpperCase() + s.slice(1))}</button>`).join('')}</div></div><div class="finance-search-tools"><div class="finance-search-field"><label for="list-q">${htr("invoices.search.label", "Search invoices")}</label>
      <input class="input" id="list-q" type="search" placeholder="${htr("invoices.search.placeholder", "Search invoices or customers")}" aria-label="${htr("invoices.search.label", "Search invoices")}" autocomplete="off"></div><button type="button" id="list-reset" class="btn ghost" hidden>${esc(L("clear","Clear search"))}</button>${mobileSort(sortOptions,ls,L("sort","Sort by"),L("default-sort","Default order"))}
      <div id="sum" role="status"></div>
    </div></section><div class="card" id="list"></div>`
  // #list is created ONCE per visit and only its innerHTML is repainted, so this binding used to
  // sit inside render() and stacked one more listener on every tab switch: by the sixth tab a
  // single click on a row ran go() six times. onOnce is keyed on (root, event, selector).
  onOnce($('#list'), '[data-id]', (e, t) => {if(!e.target.closest('a,button')) go(`/invoices/${t.dataset.id}`)})
  onOnce($('#list'), '[data-sort]', (e, t) => { e.stopPropagation(); toggleSort(ls, t.dataset.sort, ['number', 'customer', 'status', 'due'].includes(t.dataset.sort) ? 'asc' : 'desc'); paint(); $$('#list [data-sort]').find(b=>b.dataset.sort===t.dataset.sort)?.focus() })
  onOnce($('#list'), '[data-more-rows]', () => { ls.shown += PAGE; paint() })
  $('#list-q').oninput = (e) => { ls.q = e.target.value; ls.shown = PAGE; paint() }
  const clearSearch=()=>{ $('#list-q').value='';ls.q='';ls.shown=PAGE;paint();$('#list-q').focus() }
  $('#list-reset').onclick=clearSearch
  on($('#list'),'[data-reset-search]',clearSearch)
  on($('#list'),'[data-reset-status]',()=>$('#tabs [data-s=all]').click())
  on($('#list'),'[data-list-retry]',render)
  $('#list-sort').onchange=e=>{const [key,dir]=e.target.value.split(':');ls.sort=key;ls.dir=dir||'desc';ls.shown=PAGE;paint()}

  on($('#tabs'), '[data-s]', (_e, t) => {
    filter = t.dataset.s
    $$('#tabs button').forEach((b) => { const on = b.dataset.s === filter; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)) })
    render()
  })
  await render()
}

export async function invoiceDetailView(id) {
  financeWorkflowStyles()
  // The shop's size-upcharge map, same as estimateDetailView. Garment lines price off a size grid,
  // so without it this screen showed $0.00 per line above a correct invoice total.
  const nav = routeToken()
  const [i, cfg] = await Promise.all([api.get(`/api/invoices/${id}`), api.get('/api/settings')])
  if (!routeIsCurrent(nav)) return
  const up = (() => { try { return JSON.parse(cfg.settings.size_upcharges) } catch { return {} } })()
  const direct=i.direct_commercial?JSON.parse(i.direct_commercial):null,included=direct?.tax_mode==='included'
  const bal = i.amount_due - i.amount_paid
  const pct = i.amount_due ? Math.min(100, (i.amount_paid / i.amount_due) * 100) : 0
  // Only break the total out when subtotal + tax genuinely reconciles to what the invoice asks for.
  // An imported invoice, or one raised with no estimate behind it, has no breakdown to show — and a
  // breakdown that does not add up is worse than none.
  const reconciles = i.subtotal != null
    && Math.abs(Math.round((Number(i.subtotal) + (Number(i.tax) || 0)) * 100) / 100 - (direct&&i.credit_base?i.credit_base.amount_due:(Number(i.amount_due) || 0))) <= 0.005

  // A voided invoice is a cancelled demand. `bal > 0` is true of one — the balance is still on the
  // row, it just is not owed — so this screen went on offering Request payment and Email invoice,
  // and the server built a live pay link and mailed the customer a demand for money the shop had
  // already withdrawn. The list's own balance expression got this right; the detail screen's did not.
  const manager=['owner','manager'].includes(cfg.role)
  const chaseable = bal > 0 && i.status !== 'void' && !i.payment_review
  // Document actions remain in the page header; payment recording is beside the outstanding balance.
  const moreItems = [
    i.status !== 'void' && manager ? `<button class="btn ghost" id="credit" style="justify-content:flex-start;text-align:left">${htr("invoices.credit.issue", "Issue credit")}</button>` : '',
    direct ? '' : `<a class="btn ghost" href="/api/invoices/${id}/pdf" target="_blank" style="justify-content:flex-start;text-align:left">${htr("invoices.pdf", "Download PDF")}</a>`,
    i.status === 'void' ? '' : `<button class="btn ghost" id="void" style="justify-content:flex-start;text-align:left;color:var(--red)">${htr("invoices.void.action", "Void invoice")}</button>`,
  ].join('')
  setPage(i.invoice_number, `
    ${chaseable && !coreOnlyUI() ? `<button class="btn" id="reqpay">${htr("invoices.pay.request", "Request payment")}</button>` : ''}
    ${i.status === 'void' || i.payment_review ? '' : `<button class="btn ghost" id="send">${htr("invoices.send.action", "Email invoice")}</button>`}
    ${manager&&Number.isSafeInteger(direct?.job_id)&&direct.job_id>0?`<a class="btn ghost" href="#/work-order/job/${direct.job_id}?tab=documents&focus=upd">${htr('invoices.upd-from-order','UPD from order')}</a>`:''}
    ${manager ? `<a class="btn ${direct?'primary':''}" href="#/invoices/${id}/print-forms">${htr("invoices.ru-print","Russian payment invoice / print")}</a>` : ''}
    ${moreMenu(moreItems)}`,
    `<a href="#/invoices">${htr("invoices.title", "Invoices")}</a> /`)

  $('#view').innerHTML = `${i.payment_review ? `<section class="setup-section" role="status"><h2>${htr("invoices.review.title", "Review this payment change")}</h2><p>${esc(i.payment_review)}</p><p>${htr("invoices.review.help", "Payment requests and invoice automations are paused. A refund returns money; an invoice credit reduces what the customer owes. Check both before resuming.")}</p>${manager ? `<button class="btn" id="review-payment">${htr("invoices.review.balance", "Review balance")}</button>` : `<p>${htr("invoices.review.manager", "An owner or manager must complete this review.")}</p>`} ${coreOnlyUI()?'':`<a class="btn ghost" href="#/payments">${htr("invoices.review.history", "Payment history & recheck")}</a>`}</section>` : ''}<div class="invoice-workspace finance-detail">
    <section class="card card-b finance-overview" aria-label="${htr('invoices.detail.summary','Invoice summary')}">
      <div class="finance-identity"><div><div class="finance-id-line"><h2>${esc(i.invoice_number)}</h2>${pill(i.status)}</div>
      <a class="finance-customer" href="#/contacts/${i.contact_id}">${esc(i.contact_name || '—')} ${icon('arrow-up-right')}</a>
      ${direct?.basis?`<p class="dim finance-basis">${htr("invoices.direct.reference","Reference / contract")}: ${esc(direct.basis)}</p>`:''}</div>
      <div class="finance-due"><span class="dim">${htr("invoices.list.due","Due")}</span><strong>${fmtDate(i.due_date)}</strong>
      ${bal > 0 && daysOut(i.due_date) < 0 && i.status!=='void' ? `<span class="pill red">${phtr("invoices.detail.late", Math.abs(daysOut(i.due_date)), {one:"{count} day late", other:"{count} days late"})}</span>` : ''}
      ${i.po_number?`<span class="dim">${htr("invoices.detail.po","PO {number}",{number:i.po_number})}</span>`:''}</div></div>
      <div class="finance-balance-grid">
        <div><span>${htr("invoices.detail.invoice-total","Invoice total")}</span><strong>${money(i.amount_due)}</strong></div>
        <div><span>${htr("invoices.list.paid","Paid")}</span><strong>${money(i.amount_paid)}</strong></div>
        <div><span>${htr("invoices.detail.balance-due","Balance due")}</span><strong class="finance-due-amount">${i.status==='void'?'—':money(bal)}</strong></div>
        ${chaseable ? `<button class="btn" id="pay">${htr("invoices.pay.record","Record payment")}</button>`:''}
      </div>
    </section>
    <div class="card finance-document">
      <div class="card-h"><h3>${htr("invoices.direct.positions","Invoice positions")}</h3></div>
      ${i.items.length ? `<table class="tbl stack doc-lines">
        <thead><tr><th>${htr("invoices.detail.description", "Description")}</th><th class="num">${htr("invoices.detail.qty", "Qty")}</th><th class="num">${included?htr("invoices.direct.gross-price","Unit price incl. tax"):htr("invoices.detail.rate", "Rate")}</th><th class="num">${included?htr("invoices.direct.gross-amount","Amount incl. tax"):htr("invoices.detail.amount", "Amount")}</th></tr></thead>
        <tbody>${i.items.map((it) => {
          const extra = lineUpcharge(it, up)
          return `<tr>
          <td><div style="font-weight:600">${esc(direct?it.description:plainPrintSpec(it.description))}</div><div class="dim" style="font-size:12px">${esc(it.detail || '')}</div>
            ${it.sizes && sizeTotal(it.sizes) > 0 ? `<div class="dim" style="font-size:12px">${esc(sizeSummary(it.sizes))}</div>` : ''}</td>
          <td class="num" data-label="${htr("invoices.detail.qty", "Qty")}">${lineQty(it) || ''}${it.unit?` ${esc(invoiceUnitLabel(it.unit))}`:''}</td><td class="num" data-label="${included?htr("invoices.direct.gross-price","Unit price incl. tax"):htr("invoices.detail.rate", "Rate")}">${money(it.unit_price)}${extra ? `<div class="dim" style="font-size:10.5px">+${money(extra)} ${htr("invoices.detail.sizes", "sizes")}</div>` : ''}</td>
          <td class="num" data-label="${included?htr("invoices.direct.gross-amount","Amount incl. tax"):htr("invoices.detail.amount", "Amount")}"><strong>${money(included?it.gross_amount:lineAmount(it, up))}</strong></td></tr>`
        }).join('')}</tbody></table>` : ''}
      <div class="card-b">
        <div class="totbox" style="margin-top:0">
          ${reconciles ? `<div><span>${included?htr("invoices.direct.net-subtotal","Total excluding tax"):htr("invoices.detail.subtotal", "Subtotal")}</span><span>${money(i.subtotal)}</span></div>
          <div><span>${included?htr("invoices.direct.included-tax","Tax included"):htr("invoices.detail.tax", "Tax")}${i.tax_rate ? ` (${i.tax_rate}%)` : ''}</span><span>${money(i.tax)}</span></div>` : ''}
          ${i.credit_base ? `<div><span>${htr("invoices.detail.original", "Original invoice")}</span><span>${money(i.credit_base.amount_due)}</span></div>${i.credits.filter(c=>!c.cancelled_at).map(c=>`<div><span>${htr("invoices.credit.line", "Credit: {reason}", {reason:c.reason})}${c.tax_cents ? " " + htr("invoices.credit.includes-tax", "(includes {amount} tax)", {amount:money(c.tax_cents/100)}) : ''}</span><span>-${money((c.subtotal_cents+c.tax_cents)/100)}</span></div>`).join('')}` : ''}
          <div class="g"><span>${htr("invoices.detail.invoice-total", "Invoice total")}</span><span>${money(i.amount_due)}</span></div>
        </div>
      </div>
    </div>

    <div class="stack finance-payment-side">
      <section class="card"><div class="card-h"><h3>${htr('invoices.detail.terms-title','Terms and delivery')}</h3></div><div class="card-b">
        <dl class="finance-terms-values">${[[tr("invoices.terms.billing","Billing address"),i.billing_address],[tr("invoices.detail.ship-to","Ship to"),i.shipping_address]].map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value||tr("invoices.detail.not-set","Not set"))}</dd></div>`).join('')}</dl>
        ${manager?`<button class="btn ghost sm" id="terms">${htr("invoices.terms.edit","Edit terms & addresses")}</button>`:''}
      </div></section>

      <div class="card" id="pay-list">
        <div class="card-h"><h3>${htr("invoices.detail.payments", "Payments")}</h3></div>
        <div class="card-b finance-payment-progress">
        <div class="row" style="justify-content:space-between;margin-bottom:8px">
          <span class="dim" style="font-size:11px;text-transform:uppercase;letter-spacing:.6px">${htr("invoices.detail.collected", "Collected")}</span>
          <strong>${Math.round(pct)}%</strong>
        </div>
        <div style="height:7px;background:var(--bg);border-radius:5px;overflow:hidden">
          <div style="height:100%;width:${pct}%;background:var(--accent);border-radius:5px;transition:.3s"></div>
        </div>
        </div>
        ${i.payments.length ? `<table class="tbl fit"><tbody>${i.payments.map((p) => `<tr>
          <td><strong>${money(p.amount)}</strong><div class="dim" style="font-size:11.5px">${htr("invoices.pay."+p.method,p.method)}${p.note ? ` · ${esc(p.note)}` : ''}</div></td>
          <td class="num dim" style="font-size:12px">${fmtDate(p.created_at)}</td>
          <td class="num" style="width:34px">${p.stripe_session ? `<span class="dim" title="${htr("invoices.pay.verified-title", "Verified processor entry; refund at your provider")}">${htr("invoices.pay.verified", "Verified")}</span>` : `<button class="del btn danger sm" data-del-payment="${p.id}" aria-label="${htr("invoices.pay.delete-label", "Delete the {amount} {method} payment", {amount:money(p.amount),method:p.method || ""})}">&times;</button>`}</td>
        </tr>`).join('')}</tbody></table>` : `<div class="card-b dim">${htr("invoices.pay.empty", "No payments recorded.")}</div>`}
      </div>

      ${chaseable && !coreOnlyUI() ? `<div class="card"><div class="card-b">
        <div class="row" style="justify-content:space-between;margin-bottom:6px"><span class="dim" style="font-size:11px;text-transform:uppercase;letter-spacing:.6px">${htr("invoices.pay.online", "Online payment")}</span>
          <span class="pill ${i.stripe_ready ? 'green' : 'gray'}" style="font-size:9.5px">${i.stripe_ready ? htr("invoices.pay.provider-on", "{provider} on", {provider:i.payment_provider_label}) : htr("invoices.pay.not-connected", "Not connected")}</span></div>
        <p class="dim" style="font-size:12px;line-height:1.55;margin-bottom:8px">${i.stripe_ready ? htr("invoices.pay.provider-info", "Customers pay a deposit or balance through {provider}. Verified payments are recorded here automatically.", {provider:i.payment_provider_label}) : htr("invoices.pay.connect-help", "Connect Stripe or Authorize.net in Setup & connections, or record payments taken elsewhere.")}</p>
        <div class="row" style="gap:8px">
          <button class="btn ghost sm" id="copylink">${htr("invoices.pay.copy", "Copy pay link")}</button>
          <a class="btn ghost sm" href="${esc(i.pay_link)}" target="_blank">${htr("invoices.pay.preview", "Preview ↗")}</a>
        </div></div></div>` : ''}

      ${i.direct_order_id?`<div class="card card-b"><a class="row" href="#/work-order/job/${i.direct_order_id}">${htr("invoices.direct.order","Existing order")} · ${esc(direct.job_number)} →</a></div>`:''}
      ${i.estimate_id ? `<div class="card"><div class="card-b">
        <a class="row" href="#/estimates/${i.estimate_id}" style="justify-content:space-between">
          <span class="muted" style="font-size:13px">${htr("invoices.detail.from-estimate", "From estimate")}</span><span class="mono" style="color:var(--accent)">${esc(i.estimate_number || '')} →</span>
        </a></div></div>` : ''}
    </div>
  </div>`

  // Credits change the amount owed; they never initiate a refund or move production.
  onceClick($('#credit'),tr("invoices.opening", "Opening…"),async()=>{
    let reference, remaining
    try { ({reference,remaining}=await api.get(`/api/invoices/${id}/credit-reference`)) }
    catch(e) {toast(e.message,true);return}
    modal({title:tr("invoices.credit.title", "Issue invoice credit"),body:`<p>${htr("invoices.credit.help", "This reduces the invoice. It does not return money to the customer. Refund cards in your payment provider first when needed.")}</p><div class="field"><label for="credit-sub">${htr("invoices.credit.before-tax", "Credit before tax")}</label><input class="input" type="number" min="0" step="0.01" name="subtotal" id="credit-sub" value="${Math.max(0,Math.min(bal,Number(remaining?.subtotal ?? bal) || 0)).toFixed(2)}"></div><div class="field"><label for="credit-tax">${htr("invoices.credit.tax", "Tax to credit")}</label><input class="input" type="number" min="0" step="0.01" name="tax" id="credit-tax" value="0"></div><div class="field"><label for="credit-reason">${htr("invoices.credit.reason", "Reason shown on invoice")}</label><input class="input" name="reason" id="credit-reason" maxlength="500" placeholder="${htr("invoices.credit.reason-place", "e.g. Canceled 12 shirts")}"></div><p class="dim">${htr("invoices.credit.tax-help", "Enter the actual tax adjustment; tax is not guessed. Review the balance afterward. Credit documents in QuickBooks require manual reconciliation.")}</p>`,footer:`<button class="btn ghost" data-close>${htr("invoices.cancel", "Cancel")}</button><button class="btn" id="credit-save">${htr("invoices.credit.issue", "Issue credit")}</button>`,onMount:bg=>onceClick($('#credit-save',bg),tr("invoices.saving", "Saving…"),async()=>{try{await api.post(`/api/invoices/${id}/credits`,{reference,...formData(bg)});closeModal();toast(tr("invoices.credit.recorded", "Credit recorded; review the balance"));await invoiceDetailView(id)}catch(e){toast(e.message,true)}})})
  })
  $('#review-payment')?.addEventListener('click',()=>modal({title:tr("invoices.review.remaining-title", "Review the remaining balance"),body:`<p>${htr("invoices.review.total", "Invoice total:")} <strong>${money(i.amount_due)}</strong><br>${htr("invoices.review.net", "Net received after refunds:")} <strong>${money(i.amount_paid)}</strong><br>${htr("invoices.review.remaining", "Remaining balance:")} <strong>${money(bal)}</strong></p><p>${htr("invoices.review.instructions", "If work was canceled, issue a credit before completing this review. If no money remains and the whole invoice was canceled, void the invoice. Continuing allows new payment requests for a positive balance. Old draft messages remain blocked.")}</p><div class="field"><label for="review-note">${htr("invoices.review.verify", "What did you verify?")}</label><textarea class="input" id="review-note" name="note" maxlength="1000" rows="3"></textarea></div>`,footer:`<button class="btn ghost" data-close>${htr("invoices.back", "Back")}</button><button class="btn" id="review-save">${htr("invoices.review.confirm", "Confirm reviewed balance")}</button>`,onMount:bg=>onceClick($('#review-save',bg),tr("invoices.saving", "Saving…"),async()=>{try{await api.post(`/api/invoices/${id}/payment-review`,formData(bg));closeModal();toast(tr("invoices.review.saved", "Review saved"));await invoiceDetailView(id)}catch(e){toast(e.message,true)}})}))
  if(i.credits?.length) {
    const section=document.createElement('section');section.className='setup-section'
    section.innerHTML=`<h2>${htr("invoices.credit.history", "Credit history")}</h2>${i.credits.map(c=>`<div class="payment-attempt"><div><strong>${money((c.subtotal_cents+c.tax_cents)/100)}${c.cancelled_at ? " · " + htr("invoices.credit.canceled", "Canceled") : ''}</strong><p>${esc(c.reason)}${c.tax_cents ? " · " + htr("invoices.credit.tax-line", "Tax {amount}", {amount:money(c.tax_cents/100)}) : ''}<br>${fmtDate(c.created_at)}${c.cancel_reason ? " · " + htr("invoices.credit.cancelled-reason", "Canceled: {reason}", {reason:c.cancel_reason}) : ''}</p></div>${manager && !c.cancelled_at && i.status!=='void' ? `<button class="btn ghost" data-cancel-credit="${esc(c.reference)}">${htr("invoices.credit.cancel", "Cancel credit")}</button>` : ''}</div>`).join('')}`
    $('#view').append(section)
    $$('[data-cancel-credit]',section).forEach(b=>b.onclick=()=>modal({title:tr("invoices.credit.cancel-title", "Cancel this credit"),body:`<p>${htr("invoices.credit.cancel-help", "The invoice amount will increase again. No money moves; collections pause for review.")}</p><div class="field"><label for="cancel-reason">${htr("invoices.credit.cancel-reason", "Reason")}</label><input class="input" id="cancel-reason" name="reason" maxlength="500"></div>`,footer:`<button class="btn ghost" data-close>${htr("invoices.back", "Back")}</button><button class="btn" id="cancel-save">${htr("invoices.credit.cancel", "Cancel credit")}</button>`,onMount:bg=>onceClick($('#cancel-save',bg),tr("invoices.saving", "Saving…"),async()=>{try{await api.post(`/api/invoices/${id}/credits/${b.dataset.cancelCredit}/cancel`,formData(bg));closeModal();await invoiceDetailView(id)}catch(e){toast(e.message,true)}})}))
  }

  $('#view').insertAdjacentHTML('beforeend',recipientsPanel(i,'invoice',manager))
  bindRecipientEditor(i,'invoice',()=>invoiceDetailView(id))
  if (manager && !coreOnlyUI()) {
    const collectionHost = document.createElement('div')
    $('#view').append(collectionHost)
    mountCollections(collectionHost,{invoiceId:Number(id),hideEmpty:true,onChange:()=>{
      if(collectionHost.isConnected && location.hash===`#/invoices/${id}` && !document.querySelector('.modal-bg')) invoiceDetailView(id)
    }})
  }
  // Only authenticated manager sessions can declare currency for the exact new direct invoice.
  const explicitDenomination = window.__me?.can_edit_profile===true&&manager&&direct&&isCurrencyCode(direct.currency)&&
    new Intl.NumberFormat('en',{style:'currency',currency:direct.currency}).resolvedOptions().maximumFractionDigits===2
  const currencyChanged = explicitDenomination&&direct.currency!==cfg.settings.currency
  const invoiceFormat = explicitDenomination?moneyFormatter({currency:direct.currency,locale:cfg.settings.locale}):null
  const openPay = () => modal({
    title: tr("invoices.pay.record", "Record payment"),
    body: `<div class="field"><label for="pay-amount">${htr("invoices.pay.amount", "Amount ({symbol})", {symbol:invoiceFormat?.symbol||shopSymbol()})}</label><input class="input" id="pay-amount" name="amount" type="number" inputmode="decimal" step="0.01" value="${bal.toFixed(2)}"></div>
      <div class="field"><label for="pay-method">${htr("invoices.pay.method", "Method")}</label><select class="input" id="pay-method" name="method">
        ${[['card', tr("invoices.pay.card", "Card")], ['check', tr("invoices.pay.check", "Check")], ['cash', tr("invoices.pay.cash", "Cash")], ['ach', tr("invoices.pay.ach", "Bank transfer (ACH)")], ['other', tr("invoices.pay.other", "Other")]].map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></div>
      <div class="field"><label for="pay-note">${htr("invoices.pay.note", "Note")}</label><input class="input" id="pay-note" name="note" placeholder="${htr("invoices.pay.note-place", "Check #1042, deposit, etc.")}"></div>
      <p class="muted" style="font-size:12.5px">${htr("invoices.pay.balance-help", "Balance due is {balance}. A smaller amount is fine; the invoice then shows as partly paid.", {balance:money(bal)})}</p>
      ${currencyChanged?`<p class="dim" role="alert">${htr("invoices.pay.currency-changed","Invoice currency {invoiceCurrency} does not match the current organization currency {shopCurrency}. Review the currency settings before recording a payment.",{invoiceCurrency:direct.currency,shopCurrency:cfg.settings.currency})}</p>`:explicitDenomination?`<div class="field"><p class="dim" id="pay-currency-preview" aria-live="polite"></p><label><input id="pay-currency-confirm" type="checkbox" aria-describedby="pay-currency-preview"> ${htr("invoices.pay.currency-confirm","I checked the receipt or source record and confirm the payment amount and currency.")}</label><p class="dim">${htr("invoices.pay.currency-manual","This records my declaration, not a confirmation from the bank.")}</p></div>`:''}
      <p id="pay-dup" role="alert" hidden style="font-size:12px;color:var(--amber);margin-top:8px"></p>`,
    footer: `<button class="btn ghost" data-close>${htr("invoices.cancel", "Cancel")}</button><button class="btn" id="go" ${explicitDenomination?'disabled':''}>${htr("invoices.pay.record", "Record payment")}</button>`,
    onMount: (bg) => {
      // In-flight guard, the same one the Terms dialog below has always had. Without it the button
      // stayed live and the dialog stayed open for the whole round trip, so on shop wifi a second
      // impatient click posted the payment again. A full-balance double-click is caught by the
      // server (the second one is over the remaining balance) — a PARTIAL payment is not: $500
      // twice on a $1,000 invoice records $1,000, flips the invoice to paid, and the shop believes
      // it collected money it never got.
      // …and the server refuses a same-amount/method/note repeat inside two minutes, because the
      // guard above is per-TAB: two people at two desks with the same cheque, or a re-click after
      // a response that never arrived, walk straight past it. That refusal is a question, so the
      // dialog has to be able to answer it — otherwise a shop taking two genuine $50 cash payments
      // in a row hits a wall it cannot get through from any screen.
      let confirmDuplicate = false, recording=false
      const btn=$('#go',bg),check=$('#pay-currency-confirm',bg),amountInput=$('#pay-amount',bg)
      const validAmount=()=>{const v=Number(amountInput.value),minor=Math.round(v*100);return amountInput.value!==''&&Number.isSafeInteger(minor)&&minor>0&&Math.abs(v*100-minor)<0.000001&&minor<=Math.round(bal*100)}
      const updateConfirmation=()=>{
        if(!check)return
        const preview=$('#pay-currency-preview',bg)
        preview.textContent=validAmount()?tr("invoices.pay.currency-summary","Invoice {invoice} · Payment {amount} · Currency {currency}",{invoice:i.invoice_number,amount:invoiceFormat.money(Number(amountInput.value)),currency:direct.currency}):tr("invoices.pay.currency-exact","Enter a positive amount at the invoice's precision, not exceeding the outstanding balance.")
        check.disabled=!validAmount()
        btn.disabled=recording||!validAmount()||!check.checked
      }
      const clearDuplicate=()=>{
        confirmDuplicate=false
        $('#pay-dup',bg).hidden=true
        btn.textContent=tr("invoices.pay.record","Record payment")
      }
      for(const field of [amountInput,$('#pay-method',bg),$('#pay-note',bg)])field.addEventListener('input',()=>{
        clearDuplicate()
        if(check){check.checked=false;updateConfirmation()}
      })
      check?.addEventListener('change',()=>{clearDuplicate();updateConfirmation()})
      updateConfirmation()
      btn.onclick = async () => {
        if(recording||currencyChanged||(check&&(!check.checked||!validAmount())))return
        recording=true;btn.disabled = true; btn.textContent = tr("invoices.pay.recording", "Recording…")
        const payload={...formData(bg), ...(confirmDuplicate?{confirm:true}:{}),
          ...(check?{currency_confirmation:{confirmed:true,invoice_id:i.id,invoice_number:i.invoice_number,currency:direct.currency,amount_minor:Math.round(Number(amountInput.value)*100)}}:{})}
        const fields=[amountInput,$('#pay-method',bg),$('#pay-note',bg),check].filter(Boolean)
        fields.forEach(f=>f.disabled=true)
        try {
          await api.post(`/api/invoices/${id}/payments`,payload)
          closeModal()
          toast(tr("invoices.pay.recorded", "Payment recorded"))
          invoiceDetailView(id)
        } catch (e) {
          recording=false;fields.forEach(f=>f.disabled=false);btn.disabled=false;updateConfirmation()
          if (e.data?.code === 'duplicate_payment' && !confirmDuplicate) {
            confirmDuplicate = true
            const amount = Number.isFinite(e.data.recorded_amount) ? money(e.data.recorded_amount) : money(Number($('#pay-amount', bg).value))
            $('#pay-dup', bg).textContent = tr("invoices.pay.duplicate-warning", "An identical payment ({amount}) was already recorded on invoice {invoice} recently. Record it again only if this really is a separate payment.", {amount,invoice:i.invoice_number})
            $('#pay-dup', bg).hidden = false
            btn.textContent = tr("invoices.pay.anyway", "Record it anyway")
            return
          }
          toast(e.data?.code==='manual_payment_currency_invalid'?tr("invoices.pay.currency-invalid","Review the exact invoice, amount and currency. Refresh the invoice before trying again."):e.data?.code==='manual_payment_currency_forbidden'?tr("invoices.pay.currency-forbidden","A signed-in manager must confirm the currency."):e.message, true)
          btn.textContent = tr("invoices.pay.record", "Record payment")
          updateConfirmation()
        }
      }
    },
  })

  $('#pay')?.addEventListener('click', openPay)

  // Amend terms and postal addresses. The amount is owned by the estimate's
  // line items, so it stays read-only here rather than letting the two documents disagree.
  $('#terms')?.addEventListener('click', () => modal({
    title: tr("invoices.terms.title", "Terms for {number}", {number:i.invoice_number}),
    body: `<div class="field"><label>${htr("invoices.terms.payment-due", "Payment due")}</label><input class="input" name="due_date" type="date" value="${esc(i.due_date || '')}"></div>
      <div class="field" style="margin-top:10px"><label>${htr("invoices.terms.po", "Customer PO number (optional)")}</label>
        <input class="input" name="po_number" value="${esc(i.po_number || '')}" placeholder="${htr("invoices.terms.po-placeholder", "e.g. 4501-22")}"></div>
      <div class="grid2">
        <div class="field"><label for="invoice-billing-address">${htr("invoices.terms.billing", "Billing address")}</label><textarea class="input" id="invoice-billing-address" name="billing_address" rows="4" maxlength="600">${esc(i.billing_address || '')}</textarea></div>
        <div class="field"><label for="invoice-shipping-address">${htr("invoices.terms.shipping", "Shipping address")}</label><textarea class="input" id="invoice-shipping-address" name="shipping_address" rows="4" maxlength="600">${esc(i.shipping_address || '')}</textarea></div>
      </div>
      <div class="dim" style="font-size:12px">${htr("invoices.terms.address-help", "Up to 8 lines each. These addresses belong to this invoice. Update the job separately if its shipping destination changes.")}</div>
      <div class="dim" style="font-size:11.5px;margin-top:8px;line-height:1.6">${htr("invoices.terms.po-help", "The PO shows on the invoice your customer sees. Changing the due date also re-checks whether this invoice counts as overdue.")}</div>
      <div id="terms-conflict" role="alert" hidden></div>`,
    footer: `<button class="btn ghost" data-close>${htr("invoices.cancel", "Cancel")}</button><button class="btn" id="tgo">${htr("invoices.terms.save", "Save terms")}</button>`,
    onMount: (bg) => {
      const opening = { ...i }
      let saving = false
      const save = async () => {
        if (saving) return
        const changes = invoiceTermsChanges(opening, formData(bg))
        if (!Object.keys(changes).length) { closeModal(); toast(tr('invoices.terms.no-changes','No changes to save')); invoiceDetailView(i.id); return }
        if (Object.hasOwn(changes, 'due_date') && !changes.due_date) { toast(tr('invoices.terms.due-required','Payment due date is required'), true); return }
        saving = true
        const btn = $('#tgo', bg); btn.disabled = true; btn.textContent = tr('invoices.saving','Saving…')
        try {
          await api.put(`/api/invoices/${i.id}`, { ...changes, expected: invoiceTermsExpected(opening, changes) })
          closeModal(); toast(tr('invoices.terms.updated','Terms updated')); invoiceDetailView(i.id)
        } catch (ex) {
          if (ex.data?.code === 'invoice_terms_conflict' && Array.isArray(ex.data.conflicts)) {
            const labels = { due_date: tr('invoices.terms.field.due','Payment due'), po_number: tr('invoices.terms.field.po','Customer PO number'), billing_address: tr('invoices.terms.field.billing','Billing address'), shipping_address: tr('invoices.terms.field.shipping','Shipping address') }
            const conflicts = ex.data.conflicts.filter(c => Object.hasOwn(labels, c.field))
            const notice = $('#terms-conflict', bg)
            notice.hidden = false
            notice.innerHTML = `<p>${htr('invoices.terms.conflict','Another teammate changed {fields} while this form was open.',{fields:conflicts.map(c => labels[c.field]).join(', ')})}</p>
              ${conflicts.map(c => `<p><strong>${htr('invoices.terms.current','{field} now:',{field:labels[c.field]})}</strong> <span style="white-space:pre-wrap">${esc(c.current || tr('invoices.terms.blank','(blank)'))}</span></p>`).join('')}
              <div class="row" style="gap:8px"><button class="btn ghost sm" type="button" id="terms-use-latest">${htr('invoices.terms.use-latest','Use latest values')}</button>
              <button class="btn sm" type="button" id="terms-keep-mine">${htr('invoices.terms.keep-mine','Save my values')}</button></div>`
            $('#terms-use-latest', bg).onclick = () => {
              for (const c of conflicts) { opening[c.field] = c.current; $(`[name="${c.field}"]`, bg).value = c.current }
              notice.hidden = true
              toast(tr('invoices.terms.latest-loaded','Latest values loaded; your other edits are still here'))
            }
            $('#terms-keep-mine', bg).onclick = () => {
              for (const c of conflicts) opening[c.field] = c.current
              notice.hidden = true
              save()
            }
          } else toast(ex.message, true)
        } finally { saving = false; btn.disabled = false; btn.textContent = tr('invoices.terms.save','Save terms') }
      }
      $('#tgo', bg).onclick = save
    },
  }))
  // Optional now: the button is not rendered on a voided invoice. And it reports what the server
  // says happened rather than announcing a delivery it has not been told about.
  onceClick($('#send'), tr("invoices.sending", "Sending…"), async () => {
    try {
      const out = await api.post(`/api/invoices/${id}/send`,{recipient_revision:i.recipient_revision})
      // email_live is false with no SMTP connected: the message sits in the Outbox and nothing left
      // the building, so say so and point at the link instead of claiming a delivery.
      toast(out?.email_live && out?.emailed_to ? tr("invoices.send.sent", "Invoice emailed to {email}. Check the Outbox", {email:out.emailed_to}) : tr("invoices.send.outbox", "Saved to the Outbox. No email connected yet, copy the pay link to send it"))
    } catch (e) { toast(e.message, true) }
  })
  // The way back from an invoice raised against the wrong customer or for the wrong amount. Until
  // this existed the only fix was sqlite3 on the server, so the mistake counted toward money owed
  // and chased the wrong customer for as long as the shop kept using the software.
  if ($('#void')) $('#void').onclick = () => confirmModal(
    tr("invoices.void.title", "Void this invoice?"),
    tr("invoices.void.help", "It stops counting toward money owed and stops chasing the customer. The record stays for your books, and the estimate behind it is freed so you can invoice it again correctly."),
    async () => {
      try { await api.post(`/api/invoices/${id}/void`, {}) } catch (e) { return toast(e.message, true) }
      toast(tr("invoices.void.done", "Invoice voided"))
      invoiceDetailView(id)
    })
  // onceClick: a double-click on slow wifi sent the customer the payment email twice.
  const requestPayment = async () => {
    try {
      const r = await api.post(`/api/invoices/${id}/request-payment`,{recipient_revision:i.recipient_revision})
      const email = r.emailed_to || tr("invoices.pay.customer","the customer")
      toast(!r.delivered ? tr("invoices.pay.draft","Payment email drafted to Outbox (Manual mode)")
        : r.email_live ? (r.stripe_ready ? tr("invoices.pay.sent","Payment link emailed to {email}",{email}) : tr("invoices.pay.invoice-sent","Invoice link emailed to {email}",{email}))
        : tr("invoices.pay.marked","Marked sent. No email connected yet, copy the pay link to send it"))
    } catch (e) { toast(e.message, true) }
  }
  // With no way to take a card, this button used to email the customer "pay online here", hand them
  // a page with no way to pay, and only then tell the shop. Ask first, with the ways forward.
  if (i.stripe_ready) onceClick($('#reqpay'), tr('invoices.sending','Sending…'), requestPayment)
  else if ($('#reqpay')) $('#reqpay').onclick = () => modal({
    title: tr("invoices.pay.not-setup","Card payments are not set up yet"),
    body: `<p style="margin-top:0">${htr("invoices.pay.setup-hint","Connect Stripe or Authorize.net and customers can pay a deposit or the balance from their link. The money goes to your own account.")}</p>
      <p class="dim">${htr("invoices.pay.invoice-hint","You can still send the invoice link now. They see what they owe and how to reach you, and you record the payment when it comes in.")}</p>`,
    footer: `<button class="btn ghost" id="rp-send">${htr("invoices.pay.send-invoice","Send the invoice link")}</button>${manager ? `<a class="btn" href="#/payments">${htr("invoices.pay.setup-button","Set up card payments")}</a>` : ''}`,
    onMount: (bg) => onceClick($('#rp-send', bg), tr('invoices.sending','Sending…'), async () => { await requestPayment(); closeModal() }),
  })
  $('#copylink')?.addEventListener('click', async () => {
    const url = location.origin + i.pay_link
    await copyText(url, tr("invoices.pay.copied", "Pay link copied"))
  })
  // Scoped to the payments card, not #view: #view survives navigation, so a delegation left here
  // caught [data-del] clicks from other screens and read their index as a payment id.
  on($('#pay-list'), '[data-del-payment]', (_e, t) => confirmModal(tr("invoices.pay.remove-title", "Remove payment?"), tr("invoices.pay.remove-help", "The invoice balance will be recalculated."), async () => {
    await api.del(`/api/payments/${t.dataset.delPayment}`)
    toast(tr("invoices.pay.removed", "Payment removed"))
    invoiceDetailView(id)
  }, tr("invoices.remove", "Remove")))
}
