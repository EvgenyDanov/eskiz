// Actual previous runtime -> issuance -> rollback -> re-upgrade; same synthetic data.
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-issue-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old'),server=await createHttpTestServer();let db
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)}
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 const slug=readdirSync(join(oldDemo,'data/tenants'))[0];db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
 const start=dir=>server.start({cwd:dir,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const req=async(status,method,path,body,cookie='')=>{const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}}
 const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim(),pass='Synthetic-Issue-Rollback-59'
 await start(oldDemo);const owner=await login(email,password)
 const role=(await req(201,'POST','/api/custom-access/roles',{name:'Invoice writer',grants:[{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'all'},{id:'sales.orders.create',scope:'own'}]},owner)).data.role,employee=(await req(201,'POST','/api/custom-access/accounts',{name:'Employee',email:'issue-rollback@example.test',password:pass,role_id:role.id,department_codes:[]},owner)).data.account,actor=await login(employee.email,pass)
 const buyer=(await req(200,'POST','/api/contacts',{name:'Synthetic buyer'},owner)).data,item=(await req(201,'POST','/api/inventory/items',{article:'ISSUE-ROLLBACK',name:'Synthetic item',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item,variant=(await req(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'SYNTHETIC-ISSUE-ROLLBACK',parameters:{size:'M'}},owner)).data.variant
 const contact_uid=db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(buyer.id).contact_uid;db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const order=(await req(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'SECRET_ORDER',line_sizes:[{catalog_variant_id:variant.id,sku:variant.sku,sizes:{M:3},description:'Synthetic description'}]},actor)).data.order
 const jobId=db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(order.order_uid).job_id,own='/api/custom-workspace/orders/'+order.order_uid+'/invoice-issue'
 await req(403,'GET',own,undefined,actor);const base=(await req(200,'GET','/api/invoices/new/order/'+jobId,undefined,owner)).data
 const tables=['estimates','payments','inventory_documents','inventory_positions','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','order_code_identities','email_log','messages']
 const take=()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=take(),invoiceCount=db.prepare('SELECT count(*) n FROM invoices').get().n
 await server.stop();await start(candidate)
 await req(403,'GET',own,undefined,actor)
 await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[...role.grants,{id:'finance.invoices.issue',scope:'own'}]},owner)
 await req(401,'GET',own,undefined,actor);const active=await login(employee.email,pass),source=(await req(200,'GET',own,undefined,active)).data
 const terms={action:'preview',source:source.source_proof,currency:'RUB',prices_minor:[4200],due_date:source.source.earliest_due_date,tax_mode:'none',tax_rate_minor:0,basis:'Synthetic issue'}
 const preview=(await req(200,'POST',own,terms,active)).data;assert.equal(preview.summary.total_minor,12600)
 const request={...terms,action:'issue',request_id:randomUUID(),review:preview.review,confirmed:true},issued=(await req(201,'POST',own,request,active)).data.issued
 const inv=db.prepare('SELECT * FROM invoices WHERE invoice_number=?').get(issued.invoice_number);assert.equal(inv.amount_due,126);assert.equal(db.prepare('SELECT count(*) n FROM invoices').get().n,invoiceCount+1);assert.deepEqual(take(),before)
 await server.stop();await start(oldDemo)
 await req([401,403],'GET',own,undefined,active);await req([401,403],'POST',own,request,active);await req([401,403],'GET','/api/invoices/'+inv.id,undefined,active);await req([401,403],'POST','/api/invoices',{request_id:randomUUID(),contact_id:buyer.id,job_id:jobId,base:base.base,prices:[42],basis:'duplicate',due_date:terms.due_date,tax_mode:'none',tax_rate:0,currency:'RUB',verified:true},active)
 const oldView=(await req(200,'GET','/api/invoices/'+inv.id,undefined,owner)).data;assert.equal(oldView.invoice_number,inv.invoice_number);assert.equal(oldView.amount_due,126);assert.equal(oldView.items[0].qty,3);await req(409,'GET','/api/invoices/new/order/'+jobId,undefined,owner)
 await server.stop();await start(candidate)
 const again=await login(employee.email,pass);const replay=(await req(200,'POST',own,request,again)).data;assert.equal(replay.replayed,true);assert.deepEqual(replay.issued,issued);assert.equal(db.prepare('SELECT count(*) n FROM invoices').get().n,invoiceCount+1);assert.deepEqual(take(),before);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual previous runtime→scoped invoice→previous→new: permission unavailable on old runtime, ordinary invoice visible to owner, link preserved, exact replay remains one invoice.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
