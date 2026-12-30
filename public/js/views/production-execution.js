import {api,$,esc,setPage,routeToken,routeIsCurrent,fmtDate,fmtTime,shopLocale,confirmModal,toast} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'
import {requiredPreviewFacts} from './production-rules.js'

const en={title:'Route execution',mine:'My route tasks',intro:'Reviewed production route and reported work. No stock or financial transactions are created.',back:'Production',refresh:'Refresh',loading:'Loading…',unavailable:'No active route is available to you.',failed:'Could not load the route.',invalid:'Check the required fields.',uncertain:'Result unknown. Retry the identical request or refresh to verify its outcome.',changed:'Data changed. Refresh and review before continuing.',
 releaseTitle:'Release a production route',releaseIntro:'Select the exact specification position and review the generated route. This pilot supports one complete, single-size position in pieces per demand. Stock replenishment is released separately.',
 specify:'Specification version {n}',position:'Position from this version',choose:'Select…',rules:'Saved rules version {n}',noRules:'Save production rules before releasing routes.',rulesLink:'Production rules',specLink:'Order and specification history',
 facts:'Production conditions',factHelp:'Select each condition explicitly. Enter a different typed value only when needed.',custom:'Other value…',typed:'Value as JSON (e.g. "text", 20, true, null)',preview:'Review proposed route',previewTitle:'Reviewed preview — not released',releaseNote:'Release reason and authorization record',verified:'I verified this exact specification position, variant, quantity, route and all required approvals and payment terms. For stock replenishment, I authorize the internal demand. I understand this creates execution tasks only.',release:'Release route',confirmTitle:'Release route?',confirmRelease:'Create tasks from this immutable plan. No stock will be reserved and no payment will be recorded.',released:'Route released.',
 qty:'Quantity',department:'Department',depends:'Required operations',full:'Complete all',quantity:'Partial quantity',noDeps:'No prerequisites',planned:'Planned',done:'Reported good output',ready:'Available from prerequisites',remaining:'Remaining',running:'In progress',complete:'Complete',blocked:'Waiting for prerequisites',candidate:'Ready to start',held:'On hold',
 assigned:'Assigned employee',unassigned:'Unassigned',assign:'Save assignment',start:'Start',pause:'Pause',managerPause:'Stop session',managerPauseTitle:'Stop this employee’s work session?',managerPauseConfirm:'No output will be recorded. The manager’s action remains in the history and the task can be reassigned.',finish:'Report and finish work session',output:'Good output from this work session',history:'History',event_assign:'Assignment',event_start:'Start',event_pause:'Pause',event_finish:'Reported output',hold:'The source changed or is no longer available. New work and further output reporting are blocked; running sessions may be paused.',noTasks:'No route tasks have been assigned to you.',listMore:'Showing the latest 100 assigned demands.',success:'Saved.',cancel:'Cancel',reason:'Released by {name}',noPosition:'A current recorded specification is required.',
 execution_spec_stale:'Capture and record the current specification before release.',execution_spec_incomplete:'The specification has missing information or unverified files.',execution_legacy_tasks:'This order already uses the previous workflow.',execution_position_quantity:'Select a complete single-size position in pieces matching this demand’s SKU and quantity.',execution_position_used:'The position or a previous version has already been released.',execution_exists:'There is already a released route for this demand.',execution_held:'The route is on hold. Review the source.',execution_task_stale:'Task changed. Refresh.',execution_quantity:'Good output exceeds the currently available quantity.',execution_blocked:'Prerequisites are not ready or the task is already running.',execution_assignment:'Pause the task first, or select a different employee.',execution_task_complete:'Task already completed.',execution_forbidden:'You are not authorized for this action.',execution_auth_required:'Sign in as an employee before releasing a route.',execution_not_running:'Start the task first.'
}
const T=(k,v)=>t('production-execution.'+k,en[k]??k,v),H=(k,v)=>esc(T(k,v)),E=x=>esc(x??'')
const keyPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const path=key=>'/api/production-demands/'+key+'/execution'
const error=e=>en[e?.data?.code]?T(e.data.code):!e?.status||e.status>=500?T('uncertain'):e.status===409?T('changed'):[403,404].includes(e.status)?T('unavailable'):T('invalid')
const qty=(n,q)=>minorText(n,q.precision,shopLocale().startsWith('ru')?',':'.')+' '+t('inventory.'+q.unit,q.unit)
const opt=(v,label,selected=false)=>`<option value="${E(v)}" ${selected?'selected':''}>${E(label)}</option>`
function style(){
 if(!$('#execution-css')){const el=document.createElement('link');el.id='execution-css';el.rel='stylesheet';el.href='/css/production-execution.css';document.head.append(el)}
}
const labelPosition=(p,i)=>[String(i+1)+'.',p.description||p.garment||p.sku||'',p.sku||'',p.garment_color||p.color||'',Object.entries(p.sizes||{}).filter(([,n])=>n>0).map(([k,n])=>k+': '+n).join(', '),p.qty].filter(x=>x!=null&&x!=='').join(' · ')
const conditions=rules=>[...rules.choice_groups.flatMap(g=>g.when),...rules.operations.flatMap(o=>[...o.when,...o.requires.flatMap(d=>d.when)])]
const factOptions=(rules,k)=>[...new Set(conditions(rules).filter(c=>c.fact===k).flatMap(c=>c.values).map(v=>JSON.stringify(v)))]
const factLabel=v=>{const x=JSON.parse(v);return typeof x==='string'?x:x===null?t('production-rules.null','Not applicable'):typeof x==='boolean'?t('production-rules.'+String(x),String(x)):String(x)}
const prerequisites=(node,nodes)=>node.requires.length?`<ul>${node.requires.map(d=>`<li>${E(nodes.find(n=>n.id===d.node_id)?.title||node.prerequisite_titles?.[d.node_id]||d.node_id)} · ${H(d.mode)}</li>`).join('')}</ul>`:`<p class="dim">${H('noDeps')}</p>`
function labelTask(t,e){
 if(!t.readiness.remaining_minor)return 'complete'
 if(e.held_reason)return 'held'
 if(t.running)return 'running'
 return t.readiness.dependency_ceiling_minor?'candidate':'blocked'
}
export async function assignedExecutionsView(){
 const tok=routeToken(),current=()=>routeIsCurrent(tok);style()
 setPage(T('mine'),`<a class="btn ghost" href="#/production">${H('back')}</a>`)
 $('#view').innerHTML=`<p role="status">${H('loading')}</p>`
 try{
  const result=await api.get('/api/production/executions/mine');if(!current())return
  $('#view').innerHTML=`<section class="ex-page"><section class="card card-b"><h2>${H('mine')}</h2><p>${H('intro')}</p>${result.rows.length?result.rows.map(d=>`<a class="ex-list-row" href="#/production-execution/${E(d.uid)}"><strong>${E(d.job_number||d.number)} · ${E(d.item_name)}</strong><span>${E(d.number)} · ${E(d.sku)}</span></a>`).join(''):`<p>${H('noTasks')}</p>`}${result.truncated?`<p>${H('listMore')}</p>`:''}</section></section>`
 }catch(e){if(current())$('#view').innerHTML=`<p role="alert">${E(error(e))}</p>`}
}
export async function productionExecutionView(key){
 if(!keyPattern.test(key))return
 const tok=routeToken(),current=()=>routeIsCurrent(tok),root=$('#view'),endpoint=path(key)
 style();setPage(T('title'),`<a class="btn ghost" href="#/production-execution/mine">${H('mine')}</a><button type="button" class="btn ghost" id="ex-refresh">${H('refresh')}</button>`)
 let inputs=null,saved=null,review=null,payload=null,busy=false,pending=null,execution=null
 const live=f=>current()&&f.isConnected
 function message(text){const el=root.querySelector('#ex-message');if(el){el.textContent=text;el.hidden=!text}}
 function renderError(e){root.innerHTML=`<section class="ex-page"><section class="card card-b"><p role="alert">${E(error(e))}</p></section></section>`}
 const heading=d=>`<h2>${E(d.job_number||d.number)} · ${E(d.item_name)}</h2><p>${E(d.number)} · ${E(d.sku)} · ${E(qty(d.quantity_minor,d))}</p>`
 function renderRelease(){
  const rules=saved?.ruleset,d=inputs.demand,s=inputs.specification
  const keys=requiredPreviewFacts(rules).filter(k=>!['supply_source','demand_kind','variant_id'].includes(k))
  root.innerHTML=`<section class="ex-page"><section class="card card-b">${heading(d)}<h3>${H('releaseTitle')}</h3><p>${H('releaseIntro')}</p><div class="ex-links">${s?`<a href="#/work-order/job/${d.job_id}">${H('specLink')}</a>`:''}<a href="#/production-rules">${H('rulesLink')}</a></div>
  ${rules?`<form id="ex-preview" class="ex-form">${s?`<p>${H('specify',{n:s.number})}</p><label for="ex-position">${H('position')}</label><select class="input" id="ex-position" required>${opt('',T('choose'))}${s.positions.map((p,i)=>opt(i,labelPosition(p,i))).join('')}</select><div id="ex-position-details"></div>`:''}<p>${H('rules',{n:saved.revision})}</p>${keys.length?`<h3>${H('facts')}</h3><p>${H('factHelp')}</p>`:``}${keys.map((k,i)=>`<label for="ex-fact-${i}">${E(k)}</label><select class="input" data-ex-fact="${i}" id="ex-fact-${i}" required>${opt('',T('choose'))}${factOptions(rules,k).map(v=>opt(v,factLabel(v))).join('')}${opt('custom',T('custom'))}</select><div data-ex-custom="${i}" hidden><label for="ex-other-${i}">${H('typed')}</label><input id="ex-other-${i}" class="input" maxlength="160" disabled></div>`).join('')}<button class="btn" type="submit">${H('preview')}</button></form>`:`<p>${H('noRules')}</p>`}
  </section><div id="ex-review"></div><p id="ex-message" role="alert" hidden></p></section>`
  const f=root.querySelector('#ex-preview')
  if(!f)return
  const invalidate=()=>{review=null;payload=null;pending=null;root.querySelector('#ex-review').innerHTML='';message('')}
  f.addEventListener('change',e=>{
   invalidate()
   if(e.target.id==='ex-position'){
    const p=s?.positions[Number(e.target.value)]
    root.querySelector('#ex-position-details').innerHTML=e.target.value!==''&&p?`<div class="ex-position"><p>${E(p.detail||'')}</p>${(p.decoration_locations?.locations||[]).map(l=>`<p>${E(l.location)} · ${E(l.method)}</p>`).join('')}</div>`:''
   }
   if(e.target.dataset.exFact!==undefined){const i=e.target.dataset.exFact,wrap=f.querySelector('[data-ex-custom="'+i+'"]'),input=wrap.querySelector('input');wrap.hidden=e.target.value!=='custom';input.disabled=wrap.hidden;input.required=!wrap.hidden}
  })
  f.addEventListener('input',e=>{if(e.target.id.startsWith('ex-other-'))invalidate()})
  f.onsubmit=async ev=>{
   ev.preventDefault();if(busy||!live(f))return
   let b
   try{
    const facts=Object.fromEntries(keys.map((k,i)=>{const v=f.querySelector('#ex-fact-'+i).value,x=JSON.parse(v==='custom'?f.querySelector('#ex-other-'+i).value:v);if(x!==null&&!['boolean','string','number'].includes(typeof x)||typeof x==='number'&&!Number.isSafeInteger(x))throw Error();return [k,x]}))
    b={ruleset_revision:saved.revision,facts,...(s?{spec_revision_id:s.id,position_index:Number(f.querySelector('#ex-position').value)}:{})}
   }catch{message(T('invalid'));return}
   invalidate();busy=true;Array.from(f.elements).forEach(el=>{el.dataset.previousDisabled=String(el.disabled);el.disabled=true})
   try{const r=await api.post(endpoint+'/preview',b);if(!live(f))return;review=r;payload=b;renderReview()}
   catch(e){if(live(f))message(error(e))}
   finally{busy=false;if(live(f))Array.from(f.elements).forEach(el=>{el.disabled=el.dataset.previousDisabled==='true'})}
  }
 }
 function renderReview(){
  const holder=root.querySelector('#ex-review'),p=review.plan
  holder.innerHTML=`<section class="card card-b ex-form"><h3>${H('previewTitle')}</h3>${review.position?`<p>${E(labelPosition(review.position,review.binding.position_index))}</p>`:''}<div class="ex-tasks">${p.nodes.map(n=>`<article class="ex-task"><strong>${E(n.title)}</strong><p>${H('department')}: ${E(n.department_id)} · ${E(qty(n.quantity.quantity_minor,n.quantity))}</p>${prerequisites(n,p.nodes)}</article>`).join('')}</div><form id="ex-release" class="ex-form"><label for="ex-release-note">${H('releaseNote')}</label><textarea class="input" id="ex-release-note" required maxlength="500" rows="3"></textarea><label for="ex-verify" class="ex-check"><input type="checkbox" id="ex-verify" required> ${H('verified')}</label><button type="submit" class="btn primary">${H('release')}</button></form></section>`
  const f=holder.querySelector('#ex-release')
  f.onsubmit=e=>{
   e.preventDefault();if(busy||!live(f)||!review)return
   const body=pending||{...payload,review_sha256:review.review_sha256,verified_release:f.querySelector('#ex-verify').checked,release_note:f.querySelector('#ex-release-note').value.trim(),request_id:requestId()}
   if(!body.release_note||!body.verified_release){message(T('invalid'));return}
   confirmModal(T('confirmTitle'),T('confirmRelease'),async()=>{
    if(!live(f)||busy)return
    busy=true;pending=body;message('');Array.from(f.elements).forEach(el=>el.disabled=true)
    const previewForm=root.querySelector('#ex-preview');Array.from(previewForm.elements).forEach(el=>{if(el.dataset.exDisabled===undefined)el.dataset.exDisabled=String(el.disabled);el.disabled=true})
    try{const x=await api.post(endpoint,body);if(!live(f))return;execution=x.execution;pending=null;toast(T('released'));renderExecution()}
    catch(e){if(live(f)){message(error(e));if(e.status&&e.status<500){pending=null;Array.from(f.elements).forEach(el=>el.disabled=false);Array.from(previewForm.elements).forEach(el=>{el.disabled=el.dataset.exDisabled==='true';delete el.dataset.exDisabled})}else f.querySelector('[type=submit]').disabled=false}}
    finally{busy=false}
   },T('release'))
  }
 }
 function renderExecution(){
  const e=execution,d=e.demand
  root.innerHTML=`<section class="ex-page"><section class="card card-b">${heading(d)}<p>${H('intro')}</p>${e.can_manage?`<p>${H('reason',{name:e.created_by})}: ${E(e.release_note)}</p>`:''}${e.held_reason?`<p role="alert" class="ex-hold">${H('hold')}</p>`:''}<div class="ex-links">${d.job_id?`<a href="#/work-order/job/${d.job_id}">${H('specLink')}</a>`:''}<a href="#/production-demands/${d.job_id?'job/'+d.job_id:'stock'}">${H('back')}</a></div></section><div class="ex-tasks">${e.tasks.map(n=>{
   const r=n.readiness,mine=n.assigned_id===e.actor_id,total=n.quantity.quantity_minor
   return `<article class="card card-b ex-task"><div class="ex-row"><h3>${E(n.title)}</h3><span class="ex-badge">${H(labelTask(n,e))}</span></div><p>${H('department')}: ${E(n.department_id)}</p><progress value="${r.completed_minor}" max="${total}" aria-label="${H('done')}"></progress><p>${H('done')}: <strong>${E(qty(r.completed_minor,n.quantity))} / ${E(qty(total,n.quantity))}</strong></p><p>${H('ready')}: ${E(qty(e.held_reason?0:r.dependency_ceiling_minor,n.quantity))} · ${H('remaining')}: ${E(qty(r.remaining_minor,n.quantity))}</p>${prerequisites(n,e.tasks)}
   ${e.can_manage&&!n.running&&r.remaining_minor&&!e.held_reason?`<form class="ex-form ex-inline" data-ex-assign="${n.task_id}"><label for="ex-assignee-${n.task_id}">${H('assigned')}</label><select id="ex-assignee-${n.task_id}" class="input">${opt('',T('unassigned'),n.assigned_id==null)}${e.members.map(m=>opt(m.id,m.name,m.id===n.assigned_id)).join('')}${n.assigned_id&&!e.members.some(m=>m.id===n.assigned_id)?opt(n.assigned_id,'#'+n.assigned_id,true):''}</select><button class="btn ghost" type="submit">${H('assign')}</button></form>`:''}
   ${mine&&r.remaining_minor?`<div class="ex-actions">${!n.running&&!e.held_reason&&r.dependency_ceiling_minor?`<button class="btn primary" type="button" data-ex-action="start" data-task="${n.task_id}">${H('start')}</button>`:''}${n.running?`<button class="btn ghost" type="button" data-ex-action="pause" data-task="${n.task_id}">${H('pause')}</button>`:''}</div>${n.running&&!e.held_reason?`<form class="ex-form ex-inline" data-ex-finish="${n.task_id}"><label for="ex-output-${n.task_id}">${H('output')}</label><input class="input" id="ex-output-${n.task_id}" required inputmode="decimal" maxlength="18"><button class="btn primary" type="submit">${H('finish')}</button></form>`:''}`:''}
   ${e.can_manage&&n.running&&!mine?`<button class="btn ghost" type="button" data-ex-action="manager-pause" data-task="${n.task_id}">${H('managerPause')}</button>`:''}<details><summary>${H('history')}</summary>${n.events.slice(-20).reverse().map(v=>`<p>${H('event_'+v.action)} · ${E(v.actor)} · ${E(fmtDate(v.created_at))} ${E(fmtTime(v.created_at))}${v.reported_minor?' · '+E(qty(v.reported_minor,n.quantity)):''}</p>`).join('')}</details></article>`
  }).join('')}</div><p id="ex-message" role="alert" hidden></p></section>`
  const choose=id=>e.tasks.find(n=>n.task_id===Number(id))
  const send=async(task,body)=>{
   if(!task||busy||!current())return
   const fingerprint=JSON.stringify([task.task_id,body])
   if(pending&&pending.fingerprint!==fingerprint){message(T('uncertain'));return}
   const b=pending?.body||{...body,revision:task.revision,request_id:requestId()}
   pending={fingerprint,body:b};busy=true;message('')
   const controls=Array.from(root.querySelectorAll('button,input,select'));controls.forEach(el=>el.disabled=true)
   try{const out=await api.post(endpoint+'/tasks/'+task.task_id,b);if(!current())return;execution=out.execution;pending=null;toast(T('success'));renderExecution()}
   catch(e){if(current()){message(error(e));if(e.status&&e.status<500)pending=null;controls.forEach(el=>el.disabled=false)}}
   finally{busy=false}
  }
  root.querySelectorAll('[data-ex-action]').forEach(btn=>btn.onclick=()=>{const n=choose(btn.dataset.task);if(btn.dataset.exAction==='manager-pause')confirmModal(T('managerPauseTitle'),T('managerPauseConfirm'),()=>{if(current())return send(n,{action:'pause'})},T('managerPause'));else send(n,{action:btn.dataset.exAction})})
  root.querySelectorAll('[data-ex-assign]').forEach(f=>f.onsubmit=ev=>{ev.preventDefault();const n=choose(f.dataset.exAssign),raw=f.querySelector('select').value;send(n,{action:'assign',assigned_id:raw?Number(raw):null})})
  root.querySelectorAll('[data-ex-finish]').forEach(f=>f.onsubmit=ev=>{ev.preventDefault();const n=choose(f.dataset.exFinish),q=parseMinor(f.querySelector('input').value,n.quantity.precision);if(!q||q>n.readiness.dependency_ceiling_minor){message(T('execution_quantity'));return}send(n,{action:'finish',quantity_minor:q})})
 }
 async function load(){
  if(!current()||busy)return
  busy=true;pending=null;root.innerHTML=`<p role="status">${H('loading')}</p>`
  try{
   try{execution=await api.get(endpoint);if(current())renderExecution();return}
   catch(e){if(e.status!==404||window.__me?.can_manage!==true)throw e}
   const [i,r]=await Promise.all([api.get(endpoint+'/inputs'),api.get('/api/production/route-rules')]);if(!current())return;inputs=i;saved=r.current;renderRelease()
  }catch(e){if(current())renderError(e)}finally{busy=false}
 }
 $('#ex-refresh').onclick=load
 await load()
}
