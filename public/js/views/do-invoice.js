import { t as salesT, th as salesH } from '../i18n.js'
import { api, today, $, esc, money, fmtDate, setPage, toast, go, on, copyText } from '../core.js'

/**
 * Bill a customer — the guided way.
 *
 * An invoice here is always made from an approved estimate (Convert, on the estimate's own page),
 * which is right, but nothing told a shop that: "Invoices" had no New button and the way in was to
 * find the estimate, notice it said approved, and spot "Convert to invoice + job" among seven
 * buttons. This screen lists what is ready to bill, lets the shop record a yes it got by phone,
 * asks the one real question (when is it due?) and ends on Send.
 */

const TERMS = [['due_on_receipt', 'Due now'], ['net_15', 'In 15 days'], ['net_30', 'In 30 days'], ['net_45', 'In 45 days']]

let state = null

export async function doInvoiceView() {
  state = { step: 1, estimate: null, invoice: null }
  setPage(salesT("sales-extra.do-invoice.bill-a-customer","Bill a customer"), `<a class="btn primary" href="#/invoices/new">${salesH("invoices.direct.title","New invoice")}</a>`, `<a href="#/">${salesH("sales-extra.do-invoice.home","Home")}</a> /`)
  const [approved, sent] = await Promise.all([api.get('/api/estimates?status=approved'), api.get('/api/estimates?status=sent')])
  // The shop's own deposit setting, for the hint on the terms step. Never worth failing the screen.
  api.get('/api/settings').then((cfg) => { const n = Number((cfg?.settings || cfg)?.deposit_percent); if (n >= 1 && n <= 100) depositPct = Math.round(n) }).catch(() => {})
  state.approved = approved.filter((e) => !e.invoice_id)
  state.sent = sent
  draw()
}

const lite = () => window.__EDITION === 'lite'

function stepper() {
  const steps = [salesT("sales-extra.do-invoice.what-are-you-billing","What are you billing?"), salesT("sales-extra.do-invoice.when-is-it-due","When is it due?"), salesT("sales-extra.do-invoice.send-it","Send it")]
  return `<ol class="guide-steps" aria-label="${salesH("sales-extra.do-invoice.steps","Steps")}">${steps.map((s, i) => {
    const n = i + 1, cls = n < state.step ? 'done' : n === state.step ? 'on' : ''
    return `<li class="${cls}"${n === state.step ? ' aria-current="step"' : ''}><span class="gs-n">${n < state.step ? '✓' : n}</span>${s}</li>`
  }).join('')}</ol>`
}

function draw() {
  $('#view').innerHTML = `<div class="guide">${state.step===1?`<section class="card card-b" style="margin-bottom:16px"><h2>${salesH('invoices.direct.title','New invoice')}</h2><p>${salesH('invoices.direct.intro','Create an invoice directly, without a quote, or use an existing order.')}</p><a class="btn primary" href="#/invoices/new">${salesH('invoices.direct.title','New invoice')} →</a></section>`:''}${stepper()}<div id="g-body"></div></div>`
  if (state.step === 1) return drawPick()
  if (state.step === 2) return drawTerms()
  return drawSend()
}

const estRow = (e, verb) => `<button type="button" class="cp-row" role="listitem" data-est="${e.id}">
  <span class="cp-av" aria-hidden="true"><svg viewBox="0 0 16 16"><use href="#i-estimates"></use></svg></span>
  <span class="cp-txt"><span class="cp-n">${esc(e.contact_name || salesT("sales-extra.do-invoice.customer","Customer"))} · ${money(e.total)}</span>
    <span class="cp-d">${esc([e.estimate_number, e.items?.[0]?.description, e.company].filter(Boolean).join(' · '))}</span></span>
  <span class="cp-go" aria-hidden="true">${verb} →</span></button>`

function drawPick() {
  const { approved, sent } = state
  $('#g-body').innerHTML = `<div class="guide-split even">
    <section class="guide-card">
      <h2 class="guide-q">${salesH("sales-extra.do-invoice.ready-to-bill","Ready to bill")}</h2>
      <p class="guide-hint">${salesH("sales-extra.do-invoice.these-customers-approved-their-estimate","These customers approved their estimate.")}</p>
      ${approved.length ? `<div class="cp-list" role="list" id="inv-ready">${approved.map((e) => estRow(e, salesT("sales-extra.do-invoice.bill-this","Bill this"))).join('')}</div>`
        : `<p class="dim">${salesH("sales-extra.do-invoice.nothing-approved-and-waiting-to-be-billed-right-now","Nothing approved and waiting to be billed right now.")}</p>`}
    </section>
    <section class="guide-card">
      <h2 class="guide-q">${salesH("sales-extra.do-invoice.waiting-on-a-yes","Waiting on a yes")}</h2>
      <p class="guide-hint">${salesH("sales-extra.do-invoice.sent-but-not-approved-online-if-they-said-yes-by-phone-or-email-pick-it-and-we-ll-mark-it-approved","Sent but not approved online. If they said yes by phone or email, pick it and we’ll mark it approved.")}</p>
      ${sent.length ? `<div class="cp-list" role="list" id="inv-sent">${sent.map((e) => estRow(e, salesT("sales-extra.do-invoice.they-said-yes","They said yes"))).join('')}</div>`
        : `<p class="dim">${salesH("sales-extra.do-invoice.no-estimates-waiting-on-the-customer","No estimates waiting on the customer.")}</p>`}
      <p class="guide-hint" style="margin-top:var(--sp-6)">${salesH("sales-extra.do-invoice.billing-something-new","Billing something new?")} <a href="#/invoices/new">${salesH("invoices.direct.title","New invoice")} →</a></p>
    </section>
  </div>`
  on($('#inv-ready'), '[data-est]', (_e, t) => pick(+t.dataset.est, false))
  on($('#inv-sent'), '[data-est]', (_e, t) => pick(+t.dataset.est, true))
}

