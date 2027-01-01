import {coreOnlyUI} from '../shared/core-mode.js'
import { enumText, enumHtml } from '../shared/display-labels.js'
import { t, th, tph } from '../i18n.js'
import { createActionsFor } from '../shared/create-actions.js'
import { api, $, el, esc, icon, money0, money, fmtDate, relTime, pill, setPage, empty, dueClass, dueLabel, go, onOnce, skeleton, store, routeToken, routeIsCurrent } from '../core.js'

const ICON = { estimate: 'estimates', invoice: 'invoices', payment: 'finance', job: 'orders', stage: 'tasks', art: 'art', contact: 'customers', note: 'edit' }

export async function dashboardView() {
  const workToken=routeToken()
  const allowed = createActionsFor(window.__me || {}, window.__EDITION === 'lite' ? 'lite' : 'pro')
  const primary = ['newjob','invoice','estimate'].map(key=>allowed.find(a=>a.key===key)).find(Boolean)
  const primaryLabel = primary && ({newjob:th('dashboard.new-order','+ New order'),invoice:th('dashboard.new-invoice','+ New invoice'),estimate:th('dashboard.new','+ New estimate')})[primary.key]
  setPage(t("dashboard.title","Dashboard"), primary ? `<a class="btn primary" id="dashboard-new" href="${primary.href}">${primaryLabel}</a>` : '')
  $('#view').innerHTML = skeleton('dashboard')
  const [d, ob] = await Promise.all([api.get('/api/dashboard'), api.get('/api/onboarding').catch(() => null)])
  if(!routeIsCurrent(workToken))return
  const k = d.kpis

  const jobRow = (j) => `<tr class="click" data-job="${j.id}">
    <td><a class="dashboard-record-link" href="#/jobs/${Number(j.id)}">${esc(j.title)}</a><div class="mono">${esc(j.job_number)}</div></td>
    <td class="muted">${esc(j.contact_name || '—')}</td>
    <td><span class="tag">${enumHtml("job-stage",j.stage,j.stage.replace("_"," "))}</span></td>
    <td class="num"><span class="due ${dueClass(j.due_date)}" style="font-size:12px">${esc(dueLabel(j.due_date))}</span></td>
  </tr>`

  $('#view').innerHTML = `<section class="dashboard-structure">
    ${setupCard(ob)}
    <section class="dashboard-summary" aria-labelledby="dashboard-summary-title"><h2 id="dashboard-summary-title">${th("dashboard.summary","Organization figures")}</h2><div class="kpis">
      <div class="kpi"><div class="lbl">${th("dashboard.revenue", "Revenue MTD")}</div><div class="val">${money0(k.revenue_mtd)}</div><div class="sub">${th("dashboard.payments", "Payments received this month")}</div></div>
      <div class="kpi warn"><div class="lbl">${th("dashboard.outstanding", "Outstanding")}</div><div class="val">${money0(k.outstanding)}</div><div class="sub">${k.overdue > 0 ? `<span style="color:var(--red)">${th("dashboard.overdue","{amount} overdue",{amount:money0(k.overdue)})}</span>` : th("dashboard.none-overdue","Nothing overdue")}</div></div>
      <div class="kpi"><div class="lbl">${th("dashboard.active-orders", "Active orders")}</div><div class="val">${k.active_jobs}</div><div class="sub">${th("dashboard.active-orders-sub","All active order stages")}</div></div>
      <div class="kpi ${k.due_this_week > 0 ? 'warn' : ''}"><div class="lbl">${th("dashboard.deadlines","Orders due soon")}</div><div class="val">${k.due_this_week}</div><div class="sub">${th("dashboard.deadlines-sub","Due in the next 7 days or overdue")}</div></div>
    </div>

    ${coreOnlyUI()?'':`<div class="rollup"><a class="rup" href="#/conversations">
        <div class="rup-ic" style="color:var(--blue)">${icon('conversations')}</div>
        <div><div class="rup-v">${d.inbox?.unread || 0}${d.inbox?.unread ? ' <span class="rup-dot"></span>' : ''}</div><div class="rup-l">${tph("dashboard.unread",d.inbox?.unread||0,{one:"Unread message",other:"Unread messages"})}</div></div>
      </a>
      <a class="rup" href="#/automations">
        <div class="rup-ic" style="color:var(--accent)">${icon('automations')}</div>
        <div><div class="rup-v">${d.automations_week || 0}</div><div class="rup-l">${th("dashboard.auto", "Auto-actions this week")}</div></div>
      </a></div>`}

    </section><section class="dashboard-work" aria-labelledby="dashboard-work-title"><h2 id="dashboard-work-title">${th("dashboard.work","Deadlines and documents")}</h2>
    ${d.at_risk?.length ? `<div class="card riskcard">
      <div class="card-h"><h3>${icon('alert', 'ico ico-inline')} ${th("dashboard.risk","Deadlines at risk — waiting on customer approval")}</h3><div class="spacer"></div>
        <span class="pill red">${d.at_risk.length}</span></div>
      <table class="tbl"><thead><tr><th>${th("dashboard.job", "Job")}</th><th>${th("dashboard.customer", "Customer")}</th><th>${th("dashboard.promised", "Promised")}</th><th>${th("dashboard.actual", "Really lands")}</th><th class="num">${th("dashboard.proof", "Proof sitting")}</th></tr></thead>
      <tbody>${d.at_risk.map((j) => `<tr class="click" data-job="${j.id}">
        <td><a class="dashboard-record-link" href="#/jobs/${Number(j.id)}">${esc(j.title)}</a><div class="mono">${esc(j.job_number)}${j.rush ? ` · <span style="color:var(--red)">${th("dashboard.rush", "RUSH")}</span>` : ''}</div></td>
        <td class="muted">${esc(j.contact_name || '—')}</td>
        <td><span style="text-decoration:line-through;color:var(--txt-3)">${fmtDate(j.due_date)}</span></td>
        <td><strong style="color:var(--amber)">${fmtDate(j.projected_due)}</strong> <span class="dim" style="font-size:11px">${th("dashboard.slip","+{count}d",{count:j.slip})}</span></td>
        <td class="num">${j.waiting_days != null ? `<span style="color:${j.waiting_days >= 2 ? 'var(--red)' : 'var(--txt-2)'}">${tph("dashboard.days",j.waiting_days,{one:"{count} day",other:"{count} days"})}</span>` : `<span class="dim">${th("dashboard.no-proof", "no proof sent")}</span>`}</td>
      </tr>`).join('')}</tbody></table>
      <div class="card-b" style="border-top:1px solid var(--line);padding:10px 16px">
        <span class="dim" style="font-size:11.5px">${th("dashboard.turnaround","Turnaround starts at art approval, not at order. These dates already slipped — the customer just doesn't know yet.")}</span>
      </div>
    </div>` : ''}

    <div class="cols">
      <div class="stack">
        <div class="card">
          <div class="card-h"><h3>${th("dashboard.due-today", "Due Today")}</h3><div class="spacer"></div><a class="btn ghost sm" href="#/board">${th("dashboard.board", "Open board")}</a></div>
          ${d.due_today.length ? `<table class="tbl"><tbody>${d.due_today.map(jobRow).join('')}</tbody></table>`
            : empty('today', t("dashboard.nothing-due","Nothing due today"), t("dashboard.clear","The floor is clear. Check upcoming work below."))}
        </div>

        <div class="card">
          <div class="card-h"><h3>${th("dashboard.upcoming", "Upcoming Deadlines")}</h3></div>
          ${d.upcoming.length ? `<table class="tbl">
            <thead><tr><th>${th("dashboard.job", "Job")}</th><th>${th("dashboard.customer", "Customer")}</th><th>${th("dashboard.stage", "Stage")}</th><th class="num">${th("dashboard.due", "Due")}</th></tr></thead>
            <tbody>${d.upcoming.map(jobRow).join('')}</tbody></table>`
            : empty('board', t("dashboard.no-work","No scheduled work"), t("dashboard.schedule-order","Create an order and set the due date to see it here."))}
        </div>

        ${d.awaiting_art.length ? `<div class="card">
          <div class="card-h"><h3>${th("dashboard.waiting", "Waiting on Customer Art Approval")}</h3><div class="spacer"></div><span class="pill amber">${th("dashboard.stuck","{count} stuck",{count:d.awaiting_art.length})}</span></div>
          <table class="tbl"><tbody>${d.awaiting_art.map(jobRow).join('')}</tbody></table></div>` : ''}
      </div>

      <div class="stack">
        <div class="card">
          <div class="card-h"><h3>${th("dashboard.invoices", "Outstanding Invoices")}</h3><div class="spacer"></div><a class="btn ghost sm" href="#/invoices">${th("dashboard.all", "All")}</a></div>
          ${d.outstanding_invoices.length ? `<table class="tbl"><tbody>${d.outstanding_invoices.map((i) => `
            <tr class="click" data-inv="${i.id}">
              <td><a class="dashboard-record-link mono" href="#/invoices/${Number(i.id)}">${esc(i.invoice_number)}</a><div style="font-size:12px" class="muted">${esc(i.contact_name || '')}</div></td>
              <td>${pill(i.status)}</td>
              <td class="num"><strong>${money(i.amount_due - i.amount_paid)}</strong><div class="dim" style="font-size:11px">${th("dashboard.due-date","due {date}",{date:fmtDate(i.due_date)})}</div></td>
            </tr>`).join('')}</tbody></table>`
            : empty('check', t("dashboard.paid","All paid up"), t("dashboard.balance","No open balances."))}
        </div>

        <div class="card">
          <div class="card-h"><h3>${th("dashboard.activity", "Recent Activity")}</h3><div class="spacer"></div><a class="btn ghost sm" href="#/activity">${th("dashboard.all", "All")}</a></div>
          <div class="card-b">
            ${d.activity.length ? `<div class="tl">${d.activity.map((a) => `
              <div class="tl-i ${['stage', 'note'].includes(a.type) ? 'gray' : ''}">
                <div class="tx">${icon(ICON[a.type]||'activity','ico ico-inline')} ${esc(a.description)}</div>
                <div class="dt">${relTime(a.created_at)}${a.contact_name ? ` · ${esc(a.contact_name)}` : ''}</div>
              </div>`).join('')}</div>` : `<div class="dim">${th("dashboard.no-activity", "No activity yet.")}</div>`}
          </div>
        </div>
      </div>
    </div></section>
    <details class="card dashboard-sales">
      <summary><strong>${th('dashboard.sales-secondary','Quotes and deals')}</strong><span class="dim">${th('dashboard.open','Open estimates')}: ${money0(k.open_estimates)}</span>${icon('chevron-down','ico dashboard-sales-chevron')}</summary>
      <div class="rollup">
        <a class="rup" href="#/estimates"><div class="rup-ic">${icon('estimates')}</div><div><div class="rup-v">${money0(k.open_estimates)}</div><div class="rup-l">${th("dashboard.open","Open estimates")} · ${th("dashboard.quoted","Quoted, not yet approved")}</div></div></a>
        <a class="rup" href="#/pipeline"><div class="rup-ic" style="color:var(--violet)">${icon('pipeline')}</div><div><div class="rup-v">${money0(d.pipeline?.open_value || 0)}</div><div class="rup-l">${th("dashboard.pipe","Open pipeline")} · ${d.pipeline?.win_rate == null ? '—' : th("dashboard.win","{pct}% win",{pct:d.pipeline.win_rate})}</div></div></a>
      </div>
    </details></section>`

  // #view is repainted, never replaced. A raw addEventListener on it stacked one more copy on
  // every visit to the dashboard — the most-visited screen in the app — so the fourth visit ran
  // go() four times per click. The existing gate rule looks for a delegated binding on #view, so
  // a raw addEventListener slipped past it. onOnce is keyed on (root, event, selector).
  onOnce($('#view'), '[data-job],[data-inv],[data-setup],#setup-dismiss', (e) => {
    if(e.target.closest('a.dashboard-record-link'))return
    const j = e.target.closest('[data-job]')
    if (j) return go(`/jobs/${j.dataset.job}`)
    const i = e.target.closest('[data-inv]')
    if (i) return go(`/invoices/${i.dataset.inv}`)
    if (e.target.closest('[data-setup]')) return go('/welcome')
    if (e.target.closest('#setup-dismiss')) { store.set('psc-setup-dismissed', '1'); $('.setup-card')?.remove() }
  })
}

