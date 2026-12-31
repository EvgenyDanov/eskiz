import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './production-stats-fixture.mjs'
const person=(name='Исполнитель И. И.',position='Уполномоченный')=>({name,position})
const blank=()=>({name:'',position:''})
export const bodyFor=(r,kind='upd1')=>({kind,request_id:randomUUID(),preview:r.preview,confirmed:true,legal_confirmed:true,quantities:r.source.rows.map(x=>x.planned_qty),classifications:r.source.rows.map(()=> 'services'),transfer_date:r.source.document_date,buyer_acceptance_date:null,basis:r.source.source_basis,shipper:'not_applicable',consignee:'not_applicable',seller_signer:person(),accountant_signer:blank(),transfer_responsible:person(),receipt_responsible:blank(),seller_document_responsible:person(),buyer_document_responsible:blank(),ip_registration:kind==='upd1'?'325320000000018 2025-02-01':'',payment_reference:'-',advance_invoice_reference:'-',state_contract:'-',transport_reference:'-',no_special_items_confirmed:true,numbering_confirmed:true})

// Real web server path; no data from the user's invoice example.
export async function makePaperFixture(previousRuntime=null){
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'},previousRuntime)
 try{
 if(previousRuntime)await f.restart()
 const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
 const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)}),raw=await r.text()
 assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));if(path.includes('/upd')&&r.status!==401&&r.status!==404)assert.match(r.headers.get('cache-control')||'',/no-store/)
 return {status:r.status,data:r.headers.get('content-type')?.includes('json')?JSON.parse(raw):raw,headers:r.headers}
 }
 const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const password='Scoped-Paper-UPD-615',orderRead={id:'sales.orders.read',scope:'all'},contactRead={id:'sales.contacts.read',scope:'all'},grant={id:'finance.primary_documents.issue',scope:'own'},scope=[orderRead,contactRead,grant,{id:'sales.orders.create',scope:'own'},{id:'finance.invoices.issue',scope:'own'},{id:'finance.invoices.print',scope:'own'}]
 const account=async(name,grants,owner=f.owner)=>{const role=(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role,email=name+'@example.test';const a=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]},owner)).data.account;return {...a,role,cookie:await login(email,password)}}
 const a=await account('paper-maker',scope),other=await account('paper-other',scope),noGrant=await account('paper-no-upd',[orderRead,contactRead]),noBuyer=await account('paper-no-buyer',[orderRead,grant]),legacyManager=await login('stats-manager@example.test',f.secrets[1]),foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignUser=await account('paper-foreign',[orderRead,contactRead,grant],foreign)
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
 const c=(await req(200,'POST','/api/contacts',{name:'PRIVATE-BUYER',email:'private@example.test',phone:'+12345678',notes:'PRIVATE-NOTE'})).data
 const legal={type:'Юридическое лицо. Россия',legal_name:'ООО «Получатель»',legal_address:'Город <script>alert(1)</script>',inn:'1234567890',kpp:'123456789',phone:'PRIVATE-PHONE',bank_account:'PRIVATE-BUYER-BANK'}
 f.db.prepare('INSERT INTO contact_counterparty_details(contact_id,inn,kpp,details,imported_at) VALUES(?,?,?,?,?)').run(c.id,legal.inn,legal.kpp,JSON.stringify(legal),new Date().toISOString())
 const contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
 const obj={type:'entrepreneur',tax_label:'vat',name:'ИП Исполнитель',address:'Деловой адрес',inn:'123456789012',bank:'PRIVATE-BANK',bik:'123456789',bank_account:'12345678901234567890',bank_corr:'09876543210987654321',director:'PRIVATE-DIRECTOR'}
 const seller=await f.expect(200,'/document-forms/sellers',{expected_version:0,value:obj},f.manager.cookie)
 const policyPath='/api/custom-access/roles/'+a.role.id+'/invoice-print-policy',policy={revision:0,role_revision:a.role.revision,seller_id:seller.id,seller_version:1,template_id:'ru-invoice',template_version:2,confirmed:true}
 assert.equal((await req(200,'PUT',policyPath,policy)).data.policy.active,true)
 const create=async(mode='included',vat=5,save=true)=>{
  const o=(await req(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'Синтетический заказ',due_date:f.today,line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:120},description:'Печать <script>alert(1)</script>'},{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{L:90},description:'Другая печать'}]},a.cookie)).data.order
  const j=f.db.prepare('SELECT * FROM jobs WHERE id=(SELECT job_id FROM sales_order_identities WHERE order_uid=?)').get(o.order_uid),base='/api/custom-workspace/orders/'+o.order_uid,issue=base+'/invoice-issue'
  const s=(await req(200,'GET',issue,undefined,a.cookie)).data,terms={action:'preview',source:s.source_proof,currency:'RUB',prices_minor:[5120,3500],due_date:f.today,tax_rate_minor:vat*100,tax_mode:mode,basis:'Согласованная цена'}
  const review=(await req(200,'POST',issue,terms,a.cookie)).data,issued=(await req(201,'POST',issue,{...terms,action:'issue',request_id:randomUUID(),review:review.review,confirmed:true},a.cookie)).data.issued
  const inv=f.db.prepare('SELECT * FROM invoices WHERE invoice_number=?').get(issued.invoice_number)
  if(save){const form=base+'/invoice-print',preview=(await req(200,'GET',form,undefined,a.cookie)).data;assert.equal(preview.state,'ready');await req(201,'POST',form,{preview:preview.preview,confirmed:true},a.cookie)}
  return {uid:o.order_uid,j,inv,base,path:base+'/primary-documents/upd',legacy:'/api/primary-documents/jobs/'+j.id+'/upd'}
 }
 return {...f,req,a,other,noGrant,noBuyer,legacyManager,foreign,foreignUser,create,seller,obj,contact:c,contact_uid,legal,policyPath,policy,login,password}
 }catch(e){await f.close();throw e}
}
