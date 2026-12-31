import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './production-stats-fixture.mjs'
export async function makeActualEvidenceFixture(){
 const f=await makeStatsFixture()
 try{
  const actor=f.manager.cookie,job=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-COST-EVIDENCE','Actual evidence fixture','active','new')").run().lastInsertRowid)
  const otherJob=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-COST-OTHER','Other evidence fixture','active','new')").run().lastInsertRowid)
  const run=(status,path,body)=>f.expect(status,path,body,actor)
  const ware=(await run(201,'/inventory/warehouses',{code:'COST-EV-WH',name:'Evidence warehouse'})).warehouse
  const d=(await run(201,'/production-demands/job/'+job,{request_id:randomUUID(),variant_id:f.kgVariant.id,quantity_minor:5000,source:'purchased',purpose:'Exact evidence demand'})).demand
  const stock=(await run(201,'/production-demands/job/'+job,{request_id:randomUUID(),variant_id:f.variant.id,quantity_minor:5,source:'from_stock',purpose:'Stock valuation unknown'})).demand
  const manufactured=(await run(201,'/production-demands/job/'+job,{request_id:randomUUID(),variant_id:f.variant.id,quantity_minor:2,source:'manufactured',purpose:'Manufacturing cost unknown'})).demand
  const other=(await run(201,'/production-demands/job/'+otherJob,{request_id:randomUUID(),variant_id:f.kgVariant.id,quantity_minor:1000,source:'purchased',purpose:'Other order only'})).demand
  const replen=(await run(201,'/production-demands/stock',{request_id:randomUUID(),variant_id:f.kgVariant.id,quantity_minor:1000,source:'purchased',purpose:'Restock only'})).demand
  await run(201,'/inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Verified baseline',lines:[{warehouse_id:ware.id,variant_id:f.kgVariant.id,quantity_minor:0,revision:0}]})
  const makePurchase=async(d,n)=>{
   const p=(await run(201,'/procurement/demands/'+d.uid,{request_id:randomUUID(),warehouse_id:ware.id,quantity_minor:n,supplier_reference:'Evidence supplier'})).order
   await run(201,'/procurement/orders/'+p.uid+'/confirm',{request_id:randomUUID(),revision:1,confirmed:true,reference:'Supplier confirmed'})
   return p
  }
  let posRevision=1
  const receive=async(p,n,rev)=>{
   const r=await run(201,'/procurement/orders/'+p.uid+'/receive',{request_id:randomUUID(),revision:rev,confirmed:true,reference:'Delivery note',quantity_minor:n,position_revision:posRevision++})
   const event=r.order.history.find(e=>e.inventory_document_id===r.inventory_document_id)
   return {...event,path:'/procurement/orders/'+p.uid+'/receipts/'+event.id+'/evidence'}
  }
  const record=async(r,{action='record',expected_revision=0,amount_minor=0,currency='RUB',document_reference='Invoice shared'}={})=>run(201,r.path,{action,expected_revision,request_id:randomUUID(),document_reference,document_date:f.today,currency,amount_minor,reason:'Reviewed declaration',verified:true})
  const p=await makePurchase(d,5000),first=await receive(p,1000,2),second=await receive(p,1000,3),third=await receive(p,1000,4),fourth=await receive(p,1000,5),fifth=await receive(p,1000,6)
  await record(first,{amount_minor:12345});await record(first,{action:'correct',expected_revision:1,currency:'JPY',amount_minor:12})
  await record(second,{amount_minor:12345})
  await record(third,{amount_minor:0})
  await run(201,third.path,{action:'void',expected_revision:1,request_id:randomUUID(),reason:'Void declaration',verified:true})
  await record(fifth,{amount_minor:56789,currency:'CHF'})
  await run(201,'/inventory/documents/'+fifth.inventory_document_id+'/reverse',{request_id:randomUUID(),reason:'Verified incorrect receipt',lines:[{warehouse_id:ware.id,variant_id:f.kgVariant.id,revision:posRevision++}]})
  const op=await makePurchase(other,1000),orr=await receive(op,1000,2);await record(orr,{amount_minor:99999,document_reference:'OTHER JOB PRIVATE'})
  const rp=await makePurchase(replen,1000),rr=await receive(rp,1000,2);await record(rr,{amount_minor:88888,document_reference:'RESTOCK PRIVATE'})
  return {...f,job,otherJob,d,stock,manufactured,first,second,third,fourth,fifth,record}
 }catch(e){await f.close();throw e}
}
