import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './production-stats-fixture.mjs'
export async function makeManufacturedReceiptFixture(){
 const f=await makeStatsFixture()
 try{
  const post=async(path,b,c=f.manager.cookie,status=201)=>f.expect(status,path,{request_id:randomUUID(),...b},c)
  const warehouse=(await f.expect(201,'/inventory/warehouses',{name:'Manufactured source',code:'MFG-WH'},f.manager.cookie)).warehouse
  const destination=(await f.expect(201,'/inventory/warehouses',{name:'Second known stock',code:'MFG-WH2'},f.manager.cookie)).warehouse
  const unknown=(await f.expect(201,'/inventory/warehouses',{name:'Unknown stock',code:'MFG-UNKNOWN'},f.manager.cookie)).warehouse
  const cell=(await f.expect(201,'/storage/locations',{kind:'bin',name:'Manufactured stock cell',code:'MFG-CELL',warehouse_id:warehouse.id,parent_uid:null},f.manager.cookie)).location
  await post('/inventory/documents',{kind:'opening',reason:'Synthetic counted stock',lines:[{warehouse_id:warehouse.id,variant_id:f.variant.id,quantity_minor:7,revision:0},{warehouse_id:destination.id,variant_id:f.variant.id,quantity_minor:0,revision:0}]})
  await post('/production/route-rules',{expected_revision:1,reason:'One final operation',operations:[f.op('cut'),{...f.op('sew'),requires:[{operation_id:'cut',mode:'quantity'}]}]})
  const make=async(n=5)=>f.release(f.variant.id,n,2)
  const action=async(route,op,body,c=f.worker.cookie)=>{
   const task=route.e.tasks.find(t=>t.operation_id===op)
   const result=await post('/production-demands/'+route.d.uid+'/execution/tasks/'+task.task_id,{revision:task.revision,...body},c)
   // Manager is authorized to see all tasks; worker projection can omit peers.
   route.e=await f.expect(200,'/production-demands/'+route.d.uid+'/execution',undefined,f.manager.cookie)
   return result
  }
  const assign=async route=>{for(const op of ['cut','sew'])await action(route,op,{action:'assign',assigned_id:f.worker.id},f.manager.cookie)}
  const finish=async(route,op,n)=>{await action(route,op,{action:'start'});await action(route,op,{action:'finish',quantity_minor:n})}
  const route=await make();await assign(route);await finish(route,'cut',4);await finish(route,'sew',3)
  return {...f,post,warehouse,destination,unknown,cell,route,make,assign,finish,action}
 }catch(e){await f.close();throw e}
}
