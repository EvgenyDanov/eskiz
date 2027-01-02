import { t as salesT, th as salesH, tph } from '../i18n.js'
import { api, $, esc, money, money0, fmtDate, setPage, toast, on, confirmModal, routeToken, routeIsCurrent, icon,shopLocale,shopNumber } from '../core.js'

import {moneyFormatter,isCurrencyCode} from '../shared/format.js'

const H = (key, fallback, params) => salesH('sales-extra.followups.'+key,fallback,params)
const T = (key, fallback, params) => salesT('sales-extra.followups.'+key,fallback,params)
const age = n => n == null ? '—' : tph('sales-extra.followups.days',n,{one:'{count} day',other:'{count} days'})
const note = text => `<div class="fu-empty"><span class="fu-empty-icon">${icon('check')}</span><span>${text}</span></div>`
const sectionHead = (title, href, label, count) => `<div class="card-h fu-head"><h3>${title}</h3><span class="pill">${esc(count)}</span><div class="spacer"></div>${href ? `<a class="btn ghost sm" href="#${href}">${label}</a>`: ''}</div>`

/**
 * Follow-up work: collect overdue balances and unblock real customer orders first.
 * The underlying financial/approval/recipient evidence is still the exact API data;
 * quotes are available as a secondary document workflow, not a primary empty dashboard.
 */