async function pick(id, needsApproval) {
  try {
    let e = await api.get(`/api/estimates/${id}`)
    if (needsApproval) {
      await api.post(`/api/estimates/${id}/approve`, { commercial_revision: e.commercial_revision })
      toast(salesT("sales-extra.do-invoice.number-marked-approved","{number} marked approved",{number:e.estimate_number}))
      e = await api.get(`/api/estimates/${id}`)
    }
    if (e.invoice) { toast(salesT("sales-extra.do-invoice.number-already-has-invoice-invoice","{number} already has invoice {invoice}",{number:e.estimate_number,invoice:e.invoice.invoice_number})); go(`/invoices/${e.invoice.id}`); return }
    state.estimate = e
    state.step = 2
    draw()
  } catch (err) { toast(err.message, true) }
}

let depositPct = 50
function drawTerms() {
  const e = state.estimate
  const term = e.customer_payment_term || 'net_15'
  $('#g-body').innerHTML = `<section class="guide-card" style="max-width:720px">
    <div class="guide-who">${salesH("sales-extra.do-invoice.billing","Billing")} <strong>${esc(e.contact_name || '')}</strong> · ${esc(e.estimate_number)} · <strong>${money(e.total)}</strong> <button type="button" class="linkbtn" id="inv-back">${salesH("sales-extra.do-invoice.change","Change")}</button></div>
    <h2 class="guide-q">${salesH("sales-extra.do-invoice.when-should-they-pay","When should they pay?")}</h2>
    <div class="choice-row" id="inv-terms" role="radiogroup" aria-label="${salesH("sales-extra.do-invoice.payment-terms","Payment terms")}">${TERMS.map(([v, l]) => `<button type="button" class="choice${v === term ? ' on' : ''}" role="radio" aria-checked="${v === term}" data-term="${v}">${esc(salesT("sales-extra.do-invoice.term-"+v,l))}</button>`).join('')}</div>
    ${lite() ? '' : `<h2 class="guide-q">${salesH("sales-extra.do-invoice.what-should-we-call-the-job","What should we call the job?")}</h2>
      <div class="field"><label for="inv-title" class="sr-only">${salesH("sales-extra.do-invoice.job-name","Job name")}</label><input class="input" id="inv-title" value="${esc(e.items?.[0]?.description || 'Custom order')}"></div>
      <p class="guide-hint">${salesH("sales-extra.do-invoice.the-job-goes-on-the-board-so-the-shop-can-start-printing","The job goes on the board so the shop can start printing.")}</p>
      <h2 class="guide-q">When do they need it? <span class="dim" style="font-weight:400;font-size:var(--fs-sm)">${salesH("sales-extra.do-invoice.optional","optional")}</span></h2>
      <div class="field narrow"><label for="inv-due" class="sr-only">${salesH("sales-extra.do-invoice.date-the-order-is-needed","Date the order is needed")}</label><input class="input" id="inv-due" type="date" min="${today()}"></div>
      <p class="guide-hint">${salesH("sales-extra.do-invoice.leave-it-blank-and-the-job-gets-your-normal-turnaround","Leave it blank and the job gets your normal turnaround.")}</p>`}
    <p class="guide-hint">${depositPct >= 100 ? salesT("sales-extra.do-invoice.if-you-take-cards-the-pay-page-lets-them-pay-the-whole-balance-online","If you take cards, the pay page lets them pay the whole balance online.") : `${salesH("sales-extra.do-invoice.if-you-take-cards-the-payment-page-lets-clients-pay-a-percent-deposit-or-the-full-amount-set-the-dep","If you take cards, the payment page lets clients pay a {percent}% deposit or the full amount. Set the deposit in Settings.",{percent:depositPct})}`}</p>
    <button type="button" class="btn primary big" id="inv-go">${lite() ? salesT("sales-extra.do-invoice.create-invoice","Create invoice →") : salesT("sales-extra.do-invoice.create-invoice-and-job","Create invoice and job →")}</button>
  </section>`
  let chosen = term
  $('#inv-back').onclick = () => { state.step = 1; draw() }
  on($('#inv-terms'), '[data-term]', (_ev, t) => {
    chosen = t.dataset.term
    for (const b of $('#inv-terms').querySelectorAll('[data-term]')) { const isOn = b === t; b.classList.toggle('on', isOn); b.setAttribute('aria-checked', String(isOn)) }
  })
  $('#inv-go').onclick = async () => {
    const btn = $('#inv-go'), label = btn.textContent
    btn.disabled = true; btn.textContent = salesT("sales-extra.do-invoice.creating","Creating…")
    try {
      const body = { payment_term: chosen, commercial_revision: e.commercial_revision }
      if (!lite()) body.title = $('#inv-title').value.trim() || 'Custom order'
      // The promised date belongs to the job; payment terms above date the invoice. Sent only when
      // the shop picked one, so a blank keeps the shop's own turnaround.
      const needBy = $('#inv-due')?.value
      if (needBy) body.production_due_date = needBy
      const r = await api.post(`/api/estimates/${e.id}/convert`, body)
      state.invoice = await api.get(`/api/invoices/${r.invoice_id}`)
      state.job = lite() ? null : { id: r.job_id, number: r.job_number, reused: r.job_reused }
      state.step = 3
      draw()
    } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = label }
  }
}

