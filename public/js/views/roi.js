import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, $$, esc, icon, money, money0, setPage, empty, on, go, onOnce, routeToken, routeIsCurrent, shopLocale} from '../core.js'

/**
 * Modeled profitability: price and current rate/card assumptions, not cash profit.
 */
let sortBy = 'margin'
const R=(k,f,v)=>settingT('settings-extra.management.'+k,f,v), RH=(k,f,v)=>settingH('settings-extra.management.'+k,f,v)
const num=n=>new Intl.NumberFormat(shopLocale(),{maximumFractionDigits:2}).format(n)

export async function roiView() {
  const token=routeToken()
  setPage(R('modelMargin','Modeled order margins'), `<a class="btn ghost" href="#/profit-planner">${settingH("settings-extra.roi.kb27191dede01","Profit planner")}</a><a class="btn ghost" href="#/costing">${settingH("settings-extra.roi.kd706aa185f31","Machine & employee costs")}</a><a class="btn ghost" href="/api/export/quickbooks.iif" download>${settingH("settings-extra.roi.kd56702e4e261","Export to QuickBooks")}</a>`)
  // The sort tabs are inside the #view repaint their own click triggers, so pressing one dropped
  // focus on <body>. Same shape board.js already uses, and the gate already asserts it there.
  const active = document.activeElement
  const keepSort = active && $('#view')?.contains(active) && active.dataset?.s ? active.dataset.s : null
  $('#view').innerHTML = ("<div class=\"dim\">"+settingH("settings-extra.roi.kec903a3348ab","Costing every job…")+"</div>")
  if(window.__me?.can_manage===false){setPage(R('modelMargin','Modeled order margins'));$('#view').innerHTML=empty('alert',R('managerOnly','Manager access required'),R('managerOnlyHelp','Financial reports are available to managers.'));return}
  let d
  try{d=await api.get('/api/roi')}catch(e){if(routeIsCurrent(token))$('#view').innerHTML=empty('alert',R('modelUnavailable','Modeled margins unavailable'),e.status===403?R('managerOnlyHelp','Financial reports are available to managers.'):R('retryModel','Refresh to try again.'));return}
  if(!routeIsCurrent(token))return
  const t=d.totals
  const label=(value)=>t.count?money(value):'—'

  const verdictPill = (r) => `<span class="pill ${r.verdict.level === 'good' ? 'green' : r.verdict.level === 'warn' ? 'amber' : 'red'}">${num(r.margin)}%</span>`
  const sorted = [...d.jobs].sort((a, b) => sortBy === 'profit' ? b.profit - a.profit : sortBy === 'revenue' ? b.revenue - a.revenue : a.margin - b.margin)

  $('#view').innerHTML = `
    <section class="card card-b" style="margin-bottom:16px"><strong>${RH('modelScope','Model, not actual profit')}</strong><p>${RH('modelScopeHelp','Uses net order sales and current cost assumptions for all priced orders, not payments or a closed accounting period. It does not reconcile inventory consumption, payroll, bank transactions or route work reports.')}</p><a href="#/reports">${RH('backReports','View financial reports')}</a> · <a href="#/costing">${RH('costRecords','Cost records')}</a></section>
    <div class="kpis">
      <div class="kpi"><div class="lbl">${RH('netSales','Net order sales')}</div><div class="val">${label(t.revenue)}</div><div class="sub">${settingH("settings-extra.roi.costed","Calculated jobs: {count}",{count:t.count})}</div></div>
      <div class="kpi bad"><div class="lbl">${RH('modeledCost','Modeled production cost')}</div><div class="val">${label(t.cost)}</div><div class="sub">${settingH("settings-extra.roi.k79b9825bd5bd","blanks · decoration · labor · screens")}</div></div>
      <div class="kpi"><div class="lbl">${settingH("settings-extra.roi.ke9254ae1bed8","Modeled profit")}</div><div class="val">${label(t.profit)}</div><div class="sub">${settingH("settings-extra.roi.kb2ca05b692a0","priced jobs, before tax")}</div></div>
      <div class="kpi ${t.margin < 40 ? 'warn' : ''}"><div class="lbl">${RH('modeledMargin','Modeled margin')}</div><div class="val">${t.count?num(t.margin)+'%':'—'}</div>
        <div class="sub">${t.losers ? `<span style="color:var(--red)">${settingH("settings-extra.roi.losers","Losing money: {count}",{count:t.losers})}</span> · ` : ''}${settingH("settings-extra.roi.thin","Low margin: {count}",{count:t.thin})}</div></div>
    </div>

    <div class="card" style="margin-bottom:16px"><div class="card-b" style="font-size:13px">
      <strong>${settingH("settings-extra.roi.coverage","Profit coverage: {count} of {total} jobs ({percent}%).",{count:t.count,total:t.total_jobs,percent:t.coverage_pct})}</strong>
      ${!t.total_jobs?RH('noJobs','No jobs yet.'):t.excluded_jobs ? settingH("display-labels.roi.excluded","Jobs excluded because they have no positive net sale value: {count}. They are not included in revenue, cost, profit and margin totals.",{count:t.excluded_jobs}) : settingT("settings-extra.roi.kcf6ae53df4bf","Every job has a positive net sale value.")}
      ${settingH("display-labels.roi.cost-model","Costs use the shop's current model; missing catalog matches use an estimated blank cost.")}
    </div></div>

    ${!t.count?'':t.losers || t.thin ? `<div class="card" style="border-color:${t.losers ? 'rgba(255,95,109,.4)' : 'rgba(247,185,85,.4)'};margin-bottom:16px">
      <div class="card-b" style="font-size:13px">
        ${t.losers ? `<strong style="color:var(--red)">${icon('alert', 'ico ico-inline')} ${settingH("display-labels.roi.losers","Jobs losing money: {count}.",{count:t.losers})}</strong> ` : ''}
        ${t.thin ? `<strong style="color:var(--amber)">${settingH("settings-extra.roi.under25","{count} under 25% margin.",{count:t.thin})}</strong> ` : ''}
        ${RH('modelRisk','The cost model suggests pricing risk. Review assumptions and recorded costs before acting.')}
      </div></div>` : `<div class="card" style="border-color:rgba(16,211,154,.3);margin-bottom:16px"><div class="card-b" style="font-size:13px">
        <strong style="color:var(--accent)">${icon('check', 'ico ico-inline')} ${RH('modelPositive','No modeled order is below zero.')}</strong> ${settingH("settings-extra.roi.k55b486d5ba8e","Nothing under 25% margin.")}</div></div>`}

    <div class="card roi-results">
      <div class="card-h"><h3>${settingH("settings-extra.roi.k396ea00d8f3e","Jobs with net sales")}</h3><div class="spacer"></div>
        <div class="tabs" id="roi-sort" role="group" aria-label="${settingH("settings-extra.roi.kb99a5d63fd9a","Sort jobs")}">
          <button type="button" data-s="margin" class="${sortBy === 'margin' ? 'on' : ''}" aria-pressed="${sortBy === 'margin'}">${settingH("settings-extra.roi.k4ff81e80abf0","By margin")}</button>
          <button type="button" data-s="profit" class="${sortBy === 'profit' ? 'on' : ''}" aria-pressed="${sortBy === 'profit'}">${settingH("settings-extra.roi.k70d58994106a","By profit")}</button>
          <button type="button" data-s="revenue" class="${sortBy === 'revenue' ? 'on' : ''}" aria-pressed="${sortBy === 'revenue'}">${settingH("settings-extra.roi.kb40e3884fd88","By revenue")}</button>
        </div></div>
      ${d.jobs.length ? `<table class="tbl stack">
        <thead><tr><th>${settingH("settings-extra.roi.kad617a0fdd57","Job")}</th><th class="num">${settingH("settings-extra.roi.kdd05d0e247c8","Pieces")}</th><th class="num">${RH('netSales','Net order sales')}</th><th class="num">${RH('modeledCost','Modeled production cost')}</th><th class="num">${RH('modeledProfit','Modeled profit')}</th><th class="num">${RH('modeledMargin','Modeled margin')}</th></tr></thead>
        <tbody>${sorted.map((r) => `<tr class="click" data-job="${r.job_id}">
          <td data-label="${RH('job','Order')}"><div style="font-weight:600">${esc(r.title)}</div><div class="mono">${esc(r.job_number)}${!r.blank_matched ? (" · <span class=\"dim\" title=\""+settingH("settings-extra.roi.k3b6827a389d4","No catalog match, cost estimated")+"\">"+settingH("settings-extra.roi.kf42714432d25","est. cost")+"</span>") : ''}</div></td>
          <td class="num" data-label="${RH('pieces','Pieces')}">${num(r.pieces)}</td>
          <td class="num" data-label="${RH('netSales','Net order sales')}">${money(r.revenue)}</td>
          <td class="num muted" data-label="${RH('modeledCost','Modeled production cost')}">${money(r.cost)}</td>
          <td class="num" data-label="${RH('modeledProfit','Modeled profit')}"><strong style="color:${r.profit >= 0 ? 'var(--txt)' : 'var(--red)'}">${money(r.profit)}</strong></td>
          <td class="num" data-label="${RH('modeledMargin','Modeled margin')}">${verdictPill(r)}</td>
        </tr>`).join('')}</tbody></table>`
        : empty('roi', settingT("settings-extra.roi.kc105049e8f68","No costed jobs yet"), settingT("settings-extra.roi.k9e636e65e8ac","Convert an estimate to a job and its profitability shows here."), ("<a class=\"btn\" href=\"#/estimates\">"+settingH("settings-extra.roi.k3562be3a9702","Go to estimates")+"</a>"))}
    </div>

    ${t.count?`<div class="cols" style="margin-top:16px">
      <div class="card"><div class="card-h"><h3>${RH('modelBest','Highest modeled margin')}</h3></div>
        ${roiList(d.best)}</div>
      <div class="card"><div class="card-h"><h3>${icon(t.losers ? 'x' : t.below_target ? 'alert' : 'check', 'ico ico-inline')} ${settingH("display-labels.roi.target","Below your {target}% target",{target:t.target})}</h3>${d.worst.length ? `<div class="spacer"></div><span class="pill ${t.losers ? 'red' : 'amber'}">${d.worst.length}</span>` : ''}</div>
        ${d.worst.length ? roiList(d.worst) : ("<div class=\"card-b dim\" style=\"font-size:12.5px\">"+settingH("settings-extra.roi.k3ade108766b3","Every costed job is at or above your target margin. Nothing to watch.")+"</div>")}</div>
    </div>

    `:''}`

  on($('#roi-sort'), '[data-s]', (_e, el) => { sortBy = el.dataset.s; roiView() })
  onOnce($('#view'), '[data-job]', (_e, el) => go(`/jobs/${el.dataset.job}`))
  if (keepSort) $(`#roi-sort [data-s="${CSS.escape(keepSort)}"]`)?.focus?.()
}

const roiList = (rows) => rows.length ? `<table class="tbl roi-list"><tbody>${rows.map((r) => `
  <tr class="click" data-job="${r.job_id}">
    <td><div style="font-weight:600;font-size:12.5px">${esc(r.title)}</div><div class="mono">${esc(r.job_number)}</div></td>
    <td class="num"><strong>${money0(r.profit)}</strong></td>
    <td class="num"><span class="pill ${r.verdict.level === 'good' ? 'green' : r.verdict.level === 'warn' ? 'amber' : 'red'}">${num(r.margin)}%</span></td>
  </tr>`).join('')}</tbody></table>` : '<div class="card-b dim">—</div>'
