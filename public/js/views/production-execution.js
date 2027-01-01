import {taskArtworkPanel,wireTaskArtworkPanels} from './task-artwork-review.js'
import {manufacturedReceiptButton,manufacturedReceiptDialog} from './manufactured-receipt.js'
import {P,planningSummary,planningEditor,renderScheduleHistory,scheduleError} from '../shared/task-planning.js'
import {shiftSummaryView} from './shift-summary.js'
import {api,$,esc,setPage,routeToken,routeIsCurrent,fmtDate,fmtTime,shopLocale,confirmModal,toast} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'
import {requiredPreviewFacts} from './production-rules.js'
import {suggestRouteFact,variantFactName} from '../shared/route-facts.js'

const en={title:'Route execution',mine:'My tasks',intro:'Reviewed production route and reported work. Releasing a route and reporting work do not create stock or financial transactions.',back:'Production',refresh:'Refresh',loading:'Loading…',unavailable:'No active route is available to you.',failed:'Could not load the route.',invalid:'Check the required fields.',uncertain:'Result unknown. Retry the identical request or refresh to verify its outcome.',changed:'Data changed. Refresh and review before continuing.',
 releaseTitle:'Release a production route',releaseIntro:'Select the exact specification position and review the generated route. This pilot supports one complete, single-size position in pieces per demand. Stock replenishment is released separately.',
 specify:'Specification version {n}',position:'Position from this version',choose:'Select…',rules:'Saved rules version {n}',noRules:'Save production rules before releasing routes.',rulesLink:'Production rules',specLink:'Order and specification history',
 facts:'Production conditions',factHelp:'Select each condition explicitly. Enter a different typed value only when needed.',custom:'Other value…',typed:'Value as JSON (e.g. "text", 20, true, null)',preview:'Review proposed route',previewTitle:'Reviewed preview — not released',releaseNote:'Release reason and authorization record',verified:'I verified this exact specification position, variant, quantity, route and all required approvals and payment terms. For stock replenishment, I authorize the internal demand. I understand this creates execution tasks only.',release:'Release route',confirmTitle:'Release route?',confirmRelease:'Create tasks from this immutable plan. No stock will be reserved and no payment will be recorded.',released:'Route released.',
 qty:'Quantity',department:'Department',depends:'Required operations',full:'Complete all',quantity:'Partial quantity',noDeps:'No prerequisites',planned:'Planned',done:'Reported good output',ready:'Available from prerequisites',remaining:'Remaining',running:'In progress',complete:'Complete',blocked:'Waiting for prerequisites',candidate:'Ready to start',held:'On hold',
 assigned:'Assigned employee',unassigned:'Unassigned',assign:'Save assignment',start:'Start',pause:'Pause',managerPause:'Stop session',managerPauseTitle:'Stop this employee’s work session?',managerPauseConfirm:'No output will be recorded. The manager’s action remains in the history and the task can be reassigned.',finish:'Report and finish work session',output:'Good output from this work session',history:'History',event_assign:'Assignment',event_start:'Start',event_pause:'Pause',event_finish:'Reported output',hold:'The source changed or is no longer available. New work and further output reporting are blocked; running sessions may be paused.',noTasks:'No route tasks have been assigned to you.',listMore:'Showing the latest 100 assigned demands.',success:'Saved.',cancel:'Cancel',reason:'Released by {name}',noPosition:'A current recorded specification is required.',
 execution_spec_stale:'Capture and record the current specification before release.',execution_spec_incomplete:'The specification has missing information or unverified files.',execution_legacy_tasks:'This order already uses the previous workflow.',execution_position_quantity:'Select a complete single-size position in pieces matching this demand’s SKU and quantity.',execution_position_used:'The position or a previous version has already been released.',execution_exists:'There is already a released route for this demand.',execution_held:'The route is on hold. Review the source.',execution_task_stale:'Task changed. Refresh.',execution_quantity:'Good output exceeds the currently available quantity.',execution_blocked:'Prerequisites are not ready or the task is already running.',execution_assignment:'Pause the task first, or select a different employee.',execution_task_complete:'Task already completed.',execution_forbidden:'You are not authorized for this action.',execution_auth_required:'Sign in as an employee before releasing a route.',execution_not_running:'Start the task first.',
 rebindCheck:'Check unchanged position',rebindIntro:'If another position changed, an unchanged position can continue after a new recorded specification and manager review. No completed work or assignment is reset.',
 rebindTitle:'Continue unchanged position',rebindFrom:'Previously: version {version}, position {position}',rebindTo:'Now: version {version}, position {position}',rebindMatched:'Exact source and displayed position match uniquely across saved revisions. Shared production data and unassigned files match.',rebindFinancial:'Commercial data changed. Review approval and payment conditions separately.',rebindSchedule:'The deadline or urgency changed. Review the new schedule.',rebindVerified:'I verified that this is the same unchanged position, reviewed the new recorded specification, production and approval requirements, and payment terms. Existing tasks, output and assignments remain unchanged.',rebindReason:'Reason and review record',rebindApply:'Confirm continuation',rebindConfirm:'Authorize only this unchanged position against the new recorded specification. No new tasks, stock movements or payment records are created.',rebindSuccess:'Unchanged position authorized to continue.',rebindHistory:'Position continuation history',rebindCurrent:'Working specification: version {version}, position {position}',
 execution_rebind_legacy:'The earlier specification has no exact source fingerprints or is not supported. The route remains on hold; it cannot safely be continued automatically.',execution_rebind_current:'This route already matches the current recorded specification.',execution_rebind_shared:'Shared production data or files changed. The system cannot determine that this position is unaffected.',execution_rebind_changed:'The exact position changed or disappeared. This route remains on hold.',execution_rebind_ambiguous:'Several positions match in the saved history. Their identity is ambiguous, so this route remains on hold.',execution_rebind_history:'The saved history cannot establish an uninterrupted correspondence. This route remains on hold.',execution_review_changed:'The reviewed data changed. Calculate the preview again.'
}
Object.assign(en,{"queueTitle":"Your assignments","queueHelp":"Open an operation to start work or report its result. Tasks are grouped by their recorded status.","queueFilter":"Filter tasks","queueOpen":"Current","queueReady":"Ready","queueWaiting":"Waiting","queueProgress":"Completed: {done} / {total}","queueRemaining":"Left: {qty}","queueAvailable":"Available now: {qty}","queueStart":"Open to start","queueDetails":"View task","queueReport":"Open to report","queuePause":"Open to pause","queueDue":"Due: {date}","queueRush":"Urgent","queueUnavailable":"Unavailable","queueEmpty":"No assigned tasks","queueEmptyHelp":"Tasks appear here after your supervisor assigns them to you.","queueEmptyFilter":"No tasks in this view","queueEmptyFilterHelp":"Choose another status or refresh your assignments.","queuePrevious":"Previous","queueNext":"Next","queuePage":"Page {page}","queuePageHelp":"Counts and statuses refer to the current page; urgent orders and earlier due dates appear first.","queueFailed":"Could not load your tasks. Refresh to try again."})
Object.assign(en,{"sourceMade":"Own production","sourceBought":"Purchase","sourceStock":"From stock","sourceSystem":"Recorded facts from this demand (read-only)","sourceSupply":"Supply method","sourceDemand":"Demand type","sourceOrder":"Customer order","sourceReplenish":"Stock replenishment","sourceMismatch":"Does not match demand","sourceHelp":"Exact matching values from the selected recorded specification or SKU characteristic are suggested automatically for explicitly configured keys. Unknown or differently typed conditions must be reviewed manually. You can override any suggestion; changing the position will never overwrite your explicit choices.","sourceChoosePosition":"Select the recorded specification position. No position facts will be suggested before you select it.","sourceMismatchFull":"This position does not match the demand quantity, size or SKU; its facts are not suggested. Choose a matching position before review.","sourcePositionExact":"Suggested by exact SKU and a single matching position. Review before proposing a route.","sourcePositionReview":"Selected position matches the demand. Review the specification and proposed facts.","sourceVariantField":"SKU characteristic: {field}","sourceVariant":"SKU characteristic «{field}»","sourceSpec":"Recorded specification version {version}, field {field}","sourceAuto":"Suggested automatically · {source}","sourceOutside":"Known value «{value}» from {source} has no exact typed match in the saved conditions. Select or enter a value manually.","sourceManual":"No proven matching value; select or enter this condition manually.","sourceManualRetained":"Your explicit choice was retained after changing the position. Recheck it against the current position.","sourceManualSet":"Explicit choice by manager.","sourceKnown":"Source value: «{value}» · {source}.","sourceSummary":"Automatically suggested: {auto}. Still to enter: {missing}.","sourceReview":"Review chosen conditions and their sources","sourceGraph":"Operations without prerequisites can run in parallel, subject to the reviewed route and authorization. Quantity dependencies allow only the preceding reported good output; full dependencies require completion."})
Object.assign(en,{"fieldSku":"SKU","fieldStyle":"Style","fieldColor":"Color","fieldGarmentColor":"Garment color","fieldDecoration":"Decoration method","fieldSize":"Size","fieldQuantity":"Quantity","sourceSpecField":"Specification: {field}"})
Object.assign(en,{rebindMaterialHint:'This route belongs to a material requirement. Review that requirement and route together from the approved specification.',rebindMaterialLink:'Review material requirement'})
Object.assign(en,{"paymentTitle": "Payment condition for release", "paymentManual": "Manager checks payment terms manually. No automatic financial decision.", "paymentFull": "Recorded full payment is required.", "paymentNet": "Recorded net amount", "paymentDue": "Invoice amount", "paymentInvoice": "Open linked invoice", "paymentReviewRefresh": "After reviewing the invoice, refresh this route.", "paymentAttest": "I checked the currency of this exact invoice and all untagged receipts against the source records. They are in {currency}.", "paymentAttestReason": "How the denomination was verified (without sensitive bank details)", "paymentAttestationRequired": "Manual or bank receipts have no stored currency. Confirm the currency using source records, not the current organization label.", "paymentRecordedManual": "Exact recorded ledger and currency attestation reviewed; this is not bank verification.", "paymentRecordedProcessor": "Matched recorded processor receipts and signed reversals; no live bank verification.", "paymentHistorical": "Payment evidence at release (not current balance)", "paymentRevision": "Policy version {n}", "execution_payment_invoice": "No single direct positive invoice matches the approved commercial specification. Credited invoices require separate review.", "execution_payment_shared": "The invoice or estimate is shared, or there is more than one active invoice.", "execution_payment_currency": "Currency is missing, conflicting, or unsupported for this strict check.", "execution_payment_review": "A payment, checkout, or refund needs review before release.", "execution_payment_ledger": "The signed payment ledger and evidence do not reconcile. Review the invoice before release.", "execution_payment_full": "The exact invoice is not fully paid or its recorded total is ambiguous.", "execution_payment_attestation": "Confirm the currency of the exact reviewed ledger.", "execution_payment_policy_stale": "The release policy changed. Refresh and review the route again.", "execution_payment_stale": "The invoice, ledger, or currency changed. Refresh and review again.", "execution_payment_policy_invalid": "Check the currency confirmation and reason."})
const T=(k,v)=>t('production-execution.'+k,en[k]??(k==='workerAssignmentConfirm'?'This restricted worker needs an explicit new assignment. Pause first if the task is running, then confirm the assignee.':k),v),H=(k,v)=>esc(T(k,v)),E=x=>esc(x??'')
const keyPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const path=key=>'/api/production-demands/'+key+'/execution'
const error=e=>en[e?.data?.code]?T(e.data.code):!e?.status||e.status>=500?T('uncertain'):e.status===409?T('changed'):[403,404].includes(e.status)?T('unavailable'):T('invalid')
const qty=(n,q)=>minorText(n,q.precision,shopLocale().startsWith('ru')?',':'.')+' '+t('inventory.'+q.unit,q.unit)
const opt=(v,label,selected=false)=>`<option value="${E(v)}" ${selected?'selected':''}>${E(label)}</option>`
const memberOptions=(members,node)=>{
 const associated=members.filter(m=>m.department_ids?.includes(node.department_id)),others=members.filter(m=>!m.department_ids?.includes(node.department_id))
 return (associated.length?`<optgroup label="${H('departmentMembers')}">${associated.map(m=>opt(m.id,m.name,m.id===node.assigned_id)).join('')}</optgroup>`:'')+
 (others.length?`<optgroup label="${H('otherMembers')}">${others.map(m=>opt(m.id,m.name,m.id===node.assigned_id)).join('')}</optgroup>`:'')
}
Object.assign(en,{sourceHelp:'Exact matching values from the recorded specification or SKU characteristic are suggested automatically for explicitly configured keys. Unknown conditions may be reviewed manually. If your selected typed value differs from a known recorded source, explain this field separately. Changing the position keeps your selection but requires fresh review of its override.',sourceOverrideMessage:'Recorded: {source}. Selected: {selected}. Explain why this field must differ.',sourceOverrideReason:'Reason for overriding this exact value',sourceProofTitle:'Recorded fact review',sourceProofMatched:'Matches recorded source',sourceProofManual:'Manual value — no verified source value',sourceProofOverride:'Explicit override',sourceProofSource:'Recorded value',sourceProofSelected:'Selected value',sourceProofReason:'Reason',sourceProofActor:'Reviewed by',execution_fact_override_required:'A value differs from its recorded source. Review it and give a separate reason for that field.',execution_fact_override_invalid:'Check each override reason and exact value. Overrides are permitted only for mismatched source fields.',execution_fact_override_stale:'A source or selected value changed. Refresh and review the field again.'})
Object.assign(en,{outputUnit:'Actual completed quantity ({unit})',outputAvailable:'Can report now: {quantity}',outputRemaining:'Will remain: {quantity}',outputInvalid:'Enter a positive quantity no greater than the available amount.'})
Object.assign(en,{departmentMembers:'Associated with this department',otherMembers:'Other active employees',departmentMembershipHint:'Department groups are suggestions only; you can assign any active employee.'})

