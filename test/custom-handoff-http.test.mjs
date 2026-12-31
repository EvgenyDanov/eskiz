import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Приёмка целой тары только назначенным получателем с устойчивым идентификатором, без изменения остатка',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data:JSON.parse(raw),headers:r.headers}
  }
  const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Handoff-Receive-59'
  const read={id:'handling.handoffs.read',scope:'own'},receive={id:'handling.handoffs.receive',scope:'own'}
  const makeRole=async(name,grants,owner=f.owner)=>(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
  const account=async(name,role,owner=f.owner)=>{
   const email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data
   return {...a,cookie:await login(email,password)}
  }
  const roleA=await makeRole('Приёмка A',[read,receive]),roleB=await makeRole('Приёмка B',[read,receive])
  const a=await account('handoff-a',roleA),b=await account('handoff-b',roleB)
  const viewer=await account('handoff-viewer',await makeRole('Только просмотр',[read]))
  const missing=await account('handoff-missing',await makeRole('Неполное право',[receive]))
  const foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignUser=await account('handoff-foreign',await makeRole('Foreign handoff',[read,receive],foreign),foreign)
  const base='/api/custom-workspace/my-handoffs',ownerBase='/api/custom-access/handling-handoffs',legacy='/api/handling-custody/commands'
  const me=(await req(200,'GET','/api/auth/me',undefined,a.cookie)).data;assert(me.capabilities.some(g=>g.id===receive.id));assert.match(me.draft_scope,/^[A-Za-z0-9_-]{43}$/)
  assert.equal((await req(200,'GET','/api/auth/me',undefined,viewer.cookie)).data.draft_scope,undefined)
  assert(!(await req(200,'GET','/api/auth/me',undefined,missing.cookie)).data.capabilities.some(g=>g.id===receive.id))
  await req(400,'POST','/api/custom-access/roles',{name:'Недоказанный цех',grants:[{...receive,scope:'department'}]})
  await req(403,'GET',base,undefined,missing.cookie)
  await req(403,'GET',ownerBase+'/recipients',undefined,a.cookie);await req(403,'GET',ownerBase+'/recipients',undefined,f.manager.cookie)
  const members=(await req(200,'GET',ownerBase+'/recipients')).data.members
  assert.deepEqual(new Set(members.map(m=>m.id)),new Set([a.id,b.id]))
  const warehouse=async(code)=>(await req(201,'POST','/api/inventory/warehouses',{code,name:'Склад '+code})).data.warehouse
  const w=await warehouse('HANDOFF-A'),w2=await warehouse('HANDOFF-B'),variant_id=f.variant.id
  await req(201,'POST','/api/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id,quantity_minor:30,revision:0}]})
  const loc=async(warehouse_id,code)=>(await req(201,'POST','/api/handling-custody/locations',{warehouse_id,code,name:code+' address',request_id:randomUUID()})).data.location
  const x=await loc(w.id,'CUT'),y=await loc(w.id,'PRINT'),z=await loc(w2.id,'OTHER')
  const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET CUSTOMER',email:'secret@example.test'})).data
  const createUnit=async()=>{
   const job=(await req(200,'POST','/api/jobs',{contact_id:buyer.id,title:'SECRET DESIGN',notes:'SECRET CUSTOMER NOTE'})).data
   const d=(await req(201,'POST','/api/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id,quantity_minor:5,source:'from_stock',purpose:'SECRET DEMAND PURPOSE'})).data.demand
   const unit=(await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'create',reason:'Synthetic',demand_uid:d.uid,warehouse_id:w.id})).data.units[0]
   await req(201,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'pack',reason:'Synthetic',unit_id:unit.id,revision:1,quantity_minor:5})
   await req(201,'POST',legacy,{kind:'place',request_id:randomUUID(),unit_id:unit.id,stock_revision:2,custody_revision:0,to_location_id:x.id,reason:'Synthetic initial position'})
   return unit.id
  }
  const u=await createUnit(),u2=await createUnit(),u3=await createUnit()
  const send=(unit_id,receiver_id,extra={})=>({request_id:randomUUID(),unit_id,stock_revision:2,custody_revision:1,to_location_id:y.id,receiver_id,reason:'SECRET DISPATCH REASON',physical_confirmed:true,...extra})
  const protectedTables=['inventory_positions','inventory_documents','inventory_movements','handling_events','handling_commands','handling_units','jobs','estimates','invoices','payments','production_demands','sales_order_responsibility']
  const movementTables=['handling_custody_events','handling_custom_recipient_proofs']
  const take=tables=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const protectedBefore=take(protectedTables),before=take(movementTables)
  for(const id of [viewer.id,missing.id,foreignUser.id])await req(409,'POST',ownerBase+'/dispatch',send(u,id))
  await req(403,'POST',ownerBase+'/dispatch',send(u,a.id),f.manager.cookie)
  await req(403,'POST',ownerBase+'/dispatch',send(u,a.id),a.cookie)
  await req(400,'POST',ownerBase+'/dispatch',send(u,a.id,{physical_confirmed:false}))
  await req(409,'POST',ownerBase+'/dispatch',send(u,a.id,{to_location_id:z.id}))
  await req(409,'POST',ownerBase+'/dispatch',send(u,a.id,{stock_revision:99}))
  // The legacy recipient catalog cannot implicitly dispatch to the custom member.
  const legacyBody=send(u,a.id);delete legacyBody.physical_confirmed
  await req(409,'POST',legacy,{kind:'dispatch',...legacyBody})
  assert.deepEqual(take(movementTables),before)
  const sendBody=send(u,a.id)
  f.db.exec("CREATE TRIGGER fixture_abort_handoff BEFORE INSERT ON handling_custom_recipient_proofs BEGIN SELECT RAISE(ABORT,'proof fixture rollback'); END;")
  await req(500,'POST',ownerBase+'/dispatch',sendBody)
  assert.deepEqual(take(movementTables),before)
  f.db.exec('DROP TRIGGER fixture_abort_handoff')
  const pair=await Promise.all([req([200,201],'POST',ownerBase+'/dispatch',sendBody),req([200,201],'POST',ownerBase+'/dispatch',sendBody)])
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,201])
  const t=pair.find(r=>r.status===201).data.transfer,path=base+'/'+t.id
  const proof=f.db.prepare('SELECT * FROM handling_custom_recipient_proofs WHERE dispatch_id=?').get(t.id)
  assert.equal(proof.receiver_id,a.id);assert.match(proof.account_uid,/^[a-f0-9-]{36}$/)
  assert.throws(()=>f.db.prepare('UPDATE handling_custom_recipient_proofs SET account_uid=? WHERE dispatch_id=?').run(randomUUID(),t.id),/immutable/)
  const detail=await req(200,'GET',path,undefined,a.cookie)
  assert.match(detail.headers.get('cache-control'),/no-store/)
  const manifest=detail.data.transfer
  assert.deepEqual(Object.keys(manifest).sort(),['id','unit_id','display_code','sku','item_name','unit','precision','warehouse_id','warehouse','stock_revision','custody_revision','quantity_minor','from_location','to_location','status','created_at','resolved_at','can_receive'].sort())
  assert.equal(manifest.status,'in_transit');assert.equal(manifest.can_receive,true);assert.equal(manifest.quantity_minor,5)
  assert(!JSON.stringify(manifest).includes('SECRET'));assert(!JSON.stringify(manifest).includes(proof.account_uid))
  assert.equal((await req(200,'GET',base+'?status=in_transit',undefined,a.cookie)).data.total,1)
  assert.equal((await req(200,'GET',base+'/for-unit/'+u,undefined,a.cookie)).data.transfer.id,t.id)
  for(const user of [b,viewer,foreignUser])await req(404,'GET',path,undefined,user.cookie)
  await req(404,'GET',base+'/for-unit/'+u,undefined,b.cookie)
  await req(403,'GET','/api/handling-custody/transfers/'+t.id,undefined,a.cookie)
  await req(403,'GET','/api/handling-custody/mine',undefined,a.cookie)
  await req(409,'POST','/api/handling-commands',{request_id:randomUUID(),kind:'unpack',reason:'Synthetic',unit_id:u,revision:2,custody_revision:t.custody_revision,quantity_minor:1})
  const accept=(t,extra={})=>({request_id:randomUUID(),stock_revision:t.stock_revision,custody_revision:t.custody_revision,quantity_minor:t.quantity_minor,reason:'SECRET RECEIPT REASON',physical_confirmed:true,...extra})
  const body=accept(manifest),preReceive=take(movementTables)
  await req(409,'POST',path+'/receive',{...body,quantity_minor:4},a.cookie)
  await req(409,'POST',path+'/receive',{...body,custody_revision:99},a.cookie)
  await req(409,'POST',path+'/receive',{...body,stock_revision:99},a.cookie)
  await req(400,'POST',path+'/receive',{...body,physical_confirmed:false},a.cookie)
  await req(403,'POST',path+'/receive',body,viewer.cookie);await req(404,'POST',path+'/receive',body,b.cookie)
  await req(403,'POST',path+'/receive',body,a.cookie,{'Sec-Fetch-Site':'cross-site'})
  await req(403,'POST',legacy,{kind:'receive',dispatch_id:t.id,custody_revision:t.custody_revision,quantity_minor:5,reason:'Attempt',request_id:randomUUID()},a.cookie)
  assert.deepEqual(take(movementTables),preReceive)
  f.db.exec("CREATE TRIGGER fixture_abort_receipt BEFORE INSERT ON handling_custody_events WHEN NEW.kind='receive' BEGIN SELECT RAISE(ABORT,'receipt fixture rollback'); END;")
  await req(500,'POST',path+'/receive',body,a.cookie)
  assert.deepEqual(take(movementTables),preReceive)
  f.db.exec('DROP TRIGGER fixture_abort_receipt')
  const received=await Promise.all([req([200,201],'POST',path+'/receive',body,a.cookie),req([200,201],'POST',path+'/receive',body,a.cookie)])
  assert.deepEqual(received.map(r=>r.status).sort(),[200,201])
  assert.equal(received[0].data.transfer.status,'received');assert.equal(received[0].data.transfer.can_receive,false)
  assert.equal(f.db.prepare('SELECT location_id FROM handling_custody_current WHERE unit_id=?').get(u).location_id,y.id)
  assert.deepEqual(take(protectedTables),protectedBefore)
  // Same container handed over again, this time to B; old receiver sees only
  // its own historical manifest, never the later dispatch or receipt.
  const later=(await req(201,'POST',ownerBase+'/dispatch',send(u,b.id,{custody_revision:3,to_location_id:x.id}))).data.transfer
  const laterPath=base+'/'+later.id
  await req(404,'GET',laterPath,undefined,a.cookie)
  assert.equal((await req(200,'GET',base+'/for-unit/'+u,undefined,a.cookie)).data.transfer.id,t.id)
  const replay=(await req(200,'POST',path+'/receive',body,a.cookie)).data;assert(replay.replayed)
  const pending=(await req(200,'GET',laterPath,undefined,b.cookie)).data.transfer
  const pendingBody=accept(pending)
  await req(200,'PATCH','/api/custom-access/roles/'+roleB.id,{revision:roleB.revision,name:roleB.name,grants:[read]})
  await req(401,'POST',laterPath+'/receive',pendingBody,b.cookie)
  const freshB=await login(b.email,password)
  assert.equal((await req(200,'GET','/api/auth/me',undefined,freshB)).data.draft_scope,undefined)
  assert.equal((await req(200,'GET',laterPath,undefined,freshB)).data.transfer.can_receive,false)
  await req(403,'POST',laterPath+'/receive',pendingBody,freshB)
  assert.equal(f.db.prepare('SELECT custody_state FROM handling_custody_current WHERE unit_id=?').get(u).custody_state,'in_transit')
  // Only actual owner return is allowed to undo this physical handoff.
  const ret=(await req(201,'POST',legacy,{kind:'return',dispatch_id:later.id,custody_revision:later.custody_revision,quantity_minor:later.quantity_minor,reason:'Physical return',request_id:randomUUID()})).data.transfer
  assert.equal(ret.status,'returned')
  assert.equal((await req(200,'GET',laterPath,undefined,freshB)).data.transfer.status,'returned')
  assert.equal(f.db.prepare('SELECT location_id FROM handling_custody_current WHERE unit_id=?').get(u).location_id,y.id)
  const freshDispatch=(await req(201,'POST',ownerBase+'/dispatch',send(u,a.id,{custody_revision:5,to_location_id:x.id}))).data.transfer
  assert.equal((await req(200,'GET',base+'/for-unit/'+u,undefined,a.cookie)).data.transfer.id,freshDispatch.id)
  // Legacy staff transfer remains functional and unseen in custom own directory.
  const legacySend=send(u2,f.worker.id);delete legacySend.physical_confirmed
  const legacyTransfer=(await req(201,'POST',legacy,{kind:'dispatch',...legacySend})).data.transfer
  await req(404,'GET',base+'/'+legacyTransfer.id,undefined,a.cookie)
  await req(201,'POST',legacy,{kind:'receive',dispatch_id:legacyTransfer.id,custody_revision:legacyTransfer.custody_revision,quantity_minor:5,reason:'Legacy confirmed',request_id:randomUUID()},f.worker.cookie)
  assert.equal((await req(200,'GET',base+'?status=received',undefined,a.cookie)).data.total,1)
  assert.equal((await req(200,'GET',base+'?status=in_transit',undefined,a.cookie)).data.total,1)
  await req(404,'GET',base+'/for-unit/'+u3,undefined,a.cookie)
  assert.deepEqual(take(protectedTables),protectedBefore)
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{await f.close()}
})
