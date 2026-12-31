import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

const seller={type:'company',tax_label:'vat',name:'ООО «Демонстрационная фабрика»',address:'Пример адрес продавца',inn:'1111111111',kpp:'111111111',bank:'Пример банка',bik:'111111111',bank_account:'11111111111111111111',bank_corr:'22222222222222222222'}
test('Печать назначенного счёта только по текущему разрешённому профилю продавца и шаблону; без общих реквизитов и денежных операций',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
 const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
  const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));if(path.includes('invoice-print')&&r.status!==401)assert.match(r.headers.get('cache-control')||'',/no-store/);let data;try{data=JSON.parse(raw)}catch{data=raw}return {status:r.status,data,headers:r.headers}
 }
 const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const password='Synthetic-Scoped-Print-59',read=scope=>({id:'sales.orders.read',scope}),issue={id:'finance.invoices.issue',scope:'own'},print={id:'finance.invoices.print',scope:'own'},contact=scope=>({id:'sales.contacts.read',scope})
 const makeRole=async(name,grants,owner=f.owner)=>(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role,deps=[],owner=f.owner)=>{const email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:deps},owner)).data;return {...a,cookie:await login(email,password)}}
 const ownRole=await makeRole('Печать счетов',[read('own'),print,issue,contact('all'),{id:'sales.orders.create',scope:'own'}]),a=await account('print-own',ownRole)
 const otherRole=await makeRole('Другие свои счета',[read('all'),print,contact('all')]),other=await account('print-other',otherRole),noGrant=await account('print-no-grant',await makeRole('Чтение без печати',[read('all'),contact('all')]))
 const foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignUser=await account('print-foreign',await makeRole('Foreign invoices',[read('all'),print,contact('all')],foreign),[],foreign)
 const c=(await req(200,'POST','/api/contacts',{name:'TEST-BUYER',email:'private-buyer@example.test',phone:'+12345678',notes:'PRIVATE-NOTE',billing_address:'PRIVATE-ADDRESS'})).data
 const contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const create=async()=>{const b={request_id:randomUUID(),contact_uid,title:'PRIVATE-ORDER',due_date:f.today,notes:'PRIVATE-ORDER-NOTES',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'Тестовая позиция А'}]};const order=(await req(201,'POST','/api/custom-workspace/orders',b,a.cookie)).data.order;return {uid:order.order_uid,id:f.db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(order.order_uid).job_id,path:'/api/custom-workspace/orders/'+order.order_uid+'/invoice-print',issue:'/api/custom-workspace/orders/'+order.order_uid+'/invoice-issue'}}
 const o=await create(),o2=await create(),o3=await create(),o4=await create()
 const issueOrder=async order=>{const r=(await req(200,'GET',order.issue,undefined,a.cookie)).data,b={action:'preview',source:r.source_proof,currency:'RUB',prices_minor:[4200],due_date:f.today,tax_mode:'none',tax_rate_minor:0,basis:'Пример счета'},p=(await req(200,'POST',order.issue,b,a.cookie)).data;await req(201,'POST',order.issue,{...b,action:'issue',request_id:randomUUID(),review:p.review,confirmed:true},a.cookie);return f.db.prepare('SELECT invoice_id FROM jobs WHERE id=?').get(order.id).invoice_id}
 const inv=await issueOrder(o),inv2=await issueOrder(o2),inv3=await issueOrder(o3)
 const supplier=(await req(200,'POST','/api/document-forms/sellers',{expected_version:0,value:seller})).data,unauthorized=(await req(200,'POST','/api/document-forms/sellers',{expected_version:0,value:{...seller,name:'PRIVATE-OTHER-SELLER',bank_account:'33333333333333333333'}})).data
 const policyPath='/api/custom-access/roles/'+ownRole.id+'/invoice-print-policy'
 const init=(await req(200,'GET',policyPath)).data;assert.equal(init.policy,null);assert(init.choices.sellers.some(s=>s.id===supplier.id))
 assert(!JSON.stringify(init).includes(seller.bank_account));assert(!JSON.stringify(init).includes('33333333333333333333'))
 assert.equal((await req(200,'GET',o.path,undefined,a.cookie)).data.state,'policy_required')
 await req(403,'GET',policyPath,undefined,a.cookie);await req(404,'GET',policyPath,undefined,foreign)
 await req(403,'GET','/api/document-forms',undefined,a.cookie);await req(403,'GET','/api/invoices/'+inv+'/print-forms',undefined,a.cookie)
 const policyBody={revision:0,role_revision:ownRole.revision,seller_id:supplier.id,seller_version:1,template_id:'ru-invoice',template_version:2,confirmed:true}
 await req(400,'PUT',policyPath,{...policyBody,confirmed:false});await req(409,'PUT',policyPath,{...policyBody,role_revision:ownRole.revision+1})
 const approved=(await req(200,'PUT',policyPath,policyBody)).data;assert.equal(approved.policy.active,true);assert.equal(approved.policy.revision,1)
 await req(409,'PUT',policyPath,policyBody)
 const first=(await req(200,'GET',o.path,undefined,a.cookie)).data;assert.equal(first.state,'ready',JSON.stringify(first));assert.equal(first.source.seller_name,seller.name);assert.equal(first.source.buyer_name,'TEST-BUYER');assert.equal(first.source.total_minor,12600);assert.equal(first.source.payment_qr_ready,true);assert.equal(first.form_uid,null)
 for(const privateText of ['PRIVATE-NOTE','PRIVATE-ORDER','PRIVATE-ADDRESS','PRIVATE-OTHER-SELLER','33333333333333333333','private-buyer@example.test','12345678',seller.bank_account,'seller_id','template_id','contact_id','actor_id'])assert(!JSON.stringify(first).includes(privateText),privateText)
 assert.equal((await req(200,'GET',o4.path,undefined,a.cookie)).data.state,'invoice_unavailable')
 await req(404,'GET',o.path,undefined,other.cookie);await req(403,'GET',o.path,undefined,noGrant.cookie);await req(404,'GET',o.path,undefined,foreignUser.cookie)
 const b={preview:first.preview,confirmed:true}
 for(const bad of [{...b,confirmed:false},{...b,seller_id:unauthorized.id},{...b,invoice_id:inv2}])await req(400,'POST',o.path,bad,a.cookie)
 await req(403,'POST',o.path,b,a.cookie,{'Sec-Fetch-Site':'cross-site'})
 const tables=['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','production_jobs','production_tasks','production_demands','production_execution_plans','spec_revisions','order_code_identities','sales_order_responsibility','custom_sales_order_creations','structured_job_create_receipts','email_log','messages','webhook_deliveries','purchase_orders','contacts']
 const take=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=take()
 const results=await Promise.all([req([200,201],'POST',o.path,b,a.cookie),req([200,201],'POST',o.path,b,a.cookie)])
 assert.deepEqual(results.map(r=>r.status).sort(),[200,201]);const form=results[0].data.form_uid;assert.equal(results[1].data.form_uid,form);assert.deepEqual(take(),before)
 const canonical=f.db.prepare('SELECT * FROM invoice_print_forms WHERE id=?').get(form),snap=JSON.parse(canonical.snapshot)
 assert.equal(canonical.invoice_id,inv);assert.equal(canonical.actor_id,a.id);assert.equal(snap.seller.id,supplier.id);assert.equal(snap.payment_qr.status,'ready');assert.match(snap.payment_qr.payload,/Sum=12600/);assert.equal(snap.buyer.email,'private-buyer@example.test')
 assert.equal((await req(200,'GET',o.path,undefined,a.cookie)).data.form_uid,form)
 const live=o.path+'/'+form+'/print',rendered=await req(200,'GET',live,undefined,a.cookie)
 assert.match(rendered.data,/data-invoice-payment-qr/);assert.match(rendered.data,new RegExp(seller.bank_account));assert.match(rendered.data,/Тестовая позиция А/);assert(!rendered.data.includes('private-buyer@example.test'));assert(!rendered.data.includes('+12345678'));assert(!rendered.data.includes('PRIVATE-OTHER-SELLER'))
 assert.match(rendered.headers.get('content-security-policy'),/default-src 'none'/)
 await req(404,'GET',o2.path+'/'+form+'/print',undefined,a.cookie);await req(404,'GET',live,undefined,other.cookie);await req(403,'GET',live,undefined,noGrant.cookie)
 await req(403,'GET','/api/invoices/'+inv+'/print-forms/'+form+'/print',undefined,a.cookie)
 // Prior ordinary owner form can be opened by scoped manager ONLY when it is
 // the exact selected current canonical form (same seller/template version).
 const existing=(await req(200,'POST','/api/invoices/'+inv2+'/print-forms',{seller_id:supplier.id,seller_version:1,template_id:'ru-invoice',template_version:2})).data
 assert.equal((await req(200,'GET',o2.path,undefined,a.cookie)).data.form_uid,existing.id)
 // Independent print-only role may print an existing exact invoice after an explicit reassignment and policy approval; original issuer no longer has access.
 const otherPolicy='/api/custom-access/roles/'+otherRole.id+'/invoice-print-policy'
 await req(200,'PUT',otherPolicy,{...policyBody,role_revision:otherRole.revision})
 await req(200,'PATCH','/api/custom-access/orders/'+o2.uid+'/responsibility',{revision:1,member_id:other.id,department_code:null})
 await req(404,'GET',o2.path,undefined,a.cookie)
 assert.equal((await req(200,'GET',o2.path,undefined,other.cookie)).data.form_uid,existing.id)
 await req(200,'GET',o2.path+'/'+existing.id+'/print',undefined,other.cookie)
 await req(403,'POST',o2.issue,{},other.cookie)
 const changedOther=(await req(200,'PATCH','/api/custom-access/roles/'+otherRole.id,{revision:otherRole.revision,name:otherRole.name,grants:otherRole.grants.map(g=>g.id==='sales.contacts.read'?contact('own'):g)})).data.role
 await req(404,'GET',o2.path,undefined,await login(other.email,password))
 // Changes in saved buyer fields or invoice balance/terms suppress new scoped printing.
 f.db.prepare("UPDATE contacts SET name='Changed buyer' WHERE id=?").run(c.id)
 assert.equal((await req(200,'GET',o.path,undefined,a.cookie)).data.state,'invoice_unavailable');await req(409,'GET',live,undefined,a.cookie)
 f.db.prepare("UPDATE contacts SET name='TEST-BUYER' WHERE id=?").run(c.id)
 const o3first=(await req(200,'GET',o3.path,undefined,a.cookie)).data;assert.equal(o3first.state,'ready')
 f.db.prepare("UPDATE invoices SET due_date='2027-06-30' WHERE id=?").run(inv3);await req(409,'POST',o3.path,{preview:o3first.preview,confirmed:true},a.cookie)
 f.db.prepare("UPDATE invoices SET amount_paid=1,status='partial' WHERE id=?").run(inv);await req(409,'GET',live,undefined,a.cookie)
 f.db.prepare("UPDATE invoices SET amount_paid=0,status='unpaid' WHERE id=?").run(inv)
 // Owner revocation and latest seller version supersession close live links.
 await req(200,'PUT',policyPath,{...policyBody,revision:1,seller_id:null,seller_version:null,template_id:null,template_version:null})
 assert.equal((await req(200,'GET',o.path,undefined,a.cookie)).data.state,'policy_required');await req(409,'GET',live,undefined,a.cookie)
 // Even a newly created role member explicitly assigned the old order after
 // revocation cannot open the previously saved live document or legacy URL.
 const newcomer=await account('print-new-after-revoke',ownRole)
 await req(200,'PATCH','/api/custom-access/orders/'+o.uid+'/responsibility',{revision:1,member_id:newcomer.id,department_code:null})
 assert.equal((await req(200,'GET',o.path,undefined,newcomer.cookie)).data.state,'policy_required')
 await req(409,'GET',live,undefined,newcomer.cookie);await req(403,'GET','/api/invoices/'+inv+'/print-forms/'+form+'/print',undefined,newcomer.cookie)
 const anonymous=await req([401,403,302],'GET',live,undefined,'');assert(!String(anonymous.data).includes(seller.bank_account))
 await req(200,'PATCH','/api/custom-access/orders/'+o.uid+'/responsibility',{revision:2,member_id:a.id,department_code:null})
 await req(200,'PUT',policyPath,{...policyBody,revision:2})
 await req(200,'POST','/api/document-forms/sellers',{id:supplier.id,expected_version:1,value:{...seller,bank_account:'44444444444444444444'}})
 assert.equal((await req(200,'GET',o.path,undefined,a.cookie)).data.state,'policy_required');await req(409,'GET',live,undefined,a.cookie)
 await req(409,'PUT',policyPath,{...policyBody,revision:3})
 await req(200,'PUT',policyPath,{...policyBody,revision:3,seller_version:2})
 assert.equal((await req(200,'GET',o.path,undefined,a.cookie)).data.state,'invoice_unavailable') // old invoice seller cannot silently change
 assert.equal((await req(200,'GET',o3.path,undefined,a.cookie)).data.state,'ready') // no old form, authorized new version
 assert.throws(()=>f.db.prepare('DELETE FROM custom_invoice_print_policy_events').run(),/immutable/)
 await req(200,'PATCH','/api/custom-access/roles/'+ownRole.id,{revision:ownRole.revision,name:'Новое имя роли',grants:ownRole.grants})
 await req(401,'GET',o3.path,undefined,a.cookie);const renewed=await login(a.email,password);assert.equal((await req(200,'GET',o3.path,undefined,renewed)).data.state,'policy_required')
 assert.equal((await req(200,'GET',policyPath)).data.policy.active,false)
 // Old ordinary finance user can still view their own historical print forms.
 await req(200,'GET','/api/invoices/'+inv+'/print-forms/'+form+'/print')
 assert.equal(f.db.prepare('SELECT count(*) n FROM invoice_print_forms WHERE invoice_id=?').get(inv).n,1)
 }finally{await f.close()}
})
