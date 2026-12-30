import {mountWorkInbox} from './work-inbox.js'
import { enumText, enumHtml } from '../shared/display-labels.js'
import { t as salesT, th as salesH } from '../i18n.js'
import { t, th, tph } from '../i18n.js'
import { api, $, esc, money0, setPage, empty, skeleton, shopLocale, routeToken, routeIsCurrent } from '../core.js'
import { dailyTiles } from '../shared/tasks.js'
import { workspaceFor } from '../shared/workspace-navigation.js'

/**
 * Home. It leads with the question a shop actually arrives with — "what do you want to do?" — as a
 * set of big, plainly-worded tiles (shared/tasks.js), then the ranked "needs you" queue, then the
 * numbers. It used to open on four KPI tiles and a twelve-week chart, which answer "how is the
 * shop doing?" — a fine question, and never the first one.
 */

const actionLabel=value=>({"Collect":salesT("sales-extra.today.collect","Collect"),"Fix the date":salesT("sales-extra.today.fix-the-date","Fix the date"),"Nudge":salesT("sales-extra.today.nudge","Nudge"),"Open job":salesT("sales-extra.today.open-job","Open job"),"Reply":salesT("sales-extra.today.reply","Reply"),"Follow up":salesT("sales-extra.today.follow-up","Follow up"),"Bill it":salesT("sales-extra.today.bill-it","Bill it"),"Fix the art":salesT("sales-extra.today.fix-the-art","Fix the art"),"Send it":salesT("sales-extra.today.send-it","Send it"),"Add the art":salesT("sales-extra.today.add-the-art","Add the art"),"Open":salesT("sales-extra.today.open","Open")})[value]||value
function actionText(a,field){const raw=String(a[field]??"");let m;const causes={"the proof is not approved":salesT("sales-extra.today.the-proof-is-not-approved","the proof is not approved"),"the customer asked for art changes":salesT("sales-extra.today.the-customer-asked-for-art-changes","the customer asked for art changes"),"the proof has not been sent":salesT("sales-extra.today.the-proof-has-not-been-sent","the proof has not been sent"),"there is no proof yet":salesT("sales-extra.today.there-is-no-proof-yet","there is no proof yet")};
if(a.kind==="collect" && field==="title" && (m=new RegExp("^Collect (.+?) from (.+)$").exec(raw)))return salesT("sales-extra.today.collect-amount-from-customer","Collect {amount} from {customer}",{amount:m[1],customer:m[2]});
if(a.kind==="collect" && field==="sub" && (m=new RegExp("^(.+) · overdue since (.+)$").exec(raw)))return salesT("sales-extra.today.number-overdue-since-date","{number} · overdue since {date}",{number:m[1],date:m[2]});
if(a.kind==="approval" && field==="title" && (m=new RegExp("^Chase proof approval [—-] (.+)$").exec(raw)))return salesT("sales-extra.today.chase-proof-approval-name","Chase proof approval — {name}",{name:m[1]});
if(a.kind==="approval" && field==="title" && (m=new RegExp("^Revise artwork [—-] (.+)$").exec(raw)))return salesT("sales-extra.today.revise-artwork-name","Revise artwork — {name}",{name:m[1]});
if(a.kind==="approval" && field==="title" && (m=new RegExp("^Send proof [—-] (.+)$").exec(raw)))return salesT("sales-extra.today.send-proof-name","Send proof — {name}",{name:m[1]});
if(a.kind==="approval" && field==="title" && (m=new RegExp("^Add artwork for approval [—-] (.+)$").exec(raw)))return salesT("sales-extra.today.add-artwork-for-approval-name","Add artwork for approval — {name}",{name:m[1]});
if(a.kind==="approval" && field==="sub" && (m=new RegExp("^(.+) · waiting since today$").exec(raw)))return salesT("sales-extra.today.number-waiting-since-today","{number} · waiting since today",{number:m[1]});
if(a.kind==="approval" && field==="sub" && (m=new RegExp("^(.+) · waiting (\\d+) days?$").exec(raw)))return salesT("sales-extra.today.number-waiting-count-days","{number} · waiting {count} days",{number:m[1],count:m[2]});
if(a.kind==="risk" && field==="title" && (m=new RegExp("^(.+) will miss its date$").exec(raw)))return salesT("sales-extra.today.name-will-miss-its-date","{name} will miss its date",{name:m[1]});
if(a.kind==="risk" && field==="sub" && (m=new RegExp("^(.+) · ready (.+) at best, (\\d+) working days? late(?:, because (.+))?$").exec(raw)))return salesT("sales-extra.today.number-ready-date-at-best-count-working-days-late-reason","{number} · ready {date} at best, {count} working days late{reason}",{number:m[1],date:m[2],count:m[3],reason:(m[4] ? ", "+(causes[m[4]]||m[4]) : "")});
if(a.kind==="floor" && field==="title" && (m=new RegExp("^(.+) [—-] overdue since (.+)$").exec(raw)))return salesT("sales-extra.today.name-overdue-since-date","{name} — overdue since {date}",{name:m[1],date:m[2]});
if(a.kind==="floor" && field==="title" && (m=new RegExp("^(.+) [—-] due today$").exec(raw)))return salesT("sales-extra.today.name-due-today","{name} — due today",{name:m[1]});
if(a.kind==="floor" && field==="title" && (m=new RegExp("^(.+) [—-] due tomorrow$").exec(raw)))return salesT("sales-extra.today.name-due-tomorrow","{name} — due tomorrow",{name:m[1]});
if(a.kind==="bill" && field==="title" && (m=new RegExp("^(.+) approved (.+) [—-] bill it and start the job$").exec(raw)))return salesT("sales-extra.today.name-approved-amount-bill-it-and-start-the-job","{name} approved {amount} — bill it and start the job",{name:m[1],amount:m[2]});
if(a.kind==="bill" && field==="sub" && (m=new RegExp("^(.+) · approved (.+)$").exec(raw)))return salesT("sales-extra.today.number-approved-date","{number} · approved {date}",{number:m[1],date:m[2]});
if(a.kind==="bill" && field==="title" && (m=new RegExp("^(.+) is done [—-] (.+) still to collect$").exec(raw)))return salesT("sales-extra.today.name-is-done-amount-still-to-collect","{name} is done — {amount} still to collect",{name:m[1],amount:m[2]});
if(a.kind==="reply" && field==="title" && (m=new RegExp("^(\\d+) unread customer messages?$").exec(raw)))return salesT("sales-extra.today.count-unread-customer-messages","{count} unread customer messages",{count:m[1]});
if(a.kind==="reply" && field==="sub" && (m=new RegExp("^Reply from the inbox$").exec(raw)))return salesT("sales-extra.today.reply-from-the-inbox","Reply from the inbox",{});
if(a.kind==="followup" && field==="title" && (m=new RegExp("^Follow up: (.+) quote to (.+)$").exec(raw)))return salesT("sales-extra.today.follow-up-amount-quote-to-name","Follow up: {amount} quote to {name}",{amount:m[1],name:m[2]});
if(a.kind==="followup" && field==="sub" && (m=new RegExp("^(.+) · sent, gone quiet$").exec(raw)))return salesT("sales-extra.today.number-sent-gone-quiet","{number} · sent, gone quiet",{number:m[1]});
if(a.kind==="floor" && field==="sub" && (m=/^(.*?) · (new|art approval|prepress|production|qc|shipping|complete)(?: · (RUSH))?$/.exec(raw)))return m[1]+" · "+enumText("job-stage",m[2].replace(" ","_"))+(m[3]?" · "+enumText("rush",m[3]):"");
return raw}
const KIND_TINT = { collect: 'var(--red)', risk: 'var(--amber)', approval: 'var(--violet)', floor: 'var(--blue)', reply: 'var(--accent)', followup: 'var(--accent)', bill: 'var(--accent)' }