export async function followupsView() {
  const token=routeToken()
  setPage(T('follow-ups','Follow-ups'))
  const d = await api.get('/api/followups')
  if(!routeIsCurrent(token))return
  const quotesOpen=$('#fu-quotes')?.open===true
  const proofHref=window.__EDITION==='lite'?'':'/art'
  const hasSpecReminders=Array.isArray(d.spec_waiting)&&Array.isArray(d.spec_review)
  const approvals=new Map()
  if(hasSpecReminders){
    for(const proof of d.proofs)approvals.set(proof.job_id,{proof})
    for(const spec of [...d.spec_waiting,...d.spec_review]){
      const prev=approvals.get(spec.job_id)||{}
      approvals.set(spec.job_id,{...prev,spec})
    }
  }
  const approvalRows=[...approvals.values()].sort((a,b)=>{
    const x=a.spec||a.proof,y=b.spec||b.proof
    return String(x?.due_date||'9999-12-31').localeCompare(String(y?.due_date||'9999-12-31'))||Number(x?.job_id)-Number(y?.job_id)
  })
  const waitingCount=approvalRows.filter(({spec,proof})=>!!proof||spec&&!spec.reason).length
  const reviewCount=d.spec_review?.length||0
  const approvalsCountSuffix=d.more_spec_candidates?'+':''
  const approvalMarkup=({spec,proof})=>{
    const j=spec||proof,href=spec?`#/work-order/job/${j.job_id}?tab=revisions`:`#/jobs/${j.job_id}`
    const reason=spec?.reason==='changed'?H('spec-changed','Order changed after submission. Review the specification.'):spec?.reason?H('spec-unverified','The current specification needs review.'):H('spec-pending','Awaiting approval')
    const waiting=spec&&!spec.reason?spec.age:proof?.age
    return `<li class="fu-item fu-approval" data-fu-job="${esc(j.job_id)}"><div class="fu-record">
      <a class="fu-record-link" href="${href}">${esc(j.job_title||j.job_number||'—')}</a>
      <span class="dim">${esc(j.contact_name||'—')}</span>
      ${spec?`<span class="fu-approval-detail" data-fu-spec="${spec.reason?'review':'waiting'}"><strong>${H('spec-version','Specification v{version}',{version:spec.revision_number})}</strong> · ${reason}</span>`:''}
      ${proof?`<${spec?'a':'span'} class="fu-approval-detail" ${spec?`href="#/jobs/${esc(j.job_id)}"`:''} data-fu-proof><strong>${H('proof-version','Artwork v{version}',{version:proof.version})}</strong> · ${H('proof-pending','Awaiting approval')}</${spec?'a':'span'}>`:''}
      </div><div class="fu-value">${waiting!=null?`<strong class="${waiting>=2?'fu-late':''}">${H('waiting-age','Waiting: {age}',{age:age(waiting)})}</strong>`:''}
      <span class="dim">${salesH('display-labels.followups.due-date','Due {date}',{date:fmtDate(j.due_date)})}</span></div></li>`
  }
  const dueDisplay=i=>isCurrencyCode(i.currency)?moneyFormatter({currency:i.currency,locale:shopLocale()}).money(i.balance):shopNumber(i.balance)

  // #view survives every render, so delegations live on #fu-body, rebuilt each pass.
  $('#view').innerHTML = `
    <div id="fu-body" class="fu-workspace">
      <div class="kpis fu-kpis">
        <a class="kpi ${d.overdue.length?'bad':''}" href="#/invoices"><div class="lbl">${H('overdue-money','Overdue balance')}</div><div class="val">${money0(d.totals.overdue)}</div>
          <div class="sub">${salesH('display-labels.followups.overdue-count','Overdue invoices: {count}',{count:d.overdue.length})}</div></a>
        ${hasSpecReminders?`<a class="kpi ${approvalRows.length?'warn':''}" href="#/board"><div class="lbl">${H('orders-awaiting-approval','Orders awaiting customer approval')}</div><div class="val">${waitingCount}${approvalsCountSuffix}</div>
          <div class="sub">${H('spec-and-proofs','Specifications: {specs} · artwork: {proofs}',{specs:d.spec_waiting.length,proofs:d.proofs.length})}${reviewCount?' · '+H('spec-review-count','Review required: {count}',{count:reviewCount}):''}</div></a>`:`<${proofHref?'a':'div'} class="kpi ${d.proofs.length?'warn':''}" ${proofHref?'href="#/art"':''}><div class="lbl">${H('proofs-with-customers','Proofs with customers')}</div><div class="val">${d.proofs.length}</div>
          <div class="sub">${H('proofs-sub','Awaiting customer approval')}</div></${proofHref?'a':'div'}>`}
        <a class="kpi" href="#/contacts"><div class="lbl">${H('repeat-customers','Repeat customers')}</div><div class="val">${d.reorder.length}</div>
          <div class="sub">${H('repeat-customers-sub','Suggested contacts (up to 8)')}</div></a>
      </div>
      <div class="fu-primary">
        <section class="card fu-panel fu-invoices" aria-label="${H('overdue-invoices','Overdue invoices')}">
          ${sectionHead(H('overdue-invoices','Overdue invoices'),'/invoices',H('view-invoices','View all invoices'),d.overdue.length)}
          ${d.overdue.length ? `<ul class="fu-list fu-overdue-list">
            ${d.overdue.map(i=>`<li class="fu-item fu-document">
              <div class="fu-record">
                <a class="fu-record-link" href="#/invoices/${i.id}">${esc(i.invoice_number)}</a>
                <span>${esc(i.contact_name || '—')}</span>
                <span class="dim">${salesH('display-labels.followups.due-date','Due {date}',{date:fmtDate(i.due_date)})}</span>
              </div>
              <div class="fu-value"><strong class="fu-late">${money(i.balance)}</strong>
                <span class="dim">${H('late-age','Overdue: {age}',{age:age(i.age)})}</span></div>
              <button type="button" class="btn ghost sm" data-nudge-inv="${i.id}" data-recipient-revision="${i.recipient_revision || 0}" data-who="${esc(i.recipient?.email || T('no-saved-email','no saved email'))}">${H('remind','Remind')}</button>
            </li>`).join('')}
          </ul>` : note(H('nothing-overdue','Nothing overdue'))}
          ${Array.isArray(d.due_soon)&&(d.due_soon.length||d.more_due_soon)?`<section class="fu-upcoming" aria-label="${H('due-soon','Payments due today and in the next 7 days')}">
            ${sectionHead(H('due-soon','Payments due today and in the next 7 days'),'/invoices',H('view-invoices','View all invoices'),d.due_soon.length+(d.more_due_soon?'+':''))}
            ${d.due_soon.length?`<ul class="fu-list">${d.due_soon.map(i=>`<li class="fu-item fu-document" data-fu-due-invoice="${esc(i.id)}"><div class="fu-record">
              <a class="fu-record-link" href="#/invoices/${esc(i.id)}">${esc(i.invoice_number)}</a><span>${esc(i.contact_name||'—')}</span>
              <span class="dim">${i.due_today?H('due-today','Due today'):salesH('display-labels.followups.due-date','Due {date}',{date:fmtDate(i.due_date)})}</span></div>
              <div class="fu-value"><strong>${esc(dueDisplay(i))}</strong><span class="dim">${isCurrencyCode(i.currency)?H('recorded-balance','Recorded balance'):H('currency-not-saved','Original currency not saved')}</span>${i.review_required?`<span class="fu-payment-review">${H('payment-review','Payment review required')}</span>`:''}</div></li>`).join('')}</ul>`:note(H('no-due-soon','No payments due in this period.'))}
            ${d.more_due_soon?`<p class="dim fu-subtitle">${H('more-due-soon','More invoices are available in the invoice register.')}</p>`:''}
            </section>`:''}
        </section>

        ${hasSpecReminders?`<section class="card fu-panel fu-proofs" aria-label="${H('customer-approval','Customer approval')}">
          ${sectionHead(H('customer-approval','Customer approval'),'/board',H('view-orders','All orders'),approvalRows.length+approvalsCountSuffix)}
          ${approvalRows.length?`<ul class="fu-list">${approvalRows.map(approvalMarkup).join('')}</ul>`:note(H('no-approvals','No orders waiting for approval or review.'))}
          ${d.spec_waiting.length||reviewCount?`<p class="dim fu-subtitle">${H('spec-metadata','Saved order data and attachment metadata are compared. Review file contents in the specification.')}</p>`:''}
          ${d.more_spec_candidates?`<p class="dim fu-subtitle">${H('more-spec','Additional specification versions need review in the order list.')}</p>`:''}
        </section>`:`<section class="card fu-panel fu-proofs" aria-label="${H('proofs-sitting-with-customers','Proofs waiting for approval')}">
          ${sectionHead(H('proofs-sitting-with-customers','Proofs waiting for approval'),proofHref,H('view-proofs','All proofs'),d.proofs.length)}
          ${d.proofs.length ? `<ul class="fu-list">${d.proofs.map(a=>`<li><a class="fu-item fu-link" href="#/jobs/${a.job_id}">
            <span class="fu-record"><strong>${esc(a.job_title || a.job_number || '—')}</strong>
              <span class="dim">${esc(a.contact_name || '—')} · ${H('version','Version {version}',{version:a.version})}</span></span>
            <span class="fu-value"><strong class="${a.age>=2?'fu-late':''}">${H('waiting-age','Waiting: {age}',{age:age(a.age)})}</strong>
              <span class="dim">${salesH('display-labels.followups.due-date','Due {date}',{date:fmtDate(a.due_date)})}</span></span>
          </a></li>`).join('')}</ul>` : note(H('no-proofs-pending','No proofs pending.'))}
        </section>`}

      </div>
      <section class="card fu-panel fu-customers" aria-label="${H('worth-a-call','Contact customers')}">
        ${sectionHead(H('worth-a-call','Contact customers'),'/contacts',H('view-customers','All customers'),d.reorder.length)}
        ${d.reorder.length ? `<div class="fu-subtitle dim">${H('repeat-explanation','Customers with earlier orders who have not placed another recently.')}</div>
          <ul class="fu-list">${d.reorder.map(c=>`<li><a class="fu-item fu-link" href="#/contacts/${c.id}">
            <span class="fu-record"><strong>${esc(c.name)}</strong>
              <span class="dim">${c.company ? esc(c.company)+' · ' : ''}${tph('sales-extra.followups.orders-count',c.jobs,{one:'{count} order',other:'{count} orders'})}</span></span>
            <span class="fu-value"><span class="dim">${H('paid-lifetime','Payments received')}</span><strong>${money0(c.lifetime)}</strong>
              <span class="dim">${H('quiet-age','Since last order: {age}',{age:age(c.age)})}</span></span>
          </a></li>`).join('')}</ul>` : note(H('no-lapsed-customers','No lapsed customers.'))}
      </section>

      <details class="card fu-quotes" id="fu-quotes"${quotesOpen?' open':''}>
        <summary><span class="fu-quotes-summary"><strong>${H('quotes-that-went-quiet','Quotes waiting for a response')}</strong>
          <span class="dim">${d.stale.length ? H('quote-summary','Awaiting response: {count} · {amount} before tax',{count:d.stale.length,amount:money0(d.totals.stale)}) : H('no-pending-replies','None waiting')}</span></span>
          ${icon('chevron-down','ico fu-chevron')}</summary>
        <div class="fu-quote-body">
          <div class="fu-quote-tools"><span class="dim">${d.stale.length?H('biggest-first','Biggest first'):''}</span><a class="btn ghost sm" href="#/estimates">${H('go-to-estimates','View quotes')}</a></div>
          ${d.stale.length ? `<ul class="fu-list">${d.stale.map(e=>`<li class="fu-item fu-document">
            <div class="fu-record"><a class="fu-record-link" href="#/estimates/${e.id}">${esc(e.estimate_number)}</a><span>${esc(e.contact_name || '—')}</span><span class="dim">${esc(e.company || e.email || '')}</span></div>
            <div class="fu-value"><strong>${money(e.total)}</strong><span class="dim">${H('sent-age','Since sending: {age}',{age:age(e.age)})}</span></div>
            <button type="button" class="btn ghost sm" data-nudge-est="${e.id}" data-recipient-revision="${e.recipient_revision || 0}" data-who="${esc(e.recipient?.email || T('no-saved-email','no saved email'))}">${H('nudge','Nudge')}</button>
          </li>`).join('')}</ul>`:note(H('no-quotes-hanging','No quotes hanging'))}
        </div>
      </details>
    </div>`

  // Reminder delivery still needs the existing confirmation and exact recipient revision.
  const nudge = (path, title) => async (e, t) => {
    e.stopPropagation()
    const who = t.dataset.who || T('this-customer','this customer')
    confirmModal(title, T('confirm-recipient','Confirm a reminder to {who}. In automatic mode an email is sent immediately and cannot be undone. In manual mode a draft is saved.',{who}), async () => {
      if(t.disabled)return
      t.disabled = true
      try {
        const r = await api.post(path(t),{recipient_revision:Number(t.dataset.recipientRevision)})
        toast(r.delivered === false ? T('drafted-to-the-outbox-manual-mode','Drafted to the Outbox (manual mode)') : T('reminder-sent-to-who','Reminder sent to {who}',{who:r.emailed_to||who}))
        if(routeIsCurrent(token))await followupsView()
      } catch (err) { toast(err.message, true); if(t.isConnected)t.disabled = false }
    }, T('send-it','Send it'))
  }
  on($('#fu-body'), '[data-nudge-est]', nudge(t=>`/api/estimates/${t.dataset.nudgeEst}/nudge`,T('send-this-follow-up','Send this follow-up?')))
  on($('#fu-body'), '[data-nudge-inv]', nudge(t=>`/api/invoices/${t.dataset.nudgeInv}/nudge`,T('send-this-payment-reminder','Send this payment reminder?')))
}
