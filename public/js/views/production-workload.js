import {planningSummary} from '../shared/task-planning.js'
import {api,$,esc,setPage,routeToken,routeIsCurrent,shopLocale,fmtDate} from '../core.js'
import {t} from '../i18n.js'
import {minorText,parseMinor} from '../shared/inventory-quantity.js'
const en={
 title:'Production planning',intro:'Current released route queue, department opening calendars and measured historical pace. These are separate indicators, not a production schedule or delivery forecast.',
 back:'Production',stats:'Actual statistics',calendar:'Work center calendars',loading:'Loading current queue…',refresh:'Update view',noQueue:'No incomplete released operations in this queue.',forbidden:'Only managers can view planning.',failed:'Could not load planning.',workload_limit:'The current queue exceeds the planning pilot size limit. No partial totals are shown.',workload_period:'Choose a calendar range up to 62 days and valid past UTC dates for observations.',stats_period:'Select up to 31 UTC days ending today or earlier.',
 currentQueue:'Current queue',checked:'Checked at {time}',queueHelp:'The queue is current at request time, not historical and not filtered by these dates. Legacy order tasks are separate; open them in Production.',
 calendarRange:'Opening calendar: period (local shop dates)',calFrom:'From',calTo:'To',paceRange:'Measured pace: past reporting period (UTC)',paceFrom:'From (UTC)',paceTo:'To (UTC)',
 summary:'{tasks} incomplete operation tasks · {plans} released routes',unknownPlans:'Routes needing integrity review',unknownHelp:'These routes could not be reconciled; no quantities or states were inferred.',unreleased:'Demand records without released routes',unreleasedHelp:'These active uncancelled records have no released route. Some may not need production. No department or workload is inferred.',
 from_stock:'Stock',manufactured:'Manufacturing',purchased:'Purchasing',
 ready:'Ready by dependencies, assigned',unassigned:'Needs assignee',blocked:'Waiting for prerequisites',running:'Running',held:'On hold',unverified:'Current specification not checked',runningHeld:'Recorded start remains open',stateHelp:'Ready indicates observed dependency readiness and an assignment only. It is not a reservation or authorization. Attached specifications are not revalidated in a broad queue; check the route card.',
 dept:'Work center',calendarMinutes:'Opening minutes',calendarHelp:'Hours from the exact mapped work-center calendar, not staffed or equipment capacity. Not subtracted from the queue.',
 unmapped:'No exact work center mapping',archived:'Work center archived',not_configured:'Calendar not saved',timezone_changed:'Timezone changed or missing',transition_unknown:'Timezone transition: total unavailable',unavailable:'Calendar unavailable',
 operation:'Operation',revision:'Rules version {n}',remaining:'Reported remaining operation quantity',readingHelp:'How to read these indicators',quantityHelp:'Totals are per exact operation, rules version and unit. Do not add across operations as unique finished pieces.',
 pace:'Observed elapsed pace',paceUnavailable:'Observation report unavailable',paceMissing:'No comparable valid report',paceInsufficient:'Insufficient comparable observations',paceSample:'{sessions} eligible sessions · {routes} released routes',paceMinimum:'Minimum: {sessions} sessions and {routes} routes',paceHelp:'Median elapsed time per reported good unit, exact operation/rule version/unit, only routes not currently held. Never multiplied into a duration or available capacity.',
 seconds:'s',minutes:'min',hours:'h',taskList:'Open route tasks ({n})',route:'Open route',dependency:'Dependency quantity bound',nextCheck:'Check route card',assigned:'Assigned',notAssigned:'Unassigned',rush:'Rush',
}
Object.assign(en,{"normTitle": "Manual planning norm", "normNo": "No norm configured", "normDisabled": "Norm disabled", "normUnavailable": "Norm estimate unavailable", "normRequired": "Indicative required effort", "normSetup": "Setup per not-yet-started task, minutes", "normPerUnit": "Processing minutes per unit", "normVersion": "Norm version {n}", "normPartial": "Incomplete estimate — no overall total", "normUnstarted": "Unstarted tasks: setup + remaining processing", "normStarted": "Previously started: processing remainder only; setup status unknown", "normExcluded": "Held or unverified tasks excluded: {n}", "normEdit": "Configure norm and history", "normScope": "Exact scope: {unit}, decimal precision {precision}. Changes apply only to this saved operation and rule version.", "normMethod": "Setup × unopened tasks + minutes per unit × reported remaining quantity. Started tasks exclude unknown setup; elapsed time is not subtracted. Held or unverified tasks are excluded. This estimates required effort, not dates, staffing, utilization or cost; do not combine parallel stages or subtract it from opening minutes.", "normReason": "Reason for this norm version", "normSave": "Save norm version", "normDisable": "Disable norm", "normHistory": "Show norm history", "normHistoryEmpty": "No saved versions yet.", "normHistoryMore": "Latest 50 versions shown.", "normActive": "Active", "normSaved": "Manual norm saved. No route or task was changed.", "normError": "Could not save the norm. Check exact scope, minute values, reason and current version.", "normHistoryError": "Could not load norm history.", "normFormat": "Use up to three decimal places in minutes; setup may be zero, processing must be positive."})
Object.assign(en,{"normLibrary": "Saved norms (including completed queues)", "normLibraryLoad": "Open saved norms", "normLibraryEmpty": "No saved norms. Configure one from a current operation card.", "normLibraryHint": "Saved configuration only, not current workload estimates.", "normPrevious": "Previous", "normNext": "Next", "normPage": "Page {n}"})
Object.assign(en,{"normValues":"Setup: {setup} min/task · processing: {per} min/{unit}"})
Object.assign(en,{filterPeriods:'Reporting periods',applyPeriods:'Apply periods',refreshQueue:'Refresh current queue',appliedPeriods:'Calendar: {calendar} · Observations: {pace}'})
Object.assign(en,{
 windowTitle:'Planned window checks',windowHelp:'Each incomplete task: remaining opening time, and whether it covers the manual norm for one hypothetical serial resource. Staffing, equipment, other tasks and customer dates are not modeled. Not a forecast or confirmed date.',
 window_no_window:'No window assigned',window_elapsed:'Planned window already elapsed',window_outside_period:'Remaining window outside selected dates',window_unknown_calendar:'Calendar unavailable',window_unknown_timezone:'Timezone changed or unavailable',window_closed:'No opening time left in window',window_excluded:'On hold or specification unverified',window_started:'Task started; remaining setup unknown',window_unknown_norm:'Applicable norm estimate unavailable',window_short_if_serial:'One serial resource would be insufficient by norm',window_fits_if_serial:'Fits one serial resource hypothetically',windowOpening:'Remaining opening minutes',windowRequired:'Norm effort (version {n})',windowWait:'Waiting for prerequisites now: {n}',windowDependency:'Currently limited by prerequisites',windowOrder:'Full prerequisite windows overlap intended start: {n} tasks',windowOrderTask:'Full prerequisites planned to end after this start: {n}',
})
const T=(k,v)=>t('production-stats.workload.'+k,en[k]??k,v),H=(k,v)=>esc(T(k,v)),E=x=>esc(x??'')
const checked=r=>new Intl.DateTimeFormat(shopLocale(),{dateStyle:'medium',timeStyle:'short',hourCycle:'h23',timeZone:r.calendar_period.timezone||'UTC'}).format(new Date(r.as_of))+' · '+(r.calendar_period.timezone||'UTC')
const nf=n=>new Intl.NumberFormat(shopLocale(),{maximumFractionDigits:2}).format(n)
const states=['ready','unassigned','blocked','running','held','unverified']
const qty=(n,g)=>minorText(n,g.precision,shopLocale().startsWith('ru')?',':'.')+' '+t('inventory.'+g.unit,g.unit)
const duration=n=>n>=3600?nf(n/3600)+' '+T('hours'):n>=60?nf(n/60)+' '+T('minutes'):n<0.01?'< '+nf(.01)+' '+T('seconds'):nf(n)+' '+T('seconds')
const badges=(counts,showAll=false)=>`<div class="workload-badges">${states.filter(k=>showAll||counts[k]>0).map(k=>`<span class="workload-badge workload-${k}"><strong>${E(nf(counts[k]||0))}</strong> ${H(k)}</span>`).join('')}</div>`
const paceFor=(g,period)=>{
 if(period.status!=='available')return H('paceUnavailable')
 const p=g.pace
 if(!p)return H('paceMissing')
 const sample=H('paceSample',{sessions:nf(p.eligible_sessions),routes:nf(p.released_routes)})
 const minimum=H('paceMinimum',{sessions:nf(p.minimum_sessions),routes:nf(p.minimum_routes)})
 return p.insufficient?`<strong>${H('paceInsufficient')}</strong><small>${sample} · ${minimum}</small>`:`<strong>${E(duration(p.median_seconds_per_unit))} / ${E(t('inventory.'+g.unit,g.unit))}</strong><small>${sample}</small>`
}
const taskLink=(uid,id)=>'#/production-execution/'+encodeURIComponent(uid)+(Number.isSafeInteger(id)?'?task='+id:'')
const normFields=['ruleset_id','ruleset_revision','ruleset_sha256','department_id','operation_id','unit','precision']
const normIdentity=g=>Object.fromEntries(normFields.map(k=>[k,g[k]]))
const minuteText=v=>minorText(v,3,shopLocale().startsWith('ru')?',':'.')+' '+T('minutes')
const normInput=v=>Number.isSafeInteger(v)?minorText(v,3,shopLocale().startsWith('ru')?',':'.'):''
let workloadFieldSerial=0
function normPanel(g){
 const fid="workload-norm-"+(++workloadFieldSerial)
 const n=g.norm,e=g.norm_estimate
 if(!e)return ''
 let result=''
 if(e.status==='complete')result=`<strong>${H('normRequired')}: ${E(minuteText(e.required_milli_minutes))}</strong>`
 else if(e.status==='partial')result=`<strong>${H('normPartial')}</strong>${e.unstarted_milli_minutes===null?'':`<small>${H('normUnstarted')}: ${E(minuteText(e.unstarted_milli_minutes))}</small>`}${e.started_variable_milli_minutes===null?'':`<small>${H('normStarted')}: ${E(minuteText(e.started_variable_milli_minutes))}</small>`}${e.excluded_tasks?`<small>${H('normExcluded',{n:nf(e.excluded_tasks)})}</small>`:''}`
 else result=`<strong>${H(e.status==='not_configured'?'normNo':e.status==='disabled'?'normDisabled':e.status==='registry'?'normLibraryHint':'normUnavailable')}</strong>`
 const identity=E(JSON.stringify(normIdentity(g)))
 return `<section class="workload-norm ${e.status==='not_configured'?'workload-norm-empty':''}"><small>${H('normTitle')}</small>${result}
 ${n?`<small>${H('normVersion',{n:n.revision})} · ${H(n.enabled?'normActive':'normDisabled')}</small><small>${H('normValues',{setup:normInput(n.setup_milli_minutes),per:normInput(n.per_unit_milli_minutes),unit:t('inventory.'+g.unit,g.unit)})}</small>`:''}
 <details><summary>${H('normEdit')}</summary><p class="dim">${H('normScope',{unit:t('inventory.'+g.unit,g.unit),precision:g.precision})}</p>${n?`<p class="dim">${E(n.reason)} · ${E(n.actor)} · ${E(fmtDate(n.created_at))}</p>`:''}<p class="dim">${H('normMethod')}</p>
 <form class="workload-norm-form" data-norm-identity="${identity}" data-norm-revision="${n?.revision??0}">
 <div class="workload-norm-fields"><label class="workload-field" for="${fid}-setup">${H('normSetup')}<input class="input" id="${fid}-setup" aria-describedby="${fid}-format" type="text" inputmode="decimal" maxlength="24" name="setup" value="${E(normInput(n?.setup_milli_minutes))}" required></label>
 <label class="workload-field" for="${fid}-per">${H('normPerUnit')} (${E(t('inventory.'+g.unit,g.unit))})<input class="input" id="${fid}-per" aria-describedby="${fid}-format" type="text" inputmode="decimal" maxlength="24" name="per_unit" value="${E(normInput(n?.per_unit_milli_minutes))}" required></label></div>
 <small id="${fid}-format">${H('normFormat')}</small>
 <label class="workload-field" for="${fid}-reason">${H('normReason')}<input class="input" id="${fid}-reason" name="reason" maxlength="500" required></label>
 <div class="workload-norm-actions"><button type="submit" class="btn primary" value="save">${H('normSave')}</button>${n?.enabled?'<button type="submit" class="btn ghost" value="disable" formnovalidate>'+H('normDisable')+'</button>':''}<button type="button" class="btn ghost" data-norm-history>${H('normHistory')}</button></div><p class="dim" data-norm-message role="status"></p><div data-norm-history-result></div></form></details></section>`
}
function showNormHistory(rows){
 if(!rows.history.length)return '<p>'+H('normHistoryEmpty')+'</p>'
 return `<ul class="workload-norm-history">${rows.history.map(n=>`<li><strong>${H('normVersion',{n:n.revision})} · ${H(n.enabled?'normActive':'normDisabled')}</strong><br>${H('normSetup')}: ${E(normInput(n.setup_milli_minutes))} · ${H('normPerUnit')}: ${E(normInput(n.per_unit_milli_minutes))}<br>${E(n.reason)} · ${E(n.actor)} · ${E(fmtDate(n.created_at))}</li>`).join('')}</ul>${rows.history_truncated?'<p>'+H('normHistoryMore')+'</p>':''}`
}
const libraryPanel=()=>`<details class="card card-b workload-norm-library"><summary>${H('normLibrary')}</summary><p class="dim">${H('normLibraryHint')}</p><button class="btn ghost" type="button" data-norm-library="1">${H('normLibraryLoad')}</button><div data-norm-library-results></div></details>`
function libraryRows(r){
 return `${r.rows.length?r.rows.map(row=>`<section class="workload-norm-library-row"><strong>${E(row.identity.title)}</strong><p class="dim">${E(row.identity.department_id)} · ${H('revision',{n:row.identity.ruleset_revision})} · ${E(row.identity.ruleset_sha256.slice(0,8))} · ${E(t('inventory.'+row.identity.unit,row.identity.unit))}</p>${row.available?normPanel({...row.identity,norm:row.norm,norm_estimate:{status:'registry'}}):'<p>'+H('normUnavailable')+'</p>'}</section>`).join(''):'<p>'+H('normLibraryEmpty')+'</p>'}
 <div class="workload-norm-actions">${r.page>1?`<button class="btn ghost" type="button" data-norm-library="${r.page-1}">${H('normPrevious')}</button>`:''}<span>${H('normPage',{n:r.page})}</span>${r.more?`<button class="btn ghost" type="button" data-norm-library="${r.page+1}">${H('normNext')}</button>`:''}</div>`
}
const reviewOrder=['elapsed','closed','short_if_serial','no_window','unknown_calendar','unknown_timezone','unknown_norm','excluded','started','outside_period','fits_if_serial']
const reviewPanel=d=>d.window_review?`<section class="card card-b workload-window-review"><h3>${H('windowTitle')}</h3><div class="workload-badges">${reviewOrder.filter(k=>d.window_review.counts[k]>0).map(k=>`<span class="workload-badge review-${k}"><strong>${E(nf(d.window_review.counts[k]))}</strong> ${H('window_'+k)}</span>`).join('')}</div>${d.window_review.dependency_wait?`<p>${H('windowWait',{n:nf(d.window_review.dependency_wait)})}</p>`:''}${d.window_review.full_window_overlap_tasks?`<p>${H('windowOrder',{n:nf(d.window_review.full_window_overlap_tasks)})}</p>`:''}<details><summary>${H('readingHelp')}</summary><p class="dim">${H('windowHelp')}</p></details></section>`:''
const reviewTask=(r,overlaps)=>r?`<div class="workload-window-task review-${E(r.status)}"><strong>${H('window_'+r.status)}</strong>${r.opening_milli_minutes===null?'':`<small>${H('windowOpening')}: ${E(minuteText(r.opening_milli_minutes))}</small>`}${r.required_milli_minutes===null?'':`<small>${H('windowRequired',{n:r.norm_revision})}: ${E(minuteText(r.required_milli_minutes))}</small>`}${r.dependency_wait?`<small>${H('windowDependency')}</small>`:''}${overlaps?`<small>${H('windowOrderTask',{n:nf(overlaps)})}</small>`:''}</div>`:''
const operation=(g,period)=>`<article class="card card-b workload-operation"><div class="workload-op-head"><div><h3>${E(g.title)}</h3><p class="dim">${H('operation')}: ${E(g.operation_id)} · ${H('revision',{n:g.ruleset_revision})} · <span title="${E(g.ruleset_id+' / '+g.ruleset_sha256)}">${E(g.ruleset_sha256.slice(0,8))}</span></p></div><div class="workload-remaining"><small>${H('remaining')}</small><strong>${E(qty(g.remaining_minor,g))}</strong></div></div>
 ${badges(g.task_counts)}<div class="workload-pace"><small>${H('pace')}</small>${paceFor(g,period)}</div>${normPanel(g)}
 <details><summary>${H('taskList',{n:nf(g.tasks.length)})}</summary><div class="workload-tasks">${g.tasks.map(r=>`<div class="workload-task"><div><a href="${taskLink(r.demand_uid)}"><strong>${E(r.job_number)}</strong></a> ${r.rush?'<strong class="workload-rush">'+H('rush')+'</strong>':''}<p>${E(r.item_name)} · ${E(r.sku)}</p><span class="dim">${H(r.assigned?'assigned':'notAssigned')}</span></div><div><strong>${H(r.state)}</strong>${r.running&&r.state!=='running'?'<p>'+H('runningHeld')+'</p>':''}<p>${E(qty(r.remaining_minor,g))}</p><small>${r.dependency_minor===null?H('nextCheck'):H('dependency')+': '+E(qty(r.dependency_minor,g))}</small>${planningSummary(r.planned_window,r.actual_started_at,r.actual_last_report_at)}${reviewTask(r.window_review,r.full_window_overlaps)}</div><a class="btn ghost" href="${taskLink(r.demand_uid,r.task_id)}">${H('route')}</a></div>`).join('')}</div></details></article>`
