import {actualCostEvidencePanel,mountActualCostEvidence} from './actual-cost-evidence.js'
import { enumHtml } from '../shared/display-labels.js'
import { t as px, th as pxh } from '../i18n.js'
/* Hallmark · pre-emit critique: P4 H4 E4 S5 R5 V4 */
import { api, $, $$, esc, money, setPage, toast, modal, closeModal, go, shopLocale, routeToken, routeIsCurrent, fmtDate, fmtTime, empty } from '../core.js'
let seq = 0

const CT_EN={
 title:'Recorded route time (review)',intro:'Recorded spans from production tasks, not verified paid labor. Only positive, closed, same-employee spans without time overlap contribute. Paused spans are shown separately. No rates or cost records are changed.',refresh:'Refresh evidence',loading:'Checking recorded sessions…',empty:'No route sessions recorded for this order.',failed:'Could not check the complete route history. No duration is assumed.',total:'Measurable recorded person-time',finish:'Time before completion reports',pause:'Time before pauses',actor:'Employee who started the task',route:'Rule identity',plans:'Released routes',sessions:'Sessions',open:'Open',invalid:'Invalid timestamp',zero:'Zero duration',overlap:'Overlapping work',outside:'Overlap outside this order',mismatch:'Closed by a different employee',unknown:'Unidentified employee',review:'Evidence flags (may coincide)',details:'Details',noMeasure:'No measurable interval',seconds:'{count} s',minutes:'{count} min'
}
const CT=(k,v)=>px('prod-extra.costing.routeTime.'+k,CT_EN[k],v),CTH=(k,v)=>esc(CT(k,v))
const duration=n=>n>0?CTH('minutes',{count:N(n/60)})+' · '+CTH('seconds',{count:N(n)}):CTH('noMeasure')
function mountRecordedTime(id,token){
 const root=$('#cost-route-time');if(!root)return
 const box=root.querySelector('[data-time-results]'),btn=root.querySelector('[data-time-refresh]')
 let seq=0,loaded=false
 const alive=()=>root.isConnected&&routeIsCurrent(token)
 async function load(){
  const turn=++seq;box.innerHTML=CTH('loading');btn.disabled=true
  try{
   const r=await api.get('/api/costing/jobs/'+encodeURIComponent(id)+'/recorded-time')
   if(!alive()||turn!==seq)return
   if(Number(id)!==r.job_id)throw Error('wrong order')
   loaded=true
   box.innerHTML=r.rows.length?`<p><strong>${CTH('total')}: ${duration(r.total_seconds)}</strong></p><p class="dim">${CTH('sessions')}: ${N(r.selected_sessions)} · ${CTH('plans')}: ${N(r.plan_count)}</p>`+r.rows.map(g=>`<article class="prod-task"><div><strong>${esc(g.actor_names.join(' / ')||CT('unknown'))} (#${esc(g.actor_id)}) · ${esc(g.title)}</strong><p class="dim">${CTH('route')}: ${esc(g.department_id)} / ${esc(g.operation_id)} · ${esc(g.ruleset_id)} v${esc(g.ruleset_revision)} · <code title="${esc(g.ruleset_sha256)}">${esc(g.ruleset_sha256.slice(0,12))}</code></p><p>${CTH('finish')}: ${duration(g.finish_seconds)} · ${CTH('pause')}: ${duration(g.pause_seconds)}</p><details><summary>${CTH('review')}</summary><p>${CTH('sessions')}: ${N(g.closed+g.open)} · ${CTH('open')}: ${N(g.open)} · ${CTH('invalid')}: ${N(g.invalid_time)} · ${CTH('zero')}: ${N(g.zero_time)} · ${CTH('overlap')}: ${N(g.overlapping)} · ${CTH('outside')}: ${N(g.overlapping_outside)} · ${CTH('mismatch')}: ${N(g.actor_mismatch)} · ${CTH('unknown')}: ${N(g.unknown_actor)}</p></details></div></article>`).join(''):CTH('empty')
  }catch(e){if(alive()&&turn===seq)box.innerHTML='<p role="alert">'+CTH('failed')+'</p>'}
  finally{if(alive()&&turn===seq)btn.disabled=false}
 }
 btn.onclick=load;root.addEventListener('toggle',()=>{if(root.open&&!loaded&&!btn.disabled)load()})
}

