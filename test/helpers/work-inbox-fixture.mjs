import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './production-stats-fixture.mjs'
export async function makeWorkInboxFixture(){
 const f=await makeStatsFixture()
 try{
  const post=async(path,b,c=f.manager.cookie)=>f.expect(201,path,/^\/(inventory\/warehouses|storage\/locations)$/.test(path)?b:{request_id:randomUUID(),...b},c)
  const w=(await post('/inventory/warehouses',{name:'Inbox source',code:'INBOX-A'})).warehouse,w2=(await post('/inventory/warehouses',{name:'Inbox destination',code:'INBOX-B'})).warehouse
  const job=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('INBOX-ORDER','Private inbox customer title','active','new')").run().lastInsertRowid)
  const d=(await post('/production-demands/job/'+job,{variant_id:f.variant.id,quantity_minor:15,source:'from_stock',purpose:'PRIVATE ORDER PURPOSE'})).demand
  await post('/inventory/documents',{kind:'opening',reason:'Fixture',lines:[{warehouse_id:w.id,variant_id:f.variant.id,quantity_minor:40,revision:0},{warehouse_id:w2.id,variant_id:f.variant.id,quantity_minor:0,revision:0}]})
  const cell=(await post('/storage/locations',{kind:'bin',name:'Inbox bin',code:'BIN',warehouse_id:w.id,parent_uid:null})).location
  await post('/storage/commands',{kind:'place',variant_id:f.variant.id,quantity_minor:20,to_uid:cell.uid,to_revision:0})
  const unit=(await post('/handling-commands',{kind:'create',reason:'Fixture',demand_uid:d.uid,warehouse_id:w.id})).units[0]
  const packed=(await post('/handling-commands',{kind:'pack',reason:'Fixture',unit_id:unit.id,revision:unit.revision,quantity_minor:5})).units[0]
  const loc1=(await post('/handling-custody/locations',{warehouse_id:w.id,code:'A',name:'A'})).location
  const loc2=(await post('/handling-custody/locations',{warehouse_id:w.id,code:'B',name:'B'})).location
  await post('/handling-custody/commands',{kind:'place',unit_id:unit.id,stock_revision:packed.revision,custody_revision:0,to_location_id:loc1.id,reason:'Placed'})
  const handoff=(await post('/handling-custody/commands',{kind:'dispatch',unit_id:unit.id,stock_revision:packed.revision,custody_revision:1,to_location_id:loc2.id,receiver_id:f.worker.id,reason:'PRIVATE HANDOFF REASON'})).transfer
  const picking=(await post('/picking/tasks',{demand_uid:d.uid,warehouse_id:w.id,assigned_id:f.worker.id,requested_minor:8,allow_partial:false,reason:'PRIVATE PICK REASON',lines:[{location_uid:cell.uid,quantity_minor:8,stock_revision:1}]})).task
  const transfer=(await post('/warehouse-transfers',{from_warehouse_id:w.id,to_warehouse_id:w2.id,variant_id:f.variant.id,quantity_minor:5,from_revision:1,to_revision:1,receiver_id:f.worker.id,reason:'PRIVATE TRANSFER REASON'})).transfer
  await post('/production/route-rules',{expected_revision:1,reason:'Dependency fixture',operations:[f.op('cut'),{...f.op('sew'),requires:[{operation_id:'cut',mode:'full'}]}]})
  const route=await f.release(f.variant.id,5,2)
  const routeAction=(taskId,b,c=f.manager.cookie)=>post('/production-demands/'+route.d.uid+'/execution/tasks/'+taskId,b,c)
  const cut=route.e.tasks.find(t=>t.operation_id==='cut'),sew=route.e.tasks.find(t=>t.operation_id==='sew')
  const cutAssigned=await routeAction(cut.task_id,{action:'assign',assigned_id:f.worker.id,revision:0})
  const sewAssigned=await routeAction(sew.task_id,{action:'assign',assigned_id:f.worker.id,revision:0})
  const managed=await f.release(f.variant.id,5,2),managedTask=managed.e.tasks[0]
  await post('/production-demands/'+managed.d.uid+'/execution/tasks/'+managedTask.task_id,{action:'assign',assigned_id:f.manager.id,revision:0})
  return {...f,post,w,w2,job,d,handoff,picking,transfer,route,cut:cutAssigned.execution.tasks.find(t=>t.task_id===cut.task_id),sew:sewAssigned.execution.tasks.find(t=>t.task_id===sew.task_id),routeAction,managed}
 }catch(e){await f.close();throw e}
}
