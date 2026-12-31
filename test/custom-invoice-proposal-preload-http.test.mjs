import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Только владелец переносит просмотренные актуальные цены в точную обычную форму счета без записи и угадывания соответствий',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
 const req=async(status,method,path,body,cookie=f.owner)=>{const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {data:JSON.parse(raw),headers:r.headers}}
 const password='Synthetic-Price-Preload-59',role=(await req(201,'POST','/api/custom-access/roles',{name:'Test preload',grants:[{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'all'},{id:'sales.orders.create',scope:'own'},{id:'finance.invoice_proposals.prepare',scope:'own'}]})).data.role,account=(await req(201,'POST','/api/custom-access/accounts',{name:'Employee',email:'price-preload@example.test',password,role_id:role.id,department_codes:[]})).data.account
 const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const employee=await login(account.email,password),foreign=await login('stats-other-owner@example.test',f.secrets[1])
 const c=(await req(200,'POST','/api/contacts',{name:'SECRET_CUSTOMER'})).data,contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const create=async()=>{const order=(await req(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'SECRET_ORDER',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'SECRET_RAW_FIRST'},{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'SECRET_RAW_SECOND'}]},employee)).data.order
  const uid=order.order_uid,id=f.db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(uid).job_id;return {uid,id,own:'/api/custom-workspace/orders/'+uid+'/price-proposals',owner:'/api/custom-access/orders/'+uid+'/price-proposals'}
 }
 const o=await create(),other=await create()
 const view=async()=> (await req(200,'GET','/api/invoices/new/order/'+o.id)).data
 const preview=async()=> (await req(200,'GET',o.own,undefined,employee)).data
 const createProposal=async(minor)=>{const p=await preview();return (await req(201,'POST',o.own,{request_id:randomUUID(),preview:p.preview,currency:p.source.currency,prices_minor:minor,confirmed:true},employee)).data.proposal}
 const a=await createProposal([11125,33340]),base=(await view()).base,path=o.owner+'/'+a.proposal_uid+'/invoice-preload?base='+base
 await req(409,'GET',path);await req(403,'GET',path,undefined,employee);await req(403,'GET',path,undefined,f.manager.cookie);await req(404,'GET',path,undefined,foreign)
 await req(201,'POST',o.owner+'/'+a.proposal_uid+'/review',{decision:'reviewed_internal',confirmed:true})
 await req(404,'GET',other.owner+'/'+a.proposal_uid+'/invoice-preload?base='+base)
 await req(400,'GET',path+'&price=1');await req(409,'GET',o.owner+'/'+a.proposal_uid+'/invoice-preload?base='+'0'.repeat(64));await req(400,'GET',o.owner+'/'+a.proposal_uid+'/invoice-preload');await req(404,'POST',path,{prices:[12,13]})
 const tables=['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','order_code_identities','activities','email_log','messages','custom_invoice_price_proposals','custom_invoice_price_reviews']
 const take=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=take()
 const {data:r,headers}=await req(200,'GET',path);assert.match(headers.get('cache-control'),/no-store/);assert.deepEqual(r.rows,[{index:0,sku:'PRIVATE-STATS-SKU',sizes:{M:3},quantity:3,unit_price_minor:11125},{index:1,sku:'PRIVATE-STATS-SKU',sizes:{M:3},quantity:3,unit_price_minor:33340}]);assert.equal(r.job_id,o.id);assert.equal(r.proposal_uid,a.proposal_uid);assert.equal(r.issued,false);assert.equal(r.commercial_approval,false);assert.equal(r.currency,'RUB');assert.equal(r.base,base);assert(!JSON.stringify(r).includes('SECRET_'));assert.deepEqual(take(),before)
 // Same SKU and sizes, different raw description/position: reordering must be
 // detected by the immutable proposal source, even with a fresh canonical base.
 const original=f.db.prepare('SELECT line_sizes FROM jobs WHERE id=?').get(o.id).line_sizes
 f.db.prepare('UPDATE jobs SET line_sizes=? WHERE id=?').run(JSON.stringify(JSON.parse(original).reverse()),o.id)
 await req(409,'GET',o.owner+'/'+a.proposal_uid+'/invoice-preload?base='+(await view()).base)
 f.db.prepare('UPDATE jobs SET line_sizes=? WHERE id=?').run(original,o.id);await req(409,'GET',o.owner+'/'+a.proposal_uid+'/invoice-preload?base='+(await view()).base)
 const b=await createProposal([1,2]),path2=o.owner+'/'+b.proposal_uid+'/invoice-preload?base='+(await view()).base
 await req(409,'GET',path2);await req(201,'POST',o.owner+'/'+b.proposal_uid+'/review',{decision:'returned',confirmed:true});await req(409,'GET',path2)
 const latest=await createProposal([3,4]);await req(201,'POST',o.owner+'/'+latest.proposal_uid+'/review',{decision:'reviewed_internal',confirmed:true});const path3=o.owner+'/'+latest.proposal_uid+'/invoice-preload?base='+(await view()).base;await req(200,'GET',path3)
 const narrowed=(await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:role.grants.filter(g=>g.id!=='finance.invoice_proposals.prepare')})).data.role;await req(409,'GET',path3)
 await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:narrowed.revision,name:role.name,grants:role.grants});await req(409,'GET',path3)
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM invoices').get().n,before.invoices.length);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM payments').get().n,before.payments.length)
 }finally{await f.close()}
})
