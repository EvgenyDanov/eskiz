import { t as i18nText, th as i18nHtml } from '../i18n.js'
import { api, $, esc, setPage, fmtDate, empty, routeToken, routeIsCurrent, shopNumber } from '../core.js'

/** Run Next: the press list. Ready jobs in order, and one plain reason beside every job that is not. */
const time = (m) => (m >= 60 ? `${Math.floor(m / 60)}${i18nText("release210.run-next.hours","h")}${m % 60 ? ` ${m % 60}${i18nText("release210.run-next.minutes","m")}` : ''}` : `${m}${i18nText("release210.run-next.minutes","m")}`)
const due = (r) => {
  if (r.days_left == null) return ['', i18nText("release210.run-next.none-date","No date")]
  if (r.days_left < 0) return ['late', i18nText("release210.run-next.late","{days}d late",{days:-r.days_left})]
  return [r.days_left <= 2 ? 'soon' : '', r.days_left === 0 ? i18nText("release210.run-next.today","Due today") : r.days_left === 1 ? i18nText("release210.run-next.tomorrow","Due tomorrow") : i18nText("release210.run-next.due-date","Due {date}",{date:fmtDate(r.due_date)})]
}
const meta = (r) => [r.customer, i18nText("release210.run-next.pieces","{count} pcs",{count:r.pieces}), r.garment, r.decoration ? i18nText("board."+({"Screen Print":"press","DTF Transfer":"dtf","DTF":"dtf","Embroidery":"embroidery","UV DTF":"uvdtf","Vinyl":"vinyl","Patch":"patch","Laser":"laser","Promo":"promo"}[r.decoration]||"unknown"),r.decoration):"", r.minutes ? i18nText("release210.run-next.press-time","about {time} on press",{time:time(r.minutes)}) : ''].filter(Boolean).map(esc).join(' · ')
const gateMessages = Object.freeze({"Finished, but the invoice is still open": ["display-labels.next.finished-open","Finished, but the invoice is still open"],
"Open the invoice": ["display-labels.next.open-invoice","Open the invoice"],
"Ready to go out. Record the shipment or the pickup": ["display-labels.next.shipping","Ready to go out. Record the shipment or the pickup"],
"Record it": ["display-labels.next.record","Record it"],
"Count and check it, then move it to Shipping": ["display-labels.next.qc","Count and check it, then move it to Shipping"],
"On the press. Move it to QC when it is printed": ["display-labels.next.press","On the press. Move it to QC when it is printed"],
"Cleared to print. Move it to Production when it goes on the press": ["display-labels.next.cleared","Cleared to print. Move it to Production when it goes on the press"],
"Art approved": ["release210.run-next.gate0","Art approved"],
"Approved, but no proof is on file": ["release210.run-next.gate1","Approved, but no proof is on file"],
"No art yet": ["release210.run-next.gate2","No art yet"],
"Add the art": ["release210.run-next.gate3","Add the art"],
"Waiting for the customer to approve": ["release210.run-next.gate4","Waiting for the customer to approve"],
"Nudge them": ["release210.run-next.gate5","Nudge them"],
"Customer asked for changes": ["release210.run-next.gate6","Customer asked for changes"],
"Fix the art": ["release210.run-next.gate7","Fix the art"],
"Proof not sent": ["release210.run-next.gate8","Proof not sent"],
"Send the proof": ["release210.run-next.gate9","Send the proof"],
"Print files not signed off": ["release210.run-next.gate10","Print files not signed off"],
"Check and release them": ["release210.run-next.gate11","Check and release them"],
"No sizes or quantity": ["release210.run-next.gate12","No sizes or quantity"],
"Add the sizes": ["release210.run-next.gate13","Add the sizes"],
"Check the count": ["release210.run-next.gate14","Check the count"],
"Blanks are in": ["release210.run-next.gate15","Blanks are in"],
"Check the order": ["release210.run-next.gate16","Check the order"],
"The customer is bringing the garments": ["release210.run-next.gate17","The customer is bringing the garments"],
"Check they are in": ["release210.run-next.gate18","Check they are in"],
"No blanks order recorded": ["release210.run-next.gate19","No blanks order recorded"],
"Order or confirm blanks": ["release210.run-next.gate20","Order or confirm blanks"],
"On hold for a payment review": ["release210.run-next.gate21","On hold for a payment review"],
"See the invoice": ["release210.run-next.gate22","See the invoice"],
"Nothing paid yet": ["release210.run-next.gate23","Nothing paid yet"],
"Ask for a deposit": ["release210.run-next.gate24","Ask for a deposit"],
"Deposit paid": ["release210.run-next.gate25","Deposit paid"],
"Paid": ["release210.run-next.gate26","Paid"]})
export function gateText(value) { const raw=String(value??''); const hit=Object.hasOwn(gateMessages, raw) ? gateMessages[raw] : null; if(hit) return i18nText(...hit); let m; if((m=/^(\d+) blanks in for (\d+) pieces$/.exec(raw)))return i18nText("release210.run-next.gate-count","{received} blanks in for {pieces} pieces",{received:m[1],pieces:m[2]}); if((m=/^(\d+) blanks? short$/.exec(raw)))return i18nText("release210.run-next.gate-short","{count} blanks short",{count:m[1]}); if((m=/^(\d+) blanks on order$/.exec(raw)))return i18nText("release210.run-next.gate-ordered","{count} blanks on order",{count:m[1]}); return raw }
const why = (g, cls) => `<div class="rn-why ${cls}"><b>${esc(gateText(g.label))}</b><a href="${esc(g.href)}">${esc(gateText(g.fix))}</a></div>`

