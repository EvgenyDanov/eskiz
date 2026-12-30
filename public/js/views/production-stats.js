import {api,$,esc,setPage,routeToken,routeIsCurrent,shopLocale} from '../core.js'
import {t} from '../i18n.js'
import {minorText} from '../shared/inventory-quantity.js'
const en={title:'Actual production statistics',back:'Production',loading:'Loading…',intro:'Recorded sessions for released routes only. This is not a forecast, payroll timesheet, or measure of equipment utilization.',period:'Reporting period (UTC)',from:'From (inclusive, UTC)',to:'To (inclusive, UTC)',filter:'Show statistics',empty:'No sessions match this period.',closedHelp:'Closed sessions are counted on their closing date. Open sessions started in the period are shown as of now, separately.',durationHelp:'Duration sample excludes zero-second, invalid or overlapping closed sessions. Each remaining span is the elapsed time between a recorded start and close, not paid labor or an order deadline. No extrapolation.',statusHelp:'Status is current at report time, not historical at session close. Specifications with attached files are not rechecked here; their current status is marked unverified unless another hold is known. Each operation and rule version is reported separately. Output is reported good output of that operation, not total unique finished goods.',summary:'{sessions} sessions · {plans} released routes',department:'Department',operation:'Operation',revision:'Rules version {n}',unit:'Unit',state:'Current route status',not_held:'Not on hold',held:'On hold',cancelled:'Cancelled demand',unverified:'Current specification not checked',closed:'Closed sessions',outputs:'Output reports',partial:'Partial reports',complete:'Reports completing a task',pauses:'Paused without output',managerStops:'Manager stops (within pauses)',open:'Open sessions',output:'Reported good output',overlapClosed:'Overlapping closed sessions',overlapOpen:'Overlapping open sessions',zero:'Zero-second durations',invalid:'Invalid durations',sample:'Duration sample',total:'Sum of sampled spans',median:'Median sampled span',unmeasured:'No measurable sample',seconds:'s',minutes:'min',hours:'h',forbidden:'Only managers can view statistics.',failed:'Could not load statistics.',stats_period:'Select up to 31 UTC days ending today or earlier.',stats_limit:'Too many sessions or routes for this pilot. Shorten the reporting period.',stats_integrity:'Execution history cannot be reconciled with its route.'}
const T=(k,v)=>t('production-stats.'+k,en[k]??k,v),H=(k,v)=>esc(T(k,v)),E=x=>esc(x??'')
const value=n=>new Intl.NumberFormat(shopLocale(),{maximumFractionDigits:1}).format(n)
const duration=n=>n===null?T('unmeasured'):n>=3600?value(n/3600)+' '+T('hours'):n>=60?value(n/60)+' '+T('minutes'):value(n)+' '+T('seconds')
const qty=r=>minorText(r.reported_minor,r.precision,shopLocale().startsWith('ru')?',':'.')+' '+t('inventory.'+r.unit,r.unit)
const entry=(k,v)=>`<div><dt>${H(k)}</dt><dd>${E(v)}</dd></div>`
const card=r=>`<article class="card card-b stats-row"><h3>${E(r.title)}</h3><p class="dim">${H('department')}: ${E(r.department_id)} · ${H('operation')}: ${E(r.operation_id)} · ${H('revision',{n:r.ruleset_revision})} · ${H('state')}: ${H(r.status)}</p><dl>${entry('closed',value(r.closed))}${entry('outputs',value(r.finish))}${entry('partial',value(r.partial_reports))}${entry('complete',value(r.completed_reports))}${entry('pauses',value(r.pause))}${entry('managerStops',value(r.manager_stops))}${entry('open',value(r.open))}${entry('output',qty(r))}${entry('overlapClosed',value(r.overlapping_closed))}${entry('overlapOpen',value(r.overlapping_open))}${entry('zero',value(r.zero_time))}${entry('invalid',value(r.invalid_time))}${entry('sample',value(r.duration_sample))}${entry('total',r.duration_sample?duration(r.total_session_seconds):T('unmeasured'))}${entry('median',duration(r.median_session_seconds))}</dl></article>`
export async function productionStatsView(){
 const tok=routeToken(),current=()=>routeIsCurrent(tok),root=$('#view')
 if(!$('#production-stats-css')){const el=document.createElement('link');el.id='production-stats-css';el.rel='stylesheet';el.href='/css/production-stats.css';document.head.append(el)}
 setPage(T('title'),`<a class="btn ghost" href="#/production">${H('back')}</a>`)
 root.innerHTML=`<section class="stack stats-page"><p>${H('intro')}</p><form id="stats-filter" class="card card-b stats-form" hidden><label for="stats-from">${H('from')}</label><input id="stats-from" class="input" type="date" required><label for="stats-to">${H('to')}</label><input id="stats-to" class="input" type="date" required><button class="btn" type="submit">${H('filter')}</button></form><p id="stats-message" role="status">${H('loading')}</p><div id="stats-results"></div></section>`
 const form=root.querySelector('#stats-filter'),message=root.querySelector('#stats-message'),results=root.querySelector('#stats-results')
 let generation=0
 async function load(params=''){
   const n=++generation
   results.innerHTML='';message.textContent=T('loading')
   try{
     const r=await api.get('/api/production/executions/stats'+params)
     if(!current()||n!==generation)return
     form.hidden=false;form.querySelector('#stats-from').value=r.period.from;form.querySelector('#stats-to').value=r.period.to
     message.textContent=T('summary',{sessions:value(r.selected_sessions),plans:value(r.plan_count)})
     results.innerHTML=`<p class="dim">${H('closedHelp')} ${H('durationHelp')} ${H('statusHelp')}</p><div class="stack">${r.rows.length?r.rows.map(card).join(''):`<div class="card card-b">${H('empty')}</div>`}</div>`
   }catch(e){if(!current()||n!==generation)return;message.textContent=T(e.status===403||e.status===401?'forbidden':en[e.data?.code]?e.data.code:'failed')}
 }
 form.onsubmit=e=>{e.preventDefault();load('?'+new URLSearchParams({from:form.querySelector('#stats-from').value,to:form.querySelector('#stats-to').value}))}
 await load()
 // If an initial report exceeds limits, allow the manager to narrow the dates.
 if(current()&&message.textContent===T('stats_limit')){
   const date=new Date().toISOString().slice(0,10)
   form.hidden=false;form.querySelector('#stats-from').value=date;form.querySelector('#stats-to').value=date
 }
}
