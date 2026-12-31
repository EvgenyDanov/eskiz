import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './production-stats-fixture.mjs'
export async function makeBinReturnFixture(){
 const f=await makeStatsFixture()
 try{
  const actor=f.manager.cookie,worker=f.worker.cookie,run=(status,path,body,cookie=actor)=>f.expect(status,path,body,cookie),key=randomUUID
  const warehouse=async(code)=>(await run(201,'/inventory/warehouses',{code,name:code})).warehouse
  const w=await warehouse('RETURN-W'),otherW=await warehouse('RETURN-W2')
  const cell=async(code,wid=w.id)=>(await run(201,'/storage/locations',{kind:'bin',name:code,code,warehouse_id:wid,parent_uid:null})).location
  const a=await cell('RET-A'),b=await cell('RET-B'),foreignBin=await cell('RET-C',otherW.id)
  await run(201,'/inventory/documents',{kind:'opening',request_id:key(),reason:'Physical opening',lines:[{warehouse_id:w.id,variant_id:f.variant.id,quantity_minor:20,revision:0},{warehouse_id:otherW.id,variant_id:f.variant.id,quantity_minor:5,revision:0}]})
  const place=(to,q,rev=0)=>run(201,'/storage/commands',{request_id:key(),kind:'place',variant_id:f.variant.id,quantity_minor:q,to_uid:to.uid,to_revision:rev,reason:'Placed'})
  await place(a,10);await place(b,4)
  const createJob=(number)=>Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES(?,?,'active','new')").run(number,'Synthetic return order').lastInsertRowid)
  const job=createJob('RET-J1'),job2=createJob('RET-J2')
  const demand=async(j,quantity_minor)=>(await run(201,'/production-demands/job/'+j,{request_id:key(),variant_id:f.variant.id,quantity_minor,source:'from_stock',purpose:'Return fixture'})).demand
  const d=await demand(job,8),d2=await demand(job2,4)
  const reserve=async(d,to,quantity_minor,stock_revision)=>(await run(201,'/picking/tasks',{request_id:key(),demand_uid:d.uid,warehouse_id:w.id,assigned_id:f.worker.id,requested_minor:quantity_minor,allow_partial:false,reason:'Reviewed pick',lines:[{location_uid:to.uid,quantity_minor,stock_revision}]})).task
  const task=await reserve(d,a,6,1),line=task.lines[0]
  await run(201,'/picking/tasks/'+task.uid+'/commands',{request_id:key(),kind:'pick',revision:task.revision,line_uid:line.uid,line_revision:line.revision,stock_revision:line.stock_revision,quantity_minor:6,reason:'Actually picked'},worker)
  const unitId=f.db.prepare('SELECT unit_id FROM picking_line_results WHERE line_uid=?').get(line.uid).unit_id
  await reserve(d2,b,2,1) // an independent active cell reserve must remain untouched
  const createUnit=async(d,q=1)=>{
   const u=(await run(201,'/handling-commands',{request_id:key(),kind:'create',reason:'Test',demand_uid:d.uid,warehouse_id:w.id})).units[0]
   return (await run(201,'/handling-commands',{request_id:key(),kind:'pack',reason:'Test',unit_id:u.id,revision:u.revision,quantity_minor:q})).units[0]
  }
  const pos=()=>run(200,'/inventory/position?warehouse_id='+w.id+'&variant_id='+f.variant.id)
  const preview=(q=2,location=b,unit=unitId)=>run(200,'/handling-bin-returns/preview',{unit_id:unit,location_uid:location.uid,quantity_minor:q,reason:'Returned surplus'})
  const body=(p)=>({...p.input,request_id:key(),preview_sha256:p.preview_sha256,physically_returned:true,unused_and_fit:true})
  const summary=(id=unitId)=>run(200,'/handling-units/'+id+'/bin-returns')
  return {...f,run,job,d,d2,w,otherW,a,b,foreignBin,task,unitId,key,place,pos,preview,body,summary,createUnit}
 }catch(e){await f.close();throw e}
}
