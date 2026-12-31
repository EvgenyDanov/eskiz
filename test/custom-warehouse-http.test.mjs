import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('custom warehouse work changes only addressed allocations: explicit confirmation, role and tenant, reservation and rollback',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const request=async(status,method,path,body,cookie=f.owner,headers={})=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.ok([status].flat().includes(r.status),method+' '+path+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
  }
  const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const password='Synthetic-Address-Password-58',base='/api/custom-workspace/warehouse',cmd=base+'/commands'
  const role=(await request(201,'POST','/api/custom-access/roles',{name:'Кладовщик',grants:[{id:'warehouse.address.work',scope:'all'}]})).data.role
  const readRole=(await request(201,'POST','/api/custom-access/roles',{name:'Просмотр',grants:[{id:'warehouse.cells.read',scope:'all'}]})).data.role
  const account=async(name,role,owner=f.owner)=>{
   const email=name+'@example.test';const {account:a}=(await request(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data
   return {...a,cookie:await login(email,password)}
  }
  const wUser=await account('custom-address-one',role),reader=await account('custom-address-read',readRole)
  const foreign=await login('stats-other-owner@example.test',f.secrets[1])
  const foreignRole=(await request(201,'POST','/api/custom-access/roles',{name:'Foreign warehouse',grants:[{id:'warehouse.address.work',scope:'all'}]},foreign)).data.role
  const foreignUser=await account('custom-address-foreign',foreignRole,foreign)
  const me=(await request(200,'GET','/api/auth/me',undefined,wUser.cookie)).data
  assert.deepEqual(me.capabilities,[{id:'warehouse.address.work',scope:'all'}])
  assert.match(me.draft_scope,/^[A-Za-z0-9_-]{43}$/)
  const same=await login(wUser.email,password)
  assert.equal((await request(200,'GET','/api/auth/me',undefined,same)).data.draft_scope,me.draft_scope)
  assert.equal((await request(200,'GET','/api/auth/me',undefined,reader.cookie)).data.draft_scope,undefined)
  const otherMarker=(await request(200,'GET','/api/auth/me',undefined,foreignUser.cookie)).data.draft_scope
  assert.match(otherMarker,/^[A-Za-z0-9_-]{43}$/);assert.notEqual(otherMarker,me.draft_scope)
  const localOther=await account('custom-address-other',role)
  assert.notEqual((await request(200,'GET','/api/auth/me',undefined,localOther.cookie)).data.draft_scope,me.draft_scope)
  assert.equal((await request(200,'GET','/api/auth/me')).data.draft_scope,undefined)
  const salesGrants=[{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'own'},{id:'sales.orders.create',scope:'own'}]
  const dualRole=(await request(201,'POST','/api/custom-access/roles',{name:'Dual draft namespaces',grants:[...role.grants,...salesGrants]})).data.role
  const dual=await account('custom-address-dual',dualRole)
  const dualMe=(await request(200,'GET','/api/auth/me',undefined,dual.cookie)).data
  assert(dualMe.capabilities.some(g=>g.id==='sales.orders.create'));assert(dualMe.capabilities.some(g=>g.id==='warehouse.address.work'))
  const salesOnly=(await request(200,'PATCH','/api/custom-access/roles/'+dualRole.id,{revision:dualRole.revision,name:dualRole.name,grants:salesGrants})).data.role
  const salesCookie=await login(dual.email,password)
  const salesMe=(await request(200,'GET','/api/auth/me',undefined,salesCookie)).data
  assert.equal(salesMe.draft_scope,dualMe.draft_scope)
  assert(!salesMe.capabilities.some(g=>g.id==='warehouse.address.work'))
  await request(403,'POST',cmd,{},salesCookie)
  await request(200,'PATCH','/api/custom-access/roles/'+dualRole.id,{revision:salesOnly.revision,name:dualRole.name,grants:role.grants})
  const warehouseOnly=await login(dual.email,password)
  const warehouseMe=(await request(200,'GET','/api/auth/me',undefined,warehouseOnly)).data
  assert.equal(warehouseMe.draft_scope,dualMe.draft_scope)
  assert(!warehouseMe.capabilities.some(g=>g.id==='sales.orders.create'))
  await request(403,'POST','/api/custom-workspace/orders',{},warehouseOnly)
  // Marker is not an API credential and has no use in the canonical command body.
  const item=(await f.expect(201,'/catalog/items',{article:'CUSTOM-WH',name:'Ткань',kind:'product',unit:'kg',precision:3,supplier:'PRIVATE-SUPPLIER',external_code:'PRIVATE-EXTERNAL-WH-009',prices:{currency:'RUB',sale_minor:99999}})).item
  const v=(await f.expect(201,'/catalog/items/'+item.id+'/variants',{sku:'CUSTOM-WH-BLUE',parameters:{color:'Blue'},barcodes:[{type:'EAN13',code:'0000000012348'}]})).variant
  const w=(await f.expect(201,'/inventory/warehouses',{code:'CUSTOM-W',name:'Первый склад'})).warehouse
  const w2=(await f.expect(201,'/inventory/warehouses',{code:'CUSTOM-Z',name:'Второй склад'})).warehouse
  const cell=async(name,warehouse_id=w.id)=>(await f.expect(201,'/storage/locations',{kind:'bin',name,code:name,warehouse_id,parent_uid:null})).location
  const a=await cell('A'),b=await cell('B'),c=await cell('C',w2.id),archived=await cell('ARCHIVE')
  await request(201,'PUT','/api/storage/locations/'+archived.uid,{revision:1,archived:true})
  const cells=(await request(200,'GET','/api/custom-workspace/cells?warehouse_id='+w.id,undefined,wUser.cookie)).data
  assert.deepEqual(cells.rows.map(x=>x.uid),[a.uid,b.uid]);assert(cells.rows.every(x=>x.warehouse_id===w.id))
  assert((await request(200,'GET','/api/custom-workspace/cells',undefined,reader.cookie)).data.rows.some(x=>x.uid===a.uid))
  const lookup=(await request(200,'GET',base+'/variants?q=0000000012348',undefined,wUser.cookie)).data
  assert(lookup.exact_barcode);assert.deepEqual(lookup.rows,[{variant_id:v.id,sku:v.sku,item_name:item.name,unit:'kg',precision:3}])
  assert(!JSON.stringify(lookup).includes('PRIVATE-SUPPLIER'))
  assert.equal((await request(200,'GET',base+'/variants?q=PRIVATE-EXTERNAL-WH-009',undefined,wUser.cookie)).data.total,0)
  assert.equal((await request(200,'GET','/api/storage/lookup?q=PRIVATE-EXTERNAL-WH-009')).data.total,1)
  await request(403,'GET',base+'/variants?q=CUSTOM',undefined,reader.cookie)
  await request(400,'GET',base+'/variants?q=CUSTOM&page_size=100',undefined,wUser.cookie)
  assert.equal((await request(200,'GET',base+'/variants?q=0000000012348',undefined,foreignUser.cookie)).data.total,0)
  const position=(l,cookie=wUser.cookie,status=200)=>request(status,'GET',base+'/cell-position?cell_uid='+l.uid+'&variant_id='+v.id,undefined,cookie).then(r=>r.data)
  assert.deepEqual((await position(a)).warehouse,{id:w.id,name:w.name,physical_minor:null,unassigned_minor:null})
  await position(a,foreignUser.cookie,404)
  await position(a,reader.cookie,403)
  await position(archived,wUser.cookie,409)
  const command=(kind,quantity_minor,extra={})=>({request_id:randomUUID(),kind,variant_id:v.id,quantity_minor,reason:'Фактически подтверждено',physical_confirmed:true,...extra})
  const place=(qty,to=a,rev=0)=>command('place',qty,{to_uid:to.uid,to_revision:rev})
  const move=(qty,from=a,to=b,fr=1,tr=0)=>command('move',qty,{from_uid:from.uid,to_uid:to.uid,from_revision:fr,to_revision:tr})
  const remove=(qty,from=a,rev=1)=>command('remove',qty,{from_uid:from.uid,from_revision:rev})
  const write=(status,body,cookie=wUser.cookie,headers={})=>request(status,'POST',cmd,body,cookie,headers)
  await write(409,place(1))
  await write(403,place(1),reader.cookie)
  await write(400,{...place(1),draft_scope:me.draft_scope})
  await write(403,place(1),reader.cookie,{'Authorization':'Bearer '+me.draft_scope})
  await write(404,place(1),foreignUser.cookie)
  await write(400,{...place(1),physical_confirmed:false})
  await write(400,{...place(1),reason:''})
  await write(400,{...place(1),warehouse_id:w.id})
  await write(403,place(1),wUser.cookie,{'Sec-Fetch-Site':'cross-site'})
  await request(403,'POST',cmd+'/',place(1),wUser.cookie)
  await request(403,'PUT',cmd,place(1),wUser.cookie)
  await request(403,'GET',cmd,undefined,wUser.cookie)
  await request(403,'HEAD',base+'/variants?q=CUSTOM',undefined,wUser.cookie)
  await request(403,'GET','/api/custom-workspace/warehouse/%76ariants?q=CUSTOM',undefined,wUser.cookie)
  for(const path of ['/api/inventory/documents','/api/storage/commands','/api/picking/tasks','/api/handling-commands','/api/contacts','/api/payments'])await request(403,'POST',path,{},wUser.cookie)
  await f.expect(201,'/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:20000,revision:0},{warehouse_id:w2.id,variant_id:v.id,quantity_minor:5000,revision:0}]})
  const tables=['inventory_movements','inventory_documents','inventory_positions','handling_units','handling_events','invoices','payments','payment_collections','production_demands','picking_receipts','picking_commands'].filter(t=>f.db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'").get(t))
  const snapshot=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
  const before=snapshot()
  const p=place(10000)
  const twins=await Promise.all([write([200,201],p),write([200,201],p)])
  assert.deepEqual(twins.map(r=>r.status).sort(),[200,201]);assert.equal(twins[0].data.command.id,twins[1].data.command.id)
  assert.equal(f.db.prepare('SELECT actor_id FROM storage_commands WHERE id=?').get(twins[0].data.command.id).actor_id,wUser.id)
  assert.deepEqual((await position(a)).position,{quantity_minor:10000,revision:1,reserved_minor:0,available_minor:10000})
  assert.equal((await position(a)).warehouse.unassigned_minor,10000)
  await write(409,{...p,quantity_minor:9999})
  await write(409,place(10001,b))
  await write(409,move(1,a,c))
  await write(409,move(1,a,archived))
  const attempt=move(4000)
  const n=()=>f.db.prepare('SELECT count(*) n FROM storage_commands').get().n
  const initial=n()
  f.db.exec("CREATE TRIGGER fixture_abort_address_move BEFORE INSERT ON storage_events WHEN NEW.location_uid='"+b.uid+"' AND NEW.delta_minor>0 BEGIN SELECT RAISE(ABORT,'synthetic second event rollback'); END;")
  await write(500,attempt);assert.equal(n(),initial)
  assert.equal((await position(a)).position.quantity_minor,10000);assert.equal((await position(b)).position.quantity_minor,0)
  f.db.exec('DROP TRIGGER fixture_abort_address_move')
  await write(201,attempt)
  assert.equal((await position(a)).position.quantity_minor,6000);assert.equal((await position(b)).position.quantity_minor,4000)
  await write(409,move(100))
  await write(201,remove(4000,b,1))
  assert.deepEqual((await position(b)).position,{quantity_minor:0,revision:2,reserved_minor:0,available_minor:0})
  assert.equal((await position(b)).warehouse.unassigned_minor,14000)
  await write(409,place(1,b,0))
  await write(201,place(2000,b,2))
  assert.deepEqual(snapshot(),before,'address commands must not create physical stock, orders, finance or picking events')
  const job=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('WH-CUSTOM','Private job','active','new')").run().lastInsertRowid)
  const demand=(await f.expect(201,'/production-demands/job/'+job,{request_id:randomUUID(),variant_id:v.id,quantity_minor:5000,source:'from_stock',purpose:'PRIVATE ORDER'})).demand
  await f.expect(201,'/picking/tasks',{request_id:randomUUID(),demand_uid:demand.uid,warehouse_id:w.id,assigned_id:f.worker.id,requested_minor:5000,allow_partial:false,reason:'Synthetic confirmed pick',lines:[{location_uid:a.uid,quantity_minor:5000,stock_revision:2}]})
  const reserved=await position(a);assert.deepEqual(reserved.position,{quantity_minor:6000,revision:2,reserved_minor:5000,available_minor:1000})
  assert(!JSON.stringify(reserved).includes('PRIVATE ORDER'))
  const reservationSnapshot=snapshot()
  await write(409,remove(1001,a,2))
  await write(409,move(1001,a,b,2,3))
  await write(201,remove(1000,a,2))
  assert.equal((await position(a)).position.reserved_minor,5000)
  assert.deepEqual(snapshot(),reservationSnapshot,'allocation must not alter existing reservation or physical stock')
  // Revocation and direct write race: either the operation finished before the owner changed
  // grants or it never ran. Subsequent stale requests always fail.
  const race=place(500,b,3)
  const [written,changed]=await Promise.all([write([201,401,403],race),request(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[]})])
  assert.equal(f.db.prepare('SELECT count(*) n FROM storage_commands WHERE request_id=?').get(race.request_id).n,written.status===201?1:0)
  await write(401,race)
  const newCookie=await login(wUser.email,password)
  await write(403,race,newCookie)
  assert.equal((await request(200,'GET','/api/auth/me',undefined,newCookie)).data.draft_scope,undefined)
  assert.equal(changed.data.role.grants.length,0)
  assert.deepEqual(snapshot(),reservationSnapshot)
 }finally{await f.close()}
})
