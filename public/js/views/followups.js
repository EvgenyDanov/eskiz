import { t as salesT, th as salesH } from '../i18n.js'
import { api, $, esc, money, money0, fmtDate, setPage, empty, toast, go, on, confirmModal } from '../core.js'

/**
 * The money list.
 *
 * This is the answer to "why is the CRM built in?" A shop's biggest leak isn't the press,
 * it's quotes that went quiet and invoices nobody chased. Ranked by dollars, because the
 * $6k quote deserves the call before the $800 one.
 */
export async function followupsView() {
  setPage(salesT("sales-extra.followups.follow-ups","Follow-ups"))
  const d = await api.get('/api/followups')

  const age = (n, unit = 'd') => (n == null ? '—' : `${n}${unit}`)

  // #view survives every render, so delegations live on #fu-body, rebuilt each pass so listeners die with it
  $('#view').innerHTML = `
    <div id="fu-body">
    <div class="kpis">
      <div class="kpi info"><div class="lbl">${salesH("sales-extra.followups.quotes-waiting","Quotes waiting")}</div><div class="val">${money0(d.totals.stale)}</div>
        <div class="sub">${salesH("display-labels.followups.sent-count","Sent, not yet approved: {count}",{count:d.stale.length})}</div></div>
      <div class="kpi bad"><div class="lbl">${salesH("sales-extra.followups.overdue-money","Overdue money")}</div><div class="val">${money0(d.totals.overdue)}</div>
        <div class="sub">${salesH("display-labels.followups.overdue-count","Overdue invoices: {count}",{count:d.overdue.length})}</div></div>
      <div class="kpi warn"><div class="lbl">${salesH("sales-extra.followups.proofs-with-customers","Proofs with customers")}</div><div class="val">${d.proofs.length}</div>
        <div class="sub">${salesH("sales-extra.followups.blocking-production-right-now","Blocking production right now")}</div></div>
      <div class="kpi"><div class="lbl">${salesH("sales-extra.followups.gone-quiet","Gone quiet")}</div><div class="val">${d.reorder.length}</div>
        <div class="sub">${salesH("sales-extra.followups.past-customers-worth-a-call","Past customers worth a call")}</div></div>
    </div>

    <div class="cols">
      <div class="stack">
        <div class="card">
          <div class="card-h"><h3>${salesH("sales-extra.followups.quotes-that-went-quiet","Quotes that went quiet")}</h3><div class="spacer"></div>
            <span class="dim" style="font-size:12px">${salesH("sales-extra.followups.biggest-first","biggest first")}</span></div>
          ${d.stale.length ? `<table class="tbl">
            <thead><tr><th>${salesH("sales-extra.followups.estimate","Estimate")}</th><th>${salesH("sales-extra.followups.customer","Customer")}</th><th class="num">${salesH("sales-extra.followups.value","Value")}</th><th class="num">${salesH("sales-extra.followups.sent","Sent")}</th><th></th></tr></thead>
            <tbody>${d.stale.map((e) => `<tr>
              <td class="click" data-go="/estimates/${e.id}"><span class="mono" style="color:var(--txt)">${esc(e.estimate_number)}</span></td>
              <td><div style="font-weight:600">${esc(e.contact_name || '—')}</div>
                <div class="dim" style="font-size:11.5px">${esc(e.company || e.email || '')}</div></td>
              <td class="num"><strong>${money(e.total)}</strong></td>
              <td class="num"><span style="color:${e.age >= 5 ? 'var(--amber)' : 'var(--txt-2)'}">${age(e.age)}</span></td>
              <td class="num"><button class="btn ghost sm" data-nudge-est="${e.id}" data-recipient-revision="${e.recipient_revision || 0}" data-who="${esc(e.recipient?.email || salesT("sales-extra.followups.no-saved-email","no saved email"))}">${salesH("sales-extra.followups.nudge","Nudge")}</button></td>
            </tr>`).join('')}</tbody></table>`
            : empty('check', salesT("sales-extra.followups.no-quotes-hanging","No quotes hanging"), salesT("sales-extra.followups.every-estimate-you-sent-has-been-answered","Every estimate you sent has been answered."), `<a class="btn" href="#/estimates">${salesH("sales-extra.followups.go-to-estimates","Go to estimates")}</a>`)}
        </div>

        <div class="card">
          <div class="card-h"><h3>${salesH("sales-extra.followups.overdue-invoices","Overdue invoices")}</h3></div>
          ${d.overdue.length ? `<table class="tbl">
            <thead><tr><th>${salesH("sales-extra.followups.invoice","Invoice")}</th><th>${salesH("sales-extra.followups.customer","Customer")}</th><th class="num">${salesH("sales-extra.followups.balance","Balance")}</th><th class="num">${salesH("sales-extra.followups.late","Late")}</th><th></th></tr></thead>
            <tbody>${d.overdue.map((i) => `<tr>
              <td class="click" data-go="/invoices/${i.id}"><span class="mono" style="color:var(--txt)">${esc(i.invoice_number)}</span></td>
              <td><div style="font-weight:600">${esc(i.contact_name || '—')}</div>
                <div class="dim" style="font-size:11.5px">${salesH("display-labels.followups.due-date","Due {date}",{date:fmtDate(i.due_date)})}</div></td>
              <td class="num"><strong style="color:var(--amber)">${money(i.balance)}</strong></td>
              <td class="num"><span style="color:var(--red);font-weight:600">${age(i.age)}</span></td>
              <td class="num"><button class="btn ghost sm" data-nudge-inv="${i.id}" data-recipient-revision="${i.recipient_revision || 0}" data-who="${esc(i.recipient?.email || salesT("sales-extra.followups.no-saved-email","no saved email"))}">${salesH("sales-extra.followups.remind","Remind")}</button></td>
            </tr>`).join('')}</tbody></table>`
            : empty('invoices', salesT("sales-extra.followups.nothing-overdue","Nothing overdue"), salesT("sales-extra.followups.everyone-has-paid-on-time","Everyone has paid on time."), `<a class="btn" href="#/invoices">${salesH("sales-extra.followups.view-invoices","View invoices")}</a>`)}
        </div>
      </div>

      <div class="stack">
        <div class="card">
          <div class="card-h"><h3>${salesH("sales-extra.followups.proofs-sitting-with-customers","Proofs sitting with customers")}</h3></div>
          ${d.proofs.length ? `<table class="tbl"><tbody>${d.proofs.map((a) => `<tr class="click" data-go="/jobs/${a.job_id}">
            <td><div style="font-weight:600;font-size:12.5px">${esc(a.job_title || '')}</div>
              <div class="dim" style="font-size:11.5px">${esc(a.contact_name || '')} · v${a.version}</div></td>
            <td class="num"><span style="color:${a.age >= 2 ? 'var(--red)' : 'var(--txt-2)'};font-size:12px">${salesH("sales-extra.followups.waiting-age","Waiting: {age}",{age:age(a.age)})}</span>
              <div class="dim" style="font-size:11px">${salesH("display-labels.followups.due-date","Due {date}",{date:fmtDate(a.due_date)})}</div></td>
          </tr>`).join('')}</tbody></table>`
            : `<div class="card-b dim">${salesH("sales-extra.followups.no-proofs-pending","No proofs pending.")}</div>`}
        </div>

        <div class="card">
          <div class="card-h"><h3>${salesH("sales-extra.followups.worth-a-call","Worth a call")}</h3></div>
          ${d.reorder.length ? `<table class="tbl"><tbody>${d.reorder.map((c) => `<tr class="click" data-go="/contacts/${c.id}">
            <td><div style="font-weight:600;font-size:12.5px">${esc(c.name)}</div>
              <div class="dim" style="font-size:11.5px">${esc(c.company || '')} · ${c.jobs} order${c.jobs === 1 ? '' : 's'}</div></td>
            <td class="num"><strong>${money0(c.lifetime)}</strong><div class="dim" style="font-size:11px">${age(c.age)} quiet</div></td>
          </tr>`).join('')}</tbody></table>`
            : `<div class="card-b dim">${salesH("sales-extra.followups.no-lapsed-customers","No lapsed customers.")}</div>`}
          <div class="card-b" style="border-top:1px solid var(--line)">
            <span class="dim" style="font-size:11.5px">${salesH("sales-extra.followups.repeat-work-is-the-cheapest-revenue-in-the-building-these-customers-bought-before-and-have-gone-quie","Repeat work is the cheapest revenue in the building. These customers bought before and have gone quiet.")}</span>
          </div>
        </div>
      </div>
    </div>
    </div>`

  on($('#fu-body'), '[data-go]', (_e, t) => go(t.dataset.go))
  /**
   * Both of these mail a live customer, from a 24px button inside a row that is itself a click
   * target, with no confirm and no undo. And neither awaited the post, so a rejected send — no
   * SMTP, no address, a 429 — became an unhandled rejection while the toast said it had gone.
   * The server now reports `delivered`, so the toast can say which of the two things happened
   * instead of assuming.
   */
  const nudge = (path, title, verb) => async (e, t) => {
    e.stopPropagation()
    const who = t.dataset.who || salesT("sales-extra.followups.this-customer","this customer")
    confirmModal(title, `An email goes to ${who} now. There is no way to unsend it.`, async () => {
      t.disabled = true
      try {
        const r = await api.post(path(t),{recipient_revision:Number(t.dataset.recipientRevision)})
        toast(r.delivered === false ? salesT("sales-extra.followups.drafted-to-the-outbox-manual-mode","Drafted to the Outbox (manual mode)") : salesT("sales-extra.followups.reminder-sent-to-who","Reminder sent to {who}",{who:r.emailed_to||who}))
        followupsView()
      } catch (err) { toast(err.message, true); t.disabled = false }
    }, salesT("sales-extra.followups.send-it","Send it"))
  }
  on($('#fu-body'), '[data-nudge-est]', nudge((t) => `/api/estimates/${t.dataset.nudgeEst}/nudge`, salesT("sales-extra.followups.send-this-follow-up","Send this follow-up?"), 'follow-ups'))
  on($('#fu-body'), '[data-nudge-inv]', nudge((t) => `/api/invoices/${t.dataset.nudgeInv}/nudge`, salesT("sales-extra.followups.send-this-payment-reminder","Send this payment reminder?"), 'reminders'))
}