export async function runNextView() {
  setPage(i18nText('nav.run','Run Next'))
  const nav = routeToken()
  const d = await api.get('/api/run-next')
  if (!routeIsCurrent(nav)) return
  const t = d.totals
  const job = (r, n, showWhy) => {
    const [cls, label] = due(r)
    return `<li class="rn-job"><span class="rn-n">${n ?? ''}</span><div>
      <a class="rn-t" href="#/jobs/${r.id}">${esc(r.title || r.job_number)}</a>${r.rush ? ` <span class="pill red">${i18nHtml("release210.run-next.rush","Rush")}</span>` : ''}
      <div class="rn-m">${meta(r)}</div>
      ${r.same_setup ? `<span class="rn-same">${i18nHtml("release210.run-next.same","Same garment as the job above. No changeover.")}</span>` : ''}
      ${r.waiting.map((g) => why(g, '')).join('')}${showWhy ? '' : r.ask.map((g) => why(g, 'ask')).join('')}
    </div><span class="rn-due ${cls}">${esc(label)}</span></li>`
  }
  $('#view').innerHTML = `<header class="rn-top"><div>
      <h1>${t.ready ? i18nHtml("release210.run-next.ready-count","Ready to print: {count} jobs",{count:t.ready}) : i18nHtml("release210.run-next.not-ready","Nothing is ready to print yet")}</h1>
      <p>${t.ready ? i18nHtml("release210.run-next.summary","{pieces} pieces. In order by date, with matching garments kept together when there is room.",{pieces:shopNumber(t.ready_pieces)}) + (t.ready_minutes ? ' '+i18nHtml("release210.run-next.summary-time","Estimated press time: {time}.",{time:time(t.ready_minutes)}) : '') + (t.confirm_blanks ? ' '+i18nHtml("release210.run-next.summary-confirm","Check the blanks for {count} jobs: they are not recorded as in.",{count:t.confirm_blanks}) : '') : i18nHtml("release210.run-next.summary-empty","Every open job is waiting on something. The list below says what.")}</p></div></header>
    <div class="rn">
      <section aria-labelledby="rn-ready"><h2 id="rn-ready">${i18nHtml("release210.run-next.label0","Print these, in this order")}</h2>
        ${d.ready.length ? `<ol class="rn-list">${d.ready.map((r, i) => job(r, i + 1, false)).join('')}</ol>` : empty('run', i18nText("release210.run-next.nothing-ready","Nothing ready"), i18nText("release210.run-next.nothing-ready-help","Approve art and check blanks in, and jobs move here by themselves."))}
        ${d.running.length ? `<h2 style="margin-top:var(--sp-10)">${i18nHtml("release210.run-next.running","On the press")}</h2><ul class="rn-list">${d.running.map((r) => job(r, null, false)).join('')}</ul>` : ''}
      </section>
      <section aria-labelledby="rn-wait"><h2 id="rn-wait">${i18nHtml("release210.run-next.waiting","Waiting on something")}${t.blocked ? ` (${t.blocked})` : ''}</h2>
        ${d.blocked.length ? `<ul class="rn-list">${d.blocked.map((r) => job(r, null, true)).join('')}</ul>` : empty('check', i18nText("release210.run-next.none-blocked","Nothing is stuck"), i18nText("release210.run-next.none-blocked-help","Every open job has its art and its blanks."))}
      </section>
    </div>`
}
