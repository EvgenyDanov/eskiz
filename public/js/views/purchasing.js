import { t as px, th as pxh } from '../i18n.js'
import { api, $, esc, fmtDate, daysOut, setPage } from '../core.js'

const views = [
  ['attention', 'Needs attention'], ['outstanding', 'Outstanding quantities'],
  ['confirmation', 'Placement unconfirmed'], ['short_closed', 'Short-closed'],
  ['received', 'Fully received'], ['all', 'All recorded POs']
]
const placement = {
  confirmed_manual: 'Manual confirmation recorded', confirmed_supplier: 'Supplier confirmation recorded',
  submitting: 'Submission in progress / unresolved', unknown: 'Placement outcome unknown',
  unverified_legacy: 'Placement unverified', manual_required: 'Manual placement needed'
}
const purchaseLabels = {"Needs attention":"prod-extra.purchasing.needs-attention","Outstanding quantities":"prod-extra.purchasing.outstanding-quantities","Placement unconfirmed":"prod-extra.purchasing.placement-unconfirmed","Short-closed":"prod-extra.purchasing.short-closed","Fully received":"prod-extra.purchasing.fully-received","All recorded POs":"prod-extra.purchasing.all-recorded-pos","Manual confirmation recorded":"prod-extra.purchasing.manual-confirmation-recorded","Supplier confirmation recorded":"prod-extra.purchasing.supplier-confirmation-recorded","Submission in progress / unresolved":"prod-extra.purchasing.submission-in-progress-unresolved","Placement outcome unknown":"prod-extra.purchasing.placement-outcome-unknown","Placement unverified":"prod-extra.purchasing.placement-unverified","Manual placement needed":"prod-extra.purchasing.manual-placement-needed"}
const purchaseLabel = v => Object.hasOwn(purchaseLabels,v) ? px(purchaseLabels[v],v) : v
let visit = 0

export async function purchasingView() {
  const request = ++visit, route = location.hash, identity = window.__me
  const query = route.split('?')[1] || ''
  setPage(px("prod-extra.purchasing.purchase-orders","Purchase orders"), ((window.__me?.can_manage!==false?`<a class="btn" href="#/procurement">${pxh("procurement.title","Demand-based purchasing")}</a>`:'') + "<a class=\"btn\" href=\"#/to-order\">" + pxh("prod-extra.purchasing.blanks-to-order","Blanks to order") + "</a><a class=\"btn ghost\" href=\"#/production\">" + pxh("prod-extra.purchasing.department-queue","Department queue") + "</a><button class=\"btn ghost\" id=\"purchasing-refresh\">" + pxh("prod-extra.purchasing.refresh","Refresh") + "</button>"))
  $('#view').innerHTML = ("<div id=\"purchasing-loading\" role=\"status\">" + pxh("prod-extra.purchasing.reading-recorded-purchase-orders","Reading recorded purchase orders…") + "</div>")
  const loading = $('#purchasing-loading')
  // Another asynchronous route can leave this loader connected while its own request runs.
  const current = () => request === visit && loading.isConnected && route === location.hash && identity === window.__me
  $('#purchasing-refresh').onclick = purchasingView
  try {
    const data = await api.get('/api/purchasing?' + query)
    if (!current()) return
    render(data)
  } catch (error) {
    if (!current()) return
    loading.innerHTML = `<p role="alert">${esc(error.message)}</p><button class="btn" id="purchasing-retry">${pxh("prod-extra.purchasing.try-again","Try again")}</button>`
    $('#purchasing-retry').onclick = purchasingView
  }
}