/** A resumable "finish setting up" card — shows remaining steps as chips until setup is complete. */
function setupCard(ob) {
  if(coreOnlyUI())return ''
  if (!ob?.onboarding || ob.onboarding.pct >= 100) return ''
  if (store.get('psc-setup-dismissed') === '1') return ''
  const steps = ob.onboarding.steps
  const chips = steps.map((s) => `<span class="setup-chip ${s.done ? 'done' : s.skipped ? 'skipped' : ''}" ${s.done ? '' : 'data-setup="1"'}>${s.done ? icon('check') : s.skipped ? '–' : `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#i-${s.icon}"></use></svg>`} ${th("onboarding.step."+s.key,s.title)}</span>`).join('')
  return `<div class="setup-card">
    <div class="setup-card-h"><h3>${th("dashboard.finish", "Finish setting up your shop")}</h3>
      <div class="spacer"></div><span class="dim" style="font-size:12px">${ob.onboarding.done}/${ob.onboarding.total}</span>
      <button class="btn ghost sm" data-setup="1" style="margin-left:10px">${th("dashboard.resume", "Resume →")}</button>
      <button class="x" id="setup-dismiss" title="${th("dashboard.dismiss","Dismiss")}" aria-label="${th("dashboard.dismiss-aria","Dismiss the setup checklist")}" style="background:none;border:0;color:var(--txt-3);cursor:pointer;font-size:18px;margin-left:4px">&times;</button></div>
    <div class="setup-chips">${chips}</div>
  </div>`
}