/**
 * A shop with nothing in it at all. The generic "You're all caught up" is technically true here but
 * reads as a dead end, since a brand-new shop has no idea where to start, which is exactly the complaint
 * that prompted this. Nothing created yet → show the start card instead.
 */
// The onboarding demo seeds exactly one estimate and one contact, so "no rows at all" flipped to
// false the moment the owner ran the sample quote, and Today then showed "all caught up" with zero
// next actions. Keep the start card until there is real work: an invoice, or a second estimate or
// contact beyond the demo's one.
const isFirstRun = (_lite, c) => !!c && !c.jobs && !c.invoices && (c.estimates || 0) <= 1 && (c.contacts || 0) <= 1

/** Lite tiles: money and paperwork only. The pro version links to /capacity, /art and /board, none
 *  of which exist in this edition, so those tiles were dead ends. */
const litePulse = (p, c) => `<div class="tdy-pulse">
  <a class="tdy-stat ${p.money_at_risk > 0 ? 'bad' : ''}" href="#/invoices"><div class="tdy-stat-v">${money0(p.money_at_risk)}</div><div class="tdy-stat-l">${th("today.risk", "Money at risk")}</div></a>
  <a class="tdy-stat" href="#/invoices"><div class="tdy-stat-v">${c ? c.open : 0}</div><div class="tdy-stat-l">${th("today.unpaid", "Unpaid invoices")}</div></a>
  <a class="tdy-stat" href="#/estimates"><div class="tdy-stat-v">${c ? c.estimates : 0}</div><div class="tdy-stat-l">${th("today.estimates", "Estimates")}</div></a>
  <a class="tdy-stat" href="#/contacts"><div class="tdy-stat-v">${c ? c.contacts : 0}</div><div class="tdy-stat-l">${th("today.customers", "Customers")}</div></a>
</div>`

