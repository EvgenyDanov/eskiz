/** Opt-in: node test/custom-sales-create-upgrade-rehearsal.mjs <old local checkout>. */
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-sales-create-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
const server=await createHttpTestServer();let db
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){
  const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)
 }
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 const slug=readdirSync(join(oldDemo,'data/tenants'))[0]
 db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 const start=dir=>server.start({cwd:dir,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(status,method,path,body,cookie='')=>{
  const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
  assert.ok([status].flat().includes(r.status),method+' '+path+' '+raw.slice(0,200));return {data,headers:r.headers}
 }
 const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 const salesEmail='fixture-create@example.test',salesPassword='Synthetic-Sales-Create-Password-58'
 const initial=db.prepare('SELECT id,name FROM contacts ORDER BY id').all(),existing=initial[0].id
 await start(candidate)
 const owner=await login(email,password)
 await request(200,'GET','/api/custom-access/contacts',undefined,owner)
 assert.deepEqual(db.prepare('SELECT id,name FROM contacts ORDER BY id').all(),initial)
 assert.equal(db.prepare('SELECT count(*) n FROM sales_contact_responsibility').get().n,0)
 const role=(await request(201,'POST','/api/custom-access/roles',{name:'Create sales',grants:[{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'own'},{id:'sales.orders.create',scope:'own'}]},owner)).data.role
 const account=(await request(201,'POST','/api/custom-access/accounts',{name:'Create sales',email:salesEmail,password:salesPassword,role_id:role.id,department_codes:[]},owner)).data.account
 const cookie=await login(salesEmail,salesPassword)
 const oldContact=(await request(200,'POST','/api/contacts',{name:'Target contact to delete'},owner)).data
 const originalUid=db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(oldContact.id).contact_uid
 const retainedUid=db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(existing).contact_uid
 for(const uid of [originalUid,retainedUid])await request(200,'PATCH','/api/custom-access/contacts/'+uid+'/responsibility',{revision:0,member_id:account.id,department_code:null},owner)
 await request(200,'GET','/api/custom-workspace/contacts/'+originalUid,undefined,cookie)
 const item=(await request(201,'POST','/api/inventory/items',{article:'SYNTH-ROLLBACK-SALES',name:'Synthetic item',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item
 const v=(await request(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'SYNTH-ROLLBACK-SALES-M',parameters:{size:'M'}},owner)).data.variant
 const body={request_id:randomUUID(),contact_uid:retainedUid,title:'Synthetic order retained',line_sizes:[{catalog_variant_id:v.id,sku:'SYNTH-ROLLBACK-SALES-M',sizes:{M:3}}]}
 const created=(await request(201,'POST','/api/custom-workspace/orders',body,cookie)).data.order
 await server.stop();await start(oldDemo)
 await request(403,'GET','/api/custom-workspace/contacts/'+originalUid,undefined,cookie)
 await request(403,'POST','/api/custom-workspace/orders',body,cookie)
 await request(403,'GET','/api/contacts/'+existing,undefined,cookie)
 await request(200,'DELETE','/api/contacts/'+oldContact.id,undefined,owner)
 const newContact=(await request(200,'POST','/api/contacts',{name:'Replacement contact'},owner)).data
 assert.equal(newContact.id,oldContact.id,'preceding executable reused numeric contact ID')
 const replacementUid=db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(newContact.id).contact_uid
 assert.notEqual(replacementUid,originalUid)
 assert.equal(db.prepare('SELECT count(*) n FROM sales_contact_responsibility WHERE contact_uid=?').get(originalUid).n,0)
 assert.equal(db.prepare('SELECT count(*) n FROM sales_contact_responsibility_events WHERE contact_uid=?').get(originalUid).n,1)
 await server.stop();await start(candidate)
 await request(404,'GET','/api/custom-workspace/contacts/'+originalUid,undefined,cookie)
 await request(404,'GET','/api/custom-workspace/contacts/'+replacementUid,undefined,cookie)
 await request(200,'GET','/api/custom-workspace/contacts/'+retainedUid,undefined,cookie)
 const replay=(await request(200,'POST','/api/custom-workspace/orders',body,cookie)).data
 assert.equal(replay.replayed,true);assert.equal(replay.order.order_uid,created.order_uid)
 assert.equal(db.prepare('SELECT count(*) n FROM custom_sales_order_creations WHERE request_id=?').get(body.request_id).n,1)
 console.log('PASS actual preceding binary: contact migration without inferred ownership, rollback denies custom create/contact routes, old contact ID reuse gets new UID without old responsibility, re-upgrade preserves exact original order retry')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
