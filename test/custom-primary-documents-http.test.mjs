import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Draft primary documents use the exact direct invoice and legal parties, never transfer or issue',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
 const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
  const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200))
  if(path.includes('primary-documents')&&r.status!==401)assert.match(r.headers.get('cache-control')||'',/no-store/)
  return {status:r.status,data:r.headers.get('content-type')?.includes('json')?JSON.parse(raw):raw,headers:r.headers}
 }
 const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const password='Synthetic-Primary-Draft-59',orderRead={id:'sales.orders.read',scope:'all'},contactRead={id:'sales.contacts.read',scope:'all'},grant={id:'finance.primary_documents.prepare',scope:'own'}
 const account=async(name,grants,owner=f.owner)=>{const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data;return {...a,role,cookie:await login(email,password)}}
 const a=await account('primary-author',[orderRead,contactRead,grant,{id:'sales.orders.create',scope:'own'},{id:'finance.invoices.issue',scope:'own'},{id:'finance.invoices.print',scope:'own'}]),other=await account('primary-other',[orderRead,contactRead,grant,{id:'finance.invoices.print',scope:'own'}]),noContact=await account('primary-no-contact',[orderRead,grant]),noGrant=await account('primary-no-grant',[orderRead,contactRead]),ownContact=await account('primary-own-contact',[orderRead,{id:'sales.contacts.read',scope:'own'},grant])
 const foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignUser=await account('primary-foreign',[orderRead,contactRead,grant,{id:'finance.invoices.print',scope:'own'}],foreign)
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
 const c=(await req(200,'POST','/api/contacts',{name:'SECRET_BUYER',email:'private@example.test',phone:'+12345678',notes:'SECRET_NOTE'})).data
 const legal={type:'Юридическое лицо. Россия',legal_name:'ООО «Проверяемый покупатель»',legal_address:'Адрес <svg onload=alert(1)>',inn:'1234567890',kpp:'123456789',phone:'SECRET_PHONE',bank_account:'SECRET_BUYER_BANK',comment:'SECRET_COMMENT'}
 f.db.prepare('INSERT INTO contact_counterparty_details(contact_id,inn,kpp,details,imported_at) VALUES(?,?,?,?,?)').run(c.id,legal.inn,legal.kpp,JSON.stringify(legal),new Date().toISOString())
 const contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
 const obj={type:'entrepreneur',tax_label:'vat',name:'ИП Продавец',address:'Деловой адрес',inn:'123456789012',bank:'SECRET_BANK',bik:'123456789',bank_account:'12345678901234567890',bank_corr:'09876543210987654321',director:'SECRET_DIRECTOR',phone:'SECRET_SUPPLIER_PHONE'}
 const seller=await f.expect(200,'/document-forms/sellers',{expected_version:0,value:obj},f.manager.cookie)
 const policyPath='/api/custom-access/roles/'+a.role.id+'/invoice-print-policy'
 const policyBody={revision:0,role_revision:a.role.revision,seller_id:seller.id,seller_version:1,template_id:'ru-invoice',template_version:2,confirmed:true}
 assert.equal((await req(200,'PUT',policyPath,policyBody)).data.policy.active,true)
 const create=async(save=true,assign=a,mode='included')=>{
  // Actual normal order & invoice endpoints; all data is synthetic.
  const j=(await req(200,'POST','/api/jobs',{contact_id:c.id,title:'Secret Order'})).data
  // Use the canonical order lines endpoint; this fixture prepares its saved structured lines directly.
  f.db.prepare('UPDATE jobs SET line_sizes=?,sizes=? WHERE id=?').run(JSON.stringify([{description:'Тираж <script>alert(1)</script>',sizes:{M:3}}]),JSON.stringify({M:3}),j.id)
  const order_uid=f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(j.id).order_uid
  await req(200,'PATCH','/api/custom-access/orders/'+order_uid+'/responsibility',{revision:0,member_id:assign.id,department_code:null})
  const review=(await req(200,'GET','/api/invoices/new/order/'+j.id)).data
  const i=(await req(201,'POST','/api/invoices',{request_id:randomUUID(),job_id:j.id,contact_id:c.id,base:review.base,prices:[122],basis:'Проверяемый тираж',due_date:'2027-01-19',tax_rate:mode==='none'?0:22,tax_mode:mode,currency:'RUB',verified:true})).data
  const body={seller_id:seller.id,seller_version:1,template_id:'ru-invoice',template_version:2}
  if(save)await f.expect(200,'/invoices/'+i.id+'/print-forms',body,f.manager.cookie)
  return {j,i,order_uid,path:'/api/custom-workspace/orders/'+order_uid+'/primary-documents',legacy:'/api/primary-documents/jobs/'+j.id,body}
 }
 // Integration path: after initial owner role and seller-policy configuration,
 // one employee creates the order, issues its exact invoice, saves its
 // canonical print form and prepares primary document data without owner intervention.
 const createScoped=async()=>{
  const order=(await req(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'Заказ менеджера',due_date:f.today,line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'Тираж <script>alert(1)</script>'}]},a.cookie)).data.order
  const order_uid=order.order_uid,j=f.db.prepare('SELECT * FROM jobs WHERE id=(SELECT job_id FROM sales_order_identities WHERE order_uid=?)').get(order_uid)
  const issuePath='/api/custom-workspace/orders/'+order_uid+'/invoice-issue',path='/api/custom-workspace/orders/'+order_uid+'/primary-documents',legacy='/api/primary-documents/jobs/'+j.id
  const source=(await req(200,'GET',issuePath,undefined,a.cookie)).data
  const terms={action:'preview',source:source.source_proof,currency:'RUB',prices_minor:[12200],due_date:f.today,tax_rate_minor:2200,tax_mode:'included',basis:'Проверяемый тираж'}
  const review=(await req(200,'POST',issuePath,terms,a.cookie)).data
  const issued=(await req(201,'POST',issuePath,{...terms,action:'issue',request_id:randomUUID(),review:review.review,confirmed:true},a.cookie)).data.issued
  assert.equal(issued.issued_total_minor,36600)
  const i=f.db.prepare('SELECT id FROM invoices WHERE invoice_number=?').get(issued.invoice_number)
  assert.equal((await req(200,'GET',path,undefined,a.cookie)).data.source,null)
  await req(403,'POST','/api/invoices/'+i.id+'/print-forms',{seller_id:seller.id,seller_version:1,template_id:'ru-invoice',template_version:2},a.cookie)
  const printPath='/api/custom-workspace/orders/'+order_uid+'/invoice-print'
  const formSource=(await req(200,'GET',printPath,undefined,a.cookie)).data
  assert.equal(formSource.state,'ready');assert.equal(formSource.form_uid,null)
  assert(!JSON.stringify(formSource).includes(obj.bank_account))
  const formBody={preview:formSource.preview,confirmed:true}
  const attempts=await Promise.all([req([200,201],'POST',printPath,formBody,a.cookie),req([200,201],'POST',printPath,formBody,a.cookie)])
  assert.deepEqual(attempts.map(x=>x.status).sort(),[200,201]);const formId=attempts[0].data.form_uid
  assert.equal(attempts[1].data.form_uid,formId)
  const canonical=f.db.prepare('SELECT * FROM invoice_print_forms WHERE id=?').get(formId)
  assert.equal(canonical.invoice_id,i.id);assert.equal(canonical.actor_id,a.id);assert.equal(f.db.prepare('SELECT count(*) n FROM invoice_print_forms WHERE invoice_id=?').get(i.id).n,1)
  const print=printPath+'/'+formId+'/print'
  const rendered=await req(200,'GET',print,undefined,a.cookie)
  assert.match(rendered.data,new RegExp(obj.bank_account));assert(!rendered.data.includes('private@example.test'))
  await req(404,'GET',print,undefined,other.cookie);await req(404,'GET',print,undefined,foreignUser.cookie)
  await req(403,'GET','/api/document-forms',undefined,a.cookie)
  return {j,i,order_uid,path,legacy,print,printPath,formId}
 }
 const o=await createScoped(),none=await create(false),exclusive=await create(true,a,'exclusive'),noTax=await create(true,a,'none'),forContact=await create(true,ownContact)
 let r=(await req(200,'GET',o.path,undefined,a.cookie)).data
 assert.ok(r.source,JSON.stringify(r))
 assert.deepEqual(r.source.possible,['upd1','upd2','torg12'])
 assert.equal(r.source.rows[0].planned_qty,3);assert.equal(r.source.total_minor,36600)
 for(const x of ['SECRET_BUYER','SECRET_NOTE','SECRET_PHONE','SECRET_COMMENT','SECRET_SUPPLIER_PHONE','SECRET_BANK','SECRET_DIRECTOR','private@example.test','12345678901234567890','source_hash','contact_id','actor'])assert(!JSON.stringify(r).includes(x),x)
 assert.equal(r.source.seller.name,obj.name);assert.equal(r.source.buyer.name,legal.legal_name)
 assert.equal((await req(200,'GET',none.path,undefined,a.cookie)).data.source,null)
 assert.equal((await req(200,'GET',exclusive.path,undefined,a.cookie)).data.source.total_minor,44652)
 assert.equal((await req(200,'GET',noTax.path,undefined,a.cookie)).data.source.tax_minor,0)
 await req(404,'GET',o.path,undefined,other.cookie);await req(403,'GET',o.path,undefined,noContact.cookie);await req(403,'GET',o.path,undefined,noGrant.cookie);await req(404,'GET',forContact.path,undefined,ownContact.cookie);await req(404,'GET',o.path,undefined,foreignUser.cookie)
 await req(403,'GET',o.legacy,undefined,a.cookie);await req(403,'GET',o.legacy,undefined,f.worker.cookie)
 const foreignR=(await req([404,200],'GET',o.legacy,undefined,foreign)).data;assert.ok(!foreignR.source)
 const legacyCookie=await login('stats-manager@example.test',f.secrets[1])
 const legacyR=(await req(200,'GET',o.legacy,undefined,legacyCookie)).data;assert.ok(legacyR.source)
 const managerBody={request_id:randomUUID(),preview:legacyR.preview,kind:'upd2',confirmed:true,classification:'not_applicable'}
 const body={request_id:randomUUID(),preview:r.preview,kind:'upd1',confirmed:true,classification:'not_applicable'}
 for(const bad of [null,{...body,confirmed:false},{...body,ship_date:'2027-01-01'},{...body,invoice_id:o.i.id},{...body,actual_transfer:true},{...body,kind:'act',classification:'services'},{...body,kind:'torg12',classification:'not_applicable'},{...body,document_number:'1'},{...body,kind:'etrn'}])await req(400,'POST',o.path,bad,a.cookie)
 await req(403,'POST',o.path,body,a.cookie,{'Sec-Fetch-Site':'cross-site'});await req(404,'POST',o.path,body,other.cookie);await req(409,'POST',o.path,managerBody,a.cookie)
 const tables=['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','order_code_identities','shipping_records','shipping_events','pickup_receipts','activities','email_log','messages','document_seller_versions','invoice_print_forms']
 const take=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=take()
 const saved=(await req(201,'POST',o.path,body,a.cookie)).data
 assert.equal(saved.draft.source_current,true);assert.equal(saved.issued,false);assert.equal(saved.actual_transfer,false);assert.equal(saved.posted,false);assert.equal(saved.electronic_document,false);assert.equal(saved.signed,false)
 const replay=(await req(200,'POST',o.path,body,a.cookie)).data;assert.equal(replay.draft.draft_uid,saved.draft.draft_uid);assert.equal(replay.replayed,true)
 await req(409,'POST',o.path,{...body,kind:'upd2'},a.cookie)
 assert.equal((await req(200,'POST',o.path,{...body,request_id:randomUUID()},a.cookie)).data.draft.draft_uid,saved.draft.draft_uid)
 const managerSaved=(await req(201,'POST',o.legacy,managerBody,legacyCookie)).data.draft
 const preview=o.path+'/'+saved.draft.draft_uid+'/preview',legacyPreview=o.legacy+'/'+saved.draft.draft_uid+'/preview'
 const print=await req(200,'GET',preview,undefined,a.cookie)
 assert.match(print.data,/ЧЕРНОВИК · НЕ ДЛЯ УЧЁТА/);assert.match(print.data,/строка 5б/);assert.match(print.data,/&lt;script&gt;/);assert.match(print.data,/&lt;svg onload/)
 assert.match(print.headers.get('content-security-policy'),/frame-ancestors 'none'/)
 assert.doesNotMatch(print.data,/<script>|<svg onload|SECRET_|12345678901234567890/)
 assert.equal((await req(200,'GET',legacyPreview)).data,print.data)
 // Revoking invoice-print authority is independent of the draft capability:
 // the bank-bearing live invoice is blocked; its already saved plan supplies
 // only non-bank business data while the exact legal version is current.
 await req(200,'PUT',policyPath,{...policyBody,revision:1,seller_id:null,seller_version:null,template_id:null,template_version:null})
 assert.equal((await req(200,'GET',o.printPath,undefined,a.cookie)).data.state,'policy_required')
 const denied=await req(409,'GET',o.print,undefined,a.cookie);assert(!JSON.stringify(denied.data).includes(obj.bank_account))
 assert.equal((await req(200,'GET',preview,undefined,a.cookie)).data,print.data)
 await req(200,'PUT',policyPath,{...policyBody,revision:2})
 assert.equal((await req(200,'GET',o.printPath,undefined,a.cookie)).data.form_uid,o.formId)

 await req(404,'GET',o.path+'/'+managerSaved.draft_uid+'/preview',undefined,a.cookie);await req(403,'GET',legacyPreview,undefined,a.cookie);await req(404,'GET',preview,undefined,other.cookie)
 assert.deepEqual(take(),before)
 const exported=(await req(200,'GET','/api/export/all.json',undefined,legacyCookie)).data
 const stored=f.db.prepare('SELECT * FROM primary_document_drafts ORDER BY id').all()
 assert.deepEqual(exported.tables.primary_document_drafts,stored.map(x=>({...x})))
 await req(403,'GET','/api/export/all.json',undefined,a.cookie)
 assert.throws(()=>f.db.prepare('UPDATE primary_document_drafts SET snapshot=? WHERE draft_uid=?').run('{}',saved.draft.draft_uid),/immutable/)
 assert.throws(()=>f.db.prepare('DELETE FROM primary_document_drafts WHERE draft_uid=?').run(saved.draft.draft_uid),/immutable/)
 // Source changed: no saved details/prints even if user still has access.
 f.db.prepare('UPDATE contact_counterparty_details SET details=? WHERE contact_id=?').run(JSON.stringify({...legal,legal_name:'Другой покупатель'}),c.id)
 assert.equal((await req(200,'GET',o.path,undefined,a.cookie)).data.source,null);await req(409,'GET',preview,undefined,a.cookie)
 f.db.prepare('UPDATE contact_counterparty_details SET details=? WHERE contact_id=?').run(JSON.stringify(legal),c.id)
 f.db.prepare("UPDATE invoices SET status='void' WHERE id=?").run(o.i.id)
 assert.equal((await req(200,'GET',o.path,undefined,a.cookie)).data.source,null);await req(409,'GET',preview,undefined,a.cookie)
 f.db.prepare("UPDATE invoices SET status='unpaid' WHERE id=?").run(o.i.id)
 await req(200,'PATCH','/api/custom-access/orders/'+o.order_uid+'/responsibility',{revision:1,member_id:other.id,department_code:null})
 await req(404,'GET',preview,undefined,a.cookie)
 const moved=(await req(200,'GET',o.path,undefined,other.cookie)).data;assert.equal(moved.rows.length,0);await req(404,'GET',preview,undefined,other.cookie)
 await req(200,'PATCH','/api/custom-access/roles/'+other.role.id,{revision:other.role.revision,name:other.role.name,grants:[orderRead,contactRead]})
 await req(401,'GET',o.path,undefined,other.cookie)
 assert.equal(f.db.prepare('SELECT count(*) n FROM primary_document_drafts').get().n,2)
 // A new legal seller profile supersedes the version pinned in all old forms.
 // Both print and primary draft source close, rather than relabelling an old
 // invoice or leaking the newly entered bank account.
 const exSrc=(await req(200,'GET',exclusive.path,undefined,a.cookie)).data
 const exDraft=(await req(201,'POST',exclusive.path,{request_id:randomUUID(),preview:exSrc.preview,kind:'upd2',confirmed:true,classification:'not_applicable'},a.cookie)).data.draft
 const exPrintPath='/api/custom-workspace/orders/'+exclusive.order_uid+'/invoice-print',exForm=(await req(200,'GET',exPrintPath,undefined,a.cookie)).data.form_uid
 assert(exForm)
 await f.expect(200,'/document-forms/sellers',{id:seller.id,expected_version:1,value:{...obj,bank_account:'44444444444444444444'}})
 assert.equal((await req(200,'GET',exPrintPath,undefined,a.cookie)).data.state,'policy_required')
 await req(409,'GET',exPrintPath+'/'+exForm+'/print',undefined,a.cookie)
 assert.equal((await req(200,'GET',exclusive.path,undefined,a.cookie)).data.source,null)
 await req(409,'GET',exclusive.path+'/'+exDraft.draft_uid+'/preview',undefined,a.cookie)

 }finally{await f.close()}
})
