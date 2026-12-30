import { enumText, enumHtml } from '../shared/display-labels.js'
import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, esc, money, money0, moneyShort, setPage, empty, skeleton, shopLocale } from '../core.js'

/**
 * Reports: the "how did we do" screen. One date range drives everything — KPI tiles, twelve months
 * of invoiced vs collected, top customers, sales by decoration, sales tax by month — plus A/R aging
 * as of today. Every table downloads as CSV for the bookkeeper. Manager-only (the API enforces it).
 */

let visit = 0

const iso = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
const utc = (y, m, d) => new Date(Date.UTC(y, m, d))

/** The preset ranges, measured from the shop's own "today" as the server reports it. */
export function presets(today) {
  const [y, m] = today.split('-').map(Number)
  const q = Math.floor((m - 1) / 3) * 3
  return [
    ['month', settingT("settings-extra.reports.kfd787ef3d46c","This month"), `${today.slice(0, 8)}01`, today],
    ['last_month', settingT("settings-extra.reports.kb27e31d9ef70","Last month"), iso(utc(y, m - 2, 1)), iso(utc(y, m - 1, 0))],
    ['quarter', settingT("settings-extra.reports.kbfc63bd4a1a9","This quarter"), iso(utc(y, q, 1)), today],
    ['year', settingT("settings-extra.reports.k98597183c8c6","This year"), `${y}-01-01`, today],
  ]
}

const R=(k,f,v)=>settingT('settings-extra.management.'+k,f,v), RH=(k,f,v)=>settingH('settings-extra.management.'+k,f,v)
const number=(n)=>new Intl.NumberFormat(shopLocale(),{maximumFractionDigits:2}).format(n)
const fmtMonth = (ym, style = 'short') => new Date(`${ym}-15T12:00:00`).toLocaleDateString(shopLocale(), { month: style, year: style === 'short' ? '2-digit' : 'numeric' })
const fmtDay = (d) => d ? new Date(`${d}T12:00:00`).toLocaleDateString(shopLocale(), { month: 'short', day: 'numeric', year: 'numeric' }) : '—'

export async function reportsView() {
  const request = ++visit, route = location.hash
  const params = new URLSearchParams(route.split('?')[1] || '')
  const query = new URLSearchParams()
  for (const k of ['from', 'to']) if (params.get(k)) query.set(k, params.get(k))
  setPage(settingT("settings-extra.reports.kdacca3cba3f3","Reports"))
  if(window.__me?.can_manage===false){$('#view').innerHTML=empty('alert',R('managerOnly','Manager access required'),R('managerOnlyHelp','Financial reports are available to managers.'));return}
  $('#view').innerHTML = skeleton('cards')
  let d
  try { d = await api.get('/api/reports' + (query.toString() ? '?' + query : '')) } catch (e) {
    if (request !== visit || route !== location.hash) return
    $('#view').innerHTML = empty('alert', settingT("settings-extra.reports.k88e6b093ca5f","Reports did not load"), e.message, ("<a class=\"btn ghost\" href=\"#/reports\">"+settingH("settings-extra.reports.k1683b7384455","Back to this month")+"</a>"))
    return
  }
  if (request !== visit || route !== location.hash) return
  render(d, params.get('range') === 'custom')
}