function render(d) {
  $('#view').innerHTML = `<div id="purchasing-page" class="stack production-page">
    <p class="dim">${pxh("prod-extra.purchasing.every-purchase-order-recorded-in-the-shop-including-ones-for-finishe","Every purchase order recorded in the shop, including ones for finished jobs. Jobs with no order yet are under")} <a href="#/to-order">${pxh("prod-extra.purchasing.blanks-to-order","Blanks to order")}</a>${pxh("prod-extra.purchasing.counts-are-what-you-have-recorded-as-ordered-and-received-check-with",". Counts are what you have recorded as ordered and received; check with your supplier for live delivery status.")}</p>
    <form id="purchasing-filter" class="prod-toolbar">
      <div class="field"><label for="purchasing-state">${pxh("prod-extra.purchasing.view","View")}</label><select class="input" id="purchasing-state" name="state">${views.map(([value, label]) => `<option value="${value}" ${d.state === value ? 'selected' : ''}>${esc(purchaseLabel(label))}</option>`).join('')}</select></div>
      <div class="field"><label for="purchasing-supplier">${pxh("prod-extra.purchasing.supplier","Supplier")}</label><select class="input" id="purchasing-supplier" name="supplier"><option value="">${pxh("prod-extra.purchasing.all-suppliers","All suppliers")}</option>${[...new Set([...d.suppliers, ...(d.supplier ? [d.supplier] : [])])].map(value => `<option value="${esc(value)}" ${d.supplier === value ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select></div>
      <div class="field"><label for="purchasing-search">${pxh("prod-extra.purchasing.po-or-job-search","PO or job search")}</label><input class="input" id="purchasing-search" name="q" maxlength="120" value="${esc(d.q)}" placeholder="${pxh("prod-extra.purchasing.po-job-title-or-supplier","PO, job, title or supplier")}"></div>
      <button class="btn">${pxh("prod-extra.purchasing.show-purchase-orders","Show purchase orders")}</button>
    </form>
    <section aria-label="${pxh("prod-extra.purchasing.matching-purchase-order-totals","Matching purchase order totals")}"><p class="dim">${pxh("prod-extra.purchasing.totals-for-this-search-and-supplier-across-all-views","Totals for this search and supplier, across all views")}</p><div class="kpis">
      ${[[pxh("prod-extra.purchasing.needs-attention","Needs attention"), d.summary.needs_attention], [pxh("prod-extra.purchasing.open-outstanding-units","Open outstanding units"), d.summary.outstanding_units], [pxh("prod-extra.purchasing.placement-unconfirmed","Placement unconfirmed"), d.summary.needs_confirmation], [pxh("prod-extra.purchasing.short-closed-pos","Short-closed POs"), d.summary.short_closed]].map(([label, value]) => `<div class="kpi"><div class="lbl">${label}</div><div class="val">${value}</div></div>`).join('')}
    </div></section>
    <p role="status" id="purchasing-result-count">${d.total===1?pxh("prod-extra.purchasing.found-orders-one","{count} purchase order in this view. Earliest job due date first; undated jobs last.",{count:d.total}):pxh("prod-extra.purchasing.found-orders-many","{count} purchase orders in this view. Earliest job due date first; undated jobs last.",{count:d.total})}</p>
    <div class="stack" id="purchasing-results">${d.rows.length ? d.rows.map(poCard).join('') : `<div class="card card-b"><h2>${pxh("prod-extra.purchasing.no-purchase-orders-in-this-view","No purchase orders in this view")}</h2><p>${pxh("prod-extra.purchasing.try-another-view-or-clear-the-filters-recorded-short-closes-and-canc","Try another view or clear the filters. Recorded short closes and cancelled orders appear under All recorded POs.")}</p><a class="btn ghost" href="#/purchasing?state=all">${pxh("prod-extra.purchasing.show-all-recorded-pos","Show all recorded POs")}</a></div>`}</div>
    ${pages(d)}
  </div>`
  $('#purchasing-filter').onsubmit = event => {
    event.preventDefault()
    const params = new URLSearchParams(new FormData(event.currentTarget))
    params.set('page_size', String(d.page_size))
    const next = '#/purchasing?' + params.toString()
    if (location.hash === next) purchasingView()
    else location.hash = next
  }
}

function poCard(po) {
  const closed = po.status === 'closed', cancelled = po.status === 'cancelled'
  const outstanding = !closed && !cancelled && po.outstanding > 0
  const late = outstanding && po.due_date && daysOut(po.due_date) < 0
  const receiving = cancelled ? px("prod-extra.purchasing.cancelled","Cancelled") : closed ? po.outstanding > 0 ? px("prod-extra.purchasing.closed-short","Closed short") : px("prod-extra.purchasing.closed","Closed") : po.ordered === 0 ? px("prod-extra.purchasing.no-ordered-quantities-recorded","No ordered quantities recorded") : po.outstanding > 0 ? po.received > 0 ? px("prod-extra.purchasing.partially-received","Partially received") : px("prod-extra.purchasing.awaiting-receipt","Awaiting receipt") : 'Fully received'
  return `<article class="card card-b purchasing-card" data-po="${po.id}">
    <div class="purchasing-heading"><div><h2>${esc(po.po_number || 'PO ' + po.id)}</h2><p>${esc(po.supplier || px("prod-extra.purchasing.supplier-not-recorded","Supplier not recorded"))}</p></div><div class="purchasing-tags"><span class="tag ${closed || cancelled ? 'gray' : outstanding ? 'amber' : po.ordered ? 'green' : 'amber'}">${esc(receiving)}</span>${po.rush ? ("<span class=\"tag red\">" + pxh("prod-extra.purchasing.rush-job","Rush job") + "</span>") : ''}</div></div>
    <p>${po.job_id ? `<span class="mono">${esc(po.job_number)}</span> · ${esc(po.title || px("prod-extra.purchasing.untitled-job","Untitled job"))}${po.job_status !== 'active' ? ` · <strong>Job ${esc(po.job_status || 'status unknown')}</strong>` : ''}` : ("<strong>" + pxh("prod-extra.purchasing.no-linked-job","No linked job") + "</strong> · This PO is retained for review.")}</p>
    <p class="${late ? 'purchasing-late' : 'dim'}">${po.due_date ? `Job due ${esc(fmtDate(po.due_date))}${late ? ' · overdue with outstanding quantities' : ''}` : pxh("prod-extra.purchasing.job-due-date-not-set","Job due date not set")}</p>
    <p><strong>${po.received} / ${po.ordered}</strong> received${po.outstanding ? ` · <strong>${po.outstanding} ${closed ? 'closed short' : cancelled ? 'not received (cancelled)' : 'outstanding'}</strong>` : ''}</p>
    <p class="${po.placement_confirmed ? 'dim' : 'purchasing-warning'}">${esc(purchaseLabel(placement[po.placement_state] || 'Placement unverified'))}${!po.placement_confirmed ? ' · receiving counts alone do not confirm an order was placed.' : ''}</p>
    ${closed && po.outstanding ? ("<p class=\"dim\">" + pxh("prod-extra.purchasing.the-shortage-was-closed-not-received-a-manager-can-review-or-reopen","The shortage was closed, not received. A manager can review or reopen it from the full job.") + "</p>") : ''}
    ${po.job_id ? `<div class="purchasing-actions"><a class="btn ghost" href="#/production/jobs/${po.job_id}?receiving=1" aria-label="${pxh("prod-extra.purchasing.open-receiving-for","Open receiving for {job}",{job:po.job_number})}">${pxh("prod-extra.purchasing.open-receiving","Open receiving")}</a><a class="btn ghost" href="#/jobs/${po.job_id}" aria-label="${pxh("prod-extra.purchasing.open-full-job","Open full job {job}",{job:po.job_number})}">${pxh("prod-extra.purchasing.full-job-purchasing","Full job & purchasing")}</a></div>` : ''}
  </article>`
}

function pages(d) {
  if (d.pages <= 1 && d.page === 1) return ''
  const link = (page, label) => {
    const query = new URLSearchParams({ state: d.state, supplier: d.supplier, q: d.q, page: String(page), page_size: String(d.page_size) })
    return `<a class="btn ghost" href="#/purchasing?${esc(query.toString())}">${label}</a>`
  }
  return `<nav class="prod-toolbar" aria-label="${pxh("prod-extra.purchasing.purchase-order-pages","Purchase order pages")}">${d.page > 1 ? link(Math.min(d.page - 1, d.pages), pxh("prod-extra.purchasing.previous","Previous")) : ''}<span>${pxh("prod-extra.purchasing.page","Page {page} of {total}",{page:d.page,total:d.pages})}</span>${d.page < d.pages ? link(d.page + 1, pxh("prod-extra.purchasing.next","Next")) : ''}</nav>`
}