/** A brand-new shop: the tiles above are the way in; this only says where to begin. */
const startNote = () => `<p class="home-first"><strong>${th("today.start-first","Let's get your first job in")}</strong><br>${th("today.first-note","Your pricing is already set up, so there’s nothing to configure first. Most shops start with an estimate.")}
  <a href="#/settings">${th("today.details","Add your logo and shop details →")}</a></p>`

export async function todayView() {
  const workToken=routeToken()
  setPage(t("today.title", "Home"))
  // The router paints this on entry too; a direct re-run must not leave a stale "caught up" on
  // screen while it fetches (or after the fetch fails).
  $('#view').innerHTML = skeleton('cards')
  const me = window.__me || {}
  const lite = window.__EDITION === 'lite'
  const operational=['floor','warehouse'].includes(workspaceFor(me).id)
  // One tenant-scoped response supplies both the work queue and onboarding/tile counts.
  const d = await api.get('/api/today')
  if(!routeIsCurrent(workToken))return
  const counts = d.counts

  const hour = new Date().getHours()
  const greet = hour < 12 ? t("today.morning","Good morning") : hour < 17 ? t("today.afternoon","Good afternoon") : t("today.evening","Good evening")
  const name = me.member?.name ? me.member.name.split(' ')[0] : me.shop_name || ''
  const p = d.pulse

  // What to do about it, in one or two words, so the queue reads as a list of moves.
  const DO = { collect: 'Collect', risk: 'Fix the date', approval: 'Nudge', floor: 'Open job', reply: 'Reply', followup: 'Follow up', bill: 'Bill it' }
  const row = (a) => `<li><a href="${a.href}"><i style="--k:${KIND_TINT[a.kind] || 'var(--txt-3)'}" aria-hidden="true"></i>
    <span><span class="hm-t">${esc(actionText(a,"title"))}</span><br><span class="hm-s">${esc(actionText(a,"sub"))}</span></span><span class="hm-do">${esc(actionLabel(a.do || DO[a.kind] || 'Open'))}</span></a></li>`
  // Seven fits a screen. The rest is one press away, and the heading still says how many there are.
  const TOP = 7, total = Math.max(d.total || 0, d.actions.length)

  // Their first customer saying yes is not "nothing to do yet". Anything waiting ends the first run.
  const first = isFirstRun(lite, counts) && !d.actions.length
  const pulse = lite ? litePulse(p, counts) : `<div class="tdy-pulse">
      <a class="tdy-stat ${p.money_at_risk > 0 ? 'bad' : ''}" href="#/invoices"><div class="tdy-stat-v">${money0(p.money_at_risk)}</div><div class="tdy-stat-l">${th("today.overdue-to-you","Overdue to you")}</div></a>
      <a class="tdy-stat ${p.jobs_at_risk ? 'warn' : ''}" href="#/capacity"><div class="tdy-stat-v">${p.jobs_at_risk}</div><div class="tdy-stat-l">${th("today.late-jobs","Jobs that will be late")}</div></a>
      <a class="tdy-stat ${p.approvals ? 'warn' : ''}" href="#/art"><div class="tdy-stat-v">${p.approvals}</div><div class="tdy-stat-l">${th("today.artAttention", "Art needs attention")}</div></a>
      <a class="tdy-stat" href="#/board"><div class="tdy-stat-v">${p.due_week}</div><div class="tdy-stat-l">${th("today.due","Due in 7 days")}${p.overdue_jobs ? ` · ${th("today.overdue","{count} overdue",{count:p.overdue_jobs})}` : ''}</div></a>
    </div>`

  // Daily shortcuts are compact and always first; the existing urgent queue follows without hiding any records.
  const queue = first ? '' : `<div class="${lite ? '' : 'hm'}"><section aria-labelledby="hm-need"><h2 id="hm-need">${th("today.needs","Needs you today")}${total ? ` (${total})` : ''}</h2>
        ${d.actions.length ? `<ul class="hm-q" id="hm-q">${d.actions.slice(0, TOP).map(row).join('')}</ul>${d.actions.length > TOP ? `<button type="button" class="btn ghost" id="hm-more">${th("today.show-more","Show {count} more",{count:d.actions.length-TOP})}</button>` : ''}`
          : empty('check', t("today.caught","You're all caught up"), lite ? t("today.caught-lite","No overdue invoices and no estimates waiting. Nice.") : t("today.caught-pro","No overdue money, no slipping deadlines, no proofs waiting. Nice."))}</section>
      ${lite ? '' : '<section class="hm-side" id="hm-run" aria-labelledby="hm-run-h" hidden></section>'}</div>`

  $('#view').innerHTML = `
    <div class="tdy-head">
      <h1>${esc(greet)}${name ? ', ' + esc(name) : ''}</h1>
      <p class="tdy-date">${new Date(`${d.date}T12:00:00`).toLocaleDateString(shopLocale(), { weekday: 'long', month: 'long', day: 'numeric' })}${d.role !== 'owner' ? ` · <span class="dim">${th("shell.role."+d.role,d.role)}</span>` : ''}</p>
    </div>

    <section class="home-launch" aria-labelledby="home-q">
      <h2 id="home-q" class="home-q">${th('nav.workspace.daily','Daily work')}</h2>
      ${dailyTiles(me,window.__EDITION)}
      <button type="button" class="btn ghost" data-more-tasks>${th('nav.workspace.createOther','Create and other actions')}</button>
      ${first&&me.can_manage!==false&&!operational ? startNote() : ''}
    </section>

    ${!lite&&me.member?'<section class="work-inbox" id="home-work-inbox"></section>':''}
    <details class="home-overview"${operational?'':' open'}>
      <summary>${th('nav.workspace.overview','Organization overview')}</summary>
      ${queue}
      <h2 class="home-sub">${th("today.performance", "How the shop is doing")}</h2>
      ${pulse}
      ${!lite && me.can_manage !== false && !first ? '<div id="tdy-insights"></div>' : ''}
    </details>`
  if(!lite&&me.member){const personal=$('#home-work-inbox');if(personal)mountWorkInbox(personal,()=>routeIsCurrent(workToken))}
  if ($('#hm-run')) api.get('/api/run-next').then((r) => { const m = $('#hm-run'); if (m) { m.innerHTML = runCard(r); m.hidden = false } }).catch(() => {})
  if ($('#hm-more')) $('#hm-more').onclick = (e) => { $('#hm-q').innerHTML = d.actions.map(row).join(''); e.currentTarget.remove(); if (total > d.actions.length) $('#hm-q').insertAdjacentHTML('afterend', `<p class="hm-s">${th("today.more-move-up","{count} more move up as you clear these.",{count:total-d.actions.length})}</p>`); $('#hm-q').children[TOP]?.querySelector('a')?.focus() }
  const more = $('[data-more-tasks]'); if (more) more.onclick = () => document.getElementById('new-trigger')?.click()
  // Action items are plain <a href="#/…"> links; the hash router handles them, no JS click handler needed.
  // The trend card loads after the queue paints: the queue is the job, the trends are context.
  if ($('#tdy-insights')) api.get('/api/insights').then((i) => { const m = $('#tdy-insights'); if (m) m.innerHTML = insightsCard(i) }).catch(() => $('#tdy-insights')?.remove())
}

