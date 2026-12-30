import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './production-stats-fixture.mjs'
export async function makeCostTimeFixture(){
 const f=await makeStatsFixture()
 try{
  const job=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage,line_sizes) VALUES('J-COST-ROUTE','Cost time fixture','active','production',?)").run(JSON.stringify([{description:'Shirt',sku:'PRIVATE-STATS-SKU',sizes:{M:20}}])).lastInsertRowid)
  const d=(await f.expect(201,'/production-demands/job/'+job,{request_id:randomUUID(),variant_id:f.variant.id,quantity_minor:20,source:'manufactured',purpose:'Private order requirement'})).demand
  const sp='/order-workspace/job/'+job+'/spec-revisions',list=await f.expect(200,sp)
  const rev=(await f.expect(200,sp,{base_id:null,source_hash:list.source_hash,request_id:randomUUID()})).revision
  await f.expect(200,sp+'/'+rev.id+'/events',{action:'submit',expected_status:'draft',hash:rev.hash,request_id:randomUUID()})
  await f.expect(200,sp+'/'+rev.id+'/events',{action:'approve',expected_status:'submitted',hash:rev.hash,request_id:randomUUID(),source:'email',client_name:'Client',client_at:new Date().toISOString(),evidence:'Approved'})
  const path='/production-demands/'+d.uid+'/execution',inputs={ruleset_revision:1,facts:{},spec_revision_id:rev.id,position_index:0}
  const preview=await f.expect(200,path+'/preview',inputs)
  const exec=(await f.expect(201,path,{...inputs,review_sha256:preview.review_sha256,verified_release:true,release_note:'Approved',request_id:randomUUID()})).execution
  const cut=exec.tasks.find(x=>x.operation_id==='cut'),sew=exec.tasks.find(x=>x.operation_id==='sew')
  const record=(task,action,h,who=f.worker,reported=0)=>f.write(task,action,h,who,reported)
  record(cut,'assign','07:59:00');record(cut,'start','08:00:00');record(cut,'finish','08:10:00',f.worker,2)
  record(cut,'start','08:20:00');record(cut,'pause','08:25:00') // measured pause
  record(cut,'start','09:05:00');record(cut,'finish','09:15:00',f.worker,2) // cross-stock overlap
  record(cut,'start','10:30:00');record(cut,'finish','10:35:00',f.worker,2) // internal overlap
  record(cut,'start','11:00:00');record(cut,'finish','11:00:00',f.worker,1)
  record(cut,'start','11:20:00');record(cut,'finish','11:25:00',f.manager,1)
  record(cut,'start','11:50:00');record(cut,'finish','11:45:00',f.worker,1)
  record(sew,'assign','10:29:00');record(sew,'start','10:31:00');record(sew,'pause','10:34:00')
  record(sew,'assign','12:03:00',f.other);record(sew,'start','12:05:00',f.other) // overlap with external open
  return {...f,job,d}
 }catch(e){await f.close();throw e}
}
