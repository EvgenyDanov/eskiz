import {createHash} from 'node:crypto'
import {all,get,run,tx,getDb} from './db.mjs'
import {scopedProcurementSuppliers,verifyScopedProcurementSupplier} from './procurement-counterparty.mjs'
import {createProcurement,readScopedProcurementDemand,readScopedProcurementDraftReview} from './procurement.mjs'
const base='/api/custom-workspace/procurement',uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const reviewPath=new RegExp('^'+base+'/demands/'+uuid+'/draft$')
const supplierPath=base+'/draft-suppliers',warehousePath=base+'/draft-warehouses'
export const customProcurementCreatePath=(method,path)=>method==='GET'&&(path===supplierPath||path===warehousePath||reviewPath.test(path))||method==='POST'&&reviewPath.test(path)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_procurement_draft_invalid')
const integer=v=>Number.isSafeInteger(v)&&v>0
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const validUid=v=>typeof v==='string'&&new RegExp('^'+uuid+'$').test(v)
const strict=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k))
function selectionQuery(q){
 if(Object.keys(q).some(k=>!['page','q'].includes(k))||q.page!==undefined&&(typeof q.page!=='string'||!/^[1-9][0-9]{0,3}$/.test(q.page))||
 q.q!==undefined&&(typeof q.q!=='string'||q.q.length>120||/[\u0000-\u001f\u007f]/.test(q.q)))invalid()
 return {page:Number(q.page||1),q:q.q}
}
function normalize(b){
 if(!strict(b,['request_id','basis','warehouse_id','warehouse_revision','supplier','quantity_minor','draft_confirmed'])||
 typeof b.request_id!=='string'||!/^[A-Za-z0-9._:-]{16,120}$/.test(b.request_id)||!digest(b.basis)||!integer(b.warehouse_id)||!integer(b.warehouse_revision)||
 !integer(b.quantity_minor)||b.quantity_minor>1e12||b.draft_confirmed!==true||
 !strict(b.supplier,['supplier_key','selection_sha256','confirmed'])||!validUid(b.supplier.supplier_key)||!digest(b.supplier.selection_sha256)||b.supplier.confirmed!==true)invalid()
 return {request_id:b.request_id,basis:b.basis,warehouse_id:b.warehouse_id,warehouse_revision:b.warehouse_revision,supplier:{supplier_key:b.supplier.supplier_key,selection_sha256:b.supplier.selection_sha256,confirmed:true},quantity_minor:b.quantity_minor,draft_confirmed:true}
}
const warehouseFoldRegistered=new WeakSet()
function warehouseChoices({page,q}){
 const db=getDb()
 if(!warehouseFoldRegistered.has(db)){
  db.function('custom_procurement_warehouse_fold',{deterministic:true},v=>String(v??'').normalize('NFKC').toLowerCase())
  warehouseFoldRegistered.add(db)
 }
 const search=(q||'').normalize('NFKC').trim().toLowerCase(),where=" FROM inventory_warehouses WHERE archived=0 AND (?='' OR instr(code_key,?)>0 OR instr(custom_procurement_warehouse_fold(name),?)>0)",params=Array(3).fill(search)
 const total=get('SELECT count(*) n'+where,...params).n
 return {rows:all('SELECT id,code,name,revision'+where+' ORDER BY code_key,id LIMIT 25 OFFSET ?',...params,(page-1)*25),page,total,pages:Math.max(1,Math.ceil(total/25))}
}
export function registerCustomProcurementCreateRoutes(app,{access,wrap,securedMember,freshWorker}){
 const handle=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withProcurementCreateAccess(req.tenant.id,req.member.id,()=>freshWorker(req),scope=>tx(()=>fn(req,scope,{id:req.member.id,name:req.member.name,tenant:req.tenant.slug})))
  res.status(result.status||200).json(result.body)
 })
 app.get(supplierPath,handle((req,scope,actor)=>({body:scopedProcurementSuppliers(selectionQuery(req.query),actor)})))
 app.get(warehousePath,handle(req=>({body:warehouseChoices(selectionQuery(req.query))})))
 app.get(base+'/demands/:uid/draft',handle((req,scope)=>{
  if(Object.keys(req.query).length||!validUid(req.params.uid))invalid()
  return {body:readScopedProcurementDraftReview(req.params.uid,scope.account_uid)}
 }))
 app.post(base+'/demands/:uid/draft',handle((req,scope,actor)=>{
  if(Object.keys(req.query).length||!validUid(req.params.uid))invalid()
  const uid=req.params.uid,b=normalize(req.body),key='custom-procurement-draft:'+hash([scope.account_uid,uid,b.request_id]),fingerprint=hash([scope.account_uid,uid,b])
  const prior=get('SELECT e.order_uid,e.kind,d.uid demand_uid FROM procurement_events e JOIN procurement_orders p ON p.uid=e.order_uid JOIN production_demands d ON d.id=p.demand_id WHERE e.request_id=?',key)
  if(prior){
   const proof=get('SELECT * FROM procurement_custom_draft_proofs WHERE order_uid=?',prior.order_uid)
   if(prior.kind!=='created'||prior.demand_uid!==uid||!proof||proof.actor_id!==scope.member_id||proof.account_uid!==scope.account_uid||proof.request_fingerprint!==fingerprint)fail('custom_procurement_draft_conflict',409)
   const result=readScopedProcurementDemand(uid),order=result.orders.find(o=>o.uid===prior.order_uid)
   if(!order)fail('custom_procurement_integrity',409)
   return {body:{order,summary:result,replayed:true}}
  }
  const review=readScopedProcurementDraftReview(uid,scope.account_uid)
  if(!review.can_create)fail(review.reason_code,409)
  if(review.basis!==b.basis)fail('custom_procurement_draft_stale',409)
  if(b.quantity_minor>review.demand.unplanned_minor)fail('custom_procurement_draft_quantity',409)
  const warehouse=get('SELECT id,archived,revision FROM inventory_warehouses WHERE id=?',b.warehouse_id)
  if(!warehouse||warehouse.archived||warehouse.revision!==b.warehouse_revision)fail('custom_procurement_warehouse_stale',409)
  const supplier=verifyScopedProcurementSupplier(b.supplier,actor)
  // Actual actor, not a legacy manager alias. Canonical command writes only
  // the internal draft, immutable created event and selected supplier snapshot.
  const result=createProcurement(uid,{request_id:key,warehouse_id:b.warehouse_id,quantity_minor:b.quantity_minor,supplier},actor)
  if(result.replayed)fail('custom_procurement_draft_conflict',409)
  run('INSERT INTO procurement_custom_draft_proofs(order_uid,actor_id,account_uid,supplier_basis_order_uid,request_fingerprint) VALUES(?,?,?,?,?)',result.order.uid,scope.member_id,scope.account_uid,b.supplier.supplier_key,fingerprint)
  const summary=readScopedProcurementDemand(uid),order=summary.orders.find(o=>o.uid===result.order.uid)
  if(!order||order.status!=='draft')fail('custom_procurement_integrity',409)
  return {status:201,body:{order,summary,replayed:false}}
 }))
}
