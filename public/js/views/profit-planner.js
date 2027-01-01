import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, esc, moneyModel, setPage } from '../core.js'
import { calculateProfitQuote, calculateBreakEven, quantityPriceBreaks } from '../shared/profit-planning.js'

let visit = 0
const quoteFields = [
  ['quantity', 'Finished pieces', 144, 1, 1000000, 1],
  ['garment_cost', 'Blank cost / piece', '', 0],
  ['consumable_cost', 'Decoration supplies / piece', '', 0],
  ['spoilage_pct', 'Material allowance (%)', 2, 0, 100],
  ['setup_minutes', 'Setup minutes', '', 0],
  ['output_hour', 'Finished pieces / productive hour', '', 0.01],
  ['machine_rate', 'Machine operating cost / hour', '', 0],
  ['labor_rate', 'Loaded employee cost / hour', '', 0],
  ['overhead_rate', 'Shared overhead / productive hour', '', 0],
  ['other_cost', 'Other costs for this run', 0, 0],
  ['payment_pct', 'Payment processing fee (%)', 0, 0, 99.99],
  ['payment_flat', 'Fixed processing fee / order', 0, 0],
  ['target_margin_pct', 'Target profit margin (%)', 40, 0, 99.99],
]
const monthFields = [
  ['fixed_cost_month', 'Total fixed costs / month', '', 0],
  ['variable_cost_pct', 'Variable costs as % of sales', '', 0, 99.99],
  ['target_profit_month', 'Target profit / month', 0, 0],
  ['forecast_revenue', 'Forecast sales before tax', '', 0],
  ['productive_hours_month', 'Productive hours / month', '', 0.01],
]
const field = (prefix, [key, title, value, min, max, step = 'any']) => `<label class="field" for="${prefix}${key}">${settingH("settings-extra.profit-planner.field."+key,title)}<input id="${prefix}${key}" class="input" type="number" inputmode="decimal" required min="${min}" ${max === undefined ? '' : `max="${max}"`} step="${step}" value="${value}"></label>`
const inputs = (prefix, fields) => {
  const values = {}
  for (const [key] of fields) {
    const raw = $(`#${prefix}${key}`).value.trim()
    if (!raw) return null
    values[key] = Number(raw)
  }
  return values
}
const P=(key,fallback,params)=>settingT('settings-extra.profit-planner.'+key,fallback,params)
const H=(key,fallback,params)=>settingH('settings-extra.profit-planner.'+key,fallback,params)
const modelError=error=>{
 const message=String(error?.message||'')
 if(message==='combined payment_pct and target_margin_pct sum must be less than 100') return P('combined-limit','The processing fee and target margin must add up to less than 100%.')
 const match=/^([a-z_]+) must be (a finite number|nonnegative|less than 100|at most 100|a positive safe integer|greater than zero)$/.exec(message)
 if(match){const def=[...quoteFields,...monthFields].find(f=>f[0]===match[1]);if(def){const field=P('field.'+def[0],def[1]);const codes={'a finite number':'finite','nonnegative':'nonnegative','less than 100':'below100','at most 100':'max100','a positive safe integer':'integer','greater than zero':'positive'};return P('invalid-'+codes[match[2]],'{field}: check the entered value.',{field})}}
 if(/cannot be represented as a finite nonzero number$|exceeds safe integer cents$/.test(message)) return P('model-limit','The model exceeds its numerical limits. Check the amounts, quantities and rates.')
 return message
}
const metrics = rows => `<div class="kpis">${rows.map(([label, value]) => `<div class="kpi"><div class="lbl">${label}</div><div class="val" style="font-size:24px">${value}</div></div>`).join('')}</div>`

export async function profitPlannerView() {
  const request = ++visit
  setPage(settingT("settings-extra.profit-planner.kb27191dede01","Profit planner"), ("<a class=\"btn ghost\" href=\"#/costing/settings\">"+settingH("settings-extra.profit-planner.kc271b4a70c31","Shop costs & machines")+"</a><a class=\"btn ghost\" href=\"#/costing\">"+settingH("settings-extra.profit-planner.kbe1b5b4ff18e","Job cost comparison")+"</a>"))
  $('#view').innerHTML = ("<div id=\"profit-loading\" role=\"status\">"+settingH("settings-extra.profit-planner.kd677641954c5","Reading your shop cost setup…")+"</div>")
  const loading = $('#profit-loading')
  try {
    const config = await api.get('/api/costing/config')
    if (request !== visit || !loading.isConnected) return
    render(config)
  } catch (error) {
    if (request !== visit || !loading.isConnected) return
    loading.innerHTML = `<p role="alert">${esc(error.message)}</p><button class="btn" id="profit-retry">${settingH("settings-extra.profit-planner.kd8b8392e2c54","Try again")}</button>`
    $('#profit-retry').onclick = profitPlannerView
  }
}

