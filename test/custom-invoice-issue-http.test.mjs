import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Менеджер выставляет только обычный счёт по своему точному заказу и доступному покупателю; повтор, подмена и отзыв безопасны',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
 const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
  const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));if(path.includes('invoice-issue')&&r.status!==401)assert.match(r.headers.get('cache-control')||'',/no-store/);return {status:r.status,data:JSON.parse(raw),headers:r.headers}
 }
 const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const password='Synthetic-Scoped-Issue-59',read=scope=>({id:'sales.orders.read',scope}),issue={id:'finance.invoices.issue',scope:'own'},contact=scope=>({id:'sales.contacts.read',scope})
 const makeRole=async(name,grants,owner=f.owner)=>(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role,deps=[],owner=f.owner)=>{const email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:deps},owner)).data;return {...a,cookie:await login(email,password)}}
 const ownRole=await makeRole('Выставление счетов',[read('own'),issue,contact('all'),{id:'sales.orders.create',scope:'own'}])
 const a=await account('issue-own',ownRole),other=await account('issue-other',await makeRole('Все заказы и выставление своих',[read('all'),issue,contact('all')])),viewer=await account('issue-viewer',await makeRole('Чтение',[read('all'),contact('all')])),noRead=await account('issue-no-read',await makeRole('Без чтения',[issue,read('all')]))
 const foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignUser=await account('issue-foreign',await makeRole('Foreign invoices',[read('all'),issue,contact('all')],foreign),[],foreign)
 const c=(await req(200,'POST','/api/contacts',{name:'TEST-BUYER',company:'TEST-COMPANY',phone:'+12345678',notes:'PRIVATE-NOTE',billing_address:'PRIVATE-ADDRESS'})).data
 const contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const create=async()=>{const b={request_id:randomUUID(),contact_uid,title:'PRIVATE-ORDER',due_date:f.today,notes:'PRIVATE-ORDER-NOTES',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'Тестовая позиция А',decoration:'DTF'},{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{L:2},description:'Тестовая позиция Б'}]};const order=(await req(201,'POST','/api/custom-workspace/orders',b,a.cookie)).data.order;return {uid:order.order_uid,id:f.db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(order.order_uid).job_id,path:'/api/custom-workspace/orders/'+order.order_uid+'/invoice-issue'}}
 const o=await create(),o2=await create(),o3=await create(),o4=await create(),blockedOrder=await create()
 f.db.prepare("UPDATE jobs SET sizes='{}' WHERE id=?").run(blockedOrder.id)
 assert.equal((await req(200,'GET',blockedOrder.path,undefined,a.cookie)).data.source,null)
 const first=(await req(200,'GET',o.path,undefined,a.cookie)).data
 assert.equal(first.source?.currency,'RUB',JSON.stringify(first));assert.deepEqual(first.source.rows,[{position:1,sku:'PRIVATE-STATS-SKU',sizes:{M:3},quantity:3,description:'Тестовая позиция А'},{position:2,sku:'PRIVATE-STATS-SKU',sizes:{L:2},quantity:2,description:'Тестовая позиция Б'}]);assert.equal(first.source.buyer.name,'TEST-BUYER');assert.equal(first.issued,null)
 for(const privateText of ['PRIVATE-NOTE','PRIVATE-ORDER','PRIVATE-ADDRESS','source_hash','contact_id','actor_id','12345678','DTF'])assert(!JSON.stringify(first).includes(privateText))
 await req(404,'GET',o.path,undefined,other.cookie);await req(403,'GET',o.path,undefined,viewer.cookie);await req(403,'GET',o.path,undefined,noRead.cookie);await req(404,'GET',o.path,undefined,foreignUser.cookie)
 const me=(await req(200,'GET','/api/auth/me',undefined,noRead.cookie)).data;assert(!me.capabilities.some(g=>g.id===issue.id))
 const terms=(r,prices=[12500,30050])=>({action:'preview',source:r.source_proof,currency:r.source.currency,prices_minor:prices,due_date:f.today,tax_mode:'exclusive',tax_rate_minor:2200,basis:'Согласованные цены'})
 const b=terms(first)
 for(const bad of [{...b,prices_minor:[1]},{...b,prices_minor:[-1,2]},{...b,prices_minor:[1.5,2]},{...b,prices_minor:[0,0]},{...b,prices_minor:[10000000001,1]},{...b,tax_mode:'none'},{...b,tax_rate_minor:0},{...b,contact_id:c.id},{...b,invoice_number:'INV-999'},{...b,due_date:'2027-02-31'},{...b,approved:true}])await req(400,'POST',o.path,bad,a.cookie)
 await req(409,'POST',o.path,{...b,currency:'USD'},a.cookie)
 await req(403,'POST',o.path,b,a.cookie,{'Sec-Fetch-Site':'cross-site'});await req(403,'POST','/api/invoices',b,a.cookie);await req(404,'POST',o.path,b,other.cookie)
 const tables=['estimates','payments','inventory_documents','inventory_positions','inventory_movements','production_jobs','production_tasks','production_demands','production_execution_plans','spec_revisions','order_code_identities','sales_order_responsibility','custom_sales_order_creations','structured_job_create_receipts','email_log','messages','webhook_deliveries','purchase_orders','contacts']
 const take=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
 const invoiceCount=f.db.prepare('SELECT COUNT(*) n FROM invoices').get().n,before=take(),preview=(await req(200,'POST',o.path,b,a.cookie)).data
 assert.equal(preview.issued,false);assert.deepEqual(preview.summary,{currency:'RUB',precision:2,subtotal_minor:97600,tax_minor:21472,total_minor:119072,due_date:f.today,tax_mode:'exclusive',tax_rate_minor:2200,basis:'Согласованные цены'})
 assert.deepEqual(take(),before);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM invoices').get().n,invoiceCount)
 const issueBody={...b,action:'issue',request_id:randomUUID(),review:preview.review,confirmed:true}
 await req(400,'POST',o.path,{...issueBody,confirmed:false},a.cookie);await req(409,'POST',o.path,{...issueBody,prices_minor:[12000,30050]},a.cookie)
 const results=await Promise.all([req([200,201],'POST',o.path,issueBody,a.cookie),req([200,201],'POST',o.path,issueBody,a.cookie)])
 assert.deepEqual(results.map(r=>r.status).sort(),[200,201]);const saved=results.find(r=>r.status===201).data.issued
 assert.equal(saved.issued_total_minor,119072);assert.equal(saved.currency,'RUB');assert.equal(results.find(r=>r.status===200).data.replayed,true)
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM invoices').get().n,invoiceCount+1)
 const inv=f.db.prepare('SELECT * FROM invoices WHERE invoice_number=?').get(saved.invoice_number);assert.equal(inv.amount_due,1190.72);assert.equal(inv.amount_paid,0);assert.equal(inv.status,'unpaid');assert.equal(inv.contact_id,c.id)
 assert.equal(f.db.prepare('SELECT invoice_id FROM jobs WHERE id=?').get(o.id).invoice_id,inv.id)
 assert.deepEqual(take(),before)
 const canonical=(await req(200,'GET','/api/invoices/'+inv.id)).data;assert.equal(canonical.invoice_number,saved.invoice_number)
 const refreshed=(await req(200,'GET',o.path,undefined,a.cookie)).data;assert.equal(refreshed.source,null);assert.deepEqual(refreshed.issued,saved)
 await req(409,'POST',o.path,{...issueBody,request_id:randomUUID()},a.cookie);await req(409,'POST',o.path,{...issueBody,basis:'Changed'},a.cookie)
 await req(403,'GET','/api/invoices/'+inv.id,undefined,a.cookie);await req(403,'GET','/api/invoices/'+inv.id+'/pdf',undefined,a.cookie);await req(403,'POST','/api/invoices/'+inv.id+'/payments',{amount:100},a.cookie);await req(403,'POST','/api/invoices/'+inv.id+'/send',{},a.cookie)
 assert.throws(()=>f.db.prepare('DELETE FROM custom_invoice_issue_receipts').run(),/immutable/)
 // Rollback even after the canonical writer ran; an injected receipt failure leaves no invoice or order link.
 const o5=await create(),o5source=(await req(200,'GET',o5.path,undefined,a.cookie)).data,o5body={...terms(o5source),tax_mode:'included'},o5preview=(await req(200,'POST',o5.path,o5body,a.cookie)).data
 assert.equal(o5preview.summary.total_minor,97600);assert.equal(o5preview.summary.tax_minor,17600)
 const o5issue={...o5body,action:'issue',request_id:randomUUID(),review:o5preview.review,confirmed:true},invoiceBefore=f.db.prepare('SELECT * FROM invoices ORDER BY id').all(),jobBefore=f.db.prepare('SELECT * FROM jobs WHERE id=?').get(o5.id)
 f.db.exec("CREATE TRIGGER invoice_issue_synthetic_failure BEFORE INSERT ON custom_invoice_issue_receipts BEGIN SELECT RAISE(ABORT,'Synthetic receipt failure'); END;")
 await req(500,'POST',o5.path,o5issue,a.cookie);f.db.exec('DROP TRIGGER invoice_issue_synthetic_failure')
 assert.deepEqual(f.db.prepare('SELECT * FROM invoices ORDER BY id').all(),invoiceBefore);assert.deepEqual(f.db.prepare('SELECT * FROM jobs WHERE id=?').get(o5.id),jobBefore)
 await req(201,'POST',o5.path,o5issue,a.cookie)
 // Concurrent ordinary owner and narrowly scoped issue must serialize to one invoice.
 const o6=await create(),o6source=(await req(200,'GET',o6.path,undefined,a.cookie)).data,o6body=terms(o6source),o6preview=(await req(200,'POST',o6.path,o6body,a.cookie)).data
 const ownerBase=(await req(200,'GET','/api/invoices/new/order/'+o6.id)).data
 const race=await Promise.all([req([201,409],'POST',o6.path,{...o6body,action:'issue',request_id:randomUUID(),review:o6preview.review,confirmed:true},a.cookie),req([201,409],'POST','/api/invoices',{request_id:randomUUID(),job_id:o6.id,contact_id:c.id,base:ownerBase.base,prices:[125,300.5],due_date:f.today,tax_mode:'exclusive',tax_rate:22,basis:'Race owner',currency:'RUB',verified:true})])
 assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);assert.equal(f.db.prepare("SELECT count(*) n FROM invoices WHERE json_extract(direct_commercial,'$.job_id')=?").get(o6.id).n,1)
 const o2source=(await req(200,'GET',o2.path,undefined,a.cookie)).data,o2body=terms(o2source),o2preview=(await req(200,'POST',o2.path,o2body,a.cookie)).data
 const o2issue={...o2body,action:'issue',request_id:randomUUID(),review:o2preview.review,confirmed:true}
 f.db.prepare('UPDATE contacts SET name=? WHERE id=?').run('changed',c.id);f.db.prepare('UPDATE contacts SET name=? WHERE id=?').run('TEST-BUYER',c.id)
 await req(409,'POST',o2.path,o2issue,a.cookie)
 const o3source=(await req(200,'GET',o3.path,undefined,a.cookie)).data,o3body=terms(o3source),o3preview=(await req(200,'POST',o3.path,o3body,a.cookie)).data
 f.db.prepare("UPDATE settings SET value='USD' WHERE key='currency'").run();f.db.prepare("UPDATE settings SET value='RUB' WHERE key='currency'").run()
 await req(409,'POST',o3.path,{...o3body,action:'issue',request_id:randomUUID(),review:o3preview.review,confirmed:true},a.cookie)
 const o4source=(await req(200,'GET',o4.path,undefined,a.cookie)).data,o4body=terms(o4source),o4preview=(await req(200,'POST',o4.path,o4body,a.cookie)).data
 await req(200,'PATCH','/api/custom-access/orders/'+o4.uid+'/responsibility',{revision:1,member_id:other.id,department_code:null})
 await req(404,'POST',o4.path,{...o4body,action:'issue',request_id:randomUUID(),review:o4preview.review,confirmed:true},a.cookie)
 assert.equal((await req(200,'GET',o4.path,undefined,other.cookie)).data.source?.buyer.name,'TEST-BUYER')
 await req(200,'PATCH','/api/custom-access/orders/'+o.uid+'/responsibility',{revision:1,member_id:other.id,department_code:null})
 await req(404,'POST',o.path,issueBody,a.cookie);assert.equal((await req(200,'GET',o.path,undefined,other.cookie)).data.issued,null)
 const narrowed=(await req(200,'PATCH','/api/custom-access/roles/'+ownRole.id,{revision:ownRole.revision,name:ownRole.name,grants:ownRole.grants.filter(g=>g.id!==issue.id)})).data.role
 await req(401,'GET',o2.path,undefined,a.cookie);await req(403,'GET',o2.path,undefined,await login(a.email,password))
 await req(200,'PATCH','/api/custom-access/roles/'+ownRole.id,{revision:narrowed.revision,name:ownRole.name,grants:ownRole.grants});const renewed=await login(a.email,password)
 await req(409,'POST',o2.path,o2issue,renewed)
 // Own contact scope is independently checked even for orders created while buyer-read-all was granted.
 const roleNow=(await req(200,'GET','/api/custom-access')).data.roles.find(r=>r.id===ownRole.id)
 await req(200,'PATCH','/api/custom-access/roles/'+ownRole.id,{revision:roleNow.revision,name:roleNow.name,grants:ownRole.grants.map(g=>g.id==='sales.contacts.read'?contact('own'):g)})
 await req(404,'GET',o2.path,undefined,await login(a.email,password))
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM invoices').get().n,invoiceCount+3)
 }finally{await f.close()}
})
