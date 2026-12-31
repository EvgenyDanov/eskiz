import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Предложение цен по точным позициям своего нового заказа не выставляет счет; полномочия и источник проверяются при каждой записи',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
 const req=async(status,method,path,body,cookie=f.owner,headers={})=>{
  const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));if(path.includes('price-proposals')&&r.status!==401)assert.match(r.headers.get('cache-control')||'',/no-store/);return {status:r.status,data:JSON.parse(raw),headers:r.headers}
 }
 const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const password='Synthetic-Price-Draft-59',read=scope=>({id:'sales.orders.read',scope}),proposal={id:'finance.invoice_proposals.prepare',scope:'own'}
 const makeRole=async(name,grants,owner=f.owner)=>(await req(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role,deps=[],owner=f.owner)=>{const email=name+'@example.test';const {account:a}=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:deps},owner)).data;return {...a,cookie:await login(email,password)}}
 const ownRole=await makeRole('Предложение цен',[read('own'),proposal,{id:'sales.contacts.read',scope:'all'},{id:'sales.orders.create',scope:'own'}])
 const a=await account('prices-own',ownRole),other=await account('prices-other',await makeRole('Все заказы и свои цены',[read('all'),proposal])),viewer=await account('prices-viewer',await makeRole('Чтение',[read('all')])),noRead=await account('prices-no-read',await makeRole('Без чтения',[proposal]))
 const foreign=await login('stats-other-owner@example.test',f.secrets[1]),foreignUser=await account('prices-foreign',await makeRole('Foreign prices',[read('all'),proposal],foreign),[],foreign)
 const c=(await req(200,'POST','/api/contacts',{name:'PRIVATE-CLIENT',phone:'+12345678',notes:'PRIVATE-NOTE'})).data
 const contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const create=async()=>{const b={request_id:randomUUID(),contact_uid,title:'PRIVATE-ORDER',due_date:'2027-01-10',notes:'PRIVATE-ORDER-NOTES',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'PRIVATE-RAW-DESCRIPTION',decoration:'DTF'},{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{L:2},description:'PRIVATE-RAW-DESCRIPTION-2'}]};const order=(await req(201,'POST','/api/custom-workspace/orders',b,a.cookie)).data.order;return {uid:order.order_uid,id:f.db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(order.order_uid).job_id,path:'/api/custom-workspace/orders/'+order.order_uid+'/price-proposals',owner:'/api/custom-access/orders/'+order.order_uid+'/price-proposals'}}
 const o=await create(),o2=await create(),o3=await create(),o4=await create(),blockedOrder=await create()
 f.db.prepare("UPDATE jobs SET sizes='{}' WHERE id=?").run(blockedOrder.id)
 assert.equal((await req(200,'GET',blockedOrder.path,undefined,a.cookie)).data.source,null)
 const first=(await req(200,'GET',o.path,undefined,a.cookie)).data
 assert.equal(first.source?.currency,'RUB',JSON.stringify(first));assert.deepEqual(first.source.rows,[{position:1,sku:'PRIVATE-STATS-SKU',sizes:{M:3},quantity:3},{position:2,sku:'PRIVATE-STATS-SKU',sizes:{L:2},quantity:2}]);assert.equal(first.previous,null)
 for(const privateText of ['PRIVATE-CLIENT','PRIVATE-NOTE','PRIVATE-ORDER','PRIVATE-RAW-DESCRIPTION','source_hash','contact_id','author_id'])assert(!JSON.stringify(first).includes(privateText))
 await req(404,'GET',o.path,undefined,other.cookie);await req(403,'GET',o.path,undefined,viewer.cookie);await req(403,'GET',o.path,undefined,noRead.cookie);await req(404,'GET',o.path,undefined,foreignUser.cookie)
 await req(403,'GET',o.owner,undefined,a.cookie);await req(404,'GET',o.owner,undefined,foreign)
 const me=(await req(200,'GET','/api/auth/me',undefined,noRead.cookie)).data;assert(!me.capabilities.some(g=>g.id===proposal.id))
 const newBody=(r,prices=[12500,30050])=>({request_id:randomUUID(),preview:r.preview,currency:r.source.currency,prices_minor:prices,confirmed:true})
 const b=newBody(first)
 for(const bad of [{...b,confirmed:false},{...b,prices_minor:[1]},{...b,prices_minor:[-1,2]},{...b,prices_minor:[1.5,2]},{...b,prices_minor:[0,0]},{...b,prices_minor:[10000000001,1]},{...b,tax_rate:20},{...b,invoice_number:'INV-999'},{...b,due_date:f.today},{...b,contact_id:c.id},{...b,approved:true}])await req(400,'POST',o.path,bad,a.cookie)
 await req(403,'POST',o.path,b,a.cookie,{'Sec-Fetch-Site':'cross-site'});await req(403,'POST','/api/invoices',b,a.cookie);await req(404,'POST',o.path,b,other.cookie)
 const tables=['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','production_jobs','production_tasks','production_demands','production_execution_plans','spec_revisions','order_code_identities','sales_order_responsibility','custom_sales_order_creations','structured_job_create_receipts','email_log','messages','webhook_deliveries','purchase_orders','activities','contacts']
 const take=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
 const before=take(),saved=(await req(201,'POST',o.path,b,a.cookie)).data.proposal
 assert.equal(saved.issued,false);assert.equal(saved.commercial_approval,false);assert.equal(saved.source_current,true);assert.equal(saved.latest,undefined);assert.equal(saved.line_sum_minor,97600)
 const replay=(await req(200,'POST',o.path,b,a.cookie)).data;assert.equal(replay.replayed,true);assert.deepEqual(replay.proposal,saved);await req(409,'POST',o.path,{...b,prices_minor:[1,2]},a.cookie);await req(409,'POST',o.path,newBody(first),a.cookie)
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM custom_invoice_price_proposals').get().n,1);assert.deepEqual(take(),before)
 const ownerView=(await req(200,'GET',o.owner)).data.rows[0];assert.equal(ownerView.author_id,a.id);assert.equal(ownerView.proposal_uid,saved.proposal_uid);assert.equal(ownerView.source_current,true);assert.equal(ownerView.latest,true)
 const review=o.owner+'/'+saved.proposal_uid+'/review';await req(403,'POST',review,{decision:'reviewed_internal',confirmed:true},a.cookie);await req(404,'POST',review,{decision:'reviewed_internal',confirmed:true},foreign);await req(400,'POST',review,{decision:'issued',confirmed:true})
 const reviewResult=(await req(201,'POST',review,{decision:'reviewed_internal',confirmed:true})).data.proposal;assert.equal(reviewResult.decision,'reviewed_internal');assert.equal(reviewResult.issued,false);assert.equal(reviewResult.commercial_approval,false);assert.equal((await req(200,'POST',review,{decision:'reviewed_internal',confirmed:true})).data.replayed,true);await req(409,'POST',review,{decision:'returned',confirmed:true});assert.deepEqual(take(),before)
 assert.throws(()=>f.db.prepare('UPDATE custom_invoice_price_proposals SET snapshot=? WHERE proposal_uid=?').run('{}',saved.proposal_uid),/immutable/);assert.throws(()=>f.db.prepare('DELETE FROM custom_invoice_price_reviews WHERE proposal_uid=?').run(saved.proposal_uid),/immutable/)
 const second=(await req(200,'GET',o.path,undefined,a.cookie)).data;assert.equal(second.previous.decision,'reviewed_internal');const replacement=(await req(201,'POST',o.path,newBody(second,[1,2]),a.cookie)).data.proposal
 assert.notEqual(replacement.proposal_uid,saved.proposal_uid);assert.equal((await req(200,'GET',o.owner)).data.rows[1].latest,false);await req(409,'POST',review,{decision:'reviewed_internal',confirmed:true})
 const contactBefore=(await req(200,'GET',o2.path,undefined,a.cookie)).data
 f.db.prepare('UPDATE contacts SET name=? WHERE id=?').run('changed',c.id);f.db.prepare('UPDATE contacts SET name=? WHERE id=?').run('PRIVATE-CLIENT',c.id);await req(409,'POST',o2.path,newBody(contactBefore),a.cookie)
 const curBefore=(await req(200,'GET',o2.path,undefined,a.cookie)).data
 f.db.prepare("UPDATE settings SET value='USD' WHERE key='currency'").run();f.db.prepare("UPDATE settings SET value='RUB' WHERE key='currency'").run();await req(409,'POST',o2.path,newBody(curBefore),a.cookie)
 assert.equal((await req(200,'GET',o.owner)).data.rows[0].source_current,false);await req(409,'POST',o.owner+'/'+replacement.proposal_uid+'/review',{decision:'reviewed_internal',confirmed:true});await req(201,'POST',o.owner+'/'+replacement.proposal_uid+'/review',{decision:'returned',confirmed:true})
 const source3=(await req(200,'GET',o3.path,undefined,a.cookie)).data,specPath='/api/order-workspace/job/'+o3.id+'/spec-revisions',specSource=(await req(200,'GET',specPath)).data
 await req(200,'POST',specPath,{base_id:specSource.latest_id,source_hash:specSource.source_hash,request_id:randomUUID()});assert.equal((await req(200,'GET',o3.path,undefined,a.cookie)).data.source,null);await req(409,'POST',o3.path,newBody(source3),a.cookie)
 const source4=(await req(200,'GET',o4.path,undefined,a.cookie)).data
 await req(200,'PATCH','/api/custom-access/orders/'+o4.uid+'/responsibility',{revision:1,member_id:other.id,department_code:null});await req(404,'POST',o4.path,newBody(source4),a.cookie);await req(404,'GET',o4.path,undefined,a.cookie)
 const newlyAssigned=(await req(200,'GET',o4.path,undefined,other.cookie)).data;assert.equal(newlyAssigned.previous,null);await req(409,'POST',o4.path,newBody(source4),other.cookie)
 await req(200,'PATCH','/api/custom-access/orders/'+o.uid+'/responsibility',{revision:1,member_id:other.id,department_code:null});await req(404,'GET',o.path,undefined,a.cookie);assert.equal((await req(200,'GET',o.path,undefined,other.cookie)).data.previous,null)
 const beforeRoleChange=(await req(200,'GET',o2.path,undefined,a.cookie)).data
 const narrowed=(await req(200,'PATCH','/api/custom-access/roles/'+ownRole.id,{revision:ownRole.revision,name:ownRole.name,grants:ownRole.grants.filter(g=>g.id!==proposal.id)})).data.role;await req(401,'GET',o2.path,undefined,a.cookie);await req(403,'GET',o2.path,undefined,await login(a.email,password))
 await req(200,'PATCH','/api/custom-access/roles/'+ownRole.id,{revision:narrowed.revision,name:ownRole.name,grants:ownRole.grants});const renewed=await login(a.email,password);await req(409,'POST',o2.path,newBody(beforeRoleChange),renewed)
 // The exact scoped reader still has an order, but an ordinary legacy source
 // cannot become an internal proposal merely by assigning its responsibility.
 const legacy=(await req(200,'POST','/api/jobs',{contact_id:c.id,title:'Legacy private'})).data
 const legacyUid=f.db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(legacy.id).order_uid
 await req(200,'PATCH','/api/custom-access/orders/'+legacyUid+'/responsibility',{revision:0,member_id:a.id,department_code:null});assert.equal((await req(200,'GET','/api/custom-workspace/orders/'+legacyUid+'/price-proposals',undefined,renewed)).data.source,null)
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM custom_invoice_price_proposals').get().n,2)
 }finally{await f.close()}
})