/** The press list in three lines, and what is holding up the rest. */
function runCard(r) {
  const w = r.waiting_on || {}, waits = [[w.art, salesT("sales-extra.today.art-or-an-approval","art or an approval")], [w.blanks, salesT("sales-extra.today.blanks","blanks")], [w.count, salesT("sales-extra.today.sizes","sizes")], [w.release, salesT("sales-extra.today.a-print-file-sign-off","a print file sign-off")], [w.hold, salesT("sales-extra.today.a-payment-review","a payment review")]].filter(([n]) => n)
  return `<h2 id="hm-run-h">${th("today.ready-print","Ready to print")} <a href="#/run">${th("today.full-list","Full list")}</a></h2>
    ${r.ready.length ? `<ol>${r.ready.slice(0, 4).map((j) => `<li><a href="#/jobs/${j.id}">${esc(j.title || j.job_number)}</a><div>${salesH("sales-extra.today.count-pcs","{count} pcs",{count:j.pieces})}${j.garment ? ` · ${esc(j.garment)}` : ''}</div></li>`).join('')}</ol>` : `<p class="hm-s">${salesH("sales-extra.today.nothing-yet-jobs-land-here-once-the-art-is-approved-and-the-blanks-are-in","Nothing yet. Jobs land here once the art is approved and the blanks are in.")}</p>`}
    ${waits.length ? `<p class="hm-wait">${waits.map(([n, l]) => salesH("sales-extra.today.jobs-waiting-on-reason-count","Jobs waiting on {reason}: {count}",{reason:l,count:n})).join('<br>')}</p>` : ''}`
}