const R=(k,f,v)=>px('settings-extra.management.'+k,f,v),RH=(k,f,v)=>pxh('settings-extra.management.'+k,f,v)
const N=n=>new Intl.NumberFormat(shopLocale(),{maximumFractionDigits:2}).format(n)
const enteredNumber=n=>new Intl.NumberFormat(shopLocale(),{maximumFractionDigits:20}).format(n)
// Localize only the built-in decoration labels; keep custom methods and names untouched.
const methodHtml=m=>enumHtml('decoration',m==='Screen printing'?'Screen Print':m)
function denied(){
  if(window.__me?.can_manage!==false)return false
  setPage(R('costRecords','Cost records'))
  $('#view').innerHTML=empty('alert',R('managerOnly','Manager access required'),R('managerOnlyHelp','Financial reports are available to managers.'))
  return true
}
const field = (name, title, value = '', type = 'number') => {
  const id = 'cost-field-' + ++seq
  return `<label class="field" for="${id}">${esc(title)}<input id="${id}" class="input" name="${name}" type="${type}" value="${esc(value ?? '')}" ${type === 'number' ? 'min="0" step="any"' : ''}></label>`
}
const data = (f) => Object.fromEntries(new FormData(f))
const num = (v) => (v.trim() === '' ? null : Number(v))
export async function costingSettingsView() {
  if(denied())return
  const d = await api.get('/api/costing/config'),
    s = d.settings
  setPage(
    px("prod-extra.costing.shop-costs-machines","Shop costs & machines"),
    ("<a class=\"btn ghost\" href=\"#/costing\">" + pxh("prod-extra.costing.cost-comparison","Cost comparison") + "</a>"),
    ("<a href=\"#/roi\">" + pxh("prod-extra.costing.profitability","Profitability") + "</a> /")
  )
  $('#view').innerHTML =
    `<div class="stack production-page"><p>${pxh("prod-extra.costing.set-the-costs-and-output-your-shop-actually-runs-machine-cost-exclud","Set the costs and output your shop actually runs. Machine cost excludes employee pay and shared shop overhead. Saved operations keep their rate snapshot when these settings change.")}</p><section class="card card-b"><h2>${pxh("prod-extra.costing.shop-capacity-overhead","Shop capacity & overhead")}</h2><form id="cost-settings"><div class="prod-fields">${field('hours_day', px("prod-extra.costing.shop-hours-per-day","Shop hours per day"), s.hours_day)}${field('days_week', px("prod-extra.costing.working-days-per-week","Working days per week"), s.days_week)}${field('overhead_month', px("prod-extra.costing.shared-overhead-per-month","Shared overhead per month"), s.overhead_month)}${field('productive_pct', px("prod-extra.costing.productive-machine-time","Productive machine time (%)"), s.productive_pct)}</div><p class="dim">${pxh("prod-extra.costing.overhead-explanation","Overhead is spread over active machines’ scheduled productive hours. Current allocation: {allocation}. Avoid counting the same cost in machine costs and overhead.",{allocation:d.overhead_rate===null?px("prod-extra.costing.add-a-machine-first","Add a machine first"):px("prod-extra.costing.overhead-rate","{rate} per productive machine hour",{rate:money(d.overhead_rate)})})}</p><h3>${pxh("prod-extra.costing.employee-loaded-hourly-costs","Employee loaded hourly costs")}</h3><p class="dim">${pxh("prod-extra.costing.include-wage-and-employer-costs-these-settings-require-manager-acces","Include wage and employer costs. These settings require manager access.")}</p><div class="prod-fields">${d.members
      .filter((m) => m.status === 'active')
      .map((m) =>
        field('member_' + m.id, m.name, d.employees.find((r) => r.member_id === m.id)?.hourly_cost ?? '')
      )
      .join(
        ''
      )}</div><button class="btn">${pxh("prod-extra.costing.save-shop-costs","Save shop costs")}</button></form></section><section class="card card-b"><div class="row"><h2>${pxh("prod-extra.costing.machines-workstations","Machines / workstations")}</h2><button class="btn" id="cost-add-machine">${pxh("prod-extra.costing.add-machine","Add machine")}</button></div>${d.machines.map((m) => `<div class="prod-task"><div><strong>${esc(m.name)}</strong> · ${methodHtml(m.method)}${!m.active?' · '+pxh('prod-extra.costing.machineArchived','Archived'):''}<p class="dim">${pxh('prod-extra.costing.machineRateLine','{output} units/hour · {setup} min setup · {hours} hours/week · {cost}/hour',{output:enteredNumber(m.output_hour),setup:enteredNumber(m.setup_minutes),hours:enteredNumber(m.hours_week),cost:money(m.hourly_cost)})}</p></div><button class="btn ghost" data-machine="${m.id}">${pxh("prod-extra.costing.edit","Edit")}</button></div>`).join('') || ("<p>" + pxh("prod-extra.costing.add-each-press-embroidery-machine-dtf-station-or-finishing-workstati","Add each press, embroidery machine, DTF station or finishing workstation.") + "</p>")}</section></div>`
  $('#cost-settings').onsubmit = async (e) => {
    e.preventDefault()
    const f = data(e.target)
    try {
      await api.put('/api/costing/config', {
        settings: Object.fromEntries(
          ['hours_day', 'days_week', 'overhead_month', 'productive_pct'].map((k) => [k, num(f[k])])
        ),
        employees: d.members
          .filter((m) => m.status === 'active' && f['member_' + m.id]?.trim())
          .map((m) => ({ member_id: m.id, hourly_cost: num(f['member_' + m.id]) }))
      })
      toast(px("prod-extra.costing.shop-costs-saved","Shop costs saved"))
      costingSettingsView()
    } catch (err) {
      toast(err.message, true)
    }
  }
  $('#cost-add-machine').onclick = () => machineForm(null, s)
  $$('[data-machine]').forEach(
    (b) =>
      (b.onclick = () =>
        machineForm(
          d.machines.find((m) => m.id === +b.dataset.machine),
          s
        ))
  )
}
function machineForm(m, s) {
  modal({
    title:m?R('editMachine','Edit machine'):R('addMachine','Add machine'),
    body: `<form id="cost-machine"><div class="prod-fields">${field('name', px("display-labels.cost.machine-name","Machine / workstation name"), m?.name || '', 'text')}${field('method', px("display-labels.cost.method","Decoration method"), m?.method || 'Screen printing', 'text')}${field('hourly_cost', px("display-labels.cost.hourly","Machine operating cost / hour"), m?.hourly_cost ?? 0)}${field('output_hour', px("display-labels.cost.output","Expected finished units / hour"), m?.output_hour ?? '')}${field('setup_minutes', px("display-labels.cost.setup-minutes","Setup minutes per run"), m?.setup_minutes ?? 0)}${field('hours_week', px("display-labels.cost.hours-week","Scheduled hours / week"), m?.hours_week ?? s.hours_day * s.days_week)}</div><label><input type="checkbox" name="active" ${m?.active === 0 ? '' : 'checked'}> ${pxh("prod-extra.costing.active-machine","Active machine")}</label></form>`,
    footer: ("<button class=\"btn\" id=\"cost-save-machine\">" + pxh("prod-extra.costing.save-machine","Save machine") + "</button>"),
    onMount: (bg) =>
      ($('#cost-save-machine', bg).onclick = async () => {
        const f = data($('#cost-machine', bg))
        try {
          await api.req(m ? 'PUT' : 'POST', '/api/costing/machines' + (m ? '/' + m.id : ''), {
            ...f,
            active: !!f.active,
            revision: m?.revision,
            ...Object.fromEntries(
              ['hourly_cost', 'output_hour', 'setup_minutes', 'hours_week'].map((k) => [k, num(f[k])])
            )
          })
          closeModal()
          costingSettingsView()
        } catch (e) {
          toast(e.message, true)
        }
      })
  })
}
export async function jobCostingView(id) {
  if(denied())return
  const token=routeToken()
  const [d,c]=await Promise.all([api.get(`/api/costing/jobs/${id}`),api.get('/api/costing/config')])
  if(!routeIsCurrent(token))return
  const recorded=d.operations.filter(o=>o.actual_minutes!==null),planned=d.operations.filter(o=>o.actual_minutes===null)
  setPage(
    `${d.job.job_number} · ${px("display-labels.cost.job-margin","Job margin")}`,
    ("<a class=\"btn ghost\" href=\"#/costing/settings\">" + pxh("prod-extra.costing.cost-settings","Cost settings") + "</a>"),
    `<a href="#/jobs/${id}">${pxh("prod-extra.costing.job","Job")}</a> /`
  )
  $('#view').innerHTML =
    `<div class="stack production-page"><h2>${esc(d.job.title)}</h2><div class="card card-b"><div class="prod-toolbar"><div>${pxh("prod-extra.costing.net-sales-before-tax","Net sales before tax")}<h2>${money(d.revenue)}</h2></div><div>${pxh("prod-extra.costing.modeled-total-cost","Modeled total cost")}<h2>${money(d.cost)}</h2></div><div>${RH('modeledProfit','Modeled profit')}<h2>${d.margin===null?'—':money(d.profit)}</h2></div><div>${RH('modeledMargin','Modeled margin')}<h2>${d.margin === null ? '—' : N(d.margin) + '%'}</h2></div></div><p class="dim">${enumHtml("cost-basis",d.basis)} · ${enumHtml("cost-basis",d.material_basis)}. ${RH('jobCostScope','This is a cost model, not an actual profit statement. Entered cost amounts are not verified payments. Route task sessions and stock transactions are not included automatically; saved operation rates include shared overhead.')}</p><div class="prod-toolbar"><div>${RH('recordedTime','Recorded operation time')}<h3>${recorded.length?RH('minutes','{count} min',{count:N(recorded.reduce((sum,o)=>sum+o.actual_minutes,0))}) : '—'}</h3></div><div>${RH('plannedOnly','Operations with planned time only')}<h3>${N(planned.length)}</h3></div></div></div>${actualCostEvidencePanel()}<details id="cost-route-time" class="card card-b"><summary>${CTH("title")}</summary><p class="dim">${CTH("intro")}</p><button type="button" class="btn ghost" data-time-refresh>${CTH("refresh")}</button><div data-time-results role="status"></div></details><section class="card card-b"><h3>${pxh("prod-extra.costing.materials-other-costs","Materials & other costs")}</h3><form id="cost-job"><label><input name="customer_supplied" type="checkbox" ${d.customer_supplied ? 'checked' : ''}> ${pxh("prod-extra.costing.customer-supplies-garments-blank-cost-0","Customer supplies garments (blank cost = 0)")}</label><div class="prod-fields">${field('material_cost', px("display-labels.cost.material","Total garment cost (blank = quote/catalog estimate)"), d.material_cost)}${field('consumable_cost', px("display-labels.cost.consumable","Decoration supplies / outside decoration (blank = estimate)"), d.consumable_cost)}${field('other_cost', px("display-labels.cost.other","Other job costs: freight, fees, outside work"), d.other_cost)}</div><p>${pxh("display-labels.cost.breakdown","Materials {materials} · Operations {operations} · Decoration {consumables} · Other {other}",{materials:money(d.breakdown.materials),operations:money(d.breakdown.operations),consumables:money(d.breakdown.consumables),other:money(d.breakdown.other)})}</p><p class="dim">${enumHtml("cost-basis",d.consumable_basis)} ${pxh("display-labels.cost.labor-warning","Do not include outside labor again as an in-house operation.")}</p><button class="btn">${pxh("prod-extra.costing.save-job-costs","Save job costs")}</button></form></section><section class="card card-b"><div class="row"><h3>${pxh("prod-extra.costing.runs-by-machine-employee","Runs by machine & employee")}</h3><button class="btn" id="cost-add-operation">${pxh("prod-extra.costing.add-operation","Add operation")}</button></div><p class="dim">${pxh("prod-extra.costing.record-each-run-once-minutes-include-setup-and-work-time-rate-snapsh","Record each run once. Minutes include setup and work time. Rate snapshots keep historical costs stable. Until all runs and costs are entered, this is a partial model.")}</p>${d.operations.map((o) => `<div class="prod-task"><div><strong>${esc(o.machine_name)}</strong> · ${esc(o.employee_name)} · ${methodHtml(o.method)}<p>${pxh("display-labels.cost.planned-run","{units} units planned · {minutes} min planned",{units:N(o.units),minutes:N(o.planned_minutes)})} · ${o.actual_minutes === null ? pxh("display-labels.cost.no-time","No time recorded") : pxh("display-labels.cost.recorded-run","{minutes} min recorded · {good} good units",{minutes:N(o.actual_minutes),good:N(o.good_units)})}</p><p>${money(o.cost)} · ${enumHtml("cost-basis",o.basis)}${o.output_hour !== null ? ' · ' + pxh("display-labels.cost.output-hour","{count} good units/hour",{count:N(o.output_hour)}) : ''}</p></div><div class="prod-actions"><button class="btn ghost" data-operation="${o.id}">${pxh("prod-extra.costing.record-correct","Record / correct")}</button><button class="btn ghost" data-void-operation="${o.id}">${pxh("prod-extra.costing.void","Void")}</button></div></div>`).join('') || ("<p>" + pxh("prod-extra.costing.no-machine-runs-yet-the-legacy-labor-estimate-is-used-until-you-add","No machine runs yet. The legacy labor estimate is used until you add operations.") + "</p>")}</section><details class="card card-b"><summary>${pxh("prod-extra.costing.cost-history","Cost history")}</summary>${d.events.map((e) => `<p>${esc(fmtDate(e.created_at))} ${esc(fmtTime(e.created_at))} · ${esc(e.actor)}<br><small>${esc(e.detail)}</small></p>`).join('')}</details></div>`
  mountRecordedTime(id,token)
  mountActualCostEvidence(id,token)
  $('#cost-job').onsubmit = async (e) => {
    e.preventDefault()
    const f = data(e.target)
    try {
      await api.put(`/api/costing/jobs/${id}`, {
        revision: d.revision,
        customer_supplied: !!f.customer_supplied,
        material_cost: num(f.material_cost),
        consumable_cost: num(f.consumable_cost),
        other_cost: num(f.other_cost)
      })
      toast(px("prod-extra.costing.job-cost-basis-saved","Job cost basis saved"))
      jobCostingView(id)
    } catch (err) {
      toast(err.message, true)
    }
  }
  $('#cost-add-operation').onclick = () => operationForm(id, d, c, null)
  $$('[data-void-operation]').forEach(
    (b) =>
      (b.onclick = () =>
        modal({
          title: px("prod-extra.costing.void-incorrect-operation","Void incorrect operation"),
          body: ("<label class=\"field\">" + pxh("prod-extra.costing.reason","Reason") + "<input id=\"cost-void-reason\" class=\"input\" maxlength=\"120\"></label><p>" + pxh("prod-extra.costing.the-original-record-stays-in-cost-history","The original record stays in cost history.") + "</p>"),
          footer: ("<button class=\"btn\" id=\"cost-void-confirm\">" + pxh("prod-extra.costing.void-operation","Void operation") + "</button>"),
          onMount: (bg) =>
            ($('#cost-void-confirm', bg).onclick = async () => {
              try {
                await api.post(`/api/costing/jobs/${id}/operations/${b.dataset.voidOperation}/void`, {
                  revision: d.revision,
                  reason: $('#cost-void-reason', bg).value
                })
                closeModal()
                jobCostingView(id)
              } catch (e) {
                toast(e.message, true)
              }
            })
        }))
  )
  $$('[data-operation]').forEach(
    (b) =>
      (b.onclick = () =>
        operationForm(
          id,
          d,
          c,
          d.operations.find((o) => o.id === +b.dataset.operation)
        ))
  )
}
function operationForm(id, d, c, o) {
  if (!c.machines.some((m) => m.active)) {
    toast(px("prod-extra.costing.add-a-machine-and-employee-hourly-costs-first","Add a machine and employee hourly costs first."))
    go('/costing/settings')
    return
  }
  modal({
    title: o ? 'Record or correct operation' : 'Plan an operation',
    wide: true,
    body: `<form id="cost-op"><div class="prod-fields"><label class="field">${pxh("prod-extra.costing.machine","Machine")}<select name="machine_id" class="input">${c.machines
      .filter((m) => m.active)
      .map(
        (m) => `<option value="${m.id}" ${m.id === o?.machine_id ? 'selected' : ''}>${esc(m.name)}</option>`
      )
      .join(
        ''
      )}</select></label><label class="field">${pxh("prod-extra.costing.employee","Employee")}<select name="member_id" class="input">${c.members
      .filter((m) => m.status === 'active')
      .map(
        (m) => `<option value="${m.id}" ${m.id === o?.member_id ? 'selected' : ''}>${esc(m.name)}</option>`
      )
      .join(
        ''
      )}</select></label>${field('units', px("display-labels.cost.units","Units in this run"), o?.units ?? '')}${field('planned_minutes', px("display-labels.cost.planned-minutes","Planned minutes (blank = machine output + setup)"), o?.planned_minutes)}${field('actual_minutes', px("display-labels.cost.actual-minutes","Actual minutes including setup (blank = not recorded)"), o?.actual_minutes)}${field('good_units', px("display-labels.cost.good-units","Good units completed (blank = not recorded)"), o?.good_units)}</div><label class="field">${o ? pxh("prod-extra.costing.correction-reason","Correction reason") : pxh("prod-extra.costing.notes","Notes")}<textarea class="input" name="note" maxlength="1000"></textarea></label></form>`,
    footer: ("<button class=\"btn\" id=\"cost-save-op\">" + pxh("prod-extra.costing.save-operation","Save operation") + "</button>"),
    onMount: (bg) =>
      ($('#cost-save-op', bg).onclick = async () => {
        const f = data($('#cost-op', bg))
        try {
          await api.req(o ? 'PUT' : 'POST', `/api/costing/jobs/${id}/operations${o ? '/' + o.id : ''}`, {
            revision: d.revision,
            note: f.note,
            ...Object.fromEntries(
              ['machine_id', 'member_id', 'units', 'planned_minutes', 'actual_minutes', 'good_units'].map(
                (k) => [k, num(f[k])]
              )
            )
          })
          closeModal()
          jobCostingView(id)
        } catch (e) {
          toast(e.message, true)
        }
      })
  })
}
export async function costingView(){
  if(denied())return
  const token=routeToken(),query=new URLSearchParams(location.hash.split('?')[1]||'')
  setPage(px('prod-extra.costing.production-cost-comparison','Production cost comparison'),`<a class="btn" href="#/costing/settings">${pxh("prod-extra.costing.shop-costs-machines","Shop costs & machines")}</a><a class="btn ghost" href="#/reports">${RH('backReports','View financial reports')}</a>`)
  $('#view').innerHTML=`<p role="status">${RH('loadingCosts','Loading cost records…')}</p>`
  let d
  try{d=await api.get('/api/costing/comparison?'+query.toString())}
  catch(e){if(routeIsCurrent(token))$('#view').innerHTML=`<p role="alert">${e.status===403?RH('managerOnlyHelp','Financial reports are available to managers.'):RH('retryModel','Refresh to try again.')}</p>`;return}
  if(!routeIsCurrent(token))return
  const section=(k,title)=>{
    const rows=d[k]
    return `<section class="card card-b"><h2>${title}</h2>${rows.length?`<div style="overflow:auto"><table class="tbl"><thead><tr><th>${pxh("prod-extra.costing.name","Name")}</th><th>${RH('recordedHours','Recorded hours')}</th><th>${pxh("prod-extra.costing.good-units-hour","Good units/hour")}</th><th>${RH('plannedOnly','Operations with planned time only')}</th>${k==='employees'?'':`<th>${RH('rateCost','Rate-based cost, recorded + planned')}</th>`}</tr></thead><tbody>${rows.map(r=>`<tr><td>${k==='methods'?methodHtml(r.name):esc(r.name)}</td><td>${r.recorded_minutes>0?N(r.recorded_minutes/60):'—'}</td><td>${r.output_hour===null?'—':N(r.output_hour)}</td><td>${N(r.planned_operations)}</td>${k==='employees'?'':`<td>${money(r.cost)}</td>`}</tr>`).join('')}</tbody></table></div>`:`<p class="dim">${RH('noCostRuns','No saved operation records in this view.')}</p>`}</section>`
  }
  $('#view').innerHTML=`<div class="stack production-page"><section class="card card-b"><h2>${RH('costRecordTitle','Entered cost records, not accounts')}</h2><p>${RH('costRecordHelp','Only orders with saved cost records. Production output is based on explicitly recorded operation time and good units. Planned operations are counted separately. Production-route sessions and stock movements do not create cost records.')}</p><p class="dim">${RH('costEmployeeHelp','Recorded output is not a measure of quality or difficulty; compare similar work. Employee time is not payroll and does not establish an employee’s contribution to profit.')}</p></section>
  ${section('machines',px("prod-extra.costing.machines","Machines"))}
  ${section('employees',px("prod-extra.costing.employees","Employees"))}
  ${section('methods',px("prod-extra.costing.decoration-methods","Decoration methods"))}
  <section class="card card-b"><h2>${pxh("prod-extra.costing.jobs-with-cost-records","Jobs with cost records")}</h2><p class="dim">${pxh("prod-extra.costing.comparison-total","{count} jobs in comparison. All pages contribute to the totals above.",{count:N(d.pagination.total)})}</p>${d.jobs.length?d.jobs.map(j=>`<p><a href="#/costing/jobs/${j.job.id}">${esc(j.job.job_number)} · ${esc(j.job.title)}</a> · ${RH('modeledCost','Modeled production cost')}: ${money(j.cost)} · ${enumHtml("cost-basis",j.basis)}${j.margin===null?'':` · ${RH('modeledMargin','Modeled margin')}: ${N(j.margin)}%`}</p>`).join(''):`<p>${RH('noCostRuns','No saved operation records in this view.')}</p>`}${costPages(d.pagination,query)}</section></div>`
}

function costPages(p, query) {
  if (p.pages <= 1) return ''
  const link = (page, label) => {
    const q = new URLSearchParams(query)
    q.set('page', String(page))
    return `<a class="btn ghost" href="#/costing?${esc(q.toString())}">${label}</a>`
  }
  return `<nav class="prod-toolbar" aria-label="${pxh("prod-extra.costing.costed-job-pages","Costed job pages")}">${p.page > 1 ? link(p.page - 1, pxh("prod-extra.costing.previous","Previous")) : ''}<span>${RH('costPage','Page {page} of {total}',{page:N(p.page),total:N(p.pages)})}</span>${p.page < p.pages ? link(p.page + 1, pxh("prod-extra.costing.next","Next")) : ''}</nav>`
}