function render(config) {
  const machines = config.machines.filter(m => m.active)
  const employees = config.members.filter(m => m.status === 'active' && config.employees.some(e => e.member_id === m.id))
  $('#view').innerHTML = `<div id="profit-page" class="stack production-page">
    <div class="card card-b"><strong>${settingH("settings-extra.profit-planner.k838fe5a8180b","Included in the free software")}</strong><p>${settingH("settings-extra.profit-planner.k1f449128720e","Work backward from the margin you need, compare quantity breaks, and find the monthly sales that cover your shop. Calculations use your inputs, not a provider or AI account.")}</p><p class="dim">${settingH("settings-extra.profit-planner.k3321edca35e3","These are planning models, not actual profit or a customer quote. Scenarios are not saved and do not change existing quotes, price matrices, invoices or payments. Export your quantity sheet before leaving.")}</p></div>
    <section class="card card-b"><div class="row"><h2>${settingH("settings-extra.profit-planner.k2c950e7da219","Cost-plus pricing")}</h2><button id="profit-example" type="button" class="btn ghost">${settingH("settings-extra.profit-planner.k63b2a405fd3c","Try example costs")}</button></div>
    <p>${settingH("settings-extra.profit-planner.k8cfb4d2fab1f","Model one production operation, including setup. For several operations, include their complete cost in Other costs, or use a job’s machine cost records. Taxes are excluded.")}</p>
    <div class="prod-fields"><label class="field" for="profit-machine">${settingH("settings-extra.profit-planner.keba86e4b22a4","Load a saved machine")}<select id="profit-machine" class="input"><option value="">${settingH("settings-extra.profit-planner.k49e2603cf10a","Enter rates below")}</option>${machines.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></label>
    <label class="field" for="profit-employee">${settingH("settings-extra.profit-planner.k01ec27a3778f","Load an employee cost")}<select id="profit-employee" class="input"><option value="">${settingH("settings-extra.profit-planner.kc5f124bf32d0","Enter loaded labor below")}</option>${employees.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></label></div>
    <p id="profit-input-basis" class="dim" role="status">${settingH("settings-extra.profit-planner.k092806099683","Use your own cost records. No sample costs have been assumed.")}</p>
    <form id="profit-quote-form"><div class="prod-fields">${quoteFields.map(f => field('profit-', f)).join('')}</div></form>
    <p class="dim">${settingH("settings-extra.profit-planner.k10d6b3ab8e39","Loaded labor includes employer costs. Machine cost excludes labor and shared overhead. The material allowance budgets extra blanks and supplies; it does not model replacement production time. Add that time to setup or lower output as appropriate. Processing fees are a planning allowance; confirm your processor’s actual rate. Do not count a cost twice.")}</p>
    <div id="profit-quote-results" aria-live="polite"></div>
    <div class="row"><h3>${settingH("settings-extra.profit-planner.k7919c83c92f5","Quantity price breaks")}</h3><button type="button" class="btn ghost" id="profit-export" disabled>${settingH("settings-extra.profit-planner.kc5fac4dd7131","Export quantity sheet")}</button></div>
    <p class="dim">${settingH("settings-extra.profit-planner.kbf0971aa18c3","Same cost assumptions at each quantity, including the same one-time setup and Other costs. This is a modeled price floor, not proof that you can sell at that price.")}</p><div id="profit-breaks" style="overflow:auto"></div></section>
    <section class="card card-b"><h2>${settingH("settings-extra.profit-planner.kbd92c1795c96","Monthly break-even & profit goal")}</h2><p>${settingH("settings-extra.profit-planner.kfbd00fd07951","Fixed costs include overhead, fixed payroll and owner pay where appropriate. Variable cost percentage includes only costs that rise with sales, such as blanks, supplies, commissions and payment fees. Exclude sales tax and avoid counting fixed costs again in the variable percentage.")}</p>
    <p class="dim">${settingH("display-labels.planner.overhead","Your saved shared overhead is {amount} per month. This is only one part of total fixed costs. Productive hours estimate all active machines' scheduled hours × productive time; it does not guarantee staffing or demand.",{amount:moneyModel(config.settings.overhead_month)})}</p>
    <form id="profit-month-form"><div class="prod-fields">${monthFields.map(f => field('profit-month-', f)).join('')}</div></form><div id="profit-month-results" aria-live="polite"></div></section>
    <section class="card card-b"><h2>${settingH("settings-extra.profit-planner.k7c741064354b","Close the loop with actual work")}</h2><p><a href="#/costing">${settingH("settings-extra.profit-planner.k82d876913921","Compare saved job, machine and employee cost records")}</a> · <a href="#/roi">${settingH("settings-extra.profit-planner.k9c55291b8701","Review modeled job profitability")}</a> · <a href="#/pipeline">${settingH("settings-extra.profit-planner.k445113ba4e24","Track quote conversion")}</a> · <a href="#/reorders">${settingH("settings-extra.profit-planner.k0965979e2f9c","Find reorder opportunities")}</a></p><p class="dim">${settingH("settings-extra.profit-planner.ka7ac98c73f56","This planner does not import accounting statements, reconcile a general ledger, or verify external payment and supplier integrations.")}</p></section>
  </div>`
  const page = $('#profit-page')
  let priceRows = []
  const calculate = () => {
    if (!page.isConnected) return
    priceRows = []
    $('#profit-export').disabled = true
    $('#profit-breaks').innerHTML = ''
    try {
      const values = inputs('profit-', quoteFields)
      if (!values) { $('#profit-quote-results').innerHTML = ("<p role=\"status\">"+settingH("settings-extra.profit-planner.k54f799962e5b","Enter your costs in every field, including an explicit zero when a cost does not apply.")+"</p>"); return }
      const quote = calculateProfitQuote(values)
      priceRows = quantityPriceBreaks(values, [...new Set([12, 24, 48, 72, 144, 288, 576, values.quantity])].sort((a, b) => a - b))
      $('#profit-quote-results').innerHTML = metrics([
        [settingT("settings-extra.profit-planner.k0f17618b5ae7","Minimum modeled price / piece"), moneyModel(quote.minimum_unit_price)], [settingT("settings-extra.profit-planner.k420a024cf1db","Sales before tax"), moneyModel(quote.sell_total)],
        [settingT("settings-extra.profit-planner.kd9bf39e16e7a","Modeled profit after fees"), moneyModel(quote.modeled_profit)], [settingT("settings-extra.profit-planner.k17e02cabb701","Modeled profit margin"), quote.modeled_margin_pct === null ? P('not-applicable','N/A') : quote.modeled_margin_pct.toFixed(2) + '%'],
      ]) + `<p>${H("production-result","Modeled production: {minutes} minutes. Garments {garments} · supplies {supplies} · machine {machine} · labor {labor} · overhead {overhead} · other {other} · processing {processing}.",{minutes:quote.total_minutes.toFixed(1),garments:moneyModel(quote.costs.garments),supplies:moneyModel(quote.costs.consumables),machine:moneyModel(quote.costs.machine),labor:moneyModel(quote.costs.labor),overhead:moneyModel(quote.costs.overhead),other:moneyModel(quote.costs.other),processing:moneyModel(quote.processing_fee)})}</p><p class="dim">${settingH("settings-extra.profit-planner.k4520ebdba215","This planner rounds up to two decimal places per piece to meet your target and displays those decimals even for whole-unit currencies. Margin means profit ÷ sales, not markup on cost. The model excludes costs you have not entered.")}</p>`
      $('#profit-breaks').innerHTML = `<table class="tbl"><thead><tr><th>${settingH("settings-extra.profit-planner.kdd05d0e247c8","Pieces")}</th><th class="num">${settingH("settings-extra.profit-planner.k102188261512","Min. price / piece")}</th><th class="num">${settingH("settings-extra.profit-planner.k8de4e0ea7370","Sales")}</th><th class="num">${settingH("settings-extra.profit-planner.ke9254ae1bed8","Modeled profit")}</th><th class="num">${settingH("settings-extra.profit-planner.k2bf63d817630","Margin")}</th></tr></thead><tbody>${priceRows.map(q => `<tr><td>${q.quantity}</td><td class="num">${moneyModel(q.minimum_unit_price)}</td><td class="num">${moneyModel(q.sell_total)}</td><td class="num">${moneyModel(q.modeled_profit)}</td><td class="num">${q.modeled_margin_pct === null ? H('not-applicable','N/A') : q.modeled_margin_pct.toFixed(2) + '%'}</td></tr>`).join('')}</tbody></table>`
      $('#profit-export').disabled = false
    } catch (error) { $('#profit-quote-results').innerHTML = `<p role="alert">${esc(modelError(error))}</p>` }
  }
  const monthly = () => {
    if (!page.isConnected) return
    try {
      const values = inputs('profit-month-', monthFields)
      if (!values) { $('#profit-month-results').innerHTML = ("<p role=\"status\">"+settingH("settings-extra.profit-planner.k2501d7c0e4e7","Enter all five monthly assumptions to see your break-even point.")+"</p>"); return }
      const model = calculateBreakEven(values)
      $('#profit-month-results').innerHTML = metrics([
        [settingT("settings-extra.profit-planner.kf378504b300a","Break-even sales / month"), moneyModel(model.break_even_sales)], [settingT("settings-extra.profit-planner.kd2e605c368ab","Sales for your profit goal"), moneyModel(model.target_sales)],
        [settingT("settings-extra.profit-planner.k061d292d24b0","Forecast modeled profit"), moneyModel(model.forecast_modeled_profit)], [settingT("settings-extra.profit-planner.k59051aa18762","Target sales / productive hour"), moneyModel(model.required_sales_per_hour)],
      ]) + `<p class="dim">${H("monthly-result","Contribution margin {margin}%. Forecast profit is sales minus variable and fixed costs. This is an operating model, not cash flow, tax advice or a staffing plan.",{margin:model.contribution_margin_pct.toFixed(2)})}</p>`
    } catch (error) { $('#profit-month-results').innerHTML = `<p role="alert">${esc(modelError(error))}</p>` }
  }
  for (const [id, action] of [['profit-quote-form', calculate], ['profit-month-form', monthly]]) {
    $( '#' + id).oninput = action
    $( '#' + id).onsubmit = e => { e.preventDefault(); action() }
  }
  $('#profit-machine').onchange = () => {
    const machine = machines.find(m => String(m.id) === $('#profit-machine').value)
    if (!machine) return
    for (const [key, value] of Object.entries({ setup_minutes: machine.setup_minutes, output_hour: machine.output_hour, machine_rate: machine.hourly_cost, overhead_rate: config.overhead_rate ?? '' })) $('#profit-' + key).value = String(value)
    calculate()
  }
  $('#profit-employee').onchange = () => {
    const employee = config.employees.find(e => String(e.member_id) === $('#profit-employee').value)
    if (employee) { $('#profit-labor_rate').value = String(employee.hourly_cost); calculate() }
  }
  $('#profit-example').onclick = () => {
    const example = { quantity: 144, garment_cost: 4, consumable_cost: 0.5, spoilage_pct: 2, setup_minutes: 30, output_hour: 120, machine_rate: 10, labor_rate: 25, overhead_rate: 20, other_cost: 15, payment_pct: 3, payment_flat: 0.3, target_margin_pct: 40 }
    for (const [key, value] of Object.entries(example)) $('#profit-' + key).value = String(value)
    $('#profit-machine').value = ''; $('#profit-employee').value = ''
    $('#profit-input-basis').textContent = settingT("settings-extra.profit-planner.k3dcf898fec2c","Example costs loaded. Review every value against your shop before using or exporting these prices.")
    calculate()
  }
  $('#profit-export').onclick = () => {
    if (!page.isConnected || !priceRows.length) return
    const csv = ['Quantity,Minimum modeled unit price,Sales before tax,Modeled cost before processing,Processing fee,Modeled profit,Modeled margin percent', ...priceRows.map(q => [q.quantity, q.minimum_unit_price, q.sell_total, q.total_cost, q.processing_fee, q.modeled_profit, q.modeled_margin_pct].join(','))].join('\r\n') + '\r\n'
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), link = document.createElement('a')
    link.href = url; link.download = 'eskiz-modeled-price-breaks.csv'; document.body.append(link); link.click(); link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const productiveHours = machines.reduce((sum, m) => sum + m.hours_week, 0) * 52 / 12 * config.settings.productive_pct / 100
  if (productiveHours > 0) $('#profit-month-productive_hours_month').value = String(Math.round(productiveHours * 100) / 100)
  calculate(); monthly()
}
