import {all,get,run,tx,now} from './db.mjs'
import {SIZES} from '../public/js/shared/pricing.js'
import {contactForSalesCreate} from './custom-sales-contacts.mjs'
import {assignCreatedSalesOrder,projectCreatedSalesOrder} from './custom-sales-orders.mjs'
import {createStructuredJob} from './structured-job-create.mjs'
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const obj=v=>v&&typeof v==='object'&&!Array.isArray(v)
const positive=v=>Number.isSafeInteger(v)&&v>0
const fields=`SELECT v.id,v.sku,substr(i.name,1,250) item_name`
const skuControlGuard=[...Array.from({length:32},(_,i)=>i),127].map(i=>'instr(v.sku,char('+i+'))=0').join(' AND ')
const source=` FROM inventory_variants v JOIN inventory_items i ON i.id=v.item_id
 LEFT JOIN catalog_item_details c ON c.item_id=i.id
 WHERE v.archived=0 AND i.archived=0 AND i.unit='piece' AND i.precision=0 AND COALESCE(c.product_type,'stock')='stock'
 AND length(v.sku) BETWEEN 1 AND 100 AND ${skuControlGuard}`
const clip=v=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,250):''
const safeSku=v=>typeof v==='string'&&v.length>0&&v.length<=100&&!/[\u0000-\u001f\u007f]/.test(v)
function lookup(q){
 if(typeof q!=='string'||!q.trim()||q.length>120||/[\u0000-\u001f\u007f]/.test(q))fail('custom_order_catalog_invalid')
 const key=q.trim()
 const rows=all(fields+source+" AND (instr(lower(v.sku),lower(?))>0 OR instr(lower(substr(i.name,1,250)),lower(?))>0) ORDER BY v.id LIMIT 26",key,key)
 return {rows:rows.slice(0,25).filter(r=>safeSku(r.sku)).map(r=>({id:r.id,sku:r.sku,item_name:clip(r.item_name)})),truncated:rows.length>25}
}
function normalizeInput(b){
 const headerKeys=['request_id','contact_uid','title','due_date','notes','line_sizes']
 if(!obj(b)||Object.keys(b).some(k=>!headerKeys.includes(k))||typeof b.request_id!=='string'||!/^[A-Za-z0-9._:-]{16,120}$/.test(b.request_id)||
  typeof b.contact_uid!=='string'||!/^[a-f0-9]{32}$/.test(b.contact_uid)||typeof b.title!=='string'||
  !Array.isArray(b.line_sizes)||!b.line_sizes.length||b.line_sizes.length>50)fail('custom_order_create_invalid')
 const lineKeys=['catalog_variant_id','sku','sizes','description','decoration']
 const lines=b.line_sizes.map(r=>{
  if(!obj(r)||Object.keys(r).some(k=>!lineKeys.includes(k))||!positive(r.catalog_variant_id)||!safeSku(r.sku)||!obj(r.sizes)||
    Object.keys(r.sizes).length<1||Object.keys(r.sizes).length>SIZES.length||Object.entries(r.sizes).some(([k,n])=>!SIZES.includes(k)||!positive(n)||n>100000))fail('custom_order_create_invalid')
  return r
 })
 const {contact_uid,...canonical}=b
 return {contact_uid,canonical:{...canonical,line_sizes:lines}}
}
export function registerCustomSalesCreateRoutes(app,{access,desk,create,allocateInternalCode}){
 app.get('/api/custom-workspace/order-catalog',desk('sales.orders.create',req=>{
  if(Object.keys(req.query).length!==1||!Object.hasOwn(req.query,'q'))fail('custom_order_catalog_invalid')
  return lookup(req.query.q)
 }))
 app.post('/api/custom-workspace/orders',create((req,a,accountUid)=>{
  if(Object.keys(req.query).length)fail('custom_order_create_invalid')
  const {contact_uid,canonical}=normalizeInput(req.body),tenant=req.tenant.id,member=req.member.id
  return tx(()=>{
   // Contact and order scopes are checked independently, within the control→tenant
   // lock ordering. Numeric contact ID never comes from the caller.
   const contactId=contactForSalesCreate(access,tenant,member,a,contact_uid)
   const prior=get('SELECT * FROM custom_sales_order_creations WHERE request_id=?',canonical.request_id)
   if(prior&&(prior.member_uid!==accountUid||prior.contact_uid!==contact_uid))fail('custom_order_create_conflict',409)
   // Even if a variant has later been archived, a canonical exact replay may return
   // the prior order (without any new writes). Fresh creation checks exact active SKU.
   if(!prior)for(const r of canonical.line_sizes){
    if(!get(fields+source+' AND v.id=? AND v.sku=?',r.catalog_variant_id,r.sku))fail('custom_order_catalog_missing',409)
   }
   let orderUid
   let job
   try{job=createStructuredJob({...canonical,contact_id:contactId},'custom:'+accountUid,created=>{
    if(prior)fail('custom_order_create_conflict',409)
    // The legacy AFTER INSERT trigger can auto-enroll a new job matching a
    // configured shop template. This restricted capability creates drafts only:
    // reject the entire inner transaction rather than silently enrolling it.
    if(get('SELECT 1 FROM production_jobs WHERE job_id=?',created.id)||get('SELECT 1 FROM production_tasks WHERE job_id=? LIMIT 1',created.id))fail('custom_order_auto_workflow_conflict',409)
    orderUid=assignCreatedSalesOrder(created,{id:member,uid:accountUid,name:req.member.name})
    run('INSERT INTO custom_sales_order_creations(request_id,member_uid,contact_uid,order_uid,created_at) VALUES(?,?,?,?,?)',canonical.request_id,accountUid,contact_uid,orderUid,now())
    allocateInternalCode(req,created)
   })}catch(e){
    if(e.expose&&e.status===400)fail('custom_order_create_invalid')
    if(e.expose&&e.status===409)fail('custom_order_create_conflict',409)
    throw e
   }
   if(job.replayed){
    if(!prior)fail('custom_order_create_conflict',409)
    orderUid=prior.order_uid
   }
   // On replay, the currently scoped order must still be the exact original UID.
   // An owner reassignment/revocation must not reveal a previously visible order.
   const order=projectCreatedSalesOrder(access,tenant,member,a,orderUid,job.id)
   return {status:job.replayed?200:201,body:{order,replayed:job.replayed}}
  })
 }))
}
