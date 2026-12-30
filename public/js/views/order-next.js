import {api,esc,shopNumber,shopLocale} from '../core.js'
import {t} from '../i18n.js'
import {minorText} from '../shared/inventory-quantity.js'

const en={
 checking:'Checking recorded specification, requirements and assigned work…',asChecked:'Records at the last check; refresh this order after changes.',items:'Fill order items',itemsHint:'No actual production item quantity is recorded. Enter or review the items; a referenced estimate is not a production plan.',
 spec:'Open specification versions',specMissing:'No saved specification version. Prepare the specification for review; a draft is not approval.',
 specDraft:'The latest version is a draft. Review it before recording a client decision.',
 specSubmitted:'Submission was marked. Record the client decision only after it has actually been made.',
 specRejected:'Changes were requested for the latest saved version. Review the order and record a new version when ready.',
 specUnknown:'The current specification could not be verified. Review the latest records before continuing.',
 specStale:'The approved version no longer matches the current order. Review the changes and record a new approval before deriving material requirements.',
 specIncomplete:'The exact approved specification could not be used for material requirements. Review its source items and attachments.',
 material:'Review material requirements',materialCreate:'The current recorded specification has {count} positions available for exact material requirement review. Creating a requirement does not reserve stock or release production.',
 materialManual:'Some positions need manual review before exact material requirements can be created. Review the selected catalog variants, quantities or existing requirements.',
 materialExisting:'Existing requirements need review. An old or manually created requirement is not proof that this position is covered.',
 materialHold:'A linked requirement is no longer active or its approved source changed. Review the original requirement and specification before continuing.',
 materialMany:'There are {count} requirements. Open the list to review them; not every record has been checked here.',materialUnknown:'The requirements list could not be fully verified. Review the current records.',
 reserve:'Reserve and assign stock',reserveHint:'{sku}: no recorded picking task for this stock requirement. Review available stock addresses and reserve only what is needed.',
 pick:'Review picking tasks',pickHint:'{sku}: {picked} picked and {reserved} currently reserved in checked tasks; review the open picking tasks; this is not confirmation of delivery to production.',
 pickShort:'{sku}: checked picking tasks record {picked} picked against {quantity}; review any remaining quantity or shortage.',
 pickUnknown:'{sku}: picking records could not all be verified. Open the filtered list and review the current quantities.',
 buy:'Review procurement',buyHint:'{sku}: {received} received in procurement records against {quantity} required; review the supplier and receiving status; receipt does not prove availability for production.',
 buyUnknown:'{sku}: procurement evidence could not be verified. Review the current purchasing records.',
 production:'Review production route',productionMissing:'{sku}: no released execution route was found. Review the production method and plan where needed; the application does not assume all orders need this route.',
 productionHeld:'{sku}: the released execution route is on hold. Review the source and recorded hold reason before continuing.',
 productionWork:'{sku}: {remaining} of {total} recorded route operations still have remaining work. Open the route to review assignments, prerequisites and reported output.',
 productionUnknown:'{sku}: the current execution record could not be verified. Review the demand and production records.',
 productionDone:'The checked routes have no remaining operation quantities. This is not a confirmation of order completion or delivery. Review the next order operation.',
 legacy:'Open production tasks',legacyHint:'This order also uses the existing task workflow. Review its recorded progress and production requirements; no new route is implied.',
 pay:'Review invoices',payHint:'There are recorded invoice balances to review. This is not a production release rule or a verified bank payment.',
 customer:'Review customer status link',customerHint:'A current status link is not recorded. You can create or review it if the customer needs tracking; nothing is sent automatically.',
 customerExisting:'Review the existing customer status link if needed. The recorded order stage is not proof of delivery.',
 records:'Review order history',recordsHint:'Review the recorded order stage, shipment and documents before closing the order. The card does not confirm delivery.',
 shipping:'Review shipping',shippingHint:'The saved order stage is shipping. Review shipment records and actual delivery information before closing.',
 review:'Review recorded information',reviewHint:'The checked records do not establish another automatic step. Open the order and review the remaining work.',
 specFact:'Specification v{version}: {state}',specNone:'Specification not saved',draft:'draft',submitted:'submission marked',rejected:'changes requested',recorded:'approval recorded',specSourceUnknown:'Current source not verified',
 demandFact:'Material requirements: {count}',demandUnknown:'Material requirements not verified',demandSource:'Exact approved-source check',invoiceFact:'Invoices with a recorded balance: {count}',invoiceNone:'No active invoice recorded',invoiceNoBalance:'No positive balance in checked invoices',invoiceUnknown:'Invoice balance not established',
 trackAbsent:'Customer link not created',trackActive:'Customer status link active',trackExpired:'Customer status link expired',trackRevoked:'Customer status link revoked',trackChanged:'Customer status link needs review',trackUnknown:'Customer status link not verified',
}
const T=(k,p)=>t('order-workspace.next.'+k,en[k]||k,p),H=(k,p)=>esc(T(k,p))
const validId=n=>Number.isSafeInteger(n)&&n>0
const validUid=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s)
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const array=x=>Array.isArray(x)?x:[]
const safeCount=n=>Number.isSafeInteger(n)&&n>=0
const finite=x=>typeof x==='number'&&Number.isFinite(x)
const fixed=(n,d)=>{const a=minorText(n,d.precision,shopLocale().startsWith('ru')?',':'.');return a===null?'—':a+' '+t('inventory.'+d.unit,String(d.unit??''))}
const noData=(error)=>({error})
const workTab=(id,tab)=>'#/work-order/job/'+id+'?tab='+tab
const route=d=>'#/production-execution/'+encodeURIComponent(d.uid)
const picks=d=>'#/warehouse-picks?demand='+encodeURIComponent(d.uid)
const procurement=d=>'#/procurement/demand/'+encodeURIComponent(d.uid)
const demands=id=>'#/production-demands/job/'+id
const decision=(key,href,hint,p)=>({label:T(key),href,hint:T(hint,p)})
const specStatus={draft:'draft',submitted:'submitted',rejected:'rejected',recorded:'recorded'}
const trackingStatus={absent:'trackAbsent',active:'trackActive',expired:'trackExpired',revoked:'trackRevoked',customer_changed:'trackChanged'}
export const actualItems=d=>array(d.items).some(i=>['job_lines','job_legacy'].includes(i.source)&&finite(i.qty)&&i.qty>0)
export const shouldReviewExact=d=>d?.kind==='job'&&d?.capabilities?.sales===true&&d?.capabilities?.purchasing===true&&d.job?.status==='active'&&validId(d.id)&&d.job.id===d.id&&array(d.items).some(i=>i.source==='job_lines'&&validId(i.catalog_variant_id))
function invoiceEvidence(d){
 if(d.capabilities?.finance!==true||!d.finance||!Array.isArray(d.finance.invoices))return null
 const rows=d.finance.invoices.filter(i=>i.status!=='void')
 if(!rows.length&&!array(d.warnings).includes('invoices_truncated'))return {text:T('invoiceNone'),outstanding:false}
 const n=rows.filter(i=>finite(i.amount_due)&&finite(i.amount_paid)&&i.amount_due>i.amount_paid).length
 if(n)return {text:T('invoiceFact',{count:shopNumber(n)}),outstanding:true}
 if(array(d.warnings).includes('invoices_truncated')||rows.some(i=>!finite(i.amount_due)||!finite(i.amount_paid)))return {text:T('invoiceUnknown'),outstanding:false}
 return {text:T('invoiceNoBalance'),outstanding:false}
}
const recordFacts=(d,e,tracking)=>{
 const facts=[],spec=e?.spec?.revisions?.find(r=>r.id===e.spec.latest_id)
 if(spec&&validId(spec.number)&&Object.hasOwn(specStatus,spec.status))facts.push(T('specFact',{version:shopNumber(spec.number),state:T(specStatus[spec.status])}))
 else facts.push(T(e?.spec&&!e.spec.error?'specNone':'specSourceUnknown'))
 if(safeCount(e?.demands?.total))facts.push(T('demandFact',{count:shopNumber(e.demands.total)}));else facts.push(T('demandUnknown'))
 const invoice=invoiceEvidence(d);if(invoice)facts.push(invoice.text)
 if(tracking&&Object.hasOwn(trackingStatus,tracking.state))facts.push(T(trackingStatus[tracking.state]));else facts.push(T('trackUnknown'))
 return facts
}
function pickCheck(d,p){
 if(!p||p.error||!Array.isArray(p.rows)||!safeCount(p.total)||p.total!==p.rows.length||p.rows.some(r=>r.demand_uid!==d.uid||!validUid(r.uid)||!safeCount(r.picked_minor)||!safeCount(r.reserved_minor)))return decision('pick',picks(d),'pickUnknown',{sku:d.sku})
 if(!p.rows.length)return decision('reserve',picks(d),'reserveHint',{sku:d.sku})
 const picked=p.rows.reduce((n,r)=>n+r.picked_minor,0),reserved=p.rows.reduce((n,r)=>n+r.reserved_minor,0),open=p.rows.filter(r=>r.status==='open')
 if(!Number.isSafeInteger(picked)||!Number.isSafeInteger(reserved)||!safeCount(d.effective_quantity_minor))return decision('pick',picks(d),'pickUnknown',{sku:d.sku})
 if(open.some(x=>x.source_open===false))return decision('pick',picks(d),'pickUnknown',{sku:d.sku})
 if(open.length)return decision('pick',open.length===1?'#/warehouse-picks/'+open[0].uid:picks(d),'pickHint',{sku:d.sku,picked:fixed(picked,d),reserved:fixed(reserved,d)})
 if(p.rows.some(r=>r.status!=='closed')||picked!==d.effective_quantity_minor)return decision('pick',picks(d),'pickShort',{sku:d.sku,picked:fixed(picked,d),quantity:fixed(d.effective_quantity_minor,d)})
 return null
}
function procureCheck(d,p){
 const r=p?.demand
 if(!r||r.uid!==d.uid||!safeCount(r.received_minor)||!safeCount(r.quantity_minor)||r.quantity_minor!==d.quantity_minor)return decision('buy',procurement(d),'buyUnknown',{sku:d.sku})
 if(r.received_minor!==r.quantity_minor||r.demand_status!=='open')return decision('buy',procurement(d),'buyHint',{sku:d.sku,received:fixed(r.received_minor,d),quantity:fixed(r.quantity_minor,d)})
 return null
}
function routeCheck(d,r){
 if(r?.error===404&&r.code==='execution_missing')return {work:null,missing:true}
 if(r?.error||r?.demand?.uid!==d.uid||!Array.isArray(r.tasks)||!r.tasks.length||r.tasks.some(t=>!safeCount(t.readiness?.remaining_minor)))return {work:decision('production',route(d),'productionUnknown',{sku:d.sku})}
 if(r.held_reason)return {held:decision('production',route(d),'productionHeld',{sku:d.sku})}
 const n=r.tasks.filter(t=>t.readiness.remaining_minor>0).length
 return n?{work:decision('production',route(d),'productionWork',{sku:d.sku,remaining:shopNumber(n),total:shopNumber(r.tasks.length)})}:{done:true}
}
// One recommended screen from observed records, never a release/payment/stock gate.
// The evidence object contains manager-only responses from existing read-only endpoints.
export function chooseOrderNext(d,e={},tracking=null){
 if(!shouldReviewExact(d))return null
 const id=d.id,facts=recordFacts(d,e,tracking),finish=x=>({...x,facts}),spec=e.spec?.revisions?.find(r=>r.id===e.spec.latest_id),specLink=workTab(id,'revisions'),demandLink=demands(id)
 if(!e.spec||e.spec.error)return finish(decision('spec',specLink,'specUnknown'))
 if(!spec)return finish(decision('spec',specLink,'specMissing'))
 if(spec.status!=='recorded'){
  const k={draft:'specDraft',submitted:'specSubmitted',rejected:'specRejected'}[spec.status]||'specUnknown'
  return finish(decision('spec',specLink,k))
 }
 const c=e.candidates
 if(c?.error||!c||c.job_id!==id||c.revision_id!==spec.id||!hash(c.spec_sha256)||c.spec_sha256!==spec.hash||!Array.isArray(c.positions)||!c.positions.length){
  const k=c?.code==='spec_demand_stale'?'specStale':c?.code==='spec_demand_incomplete'?'specIncomplete':'specUnknown'
  return finish(decision('spec',specLink,k))
 }
 const knownLinks=new Set(c.positions.filter(p=>p.reason_code==='spec_demand_already_linked'&&validUid(p.existing_demand_uid)).map(p=>p.existing_demand_uid))
 if(array(e.demands?.rows).some(r=>knownLinks.has(r.uid)&&(r.status!=='open'||r.spec_material_source_open===false||r.replacement_source_open===false)))return finish(decision('material',demandLink,'materialHold'))
 const eligible=c.positions.filter(p=>p.eligible===true)
 if(eligible.length)return finish(decision('material',specLink,'materialCreate',{count:shopNumber(eligible.length)}))
 if(c.positions.some(p=>['spec_demand_variant_missing','spec_demand_variant_invalid','spec_demand_quantity','spec_demand_duplicate_position'].includes(p.reason_code)))return finish(decision('items',workTab(id,'items'),'materialManual'))
 if(c.positions.some(p=>p.reason_code!=='spec_demand_already_linked'||!validUid(p.existing_demand_uid)))return finish(decision('material',demandLink,'materialExisting'))
 const ids=new Set(c.positions.map(p=>p.existing_demand_uid)),rows=array(e.demands?.rows)
 if(e.demands?.error||!safeCount(e.demands?.total))return finish(decision('material',demandLink,'materialUnknown'))
 if(rows.length!==e.demands.total||e.demands.total>4)return finish(decision('material',demandLink,'materialMany',{count:shopNumber(e.demands.total)}))
 if(ids.size!==c.positions.length)return finish(decision('material',demandLink,'materialExisting'))
 const linked=rows.filter(r=>ids.has(r.uid))
 if(linked.length!==ids.size||linked.some(r=>r.status!=='open'||r.spec_material_source_open!==true||r.replacement_source_open===false))return finish(decision('material',demandLink,'materialHold'))
 if(rows.some(r=>r.status==='open'&&!ids.has(r.uid)))return finish(decision('material',demandLink,'materialExisting'))
 const routeResults=linked.map(r=>routeCheck(r,e.detail?.[r.uid]?.execution))
 const hold=routeResults.find(x=>x.held)
 if(hold)return finish(hold.held)
 // Prioritize an observed supply task rather than suggesting a mandatory payment or launch.
 for(const r of linked){
  let x
  if(r.source==='from_stock')x=pickCheck(r,e.detail?.[r.uid]?.picking)
  else if(r.source==='purchased')x=procureCheck(r,e.detail?.[r.uid]?.procurement)
  else if(r.source!=='manufactured')return finish(decision('material',demandLink,'materialExisting'))
  if(x)return finish(x)
 }
 if(d.tasks?.enrolled&&d.tasks.total>0)return finish(decision('legacy','#/production/jobs/'+id,'legacyHint'))
 const active=routeResults.find(x=>x.work)
 if(active)return finish(active.work)
 // The verified lack of a route is a review suggestion, not a requirement to launch it.
 if(d.job.stage!=='complete'&&d.job.stage!=='shipping'){
  const missing=routeResults.findIndex(x=>x.missing)
  if(missing>=0)return finish(decision('production',route(linked[missing]),'productionMissing',{sku:linked[missing].sku}))
 }
 if(invoiceEvidence(d)?.outstanding)return finish(decision('pay',workTab(id,'finance'),'payHint'))
 if(tracking&&['absent','expired','revoked','customer_changed'].includes(tracking.state)&&tracking.can_create===true)return finish(decision('customer',workTab(id,'overview')+'&focus=tracking','customerHint'))
 if(d.job.stage==='shipping')return finish(decision('shipping','#/production/jobs/'+id+'?shipping=1','shippingHint'))
 if(d.job.stage==='complete')return finish(decision('records',workTab(id,'documents'),'recordsHint'))
 if(routeResults.every(x=>x.done))return finish(decision('production',workTab(id,'production'),'productionDone'))
 return finish(decision('review',workTab(id,'production'),'reviewHint'))
}
async function read(path,call){try{return await call(path)}catch(err){return {error:err.status||500,code:err?.data?.code}}}
export async function collectOrderEvidence(d,call=path=>api.get(path),current=()=>true){
 if(!shouldReviewExact(d))return null
 const id=d.id,base='/api/order-workspace/job/'+id+'/spec-revisions'
 const [spec,requirements]=await Promise.all([read(base,call),read('/api/production-demands/job/'+id+'?page_size=25',call)])
 const e={spec,demands:requirements,candidates:null,detail:{}}
 if(!current())return null
 const latest=spec?.revisions?.find(r=>r.id===spec.latest_id)
 if(!latest||latest.status!=='recorded'||!validId(latest.id))return e
 e.candidates=await read(base+'/'+latest.id+'/material-demands',call)
 if(!current())return null
 const c=e.candidates
 if(c?.error||!Array.isArray(c?.positions)||c.positions.some(p=>p.eligible===true||p.reason_code!=='spec_demand_already_linked'||!validUid(p.existing_demand_uid)))return e
 if(!safeCount(requirements?.total)||requirements.total>4||requirements.total!==array(requirements.rows).length)return e
 const keys=new Set(c.positions.map(p=>p.existing_demand_uid))
 const linked=requirements.rows.filter(r=>keys.has(r.uid)&&r.status==='open'&&r.spec_material_source_open===true&&validUid(r.uid))
 if(linked.length!==keys.size)return e
 await Promise.all(linked.map(async r=>{
  const [execution,supply]=await Promise.all([read('/api/production-demands/'+r.uid+'/execution',call),r.source==='from_stock'?read('/api/picking/tasks?demand_uid='+r.uid+'&page_size=25',call):r.source==='purchased'?read('/api/procurement/demands/'+r.uid,call):Promise.resolve(null)])
  e.detail[r.uid]={execution,...(r.source==='from_stock'?{picking:supply}:r.source==='purchased'?{procurement:supply}:{})}
 }))
 return current()?e:null
}
export function renderEnhancedNext(root,choice){
 if(!root)return
 root.setAttribute('aria-busy',choice?'false':'true')
 root.innerHTML='<div class="ow-next-copy"><h3>'+esc(t('order-workspace.nextActions','Suggested next step'))+'</h3><p class="ow-muted" role="status">'+(choice?esc(choice.hint):H('checking'))+'</p></div>'+(choice?'<div class="ow-action-grid ow-next"><a class="btn ow-link" href="'+esc(choice.href)+'">'+esc(choice.label)+' <span aria-hidden="true">↗</span></a></div>':'')+(choice?.facts?.length?'<div class="ow-next-detail"><div class="ow-next-facts">'+choice.facts.map(f=>'<span>'+esc(f)+'</span>').join('')+'</div><small class="ow-next-aschecked">'+H('asChecked')+'</small></div>':'')
}
