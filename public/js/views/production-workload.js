import {api,$,esc,setPage,routeToken,routeIsCurrent,shopLocale} from '../core.js'
import {t} from '../i18n.js'
import {minorText} from '../shared/inventory-quantity.js'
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
const taskLink=uid=>'#/production-execution/'+encodeURIComponent(uid)
const operation=(g,period)=>`<article class="card card-b workload-operation"><div class="workload-op-head"><div><h3>${E(g.title)}</h3><p class="dim">${H('operation')}: ${E(g.operation_id)} · ${H('revision',{n:g.ruleset_revision})} · <span title="${E(g.ruleset_id+' / '+g.ruleset_sha256)}">${E(g.ruleset_sha256.slice(0,8))}</span></p></div><div class="workload-remaining"><small>${H('remaining')}</small><strong>${E(qty(g.remaining_minor,g))}</strong></div></div>
 ${badges(g.task_counts)}<div class="workload-pace"><small>${H('pace')}</small>${paceFor(g,period)}</div>
 <details><summary>${H('taskList',{n:nf(g.tasks.length)})}</summary><div class="workload-tasks">${g.tasks.map(r=>`<div class="workload-task"><div><a href="${taskLink(r.demand_uid)}"><strong>${E(r.job_number)}</strong></a> ${r.rush?'<strong class="workload-rush">'+H('rush')+'</strong>':''}<p>${E(r.item_name)} · ${E(r.sku)}</p><span class="dim">${H(r.assigned?'assigned':'notAssigned')}</span></div><div><strong>${H(r.state)}</strong>${r.running&&r.state!=='running'?'<p>'+H('runningHeld')+'</p>':''}<p>${E(qty(r.remaining_minor,g))}</p><small>${r.dependency_minor===null?H('nextCheck'):H('dependency')+': '+E(qty(r.dependency_minor,g))}</small></div><a class="btn ghost" href="${taskLink(r.demand_uid)}">${H('route')}</a></div>`).join('')}</div></details></article>`
export function renderWorkload(r){
 const sourceRows=['from_stock','manufactured','purchased'].map(source=>`<span><strong>${E(nf(r.unreleased.find(x=>x.source===source)?.n??0))}</strong> ${H(source)}</span>`).join('')
 const unavailable=r.unavailable_plans.length?`<section class="card card-b workload-unknown"><h3>${H('unknownPlans')} · ${E(nf(r.unavailable_plans.length))}</h3><p>${H('unknownHelp')}</p><ul>${r.unavailable_plans.map(p=>`<li><a href="${taskLink(p.demand_uid)}">${E(p.job_number)}</a></li>`).join('')}</ul></section>`:''
 return `<section class="card card-b"><h2>${H('currentQueue')}</h2><p>${H('summary',{tasks:nf(r.task_count),plans:nf(r.plan_count)})}</p><small class="dim">${H('checked',{time:checked(r)})}</small>${badges(r.task_counts,true)}<p class="dim">${H('queueHelp')} ${H('stateHelp')}</p></section>
 <section class="card card-b workload-unreleased"><h3>${H('unreleased')}</h3><div>${sourceRows}</div><p class="dim">${H('unreleasedHelp')}</p></section>${unavailable}
 <details class="workload-reading"><summary>${H('readingHelp')}</summary><p class="dim">${H('quantityHelp')} ${H('calendarHelp')} ${H('paceHelp')}</p></details>
 ${r.departments.length?r.departments.map(d=>`<section class="workload-dept"><div class="card card-b workload-dept-head"><div><h2>${E(d.name)}</h2><span class="dim">${H('dept')}: ${E(d.department_id)}</span></div><div class="workload-cal"><small>${H('calendarMinutes')}</small><strong>${d.calendar.status==='current'?E(nf(d.calendar.minutes)):H(d.calendar.status)}</strong>${d.calendar.revision?'<small>#'+E(d.calendar.revision)+' · '+E(d.calendar.timezone)+'</small>':''}</div>${badges(d.task_counts)}</div>${d.operations.map(g=>operation(g,r.pace_period)).join('')}</section>`).join(''):'<div class="card card-b">'+H('noQueue')+'</div>'}`
}
export async function productionWorkloadView(){
 const tok=routeToken(),current=()=>routeIsCurrent(tok),root=$('#view')
 if(!$('#production-workload-css')){const el=document.createElement('link');el.id='production-workload-css';el.rel='stylesheet';el.href='/css/production-workload.css';document.head.append(el)}
 setPage(T('title'),`<a class="btn ghost" href="#/production">${H('back')}</a><a class="btn ghost" href="#/production-stats">${H('stats')}</a><a class="btn ghost" href="#/production-rules">${H('calendar')}</a>`)
 if(window.__me?.can_manage!==true){root.innerHTML='<p role="alert">'+H('forbidden')+'</p>';return}
 const input=(key,label)=>`<label class="workload-field">${H(label)}<input name="${key}" class="input" type="date" required></label>`
 root.innerHTML=`<section class="stack workload-page"><p class="workload-notice">${H('intro')}</p>
 <form id="workload-filter" class="card card-b workload-filters" hidden>
 <fieldset><legend>${H('calendarRange')}</legend>${input('from','calFrom')}${input('to','calTo')}<span id="workload-zone" class="dim"></span></fieldset>
 <fieldset><legend>${H('paceRange')}</legend>${input('pace_from','paceFrom')}${input('pace_to','paceTo')}</fieldset><button type="submit" class="btn primary">${H('refresh')}</button></form>
 <p id="workload-status" role="status">${H('loading')}</p><div id="workload-results" class="stack"></div></section>`
 const form=root.querySelector('#workload-filter'),message=root.querySelector('#workload-status'),results=root.querySelector('#workload-results')
 let generation=0
 async function load(params=''){
  const gen=++generation
  results.innerHTML='';message.textContent=T('loading')
  try{
   const r=await api.get('/api/production/executions/workload'+params)
   if(!current()||gen!==generation)return
   form.hidden=false
   Object.entries({from:r.calendar_period.from,to:r.calendar_period.to,pace_from:r.pace_period.from,pace_to:r.pace_period.to}).forEach(([k,v])=>form.elements.namedItem(k).value=v)
   form.querySelector('#workload-zone').textContent=r.calendar_period.timezone||T('timezone_changed')
   message.textContent=''
   results.innerHTML=renderWorkload(r)
  }catch(e){if(!current()||gen!==generation)return;message.textContent=T(e.status===401||e.status===403?'forbidden':en[e.data?.code]?e.data.code:'failed')}
 }
 form.onsubmit=e=>{e.preventDefault();load('?'+new URLSearchParams(new FormData(form)))}
 await load()
}