export function renderWorkload(r){
 const sourceRows=['from_stock','manufactured','purchased'].map(source=>`<span><strong>${E(nf(r.unreleased.find(x=>x.source===source)?.n??0))}</strong> ${H(source)}</span>`).join('')
 const unavailable=r.unavailable_plans.length?`<section class="card card-b workload-unknown"><h3>${H('unknownPlans')} · ${E(nf(r.unavailable_plans.length))}</h3><p>${H('unknownHelp')}</p><ul>${r.unavailable_plans.map(p=>`<li><a href="${taskLink(p.demand_uid)}">${E(p.job_number)}</a></li>`).join('')}</ul></section>`:''
 return `<section class="card card-b"><h2>${H('currentQueue')}</h2><p>${H('summary',{tasks:nf(r.task_count),plans:nf(r.plan_count)})}</p><small class="dim">${H('checked',{time:checked(r)})}</small>${badges(r.task_counts,true)}<p class="dim">${H('queueHelp')} ${H('stateHelp')}</p></section>
 <section class="card card-b workload-unreleased"><h3>${H('unreleased')}</h3><div>${sourceRows}</div><p class="dim">${H('unreleasedHelp')}</p></section>${unavailable}
 <details class="workload-reading"><summary>${H('readingHelp')}</summary><p class="dim">${H('quantityHelp')} ${H('calendarHelp')} ${H('paceHelp')}</p></details>
 ${libraryPanel()}
 ${r.departments.length?r.departments.map(d=>`<section class="workload-dept"><div class="card card-b workload-dept-head"><div><h2>${E(d.name)}</h2><span class="dim">${H('dept')}: ${E(d.department_id)}</span></div><div class="workload-cal"><small>${H('calendarMinutes')}</small><strong>${d.calendar.status==='current'?E(nf(d.calendar.minutes)):H(d.calendar.status)}</strong>${d.calendar.revision?'<small>#'+E(d.calendar.revision)+' · '+E(d.calendar.timezone)+'</small>':''}</div>${badges(d.task_counts)}</div>${reviewPanel(d)}${d.operations.map(g=>operation(g,r.pace_period)).join('')}</section>`).join(''):'<div class="card card-b">'+H('noQueue')+'</div>'}`
}
export async function productionWorkloadView(){
 const tok=routeToken(),current=()=>routeIsCurrent(tok),root=$('#view')
 if(!$('#production-workload-css')){const el=document.createElement('link');el.id='production-workload-css';el.rel='stylesheet';el.href='/css/production-workload.css';document.head.append(el)}
 setPage(T('title'),`<a class="btn ghost" href="#/production">${H('back')}</a><a class="btn ghost" href="#/production-stats">${H('stats')}</a><a class="btn ghost" href="#/production-rules">${H('calendar')}</a>`)
 if(window.__me?.can_manage!==true){root.innerHTML='<p role="alert">'+H('forbidden')+'</p>';return}
 const input=(key,label)=>`<label class="workload-field" for="workload-date-${key}">${H(label)}<input id="workload-date-${key}" name="${key}" class="input" type="date" required></label>`
 root.innerHTML=`<section class="stack workload-page"><p class="workload-notice">${H('intro')}</p>
 <div class="workload-toolbar"><details class="card card-b workload-filter-panel"><summary>${H('filterPeriods')} <small id="workload-periods"></small></summary><form id="workload-filter" class="workload-filters" hidden>
 <fieldset><legend>${H('calendarRange')}</legend>${input('from','calFrom')}${input('to','calTo')}<span id="workload-zone" class="dim"></span></fieldset>
 <fieldset><legend>${H('paceRange')}</legend>${input('pace_from','paceFrom')}${input('pace_to','paceTo')}</fieldset><button type="submit" class="btn primary">${H('applyPeriods')}</button></form></details><button type="button" id="workload-refresh" class="btn ghost">${H('refreshQueue')}</button></div>
 <p id="workload-status" role="status">${H('loading')}</p><div id="workload-results" class="stack"></div></section>`
 const form=root.querySelector('#workload-filter'),message=root.querySelector('#workload-status'),results=root.querySelector('#workload-results')
 let generation=0,appliedParams=''
 async function load(params='',preserveDraft=false){
  const gen=++generation
  results.innerHTML='';message.textContent=T('loading')
  try{
   const r=await api.get('/api/production/executions/workload'+params)
   if(!current()||gen!==generation)return false
   form.hidden=false
   const dates={from:r.calendar_period.from,to:r.calendar_period.to,pace_from:r.pace_period.from,pace_to:r.pace_period.to}
   appliedParams='?'+new URLSearchParams(dates)
   if(!preserveDraft)Object.entries(dates).forEach(([k,v])=>form.elements.namedItem(k).value=v)
   const date=v=>new Intl.DateTimeFormat(shopLocale(),{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(v+'T00:00:00Z'))
   root.querySelector('#workload-periods').textContent=T('appliedPeriods',{calendar:date(dates.from)+' – '+date(dates.to),pace:date(dates.pace_from)+' – '+date(dates.pace_to)})
   form.querySelector('#workload-zone').textContent=r.calendar_period.timezone||T('timezone_changed')
   message.textContent=''
   results.innerHTML=renderWorkload(r);return true
  }catch(e){if(!current()||gen!==generation)return;message.textContent=T(e.status===401||e.status===403?'forbidden':en[e.data?.code]?e.data.code:'failed')}
 }
 results.addEventListener('submit',async e=>{
  const target=e.target.closest('.workload-norm-form');if(!target)return
  e.preventDefault();if(!current()||target.dataset.busy==='1')return
  const getField=k=>target.elements.namedItem(k).value.trim(),reason=getField('reason'),disable=e.submitter?.value==='disable',feedback=target.querySelector('[data-norm-message]')
  const identity=JSON.parse(target.dataset.normIdentity),setup=parseMinor(getField('setup'),3),perUnit=parseMinor(getField('per_unit'),3)
  if(!reason||(!disable&&(setup===null||perUnit===null||perUnit<=0))){feedback.textContent=T('normError');return}
  const payload={identity,expected_revision:Number(target.dataset.normRevision),enabled:!disable,reason,...(disable?{}:{setup_milli_minutes:setup,per_unit_milli_minutes:perUnit})}
  target.dataset.busy='1';target.querySelectorAll('button,input').forEach(el=>el.disabled=true)
  try{
   await api.post('/api/production/operation-norm',payload)
   if(!current())return
   if(target.isConnected){const ok=await load(appliedParams,true);if(current()&&ok)message.textContent=T('normSaved')}
  }catch{if(target.isConnected)feedback.textContent=T('normError')}
  finally{if(target.isConnected){target.dataset.busy='0';target.querySelectorAll('button,input').forEach(el=>el.disabled=false)}}
 })
 results.addEventListener('click',async e=>{
  const libraryBtn=e.target.closest('[data-norm-library]')
  if(libraryBtn){
   const out=libraryBtn.closest('.workload-norm-library')?.querySelector('[data-norm-library-results]');if(!out)return
   libraryBtn.disabled=true
   try{const r=await api.get('/api/production/operation-norms?page='+encodeURIComponent(libraryBtn.dataset.normLibrary));if(current()&&out.isConnected)out.innerHTML=libraryRows(r)}
   catch{if(out.isConnected)out.textContent=T('normHistoryError')}
   finally{if(libraryBtn.isConnected)libraryBtn.disabled=false}
   return
  }
  const btn=e.target.closest('[data-norm-history]');if(!btn)return
  const target=btn.closest('.workload-norm-form');if(!target||target.dataset.busy==='1')return
  btn.disabled=true
  try{
   const r=await api.get('/api/production/operation-norm?'+new URLSearchParams(JSON.parse(target.dataset.normIdentity)))
   if(current()&&target.isConnected)target.querySelector('[data-norm-history-result]').innerHTML=showNormHistory(r)
  }catch{if(target.isConnected)target.querySelector('[data-norm-message]').textContent=T('normHistoryError')}
  finally{if(btn.isConnected)btn.disabled=false}
 })
 form.onsubmit=async e=>{e.preventDefault();if(await load('?'+new URLSearchParams(new FormData(form)))&&current())form.closest('details').open=false}
 root.querySelector('#workload-refresh').onclick=()=>load(appliedParams,true)
 await load()
}
