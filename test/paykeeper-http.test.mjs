import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
const webhookSecret='test-paykeeper-signature-secret-123456'
const env={ESKIZ_CUSTOM_ACCESS_PILOT:'1',ESKIZ_PAYKEEPER_TENANT:'1',ESKIZ_PAYKEEPER_SLUG:'demo',ESKIZ_PAYKEEPER_ORIGIN:'https://fixture.server.paykeeper.ru',ESKIZ_PAYKEEPER_USER:'test-user',ESKIZ_PAYKEEPER_PASSWORD:'test-password',ESKIZ_PAYKEEPER_WEBHOOK_SECRET:webhookSecret,ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL:'1'}
test('PayKeeper: owner installs, scoped manager one-link creation, verified provider payment/refund, no ledger, callback/replay, tenant isolation',{timeout:150000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'paykeeper-')),file=join(dir,'mock.json');writeFileSync(file,JSON.stringify({calls:[],invoices:{},payments:{}}))
 let f
 try{
 // Demo slug is shop. If a fixture changes it, fail closed instead of weakening tenant binding.
 f=await makeStatsFixture({...env,ESKIZ_PAYKEEPER_SLUG:'shop',PSC_PAYKEEPER_FIXTURE_FILE:file},null,[new URL('./helpers/paykeeper-mock-preload.mjs',import.meta.url).href])
 const api=async(status,method,path,body,cookie=f.owner,headers={})=>{const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)}),raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,300));return JSON.parse(raw)}
 const actualLogin=async(email,password)=>{const r=await fetch(f.server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]};const legacyManager=await actualLogin('stats-manager@example.test',f.secrets[1]),foreignOwner=await actualLogin('stats-other-owner@example.test',f.secrets[1]);
 const data=()=>JSON.parse(readFileSync(file,'utf8')),edit=fn=>{const v=data();fn(v);writeFileSync(file,JSON.stringify(v))}
 const modules=await api(200,'GET','/api/modules'),m=modules.modules[0];assert.equal(m.installed,false);assert.equal(m.enabled,false);assert.equal(m.configured,true,JSON.stringify(m))
 await api(403,'GET','/api/modules',undefined,legacyManager);assert.equal((await api(200,'GET','/api/modules',undefined,foreignOwner)).modules[0].configured,false)
 await api(400,'POST','/api/modules/paykeeper',{revision:0,action:'install',confirmed:false});await api(200,'POST','/api/modules/paykeeper',{revision:0,action:'install',confirmed:true});assert.equal((await api(200,'POST','/api/modules/paykeeper',{revision:1,action:'test',confirmed:true})).connection_ok,true)
 await api(200,'POST','/api/modules/paykeeper',{revision:1,action:'enable',confirmed:true});await api(409,'POST','/api/modules/paykeeper',{revision:1,action:'disable',confirmed:true})
 const p='Scoped-Paykeeper-Test-314',grant={id:'finance.paykeeper.links',scope:'own'},read={id:'sales.orders.read',scope:'own'},issue={id:'finance.invoices.issue',scope:'own'},buyerRead={id:'sales.contacts.read',scope:'all'}
 const role=(await api(201,'POST','/api/custom-access/roles',{name:'PayKeeper manager',grants:[grant,read,issue,buyerRead,{id:'sales.orders.create',scope:'own'}]})).role
 const account=(await api(201,'POST','/api/custom-access/accounts',{name:'PK Manager',email:'pk-manager@example.test',password:p,role_id:role.id,department_codes:[]})).account
 const login=await fetch(f.server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:account.email,password:p})});assert.equal(login.status,200);const cookie=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const c=await api(200,'POST','/api/contacts',{name:'PRIVATE-CLIENT',phone:'+12345678',notes:'PRIVATE-NOTE',email:'private@example.test'})
 const contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
 async function makeOrder(){const o=(await api(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'PRIVATE-ORDER',due_date:f.today,line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'Тестовая позиция'}]},cookie)).order
  const base='/api/custom-workspace/orders/'+o.order_uid,id=f.db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(o.order_uid).job_id
  const s=await api(200,'GET',base+'/invoice-issue',undefined,cookie),terms={action:'preview',source:s.source_proof,currency:'RUB',prices_minor:[12500],due_date:f.today,tax_mode:'none',tax_rate_minor:0,basis:'Тест'},review=await api(200,'POST',base+'/invoice-issue',terms,cookie)
  await api(201,'POST',base+'/invoice-issue',{...terms,action:'issue',request_id:randomUUID(),review:review.review,confirmed:true},cookie);return {path:base+'/paykeeper',legacy:'/api/jobs/'+id+'/paykeeper',uid:o.order_uid,id}
 }
 const o=await makeOrder(),v=await api(200,'GET',o.path,undefined,cookie);assert.equal(v.state,'ready');assert.equal(v.total_minor,37500)
 const frozen=()=>['invoices','payments','jobs','inventory_documents','production_demands','messages'].map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]),before=frozen(),initialCalls=data().calls.length
 await api(403,'GET',o.legacy,undefined,cookie);await api(403,'GET',o.legacy,undefined,f.worker.cookie);await api(403,'POST',o.path,{action:'create',proof:v.proof,confirmed:true},cookie,{'Sec-Fetch-Site':'cross-site'})
 await api(400,'POST',o.path,{action:'create',proof:v.proof,confirmed:true,total_minor:1},cookie)
 const created=await Promise.all([api(200,'POST',o.path,{action:'create',proof:v.proof,confirmed:true},cookie),api(200,'POST',o.path,{action:'create',proof:v.proof,confirmed:true},cookie)])
 assert.ok(created.some(x=>x.state==='awaiting_payment'),JSON.stringify(created));assert.equal(data().calls.length,initialCalls+3);assert.equal(Object.keys(data().invoices).length,1)
 const remote=Object.values(data().invoices)[0],remoteId=remote.id;assert.equal((await api(200,'GET',o.legacy,undefined,legacyManager)).link,`https://fixture.server.paykeeper.ru/bill/${remoteId}/`)
 assert.equal(data().calls.length,initialCalls+3);
 const inv=f.db.prepare('SELECT invoice_id FROM jobs WHERE id=?').get(o.id).invoice_id;f.db.prepare('UPDATE invoices SET amount_paid=1 WHERE id=?').run(inv);const hold=await api(200,'GET',o.path,undefined,cookie);assert.equal(hold.state,'awaiting_payment');assert.equal(hold.link,undefined);assert.equal(hold.link_withheld,true);f.db.prepare('UPDATE invoices SET amount_paid=0 WHERE id=?').run(inv);
 assert.ok(!JSON.stringify(data()).includes('PRIVATE-CLIENT'));assert.ok(!JSON.stringify(data()).includes('private@example.test'));assert.ok(!JSON.stringify(data()).includes('+12345678'))
 assert.deepEqual(frozen(),before)
 // A process restart removes short throttles; legitimate callback verifies both invoice and payment.
 edit(x=>{x.invoices[remoteId].status='paid';x.invoices[remoteId].paymentid='7788';x.payments['7788']={id:'7788',pay_amount:'375.00',refund_amount:'0.00',clientid:remote.clientid,orderid:remote.orderid,status:'success'}});await f.restart()
 const notice={id:'7788',sum:'375.00',clientid:remote.clientid,orderid:remote.orderid};const sig=createHash('md5').update(notice.id+notice.sum+notice.clientid+notice.orderid+webhookSecret).digest('hex')
 const notify=async(key)=>fetch(f.server.base+'/paykeeper/notify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...notice,key}),signal:AbortSignal.timeout(10000)})
 assert.equal((await notify('0'.repeat(32))).status,403);const callback=await notify(sig);assert.equal(callback.status,200);assert.equal(await callback.text(),'OK '+createHash('md5').update('7788'+webhookSecret).digest('hex'))
 const paid=await api(200,'GET',o.path,undefined,cookie);assert.equal(paid.state,'paid');assert.equal(paid.link,undefined);const callsAfter=data().calls.length;assert.equal((await notify(sig)).status,200);assert.equal(data().calls.length,callsAfter);assert.deepEqual(frozen(),before)
 edit(x=>{x.payments['7788'].refund_amount='35.00';x.payments['7788'].status='partially_refunded'});await f.restart();assert.equal((await api(200,'POST',o.path,{action:'refresh'},cookie)).state,'partial_refund');assert.deepEqual(frozen(),before)
 edit(x=>{x.payments['7788'].pay_amount='999.00'});await f.restart();assert.equal((await api(200,'POST',o.path,{action:'refresh'},cookie)).state,'unknown')
 await api(200,'POST','/api/modules/paykeeper',{revision:2,action:'disable',confirmed:true});assert.equal((await api(200,'GET',o.path,undefined,cookie)).refresh_available,false);assert.equal((await api(200,'GET',o.legacy)).refresh_available,true)
 await f.restart();await api(200,'POST','/api/modules/paykeeper',{revision:3,action:'enable',confirmed:true})
 const o2=await makeOrder(),v2=await api(200,'GET',o2.path,undefined,cookie);edit(x=>{x.createFailure=true});const failed=await api(200,'POST',o2.path,{action:'create',proof:v2.proof,confirmed:true},cookie);assert.equal(failed.state,'unknown');assert.equal(failed.refresh_available,false);const count=data().calls.length;await api(200,'POST',o2.path,{action:'create',proof:v2.proof,confirmed:true},cookie);assert.equal(data().calls.length,count)
 const exportBody=await api(200,'GET','/api/export/all.json');assert.ok(!JSON.stringify(exportBody).includes(remote.orderid));assert.ok(!JSON.stringify(exportBody).includes('test-password'))
 }finally{await f?.close();rmSync(dir,{recursive:true,force:true})}
})