/** Twelve weeks of collected vs. won as paired bars, plus the three numbers that say how it's going. */
export function insightsCard(i) {
  const W = 600, H = 150, pad = 18, n = i.weeks.length
  const max = Math.max(1, ...i.weeks.flatMap((w) => [w.collected, w.won]))
  const slot = (W - pad * 2) / n, bw = Math.max(4, slot * 0.32)
  const y = (v) => H - 22 - (v / max) * (H - 40)
  const loc = shopLocale()
  const bars = i.weeks.map((w, k) => {
    const x = pad + k * slot + slot / 2
    const label = new Date(`${w.start}T12:00:00`).toLocaleDateString(loc, { month: 'short', day: 'numeric' })
    return `<g><title>${th("today.week","Week of {date}: {collected} collected, {won} won",{date:label,collected:money0(w.collected),won:money0(w.won)})}</title>
      <rect class="ins-won" x="${(x - bw - 1).toFixed(1)}" y="${y(w.won).toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - 22 - y(w.won)).toFixed(1)}" rx="2"/>
      <rect class="ins-col${k === n - 1 ? ' now' : ''}" x="${(x + 1).toFixed(1)}" y="${y(w.collected).toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - 22 - y(w.collected)).toFixed(1)}" rx="2"/>
      ${k % 2 === n % 2 ? '' : `<text x="${x.toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(label)}</text>`}</g>`
  }).join('')
  const change = i.collected_change_pct
  const margin = i.margin_completed
  return `<div class="card ins-card">
    <div class="card-h"><h3>${th("today.pulse", "Shop pulse")}</h3><div class="spacer"></div>
      <span class="ins-key"><i class="ins-won"></i>${th("today.won", "Won")}</span><span class="ins-key"><i class="ins-col"></i>${th("today.collected", "Collected")}</span></div>
    <div class="ins-body">
      <div class="ins-figs">
        <a class="ins-fig" href="#/invoices"><span class="ins-v">${money0(i.collected_4w)}</span><span class="ins-l">${th("today.collected4", "Collected, last 4 weeks")}</span>
          ${change == null ? '' : `<span class="ins-d ${change >= 0 ? 'up' : 'down'}">${change >= 0 ? '▲' : '▼'} ${th("today.change","{pct}% vs prior 4",{pct:Math.abs(change)})}</span>`}</a>
        <a class="ins-fig" href="#/pipeline"><span class="ins-v">${i.win_rate_90d == null ? '—' : i.win_rate_90d + '%'}</span><span class="ins-l">${th("today.won90", "Quotes won, 90 days")}</span>
          <span class="ins-d">${th("today.open","{count} still open",{count:i.open_quotes_90d})}</span></a>
        <a class="ins-fig" href="#/roi"><span class="ins-v ${margin == null ? '' : margin >= i.margin_target ? 'good' : margin >= 25 ? 'warn' : 'bad'}">${margin == null ? '—' : margin + '%'}</span><span class="ins-l">${th("today.margin", "Margin kept on finished jobs")}</span>
          <span class="ins-d">${th("today.coverage","target {target}% · {measured} of {total} finished jobs with net sales",{target:i.margin_target, measured:i.jobs_measured, total:i.jobs_completed_total})}${i.jobs_without_sale_value ? th("today.excluded"," · {count} excluded",{count:i.jobs_without_sale_value}) : ''}</span></a>
      </div>
      <svg class="ins-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${th("today.chart","Collected and won per week, last {count} weeks",{count:n})}">${bars}</svg>
    </div>
  </div>`
}

if(typeof window!=='undefined')window.addEventListener('psc:workspace',()=>{
 const target=document.querySelector('.home-launch .daily-workspace')
 if(target&&/^#?\/?$/.test(location.hash)){const me=window.__me||{};target.outerHTML=dailyTiles(me,window.__EDITION);const overview=document.querySelector('.home-overview');if(overview)overview.open=!['floor','warehouse'].includes(workspaceFor(me).id)}
})
