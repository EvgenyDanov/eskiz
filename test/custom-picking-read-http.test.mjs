import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Отдельное право просмотра заявок отбора показывает текущие адреса и не разрешает сбор или выдачу',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner)=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data:JSON.parse(raw),headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Picking-Read-59'
  const makeRole=async(name,grants,owner=f.owner)=>(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
  const account=async(name,role,owner=f.owner)=>{
   const email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data
   return {...a,cookie:await login(email,password)}
  }
  const grant={id:'warehouse.picking.read',scope:'all'}
  const role=await makeRole('Просмотр заявок отбора',[grant]),viewer=await account('picking-viewer',role)
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанный отдел',grants:[{...grant,scope:'department'}]})
  const cells=await account('picking-cells',await makeRole('Ячейки',[{id:'warehouse.cells.read',scope:'all'}]))
  const address=await account('picking-address',await makeRole('Адресная работа',[{id:'warehouse.address.work',scope:'all'}]))
  const foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignUser=await account('picking-foreign',await makeRole('Foreign picking',[grant],foreign),foreign)
  const base='/api/custom-workspace/picking/tasks'
  assert((await req(200,'GET','/api/auth/me',undefined,viewer.cookie)).data.capabilities.some(g=>g.id===grant.id))
  assert.equal((await req(200,'GET',base,undefined,viewer.cookie)).data.total,0)
  await req(403,'GET',base,undefined,cells.cookie);await req(403,'GET',base,undefined,address.cookie)
  await req(403,'GET','/api/custom-workspace/cells',undefined,viewer.cookie)
  const warehouse=async(code)=>(await req(201,'POST','/api/inventory/warehouses',{code,name:'Склад '+code})).data.warehouse
  const w=await warehouse('PICK-A'),w2=await warehouse('PICK-B')
  const cell=async(code,warehouse_id)=>(await req(201,'POST','/api/storage/locations',{kind:'bin',name:code,code,warehouse_id,parent_uid:null})).data.location
  const a=await cell('A1',w.id),b=await cell('A2',w.id),c=await cell('B1',w2.id)
  const variant_id=f.variant.id
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:30,revision:0},{warehouse_id:w2.id,variant_id,quantity_minor:10,revision:0}]})
  for(const [bin,q] of [[a,10],[b,10],[c,10]])await req(201,'POST','/api/storage/commands',{request_id:randomUUID(),kind:'place',variant_id,quantity_minor:q,to_uid:bin.uid,to_revision:0})
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER',email:'secret@example.test'})).data
  const createJob=async()=>(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',notes:'SECRET CUSTOMER NOTE'})).data
  const j=await createJob(),j2=await createJob()
  const demand=async(job,quantity_minor)=>(await req(201,'POST','/api/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id,quantity_minor,source:'from_stock',purpose:'SECRET DEMAND PURPOSE'})).data.demand
  const d=await demand(j,10),d2=await demand(j2,5)
  const reserve=(d,w,assigned_id,requested_minor,lines)=>req(201,'POST','/api/picking/tasks',{request_id:randomUUID(),demand_uid:d.uid,warehouse_id:w.id,assigned_id,requested_minor,allow_partial:true,reason:'SECRET RESERVATION REASON',lines:lines.map(([location_uid,quantity_minor])=>({location_uid,quantity_minor,stock_revision:1}))})
  const t=(await reserve(d,w,f.worker.id,10,[[a.uid,5],[b.uid,3]])).data.task
  const t2=(await reserve(d2,w2,f.other.id,5,[[c.uid,5]])).data.task
  const path=base+'/'+t.uid,otherPath=base+'/'+t2.uid
  const protectedTables=['picking_tasks','picking_lines','picking_commands','picking_line_results','picking_materializations','picking_receipts','inventory_positions','inventory_documents','inventory_movements','storage_current','storage_events','handling_units','handling_events','jobs','estimates','invoices','payments','activities']
  const take=()=>Object.fromEntries(protectedTables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const before=take(),list=(await req(200,'GET',base+'?page=1&status=open',undefined,viewer.cookie)).data
  assert.equal(list.total,2);assert.equal(list.page,1);assert.deepEqual(new Set(list.rows.map(r=>r.uid)),new Set([t.uid,t2.uid]))
  assert.equal((await req(200,'GET',base+'?page=2',undefined,viewer.cookie)).data.rows.length,0)
  const detail=await req(200,'GET',path,undefined,viewer.cookie),task=detail.data.task
  assert.match(detail.headers.get('cache-control'),/no-store/)
  assert.deepEqual(Object.keys(task).sort(),['created_at','item_name','job_number','lines','picked_minor','precision','released_minor','requested_minor','reserved_minor','revision','shortage_minor','sku','source_open','status','uid','unallocated_minor','unit','warehouse','warehouse_id'].sort())
  assert.deepEqual([task.job_number,task.requested_minor,task.reserved_minor,task.picked_minor,task.shortage_minor,task.released_minor,task.unallocated_minor,task.status,task.source_open],[j.job_number,10,8,0,2,0,2,'open',true])
  assert.deepEqual(task.lines.map(l=>[l.location_uid,l.path,l.quantity_minor,l.reserved_minor]),[[a.uid,a.path,5,5],[b.uid,b.path,3,3]])
  assert.deepEqual(Object.keys(task.lines[0]).sort(),['location_uid','name','path','picked_minor','quantity_minor','released_minor','reserved_minor','shortage_minor','uid','unit_code'].sort())
  assert(!JSON.stringify({task,list}).includes('SECRET'))
  assert(!JSON.stringify({task,list}).includes('stats-worker'))
  assert.equal((await req(200,'GET',otherPath,undefined,viewer.cookie)).data.task.warehouse_id,w2.id)
  assert.equal((await req(200,'GET',base,undefined,foreignUser.cookie)).data.total,0)
  await req(404,'GET',path,undefined,foreignUser.cookie)
  for(const q of ['?page=0','?status=unknown','?demand_uid='+d.uid,'?page=1&page=2','?warehouse_id='+w.id])await req(400,'GET',base+q,undefined,viewer.cookie)
  await req(400,'GET',path+'?history=1',undefined,viewer.cookie)
  await req(403,'GET','/api/picking/tasks/'+t.uid,undefined,viewer.cookie)
  await req(403,'GET','/api/picking/tasks/'+t.uid+'/units',undefined,viewer.cookie)
  await req(403,'POST',base,{},viewer.cookie);await req(403,'POST',path+'/commands',{},viewer.cookie)
  await req(403,'POST','/api/picking/tasks/'+t.uid+'/commands',{},viewer.cookie)
  assert.deepEqual(take(),before)
  // Ordinary assigned staff performs the canonical pick; the restricted viewer
  // sees actual partial result, bin quantity and reservation, not estimated progress.
  const legacyLine=t.lines.find(l=>l.location_uid===a.uid)
  await req(201,'POST','/api/picking/tasks/'+t.uid+'/commands',{request_id:randomUUID(),kind:'pick',revision:t.revision,line_uid:legacyLine.uid,line_revision:legacyLine.revision,stock_revision:legacyLine.stock_revision,quantity_minor:4,reason:'SECRET PICK REASON'},f.worker.cookie)
  const picked=(await req(200,'GET',path,undefined,viewer.cookie)).data.task
  assert.deepEqual([picked.requested_minor,picked.reserved_minor,picked.picked_minor,picked.shortage_minor,picked.released_minor,picked.unallocated_minor,picked.revision],[10,3,4,3,0,2,2])
  assert(picked.lines.find(l=>l.location_uid===a.uid).unit_code)
  assert.equal(picked.lines.find(l=>l.location_uid===a.uid).shortage_minor,1)
  await req(201,'POST','/api/production-demands/'+d.uid+'/cancel',{request_id:randomUUID(),revision:1,reason:'Synthetic cancel'})
  const inactive=(await req(200,'GET',path,undefined,viewer.cookie)).data.task
  assert.equal(inactive.source_open,false);assert.equal(inactive.status,'open');assert.equal(inactive.reserved_minor,3)
  await req(201,'POST','/api/picking/tasks/'+t.uid+'/commands',{request_id:randomUUID(),kind:'release',revision:inactive.revision,reason:'Synthetic release'})
  const closed=(await req(200,'GET',path,undefined,viewer.cookie)).data.task
  assert.deepEqual([closed.status,closed.reserved_minor,closed.picked_minor,closed.shortage_minor,closed.released_minor,closed.source_open],['closed',0,4,3,3,false])
  assert.deepEqual((await req(200,'GET',base+'?status=closed',undefined,viewer.cookie)).data.rows.map(r=>r.uid),[t.uid])
  assert.deepEqual((await req(200,'GET',base+'?status=open',undefined,viewer.cookie)).data.rows.map(r=>r.uid),[t2.uid])
  const final=take()
  await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[]})
  await req(401,'GET',base,undefined,viewer.cookie)
  const fresh=await login(viewer.email,password);await req(403,'GET',base,undefined,fresh)
  assert.deepEqual(take(),final)
 }finally{await f.close()}
})
