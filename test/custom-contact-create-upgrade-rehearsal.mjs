/** Опциональная проверка реального обновления/отката:
 * node test/custom-contact-create-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
 * Использует только временные демо-БД; рабочие данные и сервер не затрагиваются.
 */
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

const old=resolve(process.argv[2]||'.');assert.notEqual(old,process.cwd())
const temp=mkdtempSync(join(tmpdir(),'eskiz-contact-create-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
const server=await createHttpTestServer();let db
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){
  const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)
 }
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 const slug=readdirSync(join(oldDemo,'data/tenants'))[0]
 db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
 const start=dir=>server.start({cwd:dir,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(status,method,path,body,cookie='')=>{
  const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
  assert.ok([status].flat().includes(r.status),method+' '+path+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
 }
 const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 const pass='Synthetic-Contact-Create-Rollback-58',contacts='/api/custom-workspace/contacts',orders='/api/custom-workspace/orders'
 const row=(table,key,value)=>db.prepare('SELECT * FROM '+table+' WHERE '+key+'=?').get(value)
 const receipt=req=>row('custom_sales_contact_creations','request_id',req)
 const identity=uid=>row('sales_contact_identities','contact_uid',uid)
 const responsibility=uid=>row('sales_contact_responsibility','contact_uid',uid)
 // Start the actual older executable FIRST: the new table has not been installed.
 assert(!db.prepare("SELECT name FROM sqlite_master WHERE name='custom_sales_contact_creations'").get())
 await start(oldDemo)
 const owner=await login(email,password)
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const readerRole=await makeRole('Старое чтение',[{id:'sales.contacts.read',scope:'all'}]),reader=await account('rollback-existing-reader',readerRole)
 const initial=(await request(200,'POST','/api/contacts',{name:'Старый обычный контрагент',company:'Старая компания'},owner)).data
 const initialRow=row('contacts','id',initial.id),initialUid=db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(initial.id).contact_uid
 await request(200,'GET',contacts+'/'+initialUid,undefined,reader.cookie)
 const item=(await request(201,'POST','/api/inventory/items',{article:'CONTACT-ROLLBACK',name:'Synthetic item',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item
 const v=(await request(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'CONTACT-ROLLBACK-M',parameters:{size:'M'}},owner)).data.variant
 await server.stop();await start(candidate)
 // Tenant database migrations are lazy until the first authenticated tenant request.
 await request(200,'GET',contacts+'/'+initialUid,undefined,reader.cookie)
 assert(db.prepare("SELECT name FROM sqlite_master WHERE name='custom_sales_contact_creations'").get())
 assert.deepEqual(row('contacts','id',initial.id),initialRow)
 assert.equal(identity(initialUid).contact_id,initial.id)
 assert.equal(responsibility(initialUid),undefined)
 await request(200,'GET',contacts+'/'+initialUid,undefined,reader.cookie)
 const role=await makeRole('Создание контрагента и заказа',[{id:'sales.contacts.create',scope:'own'},{id:'sales.contacts.read',scope:'own'},{id:'sales.orders.read',scope:'own'},{id:'sales.orders.create',scope:'own'}])
 const creator=await account('rollback-contact-creator',role)
 const retainedBody={request_id:randomUUID(),name:'Сохранить с заказом',company:'Тестовая компания'}
 const retained=(await request(201,'POST',contacts,retainedBody,creator.cookie)).data.contact
 const retainedId=identity(retained.contact_uid).contact_id
 const orderBody={request_id:randomUUID(),contact_uid:retained.contact_uid,title:'Сохранить заказ',line_sizes:[{catalog_variant_id:v.id,sku:'CONTACT-ROLLBACK-M',sizes:{M:3}}]}
 const order=(await request(201,'POST',orders,orderBody,creator.cookie)).data.order
 const job=db.prepare('SELECT * FROM jobs WHERE contact_id=? AND title=?').get(retainedId,orderBody.title);assert(job)
 // Last numeric contact identity, no order, is safe for the ordinary old deletion scenario.
 const deletedBody={request_id:randomUUID(),name:'Удалить при откате'}
 const deleted=(await request(201,'POST',contacts,deletedBody,creator.cookie)).data.contact
 const deletedId=identity(deleted.contact_uid).contact_id
 assert.equal(db.prepare('SELECT max(id) id FROM contacts').get().id,deletedId)
 const baseline={contact:row('contacts','id',retainedId),identity:identity(retained.contact_uid),responsibility:responsibility(retained.contact_uid),receipt:receipt(retainedBody.request_id),deletedReceipt:receipt(deletedBody.request_id),orderReceipt:row('custom_sales_order_creations','request_id',orderBody.request_id),job}
 assert.equal(baseline.responsibility.member_id,creator.id);assert.equal(baseline.receipt.contact_uid,retained.contact_uid)
 await server.stop();await start(oldDemo)
 // Unknown new grant must never turn into legacy member rank or a new create endpoint.
 await request(403,'POST',contacts,retainedBody,creator.cookie)
 await request(403,'GET',contacts+'/'+retained.contact_uid,undefined,creator.cookie)
 await request(403,'GET','/api/contacts/'+retainedId,undefined,creator.cookie)
 await request(403,'POST',orders,orderBody,creator.cookie)
 await request(200,'GET',contacts+'/'+initialUid,undefined,reader.cookie)
 await request(200,'GET',contacts+'/'+retained.contact_uid,undefined,reader.cookie)
 await request(200,'GET','/api/contacts/'+retainedId,undefined,owner)
 assert.deepEqual(row('contacts','id',retainedId),baseline.contact);assert.deepEqual(row('jobs','id',job.id),baseline.job)
 assert.deepEqual(responsibility(retained.contact_uid),baseline.responsibility);assert.deepEqual(receipt(retainedBody.request_id),baseline.receipt)
 await request(200,'DELETE','/api/contacts/'+deletedId,undefined,owner)
 const replacement=(await request(200,'POST','/api/contacts',{name:'Обычная новая запись после удаления'},owner)).data
 assert.equal(replacement.id,deletedId,'previous binary must actually reuse numeric contact ID in this fixture')
 const replacementUid=db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(replacement.id).contact_uid
 assert.notEqual(replacementUid,deleted.contact_uid);assert.equal(identity(deleted.contact_uid),undefined)
 assert.equal(responsibility(deleted.contact_uid),undefined);assert.equal(responsibility(replacementUid),undefined)
 assert.deepEqual(receipt(deletedBody.request_id),baseline.deletedReceipt)
 assert.throws(()=>db.prepare('DELETE FROM custom_sales_contact_creations WHERE request_id=?').run(deletedBody.request_id),/immutable/)
 await server.stop();await start(candidate)
 await request(404,'GET',contacts+'/'+deleted.contact_uid,undefined,creator.cookie)
 await request(404,'GET',contacts+'/'+replacementUid,undefined,creator.cookie)
 await request(200,'GET',contacts+'/'+retained.contact_uid,undefined,creator.cookie)
 await request(200,'GET',contacts+'/'+replacementUid,undefined,reader.cookie)
 const countBefore=db.prepare('SELECT count(*) n FROM contacts').get().n
 const replay=(await request(200,'POST',contacts,retainedBody,creator.cookie)).data
 assert.equal(replay.replayed,true);assert.deepEqual(replay.contact,retained)
 await request(409,'POST',contacts,deletedBody,creator.cookie)
 assert.equal(db.prepare('SELECT count(*) n FROM contacts').get().n,countBefore)
 assert.equal(db.prepare('SELECT count(*) n FROM custom_sales_contact_creations').get().n,2)
 const orderReplay=(await request(200,'POST',orders,orderBody,creator.cookie)).data
 assert.equal(orderReplay.replayed,true);assert.equal(orderReplay.order.order_uid,order.order_uid)
 assert.deepEqual(row('contacts','id',retainedId),baseline.contact);assert.deepEqual(identity(retained.contact_uid),baseline.identity)
 assert.deepEqual(responsibility(retained.contact_uid),baseline.responsibility);assert.deepEqual(receipt(retainedBody.request_id),baseline.receipt)
 assert.deepEqual(row('custom_sales_order_creations','request_id',orderBody.request_id),baseline.orderReceipt);assert.deepEqual(row('jobs','id',job.id),baseline.job)
 assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0)
 console.log('PASS actual old→new→old→new: own contact, responsibility, two receipts and original order preserved; old permissions denied, numeric ID reuse isolated, supported legacy and scoped reads retained.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
