// Previous runtime -> scoped print -> previous -> new; canonical form and exact
// policy persisted, old runtime denies unknown scope and can still print as owner.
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-print-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old'),server=await createHttpTestServer();let db
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)}
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 const slug=readdirSync(join(oldDemo,'data/tenants'))[0];db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
 const start=dir=>server.start({cwd:dir,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const req=async(status,method,path,body,cookie='')=>{const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}}
 const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim(),pass='Synthetic-Print-Rollback-59'
 await start(oldDemo);const owner=await login(email,password)
 const role=(await req(201,'POST','/api/custom-access/roles',{name:'Invoice writer',grants:[{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'all'},{id:'sales.orders.create',scope:'own'},{id:'finance.invoices.issue',scope:'own'}]},owner)).data.role,employee=(await req(201,'POST','/api/custom-access/accounts',{name:'Employee',email:'print-rollback@example.test',password:pass,role_id:role.id,department_codes:[]},owner)).data.account,actor=await login(employee.email,pass)
 const seller={type:'company',tax_label:'vat',name:'ООО «Демонстрационная фабрика»',address:'Пример адрес продавца',inn:'1111111111',kpp:'111111111',bank:'Пример банка',bik:'111111111',bank_account:'11111111111111111111',bank_corr:'22222222222222222222'}
 const supplier=(await req(200,'POST','/api/document-forms/sellers',{expected_version:0,value:seller},owner)).data
 const buyer=(await req(200,'POST','/api/contacts',{name:'Synthetic buyer',email:'private-buyer@example.test'},owner)).data,item=(await req(201,'POST','/api/inventory/items',{article:'PRINT-ROLLBACK',name:'Synthetic item',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item,variant=(await req(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'SYNTHETIC-PRINT-ROLLBACK',parameters:{size:'M'}},owner)).data.variant
 const legal={type:'Юридическое лицо. Россия',legal_name:'ООО «Деловой покупатель»',legal_address:'Деловой адрес покупателя',inn:'1234567890',kpp:'123456789'}
 db.prepare('INSERT INTO contact_counterparty_details(contact_id,inn,kpp,details,imported_at) VALUES(?,?,?,?,?)').run(buyer.id,legal.inn,legal.kpp,JSON.stringify(legal),new Date().toISOString())
 const contact_uid=db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(buyer.id).contact_uid;db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const order=(await req(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'SECRET_ORDER',line_sizes:[{catalog_variant_id:variant.id,sku:variant.sku,sizes:{M:3},description:'Synthetic description'}]},actor)).data.order
 const jobId=db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(order.order_uid).job_id,issue='/api/custom-workspace/orders/'+order.order_uid+'/invoice-issue',own='/api/custom-workspace/orders/'+order.order_uid+'/invoice-print',policy='/api/custom-access/roles/'+role.id+'/invoice-print-policy'
 const source=(await req(200,'GET',issue,undefined,actor)).data,terms={action:'preview',source:source.source_proof,currency:'RUB',prices_minor:[4200],due_date:source.source.earliest_due_date,tax_mode:'none',tax_rate_minor:0,basis:'Synthetic issue'}
 const preview=(await req(200,'POST',issue,terms,actor)).data;await req(201,'POST',issue,{...terms,action:'issue',request_id:randomUUID(),review:preview.review,confirmed:true},actor)
 const inv=db.prepare('SELECT invoice_id FROM jobs WHERE id=?').get(jobId).invoice_id
 await req(403,'GET',own,undefined,actor)
 const tables=['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','order_code_identities','email_log','messages']
 const take=()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=take(),count=db.prepare('SELECT count(*) n FROM invoice_print_forms').get().n
 await server.stop();await start(candidate)
 const next=(await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[...role.grants,{id:'finance.invoices.print',scope:'own'},{id:'finance.primary_documents.prepare',scope:'own'}]},owner)).data.role
 await req(401,'GET',own,undefined,actor);const active=await login(employee.email,pass);assert.equal((await req(200,'GET',own,undefined,active)).data.state,'policy_required')
 await req(200,'PUT',policy,{revision:0,role_revision:next.revision,seller_id:supplier.id,seller_version:1,template_id:'ru-invoice',template_version:2,confirmed:true},owner)
 const printSource=(await req(200,'GET',own,undefined,active)).data;assert.equal(printSource.source.payment_qr_ready,true)
 const form=(await req(201,'POST',own,{preview:printSource.preview,confirmed:true},active)).data.form_uid,live=own+'/'+form+'/print'
 const html=(await req(200,'GET',live,undefined,active)).data;assert.match(html,/data-invoice-payment-qr/);assert(!html.includes('private-buyer@example.test'))
 const snapshot=db.prepare('SELECT * FROM invoice_print_forms WHERE id=?').get(form)
 const primary='/api/custom-workspace/orders/'+order.order_uid+'/primary-documents',draftSource=(await req(200,'GET',primary,undefined,active)).data
 assert(draftSource.source);assert(!JSON.stringify(draftSource).includes(seller.bank_account))
 const draft=(await req(201,'POST',primary,{request_id:randomUUID(),preview:draftSource.preview,kind:'upd2',classification:'not_applicable',confirmed:true},active)).data.draft
 const draftPreview=primary+'/'+draft.draft_uid+'/preview',ownerDraft='/api/primary-documents/jobs/'+jobId+'/'+draft.draft_uid+'/preview'
 const worksheet=(await req(200,'GET',draftPreview,undefined,active)).data,draftSnapshot=db.prepare('SELECT * FROM primary_document_drafts WHERE draft_uid=?').get(draft.draft_uid)
 assert.match(worksheet,/ЧЕРНОВИК · НЕ ДЛЯ УЧЁТА/);assert(!worksheet.includes(seller.bank_account))

 assert.equal(db.prepare('SELECT count(*) n FROM invoice_print_forms').get().n,count+1);assert.deepEqual(take(),before)
 await server.stop();await start(oldDemo)
 await req([401,403],'GET',draftPreview,undefined,active);await req([401,403],'GET',live,undefined,active);await req([401,403],'GET','/api/invoices/'+inv+'/print-forms/'+form+'/print',undefined,active)
 const oldView=(await req(200,'GET','/api/invoices/'+inv+'/print-forms/'+form+'/print',undefined,owner)).data;assert.match(oldView,/data-invoice-payment-qr/);assert.match(oldView,/11111111111111111111/)
 assert.deepEqual(db.prepare('SELECT * FROM invoice_print_forms WHERE id=?').get(form),snapshot)
 // The previous, already primary-draft-enabled runtime can review the same
 // immutable worksheet with its own legitimate legacy owner authorization.
 assert.equal((await req(200,'GET',ownerDraft,undefined,owner)).data,worksheet)
 assert.deepEqual(db.prepare('SELECT * FROM primary_document_drafts WHERE draft_uid=?').get(draft.draft_uid),draftSnapshot)

 await server.stop();await start(candidate)
 const again=await login(employee.email,pass);const refreshed=(await req(200,'GET',own,undefined,again)).data;assert.equal(refreshed.form_uid,form);assert.equal((await req(200,'GET',live,undefined,again)).data,html)
 assert.equal((await req(200,'GET',draftPreview,undefined,again)).data,worksheet)
 assert.deepEqual(db.prepare('SELECT * FROM primary_document_drafts WHERE draft_uid=?').get(draft.draft_uid),draftSnapshot)

 assert.equal(db.prepare('SELECT count(*) n FROM invoice_print_forms').get().n,count+1);assert.deepEqual(take(),before)
 // Even a seller change performed by the previous executable invalidates the
 // owner-approved version after re-upgrade; no old bank QR may be opened.
 await server.stop();await start(oldDemo);await req(200,'POST','/api/document-forms/sellers',{id:supplier.id,expected_version:1,value:{...seller,bank_account:'44444444444444444444'}},owner)
 await server.stop();await start(candidate);const latest=await login(employee.email,pass)
 assert.equal((await req(200,'GET',own,undefined,latest)).data.state,'policy_required');await req(409,'GET',live,undefined,latest);await req(409,'GET',draftPreview,undefined,latest)
 assert.deepEqual(db.prepare('SELECT * FROM invoice_print_forms WHERE id=?').get(form),snapshot);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual previous runtime→scoped printable form and primary draft→previous→new: prior owner can view canonical unchanged form and draft, new scope fails closed, re-upgrade restores permission, seller version changed under prior blocks both sources.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