function paymentCard(p,{historical=false,attest=false}={}){
 if(!p)return ''
 const amount=c=>new Intl.NumberFormat(shopLocale(),{style:'currency',currency:p.currency}).format(c/100)
 const heading=historical?'paymentHistorical':'paymentTitle'
 if(p.mode==='manual')return `<section class="ex-auto-system ex-payment"><strong>${H(heading)}</strong><span>${H('paymentManual')} · ${H('paymentRevision',{n:p.policy_revision})}</span></section>`
 const blocked=p.status==='blocked',summary=p.status==='recorded_with_attestation'?'paymentRecordedManual':p.status==='recorded_processor_evidence'||p.status==='eligible'?'paymentRecordedProcessor':p.status==='attestation_required'?'paymentAttestationRequired':'paymentFull'
 return `<section class="ex-auto-system ex-payment ${blocked?'ex-hold':''}"><strong>${H(heading)}</strong><span>${H('paymentFull')} · ${H('paymentRevision',{n:p.policy_revision})}</span>
 ${Number.isSafeInteger(p.invoice_id)?`<a href="#/invoices/${p.invoice_id}">${H('paymentInvoice')}${p.invoice_number?' · '+E(p.invoice_number):''}</a>`:''}
 ${Number.isSafeInteger(p.due_cents)&&Number.isSafeInteger(p.net_cents)?`<span>${H('paymentDue')}: ${E(amount(p.due_cents))} · ${H('paymentNet')}: ${E(amount(p.net_cents))}</span>`:''}
 ${blocked?`<p role="alert">${H(p.code)} ${H('paymentReviewRefresh')}</p>`:`<p>${H(summary)}</p>`}
 ${attest&&p.status==='attestation_required'?`<label class="ex-check"><input id="ex-payment-verify" type="checkbox" required> ${H('paymentAttest',{currency:p.currency})}</label><label for="ex-payment-note">${H('paymentAttestReason')}</label><textarea class="input" id="ex-payment-note" maxlength="500" required rows="2"></textarea>`:''}
 ${historical&&p.attestation?`<p>${E(p.attestation.actor)} · ${E(p.attestation.note)}</p>`:''}</section>`
}
function style(){
 if(!$('#execution-css')){const el=document.createElement('link');el.id='execution-css';el.rel='stylesheet';el.href='/css/production-execution.css';document.head.append(el)}
}
const labelPosition=(p,i)=>[String(i+1)+'.',p.description||p.garment||p.sku||'',p.sku||'',p.garment_color||p.color||'',Object.entries(p.sizes||{}).filter(([,n])=>n>0).map(([k,n])=>k+': '+n).join(', '),p.qty].filter(x=>x!=null&&x!=='').join(' · ')
const conditions=rules=>[...rules.choice_groups.flatMap(g=>g.when),...rules.operations.flatMap(o=>[...o.when,...o.requires.flatMap(d=>d.when)])]
const factOptions=(rules,k)=>[...new Set(conditions(rules).filter(c=>c.fact===k).flatMap(c=>c.values).map(v=>JSON.stringify(v)))]
const factLabel=v=>{const x=JSON.parse(v);return typeof x==='string'?x:x===null?t('production-rules.null','Not applicable'):typeof x==='boolean'?t('production-rules.'+String(x),String(x)):String(x)}
const specTitles={sku:'fieldSku',style:'fieldStyle',color:'fieldColor',garment_color:'fieldGarmentColor',decoration:'fieldDecoration',size:'fieldSize',qty:'fieldQuantity'}
const specTitle=k=>Object.hasOwn(specTitles,k)?T(specTitles[k]):k
const factTitle=k=>variantFactName(k)!==null?T('sourceVariantField',{field:variantFactName(k)}):k.startsWith('spec.')&&Object.hasOwn(specTitles,k.slice(5))?T('sourceSpecField',{field:specTitle(k.slice(5))}):k
function typedFactLabel(x){
 const type=x===null?'null':typeof x==='string'?'text':typeof x==='number'?'number':'boolean'
 return factLabel(JSON.stringify(x))+' ('+t('production-rules.'+type,type)+')'
}
function renderFactProof(rows){
 if(!Array.isArray(rows)||!rows.length)return ''
 return `<details class="ex-auto-review ex-fact-proof" ${rows.some(r=>r.mode==='override')?'open':''}><summary>${H('sourceProofTitle')}</summary><dl>${rows.map(r=>`<dt>${E(factTitle(r.key))}</dt><dd><strong>${H(r.mode==='override'?'sourceProofOverride':r.mode==='matched'?'sourceProofMatched':'sourceProofManual')}</strong><br>${Object.hasOwn(r,'source_value')?H('sourceProofSource')+': '+E(typedFactLabel(r.source_value))+'<br>':''}${H('sourceProofSelected')}: ${E(typedFactLabel(r.selected_value))}${r.mode==='override'?`<br>${H('sourceProofReason')}: ${E(r.reason)}<br>${H('sourceProofActor')}: ${E(r.actor)}`:''}</dd>`).join('')}</dl></details>`
}
const prerequisites=(node,nodes)=>node.requires.length?`<ul>${node.requires.map(d=>`<li>${E(nodes.find(n=>n.id===d.node_id)?.title||node.prerequisite_titles?.[d.node_id]||d.node_id)} · ${H(d.mode)}</li>`).join('')}</ul>`:`<p class="dim">${H('noDeps')}</p>`
function labelTask(t,e){
 if(!t.readiness.remaining_minor)return 'complete'
 if(e.held_reason)return 'held'
 if(t.running)return 'running'
 return t.readiness.dependency_ceiling_minor?'candidate':'blocked'
}
const queueStates=['running','candidate','blocked','held','complete']
const queueState=t=>queueStates.includes(t.state)?t.state:'unavailable'
export async function assignedExecutionsView(){
 if(new URLSearchParams(location.hash.split('?')[1]||'').get('view')==='shift')return shiftSummaryView()
 const tok=routeToken(),current=()=>routeIsCurrent(tok);style()
 setPage(T('mine'),`<a class="btn ghost" href="#/production">${H('back')}</a><a class="btn" href="#/production-execution/mine?view=shift">${E(t('production-shift-summary.title','Shift reports'))}</a><button type="button" class="btn ghost" id="ex-mine-refresh">${H('refresh')}</button>`)
 const root=$('#view')
 let page=1,filter='open',busy=false,data=null
 const priority=state=>queueStates.indexOf(state)<0?queueStates.length:queueStates.indexOf(state)
 const flatten=()=>data.rows.flatMap(d=>d.unavailable?[{d,t:{state:'unavailable'}}]:(d.tasks||[]).map(t=>({d,t}))).sort((a,b)=>priority(queueState(a.t))-priority(queueState(b.t)))
 const count=(rows,state)=>rows.filter(x=>state==='open'?x.t.state!=='complete':x.t.state===state).length
 const tasks=(rows,state)=>rows.filter(x=>state==='open'?x.t.state!=='complete':x.t.state===state)
 const action=t=>t.state==='running'?'queueReport':t.state==='candidate'?'queueStart':t.state==='held'&&t.running?'queuePause':'queueDetails'
 function taskRow({d,t}){
   const state=queueState(t),href='#/production-execution/'+encodeURIComponent(d.uid)+(Number.isSafeInteger(t.task_id)?'?task='+t.task_id:'')
   return `<a class="ex-list-row ex-queue-task" href="${E(href)}"><div class="ex-queue-title"><strong>${E(t.title||T('unavailable'))}</strong><span class="ex-queue-badge ex-status-${state}">${H(state==='unavailable'?'queueUnavailable':state)}</span></div><div class="ex-queue-context"><span>${E(d.job_number||d.number)} · ${E(d.item_name)}</span><span>${E(d.sku)}${d.due_date?' · '+H('queueDue',{date:fmtDate(d.due_date)}):''}${d.rush?' · '+H('queueRush'):''}</span>${t.department_id?`<span class="ex-department">${H('department')}: ${E(t.department_name||t.department_id)}</span>`:''}</div>${planningSummary(t.planned_window,t.actual_started_at,t.actual_last_report_at)}${t.quantity?`<div class="ex-queue-quantity"><span>${H('queueProgress',{done:qty(t.completed_minor,t.quantity),total:qty(t.quantity.quantity_minor,t.quantity)})}</span>${state!=='complete'?`<span>${H('queueRemaining',{qty:qty(t.remaining_minor,t.quantity)})}</span>`:''}${state==='candidate'||state==='running'?`<span>${H('queueAvailable',{qty:qty(t.available_minor,t.quantity)})}</span>`:''}</div>`:''}<span class="ex-queue-cta">${H(action(t))} <span aria-hidden="true">→</span></span></a>`
 }
 function render(){
   const rows=flatten(),states=['open',...queueStates],shown=tasks(rows,filter)
   root.innerHTML=`<section class="ex-page ex-queue"><div class="ex-queue-heading"><h2>${H('queueTitle')}</h2><p>${H('queueHelp')}</p></div><div class="ex-queue-filters" role="group" aria-label="${H('queueFilter')}">${states.map(k=>`<button type="button" class="ex-queue-filter" data-ex-filter="${k}" aria-pressed="${filter===k}">${H(k==='open'?'queueOpen':k==='candidate'?'queueReady':k==='blocked'?'queueWaiting':k)} <b>${count(rows,k)}</b></button>`).join('')}</div>
    ${shown.length?`<div class="ex-queue-list">${shown.map(taskRow).join('')}</div>`:`<section class="card card-b ex-queue-empty"><h3>${H(rows.length?'queueEmptyFilter':'queueEmpty')}</h3><p>${H(rows.length?'queueEmptyFilterHelp':'queueEmptyHelp')}</p>${filter!=='open'?'<button type="button" class="btn ghost" data-ex-filter="open">'+H('queueOpen')+'</button>':''}</section>`}
    ${page>1||data.truncated?`<div class="ex-queue-pages"><button class="btn ghost" data-ex-page="-1" ${page===1?'disabled':''}>${H('queuePrevious')}</button><span>${H('queuePage',{page})}</span><button class="btn ghost" data-ex-page="1" ${!data.truncated?'disabled':''}>${H('queueNext')}</button></div><p class="dim">${H('queuePageHelp')}</p>`:''}</section>`
   root.querySelectorAll('[data-ex-filter]').forEach(btn=>btn.onclick=()=>{filter=btn.dataset.exFilter;render();root.querySelector('[data-ex-filter="'+filter+'"]')?.focus()})
   root.querySelectorAll('[data-ex-page]').forEach(btn=>btn.onclick=()=>load(page+Number(btn.dataset.exPage)))
 }
 async function load(next=page){
   if(busy||!current())return
   busy=true;root.innerHTML=`<p role="status">${H('loading')}</p>`
   try{const x=await api.get('/api/production/executions/mine?page='+next);if(!current())return;data=x;page=x.page||next;render()}
   catch(e){if(current()){root.innerHTML=`<p role="alert">${H('queueFailed')}</p><button class="btn ghost" id="ex-queue-retry">${H('refresh')}</button>`;root.querySelector('#ex-queue-retry').onclick=()=>load(next)}}
   finally{busy=false}
 }
 $('#ex-mine-refresh').onclick=()=>load()
 await load()
}
export async function productionExecutionView(key){
 if(!keyPattern.test(key))return
 const tok=routeToken(),current=()=>routeIsCurrent(tok),root=$('#view'),endpoint=path(key)
 style();setPage(T('title'),`<a class="btn ghost" href="#/production-execution/mine">${H('mine')}</a><button type="button" class="btn ghost" id="ex-refresh">${H('refresh')}</button>`)
 let inputs=null,saved=null,review=null,payload=null,busy=false,pending=null,execution=null,rebindPending=null,schedulePending=null,reviewSources=[]
 const requestedTask=new URLSearchParams(location.hash.split('?')[1]||'').get('task')
 let focusTask=/^[1-9]\d*$/.test(requestedTask||'')?Number(requestedTask):null
 const live=f=>current()&&f.isConnected
 function message(text){const el=root.querySelector('#ex-message');if(el){el.textContent=text;el.hidden=!text}}
 function renderError(e){root.innerHTML=`<section class="ex-page"><section class="card card-b"><p role="alert">${E(error(e))}</p></section></section>`}
 const heading=d=>`<h2>${E(d.job_number||d.number)} · ${E(d.item_name)}</h2><p>${E(d.number)} · ${E(d.sku)} · ${E(qty(d.quantity_minor,d))}</p>`
 function renderRelease(){
  const rules=saved?.ruleset,d=inputs.demand,s=inputs.specification,payment=inputs.release_payment
  const keys=requiredPreviewFacts(rules).filter(k=>!['supply_source','demand_kind','variant_id'].includes(k))
  const matching=Array.isArray(s?.matching_position_indices)?s.matching_position_indices:null
  // Only an exact, uniquely matching SKU can preselect the specification position. Quantity
  // alone is insufficient to identify an item. Every selection still passes server review.
  const selected=matching?.length===1&&s.positions[matching[0]]?.sku===d.sku?matching[0]:null
  const sourceText=d.source==='manufactured'?T('sourceMade'):d.source==='purchased'?T('sourceBought'):T('sourceStock')
  const system=`<div class="ex-auto-system"><strong>${H('sourceSystem')}</strong><span>${H('sourceSupply')}: ${E(sourceText)}</span><span>${H('sourceDemand')}: ${H(d.kind==='job'?'sourceOrder':'sourceReplenish')}</span><span>SKU: ${E(d.sku)} · ID ${E(d.variant_id)}</span></div>`
  root.innerHTML=`<section class="ex-page"><section class="card card-b">${heading(d)}<h3>${H('releaseTitle')}</h3><p>${H('releaseIntro')}</p><div class="ex-links">${s?`<a href="#/work-order/job/${d.job_id}">${H('specLink')}</a>`:''}<a href="#/production-rules">${H('rulesLink')}</a></div>
  ${rules?`<form id="ex-preview" class="ex-form">${s?`<p>${H('specify',{n:s.number})}</p><label for="ex-position">${H('position')}</label><select class="input" id="ex-position" aria-describedby="ex-position-status" required>${opt('',T('choose'),selected===null)}${s.positions.map((p,i)=>`<option value="${i}" ${selected===i?'selected':''}>${E(labelPosition(p,i))}${matching&&!matching.includes(i)?' · '+H('sourceMismatch'):''}</option>`).join('')}</select><p class="dim" id="ex-position-status"></p><div id="ex-position-details"></div>`:''}<p>${H('rules',{n:saved.revision})}</p>${system}${paymentCard(payment,{attest:true})}${keys.length?`<h3>${H('facts')}</h3><p>${H('sourceHelp')}</p><p id="ex-auto-summary" role="status" class="ex-auto-summary"></p>`:''}${keys.map((k,i)=>`<div class="ex-auto-field"><label for="ex-fact-${i}">${E(factTitle(k))}</label>${factTitle(k)!==k?`<small class="dim">${E(k)}</small>`:''}<select class="input" data-ex-fact="${i}" id="ex-fact-${i}" aria-describedby="ex-source-${i}" required>${opt('',T('choose'))}${factOptions(rules,k).map(v=>opt(v,factLabel(v))).join('')}${opt('custom',T('custom'))}</select><div data-ex-custom="${i}" hidden><label for="ex-other-${i}">${H('typed')}</label><input id="ex-other-${i}" class="input" maxlength="160" disabled></div><p class="ex-auto-provenance" id="ex-source-${i}"></p><div class="ex-fact-override" data-ex-override="${i}" hidden><p id="ex-override-info-${i}"></p><label for="ex-override-${i}">${H('sourceOverrideReason')}</label><textarea class="input" id="ex-override-${i}" aria-describedby="ex-override-info-${i}" maxlength="500" rows="2" disabled></textarea></div></div>`).join('')}<button class="btn primary" type="submit" ${payment?.status==='blocked'?'disabled':''}>${H('preview')}</button></form>`:`<p>${H('noRules')}</p>`}
  </section><div id="ex-review"></div><p id="ex-message" role="alert" hidden></p></section>`
  const f=root.querySelector('#ex-preview')
  if(!f)return
  const manual=new Map(),notes=[],overrides=new Map(),invalidFact=Symbol('invalid')
  let positionChanged=false,positionVersion=0
  const invalidate=()=>{review=null;payload=null;pending=null;reviewSources=[];root.querySelector('#ex-review').innerHTML='';message('')}
  const positionIndex=()=>{const v=f.querySelector('#ex-position')?.value;return v?Number(v):null}
  const field=i=>f.querySelector('#ex-fact-'+i)
  const customState=i=>{const show=field(i).value==='custom',wrap=f.querySelector('[data-ex-custom="'+i+'"]'),input=wrap.querySelector('input');wrap.hidden=!show;input.disabled=!show;input.required=show}
  const sourceLabel=x=>x.source==='variant'?T('sourceVariant',{field:x.field}):T('sourceSpec',{version:s.number,field:specTitle(x.field)})
  const readFact=i=>{try{const v=field(i).value,x=JSON.parse(v==='custom'?f.querySelector('#ex-other-'+i).value:v);if(x!==null&&!['boolean','string','number'].includes(typeof x)||typeof x==='number'&&!Number.isSafeInteger(x))return invalidFact;return x}catch{return invalidFact}}
  function updateOverride(i,x){
   const wrap=f.querySelector('[data-ex-override="'+i+'"]'),reason=wrap.querySelector('textarea'),selected=readFact(i),show=!!x&&selected!==invalidFact&&selected!==x.value
   wrap.hidden=!show;reason.disabled=!show;reason.required=show
   if(!show){reason.value='';overrides.delete(i);return}
   const fingerprint=JSON.stringify([positionVersion,x.source,x.field,x.value,selected])
   if(overrides.get(i)?.fingerprint!==fingerprint)reason.value=''
   overrides.set(i,{fingerprint,source_value:x.value,selected_value:selected})
   wrap.querySelector('p').textContent=T('sourceOverrideMessage',{source:typedFactLabel(x.value),selected:typedFactLabel(selected)})
  }

  function refreshSuggestions(){
   const index=positionIndex(),position=index!==null?s?.positions[index]:null,eligible=matching?.includes(index)===true
   if(s){
     root.querySelector('#ex-position-details').innerHTML=position?`<div class="ex-position"><p>${E(position.detail||'')}</p>${(position.decoration_locations?.locations||[]).map(l=>`<p>${E(l.location)} · ${E(l.method)}</p>`).join('')}</div>`:''
     root.querySelector('#ex-position-status').textContent=index===null?T('sourceChoosePosition'):!eligible?T('sourceMismatchFull'):selected===index&&!positionChanged?T('sourcePositionExact'):T('sourcePositionReview')
   }
   keys.forEach((k,i)=>{
     const x=suggestRouteFact(k,factOptions(rules,k).map(v=>JSON.parse(v)),{variantParameters:inputs.variant_parameters,position,positionEligible:eligible})
     const c=field(i),status=f.querySelector('#ex-source-'+i)
     if(!manual.has(i)){
       c.value=x?.matched?JSON.stringify(x.value):''
       customState(i)
       notes[i]=x?.matched?T('sourceAuto',{source:sourceLabel(x)}):x?T('sourceOutside',{source:sourceLabel(x),value:typedFactLabel(x.value)}):T('sourceManual')
       status.dataset.state=x?.matched?'auto':'missing'
     }else{
       notes[i]=manual.get(i)<positionVersion?T('sourceManualRetained'):T('sourceManualSet')
       if(x)notes[i]+=' '+T('sourceKnown',{source:sourceLabel(x),value:typedFactLabel(x.value)})
       status.dataset.state='manual'
     }
     status.textContent=notes[i]
     updateOverride(i,x)
   })
   const summary=f.querySelector('#ex-auto-summary')
   if(summary)summary.textContent=T('sourceSummary',{auto:keys.filter((_,i)=>f.querySelector('#ex-source-'+i).dataset.state==='auto').length,missing:keys.filter((_,i)=>!field(i).value||(field(i).value==='custom'&&!f.querySelector('#ex-other-'+i).value.trim())).length})
  }
  f.addEventListener('change',e=>{
   invalidate()
   if(e.target.id==='ex-position'){positionChanged=true;positionVersion++;refreshSuggestions()}
   if(e.target.dataset.exFact!==undefined){const i=Number(e.target.dataset.exFact);manual.set(i,positionVersion);customState(i);refreshSuggestions()}
  })
  f.addEventListener('input',e=>{if(e.target.id==='ex-payment-note'||e.target.id.startsWith('ex-override-'))invalidate();if(e.target.id.startsWith('ex-other-')){invalidate();manual.set(Number(e.target.id.slice(9)),positionVersion);refreshSuggestions()}})
  refreshSuggestions()
  f.onsubmit=async ev=>{
   ev.preventDefault();if(busy||!live(f))return
   let b,submittedSources
   try{
    if(s&&positionIndex()===null)throw Error()
    const facts=Object.fromEntries(keys.map((k,i)=>{const x=readFact(i);if(x===invalidFact)throw Error();return [k,x]}))
    b={ruleset_revision:saved.revision,facts,...(s?{spec_revision_id:s.id,position_index:positionIndex()}:{})}
    if(overrides.size)b.fact_overrides=Object.fromEntries([...overrides].map(([i,v])=>{const reason=f.querySelector('#ex-override-'+i).value.trim();if(!reason)throw Error();return [keys[i],{source_value:v.source_value,selected_value:v.selected_value,reason}]}))
    if(payment?.status==='attestation_required')b.payment_attestation={verified:f.querySelector('#ex-payment-verify').checked,currency:payment.currency,evidence_sha256:payment.evidence_sha256,note:f.querySelector('#ex-payment-note').value.trim()}
    submittedSources=keys.map((k,i)=>({key:k,value:facts[k],note:notes[i]}))
   }catch{message(T('invalid'));return}
   invalidate();busy=true;Array.from(f.elements).forEach(el=>{el.dataset.previousDisabled=String(el.disabled);el.disabled=true})
   try{const r=await api.post(endpoint+'/preview',b);if(!live(f))return;review=r;payload=b;reviewSources=submittedSources;renderReview()}
   catch(e){if(live(f))message(error(e))}
   finally{busy=false;if(live(f))Array.from(f.elements).forEach(el=>{el.disabled=el.dataset.previousDisabled==='true'})}
  }
 }
 function renderReview(){
  const holder=root.querySelector('#ex-review'),p=review.plan,proof=review.binding?.fact_provenance,localSources=reviewSources.filter(x=>!proof?.some(r=>r.key===x.key))
  holder.innerHTML=`<section class="card card-b ex-form"><h3>${H('previewTitle')}</h3>${paymentCard(review.binding?.release_payment)}${review.position?`<p>${E(labelPosition(review.position,review.binding.position_index))}</p>`:''}${renderFactProof(proof)}${localSources.length?`<details class="ex-auto-review"><summary>${H('sourceReview')}</summary><dl>${localSources.map(x=>`<dt>${E(factTitle(x.key))}</dt><dd><strong>${E(typedFactLabel(x.value))}</strong> · ${E(x.note)}</dd>`).join('')}</dl></details>`:''}<p class="dim">${H('sourceGraph')}</p><div class="ex-tasks">${p.nodes.map(n=>`<article class="ex-task"><strong>${E(n.title)}</strong><p>${H('department')}: ${E(n.department_id)} · ${E(qty(n.quantity.quantity_minor,n.quantity))}</p>${prerequisites(n,p.nodes)}</article>`).join('')}</div><form id="ex-release" class="ex-form"><label for="ex-release-note">${H('releaseNote')}</label><textarea class="input" id="ex-release-note" required maxlength="500" rows="3"></textarea><label for="ex-verify" class="ex-check"><input type="checkbox" id="ex-verify" required> ${H('verified')}</label><button type="submit" class="btn primary">${H('release')}</button></form></section>`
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
 function renderRebindHistory(e){
  if(!e.can_manage||!e.rebind_history?.length)return ''
  return `<details class="ex-rebind-history"><summary>${H('rebindHistory')}</summary>${e.rebind_history.map(v=>`<article><p>${H('rebindFrom',{version:v.from.number,position:v.from.index+1})} → ${H('rebindTo',{version:v.to.number,position:v.to.index+1})}</p><p>${E(v.actor)} · ${E(fmtDate(v.created_at))} ${E(fmtTime(v.created_at))} · ${E(v.reason)}</p></article>`).join('')}</details>`
 }
 function wireRebind(e){
  const btn=root.querySelector('#ex-rebind-check'),holder=root.querySelector('#ex-rebind-review')
  if(!btn||!holder)return
  const localMessage=text=>{const el=holder.querySelector('#ex-rebind-message');if(el){el.textContent=text;el.hidden=!text}}
  const renderCandidate=c=>{
   const r=c.review
   holder.innerHTML=`<section class="ex-position ex-form"><h3>${H('rebindTitle')}</h3><p>${H('rebindFrom',{version:r.from.number,position:r.from.index+1})}</p><p>${H('rebindTo',{version:r.to.number,position:r.to.index+1})}</p><p><strong>${E(labelPosition(c.position,r.to.index))}</strong></p><p>${H('rebindMatched')}</p>${r.commercial_changed?`<p class="ex-hold">${H('rebindFinancial')}</p>`:''}${r.schedule_changed?`<p class="ex-hold">${H('rebindSchedule')}</p>`:''}<form id="ex-rebind-form" class="ex-form"><label for="ex-rebind-reason">${H('rebindReason')}</label><textarea class="input" rows="3" maxlength="500" required id="ex-rebind-reason"></textarea><label for="ex-rebind-verify" class="ex-check"><input id="ex-rebind-verify" type="checkbox" required> ${H('rebindVerified')}</label><button class="btn primary" type="submit">${H('rebindApply')}</button></form><p id="ex-rebind-message" role="alert" hidden></p></section>`
   const f=holder.querySelector('form')
   f.onsubmit=event=>{
    event.preventDefault();if(busy||!live(f)||pending)return
    const body=rebindPending||{review_sha256:c.review_sha256,verified_rebind:f.querySelector('#ex-rebind-verify').checked,reason:f.querySelector('#ex-rebind-reason').value.trim(),request_id:requestId()}
    if(!body.verified_rebind||!body.reason){localMessage(T('invalid'));return}
    confirmModal(T('rebindTitle'),T('rebindConfirm'),async()=>{
     if(busy||!live(f)||pending)return
     busy=true;rebindPending=body;btn.disabled=true;localMessage('');Array.from(f.elements).forEach(el=>el.disabled=true)
     try{const x=await api.post(endpoint+'/rebind',body);if(!live(f))return;execution=x.execution;rebindPending=null;toast(T('rebindSuccess'));renderExecution()}
     catch(err){if(live(f)){localMessage(error(err));if(err.status&&err.status<500){rebindPending=null;btn.disabled=false;Array.from(f.elements).forEach(el=>el.disabled=false)}else f.querySelector('[type=submit]').disabled=false}}
     finally{busy=false}
    },T('rebindApply'))
   }
  }
  btn.onclick=async()=>{
   if(busy||!current()||rebindPending||pending)return
   busy=true;btn.disabled=true;holder.innerHTML=`<p role="status">${H('loading')}</p>`
   try{const c=await api.get(endpoint+'/rebind-preview');if(current()&&holder.isConnected)renderCandidate(c)}
   catch(err){if(current()&&holder.isConnected)holder.innerHTML=`<p role="alert" class="ex-hold">${E(error(err))}</p>`}
   finally{busy=false;if(current()&&btn.isConnected)btn.disabled=false}
  }
 }
 function renderExecution(){
  const e=execution,d=e.demand
  root.innerHTML=`<section class="ex-page"><section class="card card-b">${heading(d)}${e.can_manage?`<p>${H('intro')}</p>`:''}${e.can_manage?`<p>${H('reason',{name:e.created_by})}: ${E(e.release_note)}</p>${paymentCard(e.binding?.release_payment,{historical:true})}${renderFactProof(e.binding?.fact_provenance)}`:''}${e.effective_spec_number!=null?`<p>${H('rebindCurrent',{version:e.effective_spec_number,position:e.effective_position_index+1})}</p>`:''}${e.held_reason?`<p role="alert" class="ex-hold">${H('hold')}</p>`:''}<div class="ex-links">${d.job_id?`<a href="#/work-order/job/${d.job_id}">${H('specLink')}</a>`:''}<a href="#/production-demands/${d.job_id?'job/'+d.job_id:'stock'}">${H('back')}</a>${e.can_manage&&d.kind==='stock_replenishment'&&d.source==='manufactured'?'<button type="button" class="btn primary" id="ex-made-stock-receipt">'+E(manufacturedReceiptButton())+'</button>':''}</div>${e.can_manage&&e.held_reason&&d.kind==='job'&&d.job_id?e.held_reason==='demand_spec_material_inactive'?`<div class="ex-rebind"><p>${H('rebindMaterialHint')}</p><a class="btn" href="#/work-order/job/${d.job_id}?tab=revisions">${H('rebindMaterialLink')}</a></div>`:`<div class="ex-rebind"><p>${H('rebindIntro')}</p><button class="btn" type="button" id="ex-rebind-check">${H('rebindCheck')}</button><div id="ex-rebind-review"></div></div>`:''}${renderRebindHistory(e)}</section><div class="ex-tasks">${e.tasks.map(n=>{
   const r=n.readiness,mine=n.assigned_id===e.actor_id,total=n.quantity.quantity_minor
   return `<article class="card card-b ex-task" tabindex="-1" data-ex-task-id="${n.task_id}"><div class="ex-row"><h3>${E(n.title)}</h3><span class="ex-badge">${H(labelTask(n,e))}</span></div><p class="ex-department">${H('department')}: ${E(n.department_name||n.department_id)}${e.can_manage&&n.department_name&&n.department_name!==n.department_id?` <small class="dim">(${E(n.department_id)})</small>`:''}</p><progress value="${r.completed_minor}" max="${total}" aria-label="${H('done')}"></progress><p>${H('done')}: <strong>${E(qty(r.completed_minor,n.quantity))} / ${E(qty(total,n.quantity))}</strong></p><p>${H('ready')}: ${E(qty(e.held_reason?0:r.dependency_ceiling_minor,n.quantity))} · ${H('remaining')}: ${E(qty(r.remaining_minor,n.quantity))}</p>${prerequisites(n,e.tasks)}${planningSummary(n.planned_window,n.started_at,n.actual_last_report_at,{showEmpty:e.can_manage})}${planningEditor(n,e)}
   ${taskArtworkPanel(e,n)}
   ${e.can_manage&&n.assignment_needs_confirmation?`<p class="ex-hold" role="status">${H('workerAssignmentConfirm')}</p>`:''}
   ${e.can_manage&&!n.running&&r.remaining_minor&&!e.held_reason?`<form class="ex-form ex-inline" data-ex-assign="${n.task_id}"><label for="ex-assignee-${n.task_id}">${H('assigned')}</label><select id="ex-assignee-${n.task_id}" class="input">${opt('',T('unassigned'),n.assigned_id==null)}${memberOptions(e.members,n)}${n.assigned_id&&!e.members.some(m=>m.id===n.assigned_id)?opt(n.assigned_id,'#'+n.assigned_id,true):''}</select><button class="btn ghost" type="submit">${H('assign')}</button><small class="dim">${H('departmentMembershipHint')}</small></form>`:''}
   ${mine&&r.remaining_minor?`<div class="ex-actions">${!n.running&&!e.held_reason&&r.dependency_ceiling_minor?`<button class="btn primary" type="button" data-ex-action="start" data-task="${n.task_id}">${H('start')}</button>`:''}${n.running?`<button class="btn ghost" type="button" data-ex-action="pause" data-task="${n.task_id}">${H('pause')}</button>`:''}</div>${n.running&&!e.held_reason?`<form class="ex-form ex-inline" data-ex-finish="${n.task_id}"><label for="ex-output-${n.task_id}">${H('outputUnit',{unit:t('inventory.'+n.quantity.unit,n.quantity.unit)})}</label><input class="input" id="ex-output-${n.task_id}" required inputmode="decimal" maxlength="18" aria-describedby="ex-output-help-${n.task_id}"><button class="btn primary" type="submit">${H('finish')}</button><p class="ex-output-help" id="ex-output-help-${n.task_id}" role="status">${H('outputAvailable',{quantity:qty(r.dependency_ceiling_minor,n.quantity)})}</p></form>`:''}`:''}
   ${e.can_manage&&n.running&&!mine?`<button class="btn ghost" type="button" data-ex-action="manager-pause" data-task="${n.task_id}">${H('managerPause')}</button>`:''}<details><summary>${H('history')}</summary>${n.events.slice(-20).reverse().map(v=>`<p>${H('event_'+v.action)} · ${E(v.actor)} · ${E(fmtDate(v.created_at))} ${E(fmtTime(v.created_at))}${v.reported_minor?' · '+E(qty(v.reported_minor,n.quantity)):''}</p>`).join('')}</details></article>`
  }).join('')}</div><p id="ex-message" role="alert" hidden></p></section>`
  wireRebind(e)
  wireTaskArtworkPanels(root,key,d.job_id,current)
  const made=root.querySelector('#ex-made-stock-receipt');if(made)made.onclick=()=>{if(!busy&&current()&&!pending&&!rebindPending&&!schedulePending)manufacturedReceiptDialog(key)}
  if(focusTask!==null){const selected=root.querySelector('[data-ex-task-id="'+focusTask+'"]');focusTask=null;if(selected){selected.classList.add('ex-task-selected');selected.focus({preventScroll:true});selected.scrollIntoView({block:'start'})}}
  const choose=id=>e.tasks.find(n=>n.task_id===Number(id))
  const send=async(task,body)=>{
   if(!task||busy||!current())return
   if(rebindPending){message(T('uncertain'));return}
   const fingerprint=JSON.stringify([task.task_id,body])
   if(pending&&pending.fingerprint!==fingerprint){message(T('uncertain'));return}
   const b=pending?.body||{...body,revision:task.revision,request_id:requestId()}
   pending={fingerprint,body:b};busy=true;message('')
   const controls=Array.from(root.querySelectorAll('button,input,select'));controls.forEach(el=>el.disabled=true)
   try{const out=await api.post(endpoint+'/tasks/'+task.task_id,b);if(!current())return;execution=out.execution;pending=null;toast(T('success'));renderExecution()}
   catch(e){if(current()){message(error(e));if(e.status&&e.status<500)pending=null;controls.forEach(el=>el.disabled=false)}}
   finally{busy=false}
  }
  root.querySelectorAll('.task-plan-form input[name="start_time"],.task-plan-form input[name="end_time"]').forEach(el=>{
   // Numeric mobile keyboards may not have a colon; typing 0830 yields 08:30.
   el.oninput=()=>{const v=el.value;if(/^\d{3,4}$/.test(v))el.value=v.slice(0,2)+':'+v.slice(2)}
  })
  root.querySelectorAll('[data-ex-schedule]').forEach(f=>f.onsubmit=async ev=>{
   ev.preventDefault();const n=choose(f.dataset.exSchedule);if(!n||busy||!current())return
   const feedback=f.querySelector('[data-ex-schedule-message]')
   if(pending||rebindPending){feedback.textContent=T('uncertain');return}
   const action=ev.submitter?.value==='clear'?'clear':'set',reason=f.elements.namedItem('reason').value.trim()
   const body={action,reason,expected_revision:n.schedule_revision,...(action==='set'?{local_start:f.elements.namedItem('start_date').value+'T'+f.elements.namedItem('start_time').value,local_end:f.elements.namedItem('end_date').value+'T'+f.elements.namedItem('end_time').value,timezone:e.schedule_timezone}:{})}
   if(!reason){feedback.textContent=P('task_schedule_invalid');return}
   const fingerprint=JSON.stringify([n.task_id,body])
   if(schedulePending&&schedulePending.fingerprint!==fingerprint){feedback.textContent=T('uncertain');return}
   const b=schedulePending?.body||{...body,request_id:requestId()}
   schedulePending={fingerprint,body:b};busy=true;feedback.textContent=''
   const controls=Array.from(root.querySelectorAll('button,input,select,textarea')),disabled=controls.map(el=>el.disabled);controls.forEach(el=>el.disabled=true)
   try{const x=await api.post(endpoint+'/tasks/'+n.task_id+'/schedule',b);if(!current())return;execution=x.execution;schedulePending=null;focusTask=n.task_id;toast(P('saved'));renderExecution()}
   catch(err){if(current()&&f.isConnected){feedback.textContent=err.status&&err.status<500?scheduleError(err):T('uncertain');if(err.status&&err.status<500)schedulePending=null;controls.forEach((el,i)=>el.disabled=disabled[i])}}
   finally{busy=false}
  })
  root.querySelectorAll('[data-ex-schedule-history]').forEach(btn=>btn.onclick=async()=>{
   const holder=btn.closest('.task-plan-editor')?.querySelector('[data-ex-schedule-history-result]');if(!holder)return
   btn.disabled=true;holder.textContent=T('loading')
   try{const r=await api.get(endpoint+'/tasks/'+btn.dataset.exScheduleHistory+'/schedule');if(current()&&holder.isConnected)holder.innerHTML=renderScheduleHistory(r)}
   catch(err){if(current()&&holder.isConnected)holder.textContent=scheduleError(err)}
   finally{if(btn.isConnected)btn.disabled=false}
  })
  root.querySelectorAll('[data-ex-action]').forEach(btn=>btn.onclick=()=>{const n=choose(btn.dataset.task);if(btn.dataset.exAction==='manager-pause')confirmModal(T('managerPauseTitle'),T('managerPauseConfirm'),()=>{if(current())return send(n,{action:'pause'})},T('managerPause'));else send(n,{action:btn.dataset.exAction})})
  root.querySelectorAll('[data-ex-assign]').forEach(f=>f.onsubmit=ev=>{ev.preventDefault();const n=choose(f.dataset.exAssign),raw=f.querySelector('select').value;send(n,{action:'assign',assigned_id:raw?Number(raw):null})})
  root.querySelectorAll('[data-ex-finish]').forEach(f=>{const n=choose(f.dataset.exFinish),input=f.querySelector('input'),help=f.querySelector('.ex-output-help');input.addEventListener('input',()=>{const q=parseMinor(input.value,n.quantity.precision);help.textContent=!input.value?T('outputAvailable',{quantity:qty(n.readiness.dependency_ceiling_minor,n.quantity)}):!q||q>n.readiness.dependency_ceiling_minor?T('outputInvalid'):T('outputRemaining',{quantity:qty(n.readiness.remaining_minor-q,n.quantity)})});f.onsubmit=ev=>{ev.preventDefault();const q=parseMinor(input.value,n.quantity.precision);if(!q||q>n.readiness.dependency_ceiling_minor){message(T('execution_quantity'));return}send(n,{action:'finish',quantity_minor:q})}})
 }
 async function load(){
  if(!current()||busy)return
  busy=true;pending=null;rebindPending=null;schedulePending=null;root.innerHTML=`<p role="status">${H('loading')}</p>`
  try{
   try{execution=await api.get(endpoint);if(current())renderExecution();return}
   catch(e){if(e.status!==404||window.__me?.can_manage!==true)throw e}
   const [i,r]=await Promise.all([api.get(endpoint+'/inputs'),api.get('/api/production/route-rules')]);if(!current())return;inputs=i;saved=r.current;renderRelease()
  }catch(e){if(current())renderError(e)}finally{busy=false}
 }
 $('#ex-refresh').onclick=load
 await load()
}
