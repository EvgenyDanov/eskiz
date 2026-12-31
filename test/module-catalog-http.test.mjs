import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,sign,randomUUID} from 'node:crypto'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
const j=x=>Buffer.from(JSON.stringify(x)),hash=x=>createHash('sha256').update(x).digest('hex')
test('independent catalog real owner API installs and updates verified adapter without restarting core; runtime policy applied',{timeout:150000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'eskiz-module-catalog-')),catalog=join(dir,'catalog.json'),provider=join(dir,'provider.json')
 const {publicKey,privateKey}=generateKeyPairSync('ed25519'),key=publicKey.export({format:'der',type:'spki'}).toString('base64')
 const env={ESKIZ_CUSTOM_ACCESS_PILOT:'1',ESKIZ_MODULE_CATALOG_URL:'https://catalog.example.test/project/catalog.json',ESKIZ_MODULE_CATALOG_PUBLIC_KEY:key,PSC_CATALOG_FIXTURE:catalog,PSC_PAYKEEPER_FIXTURE_FILE:provider,ESKIZ_PAYKEEPER_TENANT:'1',ESKIZ_PAYKEEPER_SLUG:'shop',ESKIZ_PAYKEEPER_ORIGIN:'https://fixture.server.paykeeper.ru',ESKIZ_PAYKEEPER_USER:'test-user',ESKIZ_PAYKEEPER_PASSWORD:'test-password',ESKIZ_PAYKEEPER_WEBHOOK_SECRET:'fixture-signature-secret-123456',ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL:'2'}
 const artifact=(version,cap,description)=>j({schema:1,id:'paykeeper',version,core_api:1,adapter:{protocol:'paykeeper-json-v1',freshness_ms:60000,max_invoice_minor:cap,service_name:description}})
 const first=artifact('1.0.0',100000,'Оплата ЭСКИЗ'),second=artifact('1.1.0',20000,'Новая версия ЭСКИЗ'),third=artifact('1.2.0',100000,'Версия 3 ЭСКИЗ')
 function publish(sequence,version,bytes,revoked=[]){
  const payload=j({schema:1,sequence,issued_at:new Date(Date.now()-10000).toISOString(),expires_at:new Date(Date.now()+86400000).toISOString(),targets:[{id:'paykeeper',version,core_api:1,sha256:hash(bytes),size:bytes.length}],revoked})
  const envelope=j({payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')})
  writeFileSync(catalog,JSON.stringify({'/project/catalog.json':envelope.toString('base64'),['/project/modules/paykeeper/'+version+'.json']:bytes.toString('base64')}))
 }
 publish(1,'1.0.0',first);writeFileSync(provider,JSON.stringify({calls:[],invoices:{},payments:{}}))
 let f
 try{
  f=await makeStatsFixture(env,process.env.PSC_MODULE_CATALOG_PREVIOUS_RUNTIME||null,[new URL('./helpers/paykeeper-mock-preload.mjs',import.meta.url).href,new URL('./helpers/module-catalog-mock.mjs',import.meta.url).href])
  const request=async(status,path,body,cookie=f.owner)=>{const r=await f.req(path,body,cookie);assert.equal(r.status,status,path+' '+JSON.stringify(r.body));return r.body}
  const login=async(email,password)=>{const r=await fetch(f.server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
  const legacy=await login('stats-manager@example.test',f.secrets[1]),foreign=await login('stats-other-owner@example.test',f.secrets[1])
  if(process.env.PSC_MODULE_CATALOG_PREVIOUS_RUNTIME){assert.equal((await request(200,'/modules')).modules[0].configured,false);await f.restart()}
  const path='/modules/catalog',doCat=(action,b={})=>({action,confirmed:true,...b}),id='paykeeper'
  assert.equal((await request(200,path)).adapter_ready,false);await request(403,path,undefined,legacy);await request(400,path,doCat('refresh',{url:'http://localhost'}))
  let p=await request(200,path,doCat('refresh'));assert.equal(p.available[0].version,'1.0.0')
  await new Promise(r=>setTimeout(r,350));p=await request(200,path,doCat('install',{id,version:'1.0.0',sequence:1,revision:0}));assert.equal(p.active_version,'1.0.0');assert.equal(p.adapter_ready,true)
  assert.equal((await request(200,path,undefined,foreign)).active_version,null)
  await request(200,'/modules/paykeeper',{revision:0,action:'install',confirmed:true});await request(200,'/modules/paykeeper',{revision:1,action:'enable',confirmed:true})
  const role=(await request(201,'/custom-access/roles',{name:'Catalog manager',grants:[{id:'finance.paykeeper.links',scope:'own'},{id:'sales.orders.read',scope:'own'},{id:'finance.invoices.issue',scope:'own'},{id:'sales.contacts.read',scope:'all'},{id:'sales.orders.create',scope:'own'}]})).role
  const account=(await request(201,'/custom-access/accounts',{name:'Catalog manager',email:'catalog-manager@example.test',password:'Catalog-Manager-12345',role_id:role.id,department_codes:[]})).account
  const cookie=await login(account.email,'Catalog-Manager-12345')
  f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
  const c=await request(200,'/contacts',{name:'Test buyer'});const contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
  async function order(){
   const o=(await request(201,'/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'Module test',due_date:f.today,line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'Тестовая позиция'}]},cookie)).order
   const base='/custom-workspace/orders/'+o.order_uid,s=await request(200,base+'/invoice-issue',undefined,cookie),terms={action:'preview',source:s.source_proof,currency:'RUB',prices_minor:[12500],due_date:f.today,tax_mode:'none',tax_rate_minor:0,basis:'Тест'},review=await request(200,base+'/invoice-issue',terms,cookie)
   await request(201,base+'/invoice-issue',{...terms,action:'issue',request_id:randomUUID(),review:review.review,confirmed:true},cookie);return base+'/paykeeper'
  }
  const linkPath=await order(),ready=await request(200,linkPath,undefined,cookie);assert.equal(ready.state,'ready')
  // Independently update without restarting server. New stricter module policy suppresses order.
  publish(2,'1.1.0',second);await new Promise(r=>setTimeout(r,350));await request(200,path,doCat('refresh'));await new Promise(r=>setTimeout(r,350))
  await request(200,path,doCat('install',{id,version:'1.1.0',sequence:2,revision:1}))
  assert.equal((await request(200,linkPath,undefined,cookie)).state,'invoice_unavailable')
  await request(409,linkPath,{action:'create',proof:ready.proof,confirmed:true},cookie)
  p=await request(200,path,doCat('rollback',{id,version:'1.0.0',revision:2}));assert.equal(p.active_version,'1.0.0')
  const ready2=await request(200,linkPath,undefined,cookie);assert.notEqual(ready2.proof,ready.proof);await request(409,linkPath,{action:'create',proof:ready.proof,confirmed:true},cookie)
  assert.equal((await request(200,linkPath,{action:'create',proof:ready2.proof,confirmed:true},cookie)).state,'awaiting_payment')
  assert.equal(JSON.parse(readFileSync(provider,'utf8')).calls.find(x=>x.path==='/change/invoice/preview/').body.service_name,'Оплата ЭСКИЗ')
  await request(409,path,doCat('remove',{id,revision:3}))
  publish(3,'1.2.0',third,[{id,version:'1.0.0'}]);await new Promise(r=>setTimeout(r,350));p=await request(200,path,doCat('refresh'));assert.equal(p.adapter_ready,false);assert.equal(p.active_revoked,true)
  assert.equal((await request(200,linkPath,undefined,cookie)).enabled,false)
  await new Promise(r=>setTimeout(r,350));await request(409,path,doCat('install',{id,version:'1.2.0',sequence:3,revision:3}))
  await request(200,'/modules/paykeeper',{revision:2,action:'disable',confirmed:true})
  await new Promise(r=>setTimeout(r,350));await request(200,path,doCat('install',{id,version:'1.2.0',sequence:3,revision:3}));assert.equal((await request(200,linkPath,undefined,cookie)).enabled,false)
  assert.equal((await request(200,path)).rollback_versions.includes('1.0.0'),false)
  const exported=await request(200,'/export/all.json');assert.ok(!JSON.stringify(exported).includes('Версия 3 ЭСКИЗ'));assert.ok(!JSON.stringify(exported).includes(key))
  if(process.env.PSC_MODULE_CATALOG_PREVIOUS_RUNTIME){await f.restart();await request(200,'/modules/paykeeper',{revision:3,action:'enable',confirmed:true});await f.restart(true);const old=(await request(200,'/modules')).modules[0];assert.equal(old.requested_enabled,true);assert.equal(old.configured,false);assert.equal(old.enabled,false);await f.restart();assert.equal((await request(200,'/modules')).modules[0].enabled,true)}
 }finally{await f?.close();rmSync(dir,{recursive:true,force:true})}
})
