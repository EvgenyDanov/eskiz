import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Назначенный кладовщик подтверждает физический отбор через штатные команды и устойчивый идентификатор',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data:JSON.parse(raw),headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Picking-Work-59',grant={id:'warehouse.picking.work',scope:'own'}
  const makeRole=async(name,grants,owner=f.owner)=>(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
  const account=async(name,role,owner=f.owner)=>{
   const email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data
   return {...a,cookie:await login(email,password)}
  }
  const role=await makeRole('Кладовщик',[grant]),role2=await makeRole('Кладовщик B',[grant])
  const a=await account('pick-work-a',role),b=await account('pick-work-b',role2)
  const viewer=await account('pick-work-viewer',await makeRole('Просмотр',[{id:'warehouse.picking.read',scope:'all'}]))
  const foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignUser=await account('pick-work-foreign',await makeRole('Foreign work',[grant],foreign),foreign)
  const base='/api/custom-workspace/my-picking/tasks',manage='/api/custom-access/picking/tasks'
  const me=(await req(200,'GET','/api/auth/me',undefined,a.cookie)).data
  assert(me.capabilities.some(g=>g.id===grant.id));assert.match(me.draft_scope,/^[A-Za-z0-9_-]{43}$/)
  assert.notEqual((await req(200,'GET','/api/auth/me',undefined,b.cookie)).data.draft_scope,me.draft_scope)
  assert.equal((await req(200,'GET','/api/auth/me',undefined,viewer.cookie)).data.draft_scope,undefined)
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанный склад',grants:[{...grant,scope:'all'}]})
  await req(403,'GET',base,undefined,viewer.cookie)
  await req(403,'GET','/api/custom-workspace/picking/tasks',undefined,a.cookie)
  await req(403,'GET',manage,undefined,a.cookie);await req(403,'GET',manage,undefined,f.manager.cookie)
  const w=(await req(201,'POST','/api/inventory/warehouses',{code:'PICK-WORK',name:'Склад отбора'})).data.warehouse
  const cell=async(code)=>(await req(201,'POST','/api/storage/locations',{kind:'bin',name:code,code,warehouse_id:w.id,parent_uid:null})).data.location
  const x=await cell('X1'),y=await cell('X2'),z=await cell('X3'),variant_id=f.variant.id
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:30,revision:0}]})
  for(const bin of [x,y,z])await req(201,'POST','/api/storage/commands',{request_id:randomUUID(),kind:'place',variant_id,quantity_minor:10,to_uid:bin.uid,to_revision:0})
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER',email:'secret@example.test'})).data
  const job=async()=>(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',notes:'SECRET CUSTOMER NOTE'})).data
  const reserve=async(j,requested_minor,lines)=>{
   const d=(await req(201,'POST','/api/production-demands/job/'+j.id,{request_id:randomUUID(),variant_id,quantity_minor:requested_minor,source:'from_stock',purpose:'SECRET DEMAND PURPOSE'})).data.demand
   return (await req(201,'POST','/api/picking/tasks',{request_id:randomUUID(),demand_uid:d.uid,warehouse_id:w.id,assigned_id:f.worker.id,requested_minor,allow_partial:false,reason:'SECRET RESERVATION',lines:lines.map(([location_uid,quantity_minor])=>({location_uid,quantity_minor,stock_revision:1}))})).data.task
  }
  const t=await reserve(await job(),8,[[x.uid,5],[y.uid,3]]),t2=await reserve(await job(),5,[[z.uid,5]])
  const path=base+'/'+t.uid,otherPath=base+'/'+t2.uid,assignPath=uid=>manage+'/'+uid+'/assignment'
  assert.equal((await req(200,'GET',base,undefined,a.cookie)).data.total,0)
  await req(404,'GET',path,undefined,a.cookie)
  const assign=(task,member_id,extra={})=>({revision:task.revision,request_id:randomUUID(),member_id,reason:'Явное назначение кладовщика',...extra})
  const beforeAssign=(await req(200,'GET',assignPath(t.uid))).data
  assert.equal(beforeAssign.assignment.kind,'legacy');assert.deepEqual(new Set(beforeAssign.candidates.map(c=>c.id)),new Set([a.id,b.id]))
  for(const invalid of [viewer.id,foreignUser.id])await req(409,'POST',assignPath(t.uid),assign(t,invalid))
  await req(403,'POST',assignPath(t.uid),assign(t,a.id),f.manager.cookie)
  const assignInput=assign(t,a.id)
  const twins=await Promise.all([req([200,201],'POST',assignPath(t.uid),assignInput),req([200,201],'POST',assignPath(t.uid),assignInput)])
  assert.deepEqual(twins.map(r=>r.status).sort(),[200,201])
  const proof=f.db.prepare('SELECT * FROM picking_custom_assignment_proofs WHERE task_uid=?').get(t.uid)
  assert.equal(proof.assigned_id,a.id);assert.match(proof.account_uid,/^[a-f0-9-]{36}$/)
  assert.throws(()=>f.db.prepare('UPDATE picking_custom_assignment_proofs SET account_uid=? WHERE command_id=?').run(randomUUID(),proof.command_id),/immutable/)
  const assigned=(await req(200,'GET',path,undefined,a.cookie)).data.task
  assert.equal(assigned.assignment_revision,2);assert.equal(assigned.revision,2)
  assert(!JSON.stringify(assigned).includes('SECRET'));assert(!JSON.stringify(assigned).includes(proof.account_uid))
  assert.equal((await req(200,'GET',base,undefined,a.cookie)).data.total,1)
  await req(404,'GET',path,undefined,b.cookie);await req(404,'GET',path,undefined,foreignUser.cookie);await req(404,'GET',otherPath,undefined,a.cookie)
  await req(403,'GET','/api/picking/tasks/'+t.uid,undefined,a.cookie)
  const firstLine=assigned.lines.find(l=>l.location_uid===x.uid)
  const command=(task,line,quantity_minor,extra={})=>({request_id:randomUUID(),revision:task.revision,assignment_revision:task.assignment_revision,line_uid:line.uid,line_revision:line.revision,stock_revision:line.stock_revision,quantity_minor,reason:'Фактически собрано',physical_confirmed:true,...extra})
  const input=command(assigned,firstLine,4,{new_container:true})
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','jobs','estimates','invoices','payments','production_demands','sales_order_responsibility']
  const movementTables=['picking_commands','picking_receipts','picking_line_results','picking_materializations','picking_custom_assignment_proofs','storage_events','handling_units','handling_events']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const protectedBefore=take(protectedTables),before=take(movementTables)
  for(const malformed of [{...input,physical_confirmed:false},{...input,new_container:false},{...input,new_container:true,unit_id:randomUUID()},{...input,quantity_minor:0},{...input,kind:'release'}])await req(400,'POST',path+'/commands',malformed,a.cookie)
  await req(409,'POST',path+'/commands',{...input,assignment_revision:1},a.cookie)
  await req(409,'POST',path+'/commands',{...input,stock_revision:999},a.cookie)
  await req(404,'POST',path+'/commands',input,b.cookie);await req(404,'POST',otherPath+'/commands',input,a.cookie)
  await req(403,'POST','/api/picking/tasks/'+t.uid+'/commands',input,a.cookie)
  await req(403,'POST',path+'/commands',input,a.cookie,{'Sec-Fetch-Site':'cross-site'})
  assert.deepEqual(take(movementTables),before)
  f.db.exec("CREATE TRIGGER fixture_abort_pick_pack BEFORE INSERT ON handling_events WHEN NEW.quantity_minor>0 BEGIN SELECT RAISE(ABORT,'pack fixture rollback'); END;")
  await req(500,'POST',path+'/commands',input,a.cookie)
  assert.deepEqual(take(movementTables),before)
  f.db.exec('DROP TRIGGER fixture_abort_pick_pack')
  const results=await Promise.all([req([200,201],'POST',path+'/commands',input,a.cookie),req([200,201],'POST',path+'/commands',input,a.cookie)])
  assert.deepEqual(results.map(r=>r.status).sort(),[200,201])
  const partial=results.find(r=>r.status===201).data.task
  assert.deepEqual([partial.revision,partial.assignment_revision,partial.reserved_minor,partial.picked_minor,partial.shortage_minor],[3,2,3,4,1])
  assert.equal(f.db.prepare('SELECT quantity_minor FROM storage_current WHERE location_uid=? AND variant_id=?').get(x.uid,variant_id).quantity_minor,6)
  const units=(await req(200,'GET',path+'/units',undefined,a.cookie)).data.units
  assert.equal(units.length,1);assert.equal(units[0].quantity_minor,4)
  assert.deepEqual(take(protectedTables),protectedBefore)
  const secondLine=partial.lines.find(l=>l.location_uid===y.uid),u=units[0]
  const full=(await req(201,'POST',path+'/commands',command(partial,secondLine,3,{unit_id:u.id,unit_revision:u.revision,custody_revision:u.custody_revision}),a.cookie)).data.task
  assert.deepEqual([full.status,full.reserved_minor,full.picked_minor,full.shortage_minor],['closed',0,7,1])
  assert.equal(f.db.prepare('SELECT quantity_minor FROM handling_current WHERE id=?').get(u.id).quantity_minor,7)
  const replay=(await req(200,'POST',path+'/commands',input,a.cookie)).data
  assert(replay.replayed);assert.equal(replay.task.status,'closed')
  assert.deepEqual(take(protectedTables),protectedBefore)
  // Assignment proof insert failure rolls native reassignment back too.
  const secondAssignment=assign(t2,a.id),beforeAssignment=take(movementTables)
  f.db.exec("CREATE TRIGGER fixture_abort_assignment BEFORE INSERT ON picking_custom_assignment_proofs BEGIN SELECT RAISE(ABORT,'assignment fixture rollback'); END;")
  await req(500,'POST',assignPath(t2.uid),secondAssignment)
  assert.deepEqual(take(movementTables),beforeAssignment)
  f.db.exec('DROP TRIGGER fixture_abort_assignment')
  await req(201,'POST',assignPath(t2.uid),secondAssignment)
  const previously=(await req(200,'GET',otherPath,undefined,a.cookie)).data.task
  await req(201,'POST',assignPath(t2.uid),assign(previously,b.id))
  await req(404,'GET',otherPath,undefined,a.cookie)
  await req(404,'POST',otherPath+'/commands',command(previously,previously.lines[0],0),a.cookie)
  await req(409,'POST',assignPath(t2.uid),secondAssignment)
  const reassigned=(await req(200,'GET',otherPath,undefined,b.cookie)).data.task
  assert.equal(reassigned.assignment_revision,3)
  // A genuine legacy manager assignment supersedes proof immediately.
  await req(201,'POST','/api/picking/tasks/'+t2.uid+'/commands',{kind:'reassign',request_id:randomUUID(),revision:reassigned.revision,assigned_id:f.other.id,reason:'Legacy reassignment'})
  await req(404,'GET',otherPath,undefined,b.cookie)
  const legacyCurrent=(await req(200,'GET',assignPath(t2.uid))).data
  assert.equal(legacyCurrent.assignment.kind,'legacy')
  await req(201,'POST',assignPath(t2.uid),assign(legacyCurrent.task,b.id))
  const again=(await req(200,'GET',otherPath,undefined,b.cookie)).data.task
  assert.equal(again.assignment_revision,5)
  await req(409,'POST',otherPath+'/commands',command(reassigned,reassigned.lines[0],0),b.cookie)
  const zero=(await req(201,'POST',otherPath+'/commands',command(again,again.lines[0],0),b.cookie)).data.task
  assert.deepEqual([zero.status,zero.picked_minor,zero.reserved_minor,zero.shortage_minor],['closed',0,0,5])
  assert.deepEqual(take(protectedTables),protectedBefore)
  await req(200,'PATCH','/api/custom-access/roles/'+role2.id,{revision:role2.revision,name:role2.name,grants:[]})
  await req(401,'GET',base,undefined,b.cookie)
  const fresh=await login(b.email,password);await req(403,'GET',base,undefined,fresh)
  assert.equal((await req(200,'GET','/api/auth/me',undefined,fresh)).data.draft_scope,undefined)
  await req(403,'POST',otherPath+'/commands',command(again,again.lines[0],0),fresh)
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