function render(d, customOpen) {
  const range = `from=${encodeURIComponent(d.from)}&to=${encodeURIComponent(d.to)}`
  const csv = (kind, label = settingT("settings-extra.reports.ka4023b89022f","Download CSV")) => `<a class="btn ghost sm" href="/api/reports/${kind}.csv?${range}" download>${label}</a>`
  const list = presets(d.today)
  const active = customOpen ? null : list.find(([, , f, t]) => f === d.from && t === d.to)?.[0]
  const s = d.summary
  setPage(settingT("settings-extra.reports.kdacca3cba3f3","Reports"), `<a class="btn ghost" href="#/books">${settingH("settings-extra.reports.k9136fee537eb","Books & A/R")}</a>`)

  $('#view').innerHTML = `<div class="rpt" id="rpt-page">
    <div class="rpt-bar">
      <div class="rpt-chips" role="group" aria-label="${settingH("settings-extra.reports.k8061bfb29ce8","Date range")}">
        ${list.map(([key, label, f, t]) => `<a class="rpt-chip${active === key ? ' on' : ''}" href="#/reports?range=${key}&from=${f}&to=${t}"${active === key ? ' aria-current="true"' : ''}>${label}</a>`).join('')}
        <a class="rpt-chip${active ? '' : ' on'}" href="#/reports?range=custom&from=${d.from}&to=${d.to}"${active ? '' : ' aria-current="true"'}>${settingH("settings-extra.reports.k494ca78f7374","Custom")}</a>
      </div>
      <form class="rpt-custom" id="rpt-custom"${active ? ' hidden' : ''}>
        <label for="rpt-from">${settingH("settings-extra.reports.k218197693424","From")}</label><input class="input" type="date" id="rpt-from" name="from" value="${esc(d.from)}" required>
        <label for="rpt-to">${settingH("settings-extra.reports.kf4b06ef6d3c8","To")}</label><input class="input" type="date" id="rpt-to" name="to" value="${esc(d.to)}" required>
        <button class="btn primary sm">${settingH("settings-extra.reports.k31e392d1c037","Apply")}</button>
      </form>
      <p class="rpt-range">${esc(fmtDay(d.from))} – ${esc(fmtDay(d.to))}</p>
    </div>

    <section class="rpt-summary" aria-labelledby="rpt-period-title">
      <div class="rpt-heading"><h2 id="rpt-period-title">${RH('period','Selected period')}</h2><p>${RH('periodHelp','Invoices use their issue dates and current amounts after credits; payments use their transaction dates. They may relate to different orders; the difference is not profit or debt.')}</p></div>
      <div class="kpis rpt-kpis">
        ${kpi(R('invoiced','Issued invoices'), money(s.invoiced),R('invoicedHelp','{count} invoices; after credits, including known tax',{count:number(s.invoices)}))}
        ${kpi(R('collected','Payments received, net'), money(s.collected),R('collectedHelp','Recorded payments less refunds and reversals'),s.collected<0?'warn':'info')}
        ${kpi(R('sales','Invoiced sales before tax'), money(s.sales_pre_tax),R('salesHelp','Not equivalent to payments received'))}
        ${kpi(R('jobs','Orders marked complete'), number(s.jobs_completed),R('jobsHelp','Recorded completed orders, not profit'))}
      </div>
      ${!s.invoices&&!s.collected&&!s.jobs_completed?`<p class="rpt-muted">${RH('noPeriod','There is no recorded invoicing, net receipts or completed orders for this period. Zero net receipts may also mean offsetting payments and refunds.')}</p>`:''}
    </section>
    <section class="rpt-summary" aria-labelledby="rpt-debt-title">
      <div class="rpt-heading"><h2 id="rpt-debt-title">${RH('debtNow','Outstanding today')}</h2><p>${RH('debtHelp','As of {date}, independent of the selected period. Current balances on non-void invoices.',{date:fmtDay(d.ar_aging.as_of)})}</p></div>
      <div class="kpis rpt-kpis rpt-debt">
        ${kpi(R('debt','Total outstanding'),money(s.open_ar),R('debtTotalHelp','Unpaid invoice balances'))}
        ${kpi(R('overdue','Past due'),money(s.overdue_ar),s.overdue_ar>0?R('overdueHelp','Review due invoices and payment history'):R('overdueNone','No past-due balance'),s.overdue_ar>0?'warn':'')}
        <a class="rpt-kpi-link card" href="#/books"><strong>${RH('reviewDebt','Review receivables')}</strong><span>${RH('reviewDebtHelp','Invoices and recorded payments')} →</span></a>
      </div>
    </section>
    <section class="rpt-summary" aria-labelledby="rpt-cost-title">
      <div class="rpt-heading"><h2 id="rpt-cost-title">${RH('costPlanning','Costing and planning')}</h2><p>${RH('costHelp','Separate models and entered production cost records. This is not a profit-and-loss statement or bank balance; stock movements and task reports alone do not establish money spent.')}</p></div>
      <div class="rpt-cost-links">
        <a class="card" href="#/roi"><strong>${RH('modelMargin','Modeled order margins')}</strong><span>${RH('modelMarginHelp','Estimate coverage and modeled costs')} →</span></a>
        <a class="card" href="#/costing"><strong>${RH('costRecords','Cost records')}</strong><span>${RH('costRecordsHelp','Recorded production time and rate-based costs')} →</span></a>
        <a class="card" href="#/profit-planner"><strong>${RH('planning','Price planning')}</strong><span>${RH('planningHelp','Scenario calculator, not actual sales')} →</span></a>
      </div>
    </section>
    <details class="card rpt-card rpt-extra"><summary>${RH('additional','Additional period statistics')}</summary><div class="kpis rpt-kpis">
      ${kpi(R('tax','Known tax invoiced'), money(s.sales_tax_invoiced),R('taxHelp','Payment-allocated tax: {amount}',{amount:money(s.sales_tax_collected)}))}
      ${kpi(R('accepted','Accepted estimates'),number(s.estimates_won),R('acceptedHelp','{count} estimates sent; accepted value before tax: {amount}',{count:number(s.estimates_sent),amount:money(s.estimates_won_value)}))}
      ${kpi(R('winRate','Acceptance rate'),s.win_rate==null?'—':number(s.win_rate)+'%',s.win_rate==null?R('noDecisions','No decisions on estimates sent in this period'):R('winRateHelp','Current decisions on estimates sent in this period'))}
    </div></details>

    <section class="card rpt-card">
      <div class="card-h"><h3>${RH('monthlyTrend','Monthly invoice and payment trend')}</h3><div class="spacer"></div>
        <span class="rpt-key"><i class="rpt-inv"></i>${settingH("settings-extra.reports.kafd8524a992d","Invoiced")}</span><span class="rpt-key"><i class="rpt-col"></i>${settingH("settings-extra.reports.k1533d367e933","Collected")}</span>${csv('sales-by-month')}</div>
      <div class="card-b"><p class="rpt-muted">${RH('chartPeriod','Up to 12 months ending on the selected end date; earlier months are shown for context. Negative amounts indicate net reversals.')}</p>${chart(d.sales_by_month)}</div>
    </section>

    <div class="rpt-cols">
      <section class="card rpt-card">
        <div class="card-h"><h3>${settingH("settings-extra.reports.ka3c1484308f3","Top customers")}</h3><div class="spacer"></div>${csv('sales-by-customer', d.customers_total > d.sales_by_customer.length ? settingH('settings-extra.reports.allcsv','All {count} as CSV',{count:d.customers_total}) : settingT("settings-extra.reports.ka4023b89022f","Download CSV"))}</div>
        ${d.sales_by_customer.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">${settingH("settings-extra.reports.kbf3763383aaf","Customer")}</th><th scope="col" class="num">${settingH("settings-extra.reports.kb80355750958","Invoices")}</th><th scope="col" class="num">${settingH("settings-extra.reports.kafd8524a992d","Invoiced")}</th><th scope="col" class="num">${settingH("settings-extra.reports.k1533d367e933","Collected")}</th></tr></thead><tbody>
          ${d.sales_by_customer.map((c) => `<tr><td>${c.contact_id ? `<a href="#/contacts/${c.contact_id}">${esc(c.name)}</a>` : esc(c.name)}${c.company ? `<div class="rpt-sub">${esc(c.company)}</div>` : ''}</td><td class="num">${c.invoices}</td><td class="num">${money(c.invoiced)}</td><td class="num">${money(c.collected)}</td></tr>`).join('')}
        </tbody></table></div>` : none(settingT("settings-extra.reports.k9b3a63783039","No invoices or payments in this range."))}
      </section>
      <section class="card rpt-card">
        <div class="card-h"><h3>${settingH("settings-extra.reports.k67eaa5427811","Sales by decoration")}</h3><div class="spacer"></div>${csv('sales-by-decoration')}</div>
        ${d.sales_by_decoration.length ? `<div class="card-b rpt-deco">${d.sales_by_decoration.map((x) => `<div class="rpt-deco-row">
            <div class="rpt-deco-t"><span>${enumHtml("decoration",x.decoration,x.decoration)}</span><span class="num">${money(x.sales)}</span></div>
            <div class="rpt-meter" role="img" aria-label="${settingH("display-labels.reports.share-aria","{name}: {percent}% of sales",{name:enumText("decoration",x.decoration,x.decoration),percent:x.share})}"><i style="width:${Math.max(0, Math.min(100, x.share))}%"></i></div>
            <div class="rpt-sub">${settingH("settings-extra.reports.share","{percent}% of sales before tax",{percent:x.share})}</div></div>`).join('')}</div>` : none(settingT("settings-extra.reports.k10fcf77e48be","Nothing invoiced in this range."))}
      </section>
    </div>

    <section class="card rpt-card">
      <div class="card-h"><h3>${settingH("settings-extra.reports.k602c7e9c8768","A/R aging")}</h3><span class="rpt-sub rpt-asof">${settingH("display-labels.common.as-of","As of {date}",{date:fmtDay(d.ar_aging.as_of)})}</span><div class="spacer"></div>${csv('ar-aging')}</div>
      <div class="rpt-aging">${d.ar_aging.buckets.map((b, i) => `<div class="rpt-bucket${b.total > 0 && i >= 3 ? ' bad' : b.total > 0 && i >= 1 ? ' warn' : ''}"><div class="rpt-bucket-l">${enumHtml("aging",b.label,b.label)}</div><div class="rpt-bucket-v">${money(b.total)}</div><div class="rpt-sub">${settingH("display-labels.common.invoice-count","Invoices: {count}",{count:b.count})}</div></div>`).join('')}</div>
      ${d.ar_aging.total > 0 ? `<div class="rpt-aging-lists">${d.ar_aging.buckets.filter((b) => b.count).map((b) => `<details class="rpt-details"${b.key === 'd90p' || b.key === 'd90' ? ' open' : ''}>
        <summary><span>${enumHtml("aging",b.label,b.label)}</span><span class="num">${money(b.total)} · ${b.count}</span></summary>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">${settingH("settings-extra.reports.kb832002da297","Invoice")}</th><th scope="col">${settingH("settings-extra.reports.kbf3763383aaf","Customer")}</th><th scope="col">${settingH("settings-extra.reports.k9071738f1459","Due")}</th><th scope="col" class="num">${settingH("settings-extra.reports.k3a0f67d010ff","Days late")}</th><th scope="col" class="num">${settingH("settings-extra.reports.kd05e07b7c14e","Balance")}</th></tr></thead><tbody>
        ${b.invoices.map((i) => `<tr><td><a href="#/invoices/${i.id}">${esc(i.number || '#' + i.id)}</a></td><td>${i.contact_id ? `<a href="#/contacts/${i.contact_id}">${esc(i.customer)}</a>` : esc(i.customer)}</td><td>${fmtDay(i.due_date)}</td><td class="num">${i.days_past || '—'}</td><td class="num">${money(i.balance)}</td></tr>`).join('')}
        </tbody></table></div></details>`).join('')}</div>` : none(R('noDebt','No recorded outstanding balance on non-void invoices.'))}
    </section>

    <section class="card rpt-card">
      <div class="card-h"><h3>${settingH("settings-extra.reports.k3d445bfadec7","Sales tax")}</h3><div class="spacer"></div>${csv('sales-tax')}</div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">${settingH("settings-extra.reports.k310ca503ef36","Month")}</th><th scope="col" class="num">${settingH("settings-extra.reports.k420a024cf1db","Sales before tax")}</th><th scope="col" class="num">${settingH("settings-extra.reports.k7d9cc5783f61","Taxable")}</th><th scope="col" class="num">${settingH("settings-extra.reports.k28b75de89786","Exempt")}</th><th scope="col" class="num">${settingH("settings-extra.reports.k39e1d487e00f","Tax invoiced")}</th><th scope="col" class="num">${settingH("settings-extra.reports.k5819930e0306","Tax collected")}</th></tr></thead><tbody>
        ${d.sales_tax.map((m) => `<tr><td>${esc(fmtMonth(m.month, 'long'))}</td><td class="num">${money(m.sales)}</td><td class="num">${money(m.taxable_sales)}</td><td class="num">${money(m.exempt_sales)}</td><td class="num">${money(m.tax)}</td><td class="num">${money(m.tax_collected)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="rpt-note">${RH('taxScope','Only known invoice tax is included; an imported invoice without a tax breakdown is treated as zero tax in this report, not evidence that tax was not due. Tax allocated to payments is calculated proportionally, not a tax return.')}</p>
    </section>
  </div>`

  // Preserve native table headers on desktop and as accessible row labels on phones.
  for(const table of $('#rpt-page').querySelectorAll('table.tbl')){
    table.classList.add('stack')
    const labels=Array.from(table.querySelectorAll('thead th'),th=>th.textContent.trim())
    table.querySelectorAll('tbody tr').forEach(row=>Array.from(row.cells).forEach((cell,i)=>cell.dataset.label=labels[i]||''))
  }
  const form = $('#rpt-custom')
  if (form) form.onsubmit = (e) => {
    e.preventDefault()
    const f = form.elements.from.value, t = form.elements.to.value
    if (!f || !t) return
    const [from, to] = f <= t ? [f, t] : [t, f]
    const next = `#/reports?range=custom&from=${from}&to=${to}`
    if (location.hash === next) reportsView()
    else location.hash = next
  }
}

const kpi = (label, value, sub, tone = '') => `<div class="kpi${tone ? ' ' + tone : ''}"><div class="lbl">${esc(label)}</div><div class="val">${esc(value)}</div><div class="sub">${esc(sub)}</div></div>`
const none = (msg) => `<p class="rpt-none">${esc(msg)}</p>`

/** Twelve months of invoiced vs collected as paired bars — the same inline-SVG approach as Today's pulse card. */
export function chart(all) {
  const firstLive = all.findIndex((m) => m.invoiced || m.collected)
  if(firstLive<0)return none(R('noTrend','No invoiced or net payment amounts in this trend period.'))
  const months = all.slice(Math.max(0, Math.min(firstLive, all.length - 6)))
  const W=720,H=210,pad=18,left=70,n=months.length
  const values=months.flatMap(m=>[m.invoiced,m.collected])
  const positive=Math.max(0,...values),negative=Math.min(0,...values)
  const top=positive>0?niceMax(positive):0,bottom=negative<0?-niceMax(-negative):0
  const y=v=>16+(top-v)/(top-bottom)*(H-48),base=y(0)
  const slot=(W-left-pad)/n,bw=Math.max(4,Math.min(22,slot*.3))
  const bar=(value,x,cls,kind)=>`<rect class="${cls}" data-series="${kind}" data-value="${value}" x="${x.toFixed(1)}" y="${Math.min(base,y(value)).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.abs(y(value)-base).toFixed(1)}" rx="2"/>`
  const bars=months.map((m,k)=>{
    const x=left+k*slot+slot/2,label=fmtMonth(m.month)
    return `<g><title>${RH('chartPoint','{month}: invoiced {invoiced}; net payments {collected}',{month:fmtMonth(m.month,'long'),invoiced:money(m.invoiced),collected:money(m.collected)})}</title>${bar(m.invoiced,x-bw-1,'rpt-inv','invoiced')}${bar(m.collected,x+1,'rpt-col'+(k===n-1?' now':'')+(m.collected<0?' rpt-negative':''),'collected')}<text x="${x.toFixed(1)}" y="${H-6}" text-anchor="middle">${esc(label)}</text></g>`
  }).join('')
  const ticks=[0];for(const v of [top,bottom,top/2,bottom/2])if(ticks.every(old=>Math.abs(y(v)-y(old))>=14))ticks.push(v);ticks.sort((a,b)=>b-a)
  const axis=ticks.map(v=>`<line class="rpt-axis" x1="${left}" x2="${W-pad}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" ${v?'stroke-dasharray="2 4" opacity=".55"':''}/><text class="rpt-max" x="${left-6}" y="${(y(v)+4).toFixed(1)}" text-anchor="end">${esc(moneyShort(v))}</text>`).join('')
  return `<svg class="rpt-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${RH('chartLabel','Invoicing and net payments by month: {count} months',{count:months.length})}">${axis}${bars}</svg><details class="rpt-trend-data"><summary>${RH('trendValues','Exact monthly amounts')}</summary><div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">${settingH("settings-extra.reports.k310ca503ef36","Month")}</th><th scope="col" class="num">${RH('invoiced','Issued invoices')}</th><th scope="col" class="num">${RH('collected','Payments received, net')}</th></tr></thead><tbody>${months.map(m=>`<tr><td>${esc(fmtMonth(m.month,'long'))}</td><td class="num">${money(m.invoiced)}</td><td class="num">${money(m.collected)}</td></tr>`).join('')}</tbody></table></div></details>`
}

/** The next "round" number at or above v: 1, 2, 2.5, 5 or 10 times a power of ten. */
export function niceMax(v) {
  const p = 10 ** Math.floor(Math.log10(Math.max(1, v)))
  for (const step of [1, 2, 2.5, 5, 10]) if (v <= step * p) return step * p
  return 10 * p
}