function drawSend() {
  const i = state.invoice, e = state.estimate
  const link = i.pay_link ? new URL(i.pay_link, location.origin).href : ''
  $('#g-body').innerHTML = `<section class="guide-card guide-done">
    <div class="done-badge" aria-hidden="true">✓</div>
    <h2 class="guide-q">${salesH("sales-extra.do-invoice.number-is-ready-amount","{number} is ready · {amount}",{number:i.invoice_number,amount:money(i.amount_due??i.total)})}</h2>
    <p class="guide-hint" id="inv-hint">${salesH("sales-extra.do-invoice.due-date","Due {date}.",{date:fmtDate(i.due_date)})}${state.job ? ` ${salesH("sales-extra.do-invoice.job-number-is-on-the-board","Job {number} is on the board.",{number:state.job.number})}` : ''}</p>
    <div class="guide-actions" id="inv-actions">
      <button type="button" class="btn primary big" id="inv-send">${salesH("sales-extra.do-invoice.email-it-to-name","Email it to {name} →",{name:String(e.contact_name||salesT("sales-extra.do-invoice.them","them")).split(" ")[0]})}</button>
      <a class="btn ghost big" href="#/invoices/${i.id}">${salesH("sales-extra.do-invoice.look-it-over-first","Look it over first")}</a>
    </div>
    ${link ? `<p class="guide-hint" style="margin-top:var(--sp-6)">${salesH("sales-extra.do-invoice.or-text-them-the-pay-link","Or text them the pay link:")}</p>
      <div class="copy-row"><input class="input" readonly value="${esc(link)}" aria-label="${salesH("sales-extra.do-invoice.pay-link","Pay link")}"><button type="button" class="btn secondary" id="inv-copy">${salesH("sales-extra.do-invoice.copy-link","Copy link")}</button></div>` : ''}
    <div id="inv-sent"></div>
  </section>`
  $('#inv-copy')?.addEventListener('click', () => copyText(link, salesT("sales-extra.do-invoice.pay-link-copied","Pay link copied")))
  $('#inv-send').onclick = async () => {
    const btn = $('#inv-send'), label = btn.textContent
    btn.disabled = true; btn.textContent = salesT("sales-extra.do-invoice.sending","Sending…")
    try {
      const r = await api.post(`/api/invoices/${i.id}/send`, { recipient_revision: i.recipient_revision })
      $('#inv-actions').innerHTML = `<a class="btn ghost" href="#/invoices/${i.id}">${salesH("sales-extra.do-invoice.open-number","Open {number}",{number:i.invoice_number})}</a>${state.job ? `<a class="btn ghost" href="#/jobs/${state.job.id}">${salesH("sales-extra.do-invoice.open-the-job","Open the job")}</a>` : ''}`
      $('#inv-sent').innerHTML = `<div class="sent-box"><p><strong>${r.email_live && r.emailed_to ? `${salesH("sales-extra.do-invoice.emailed-to-email","Emailed to {email}.",{email:r.emailed_to})}` : salesT("sales-extra.do-invoice.saved-to-sent-mail","Saved to Sent mail.")}</strong> ${r.email_live ? '' : `${esc(salesT("sales-extra.do-invoice.your-shop-email-is-not-connected-yet-so-nothing-went-out-copy-the-pay-link-above-or-connect-email","Your shop email is not connected yet, so nothing went out. Copy the pay link above, or connect email."))} <a href="#/setup">${salesH("sales-extra.do-invoice.connect-email","connect email")}</a>`}</p>
        <div class="guide-actions"><a class="btn primary" href="#/do/invoice">${salesH("sales-extra.do-invoice.bill-someone-else","Bill someone else")}</a><a class="btn ghost" href="#/">${salesH("sales-extra.do-invoice.back-to-home","Back to Home")}</a></div></div>`
    } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = label }
  }
}
