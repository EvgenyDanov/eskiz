import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {makePaykeeperConfigFixture} from './helpers/paykeeper-config-fixture.mjs'
const credentials={origin:'https://fixture.server.paykeeper.ru',user:'test-user',password:'test-password',secret:'ui-config-webhook-secret-123456',fiscal_confirmed:true}
const foreignSecret='foreign-ui-config-secret-654321'
test('owner configures PayKeeper in real UI API; exact signed payment, tenant callback, no credential readback, rollback',{timeout:150000},async()=>{
 const previous=process.env.PSC_PAYKEEPER_CONFIG_PREVIOUS_RUNTIME||null,f=await makePaykeeperConfigFixture(previous)
 try{
 if(previous)await f.restart()
 const path='/api/modules/paykeeper/config'
 const api=async(status,method,url,body,cookie=f.owner,headers={})=>{const r=await fetch(f.server.base+url,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)}),raw=await r.text();assert.equal(r.status,status,method+' '+url+' '+r.status);if(url.startsWith('/api/modules')&&headers['Sec-Fetch-Site']!=='cross-site')assert.ok(r.headers.get('cache-control')?.includes('no-store'));if(url.startsWith('/api/modules'))for(const v of [credentials.password,credentials.user,credentials.secret,foreignSecret])assert.ok(!raw.includes(v),'sensitive field returned');return JSON.parse(raw)}
 const login=async(email,password)=>{const r=await fetch(f.server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
 const manager=await login('stats-manager@example.test',f.secrets[1]),foreign=await login('stats-other-owner@example.test',f.secrets[1])
 const body=(revision=0,v=credentials)=>({action:'save',revision,confirmed:true,current_password:f.secrets[1],credentials:v})
 const initial=await api(200,'GET',path);assert.equal(initial.revision,0);assert.equal(initial.secure,true);assert.equal(initial.configured,false)
 await api(403,'GET',path,undefined,manager);await api(403,'POST',path,body(),manager)
 await api(403,'POST',path,body(),f.owner,{'Sec-Fetch-Site':'cross-site'})
 await api(403,'POST',path,body(),f.owner,{'X-Forwarded-Proto':'https'})
 await api(400,'POST',path,body(0,{...credentials,fiscal_confirmed:false}))
 const wrong=await api(403,'POST',path,{...body(),current_password:'incorrect-password'});assert.equal(wrong.code,'paykeeper_owner_password_wrong')
 assert.equal(f.mock().calls.length,0)
 const log=[],marker='UNIQUE-MALFORMED-PASSWORD-SENTINEL'
 for(const stream of [f.server.child.stdout,f.server.child.stderr])stream.on('data',bytes=>log.push(String(bytes)))
 const malformed=await fetch(f.server.base+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:f.owner},body:'{"password":"'+marker+'"}'+marker})
 assert.equal(malformed.status,400);assert.equal((await malformed.text()).includes(marker),false);await new Promise(r=>setTimeout(r,25));assert.equal(log.join('').includes(marker),false)
 const saved=await api(200,'POST',path,body());assert.equal(saved.configured,true);assert.equal(saved.revision,1);assert.equal(saved.webhook_configured,true)
 assert.equal(f.mock().calls.length,0);await api(409,'POST',path,body())
 assert.equal((await api(200,'GET',path,undefined,foreign)).configured,false)
 await api(200,'POST',path,body(0,{...credentials,secret:foreignSecret}),foreign)
 const cat='/api/modules/catalog',action=(action,b={})=>({action,confirmed:true,...b}),mod=(revision,action)=>({revision,action,confirmed:true})
 let r=await api(200,'POST',cat,action('refresh'));await new Promise(r=>setTimeout(r,350));await api(200,'POST',cat,action('install',{id:'paykeeper',version:'1.0.0',revision:0,sequence:r.sequence}))
 assert.equal((await api(200,'GET','/api/modules')).modules[0].enabled,false)
 await api(200,'POST','/api/modules/paykeeper',mod(0,'install'))
 await api(200,'POST','/api/modules/paykeeper',mod(1,'test'))
 assert.equal(f.mock().calls.length,1);assert.equal((await api(200,'GET','/api/modules')).modules[0].enabled,false)
 await api(200,'POST','/api/modules/paykeeper',mod(1,'enable'));assert.equal(f.mock().calls.length,2)
 if(previous){await f.restart(true);const old=(await api(200,'GET','/api/modules')).modules[0];assert.equal(old.enabled,false);assert.equal(old.configured,false);await f.restart();assert.equal((await api(200,'GET','/api/modules')).modules[0].enabled,true)}
 const grants=[{id:'finance.paykeeper.links',scope:'own'},{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'all'},{id:'finance.invoices.issue',scope:'own'},{id:'sales.orders.create',scope:'own'}]
 const role=(await api(201,'POST','/api/custom-access/roles',{name:'UI config manager',grants})).role,account=(await api(201,'POST','/api/custom-access/accounts',{name:'UI config manager',email:'pk-ui-config@example.test',password:'Synthetic-Manager-Password-12345',role_id:role.id,department_codes:[]})).account
 const cookie=await login(account.email,'Synthetic-Manager-Password-12345')
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const c=await api(200,'POST','/api/contacts',{name:'SYNTHETIC-BUYER'}),contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
 const o=(await api(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'Mock order',due_date:f.today,line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'Тестовая позиция'}]},cookie)).order
 const base='/api/custom-workspace/orders/'+o.order_uid,s=await api(200,'GET',base+'/invoice-issue',undefined,cookie),terms={action:'preview',source:s.source_proof,currency:'RUB',prices_minor:[12500],due_date:f.today,tax_mode:'none',tax_rate_minor:0,basis:'Тест'},review=await api(200,'POST',base+'/invoice-issue',terms,cookie)
 await api(201,'POST',base+'/invoice-issue',{...terms,action:'issue',request_id:randomUUID(),review:review.review,confirmed:true},cookie)
 const ready=await api(200,'GET',base+'/paykeeper',undefined,cookie)
 assert.equal(ready.state,'ready');assert.equal((await api(200,'POST',base+'/paykeeper',{action:'create',proof:ready.proof,confirmed:true},cookie)).state,'awaiting_payment')
 const mock=f.mock(),remote=Object.values(mock.invoices)[0]
 mock.invoices[remote.id].status='paid';mock.invoices[remote.id].paymentid='7788';mock.payments['7788']={id:'7788',pay_amount:'375.00',refund_amount:'0.00',clientid:remote.clientid,orderid:remote.orderid,status:'success'};f.writeMock(mock);await f.restart()
 const n={id:'7788',sum:'375.00',clientid:remote.clientid,orderid:remote.orderid}
 const notify=async secret=>fetch(f.server.base+'/paykeeper/notify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...n,key:createHash('md5').update(n.id+n.sum+n.clientid+n.orderid+secret).digest('hex')})})
 assert.equal((await notify(foreignSecret)).status,403);assert.equal((await notify(credentials.secret)).status,200)
 assert.equal((await api(200,'GET',base+'/paykeeper',undefined,cookie)).state,'paid')
 const exportBody=await api(200,'GET','/api/export/all.json');for(const secret of [credentials.user,credentials.password,credentials.secret,foreignSecret])assert.equal(JSON.stringify(exportBody).includes(secret),false)
 assert.equal((await api(409,'POST',path,body(1))).code,'paykeeper_disable_first')
 await api(200,'POST','/api/modules/paykeeper',mod(2,'disable'))
 assert.equal((await api(409,'POST',path,body(1,{...credentials,user:'other-user'}))).code,'paykeeper_merchant_history')
 assert.equal((await api(200,'POST',path,body(1))).revision,2)
 assert.equal((await api(200,'POST',path,{action:'clear',revision:2,confirmed:true,current_password:f.secrets[1]})).configured,false)
 assert.equal((await api(200,'GET',base+'/paykeeper',undefined,cookie)).state,'unknown')
 }finally{await f.close()}
})
