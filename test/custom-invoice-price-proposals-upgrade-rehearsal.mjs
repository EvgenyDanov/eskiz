// Real old→new→old→new demo with same temporary data; no real records/services.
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-price-proposal-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old'),server=await createHttpTestServer();let db
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)}
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 const slug=readdirSync(join(oldDemo,'data/tenants'))[0];db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
 const start=dir=>server.start({cwd:dir,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const req=async(status,method,path,body,cookie='')=>{const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}}
 const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim(),pass='Synthetic-Price-Rollback-59'
 await start(oldDemo);const owner=await login(email,password)
 const role=(await req(201,'POST','/api/custom-access/roles',{name:'Legacy custom sales',grants:[{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'all'},{id:'sales.orders.create',scope:'own'}]},owner)).data.role
 const employee=(await req(201,'POST','/api/custom-access/accounts',{name:'Employee',email:'price-rollback@example.test',password:pass,role_id:role.id,department_codes:[]},owner)).data.account
 const originalCookie=await login(employee.email,pass),buyer=(await req(200,'POST','/api/contacts',{name:'SECRET_BUYER'},owner)).data
 const item=(await req(201,'POST','/api/inventory/items',{article:'PROP-ROLLBACK',name:'Synthetic item',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item,variant=(await req(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'SYNTHETIC-PROP-ROLLBACK',parameters:{size:'M'}},owner)).data.variant
 const contact_uid=db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(buyer.id).contact_uid
 db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const order=(await req(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'SECRET_ORDER',line_sizes:[{catalog_variant_id:variant.id,sku:variant.sku,sizes:{M:3},description:'SECRET_RAW_DESCRIPTION'}]},originalCookie)).data.order
 const jobId=db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(order.order_uid).job_id,path='/api/custom-workspace/orders/'+order.order_uid+'/price-proposals',review='/api/custom-access/orders/'+order.order_uid+'/price-proposals'
 await req(403,'GET',path,undefined,originalCookie)
 await server.stop();await start(candidate)
 const currentRole=(await req(200,'PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[...role.grants,{id:'finance.invoice_proposals.prepare',scope:'own'}]},owner)).data.role
 const actor=await login(employee.email,pass),source=(await req(200,'GET',path,undefined,actor)).data
 const body={request_id:randomUUID(),preview:source.preview,currency:source.source.currency,prices_minor:[4200],confirmed:true}
 const tables=['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','order_code_identities','activities','email_log','messages']
 const take=()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=take()
 const saved=(await req(201,'POST',path,body,actor)).data.proposal;assert.equal(saved.line_sum_minor,12600);assert.deepEqual(take(),before)
 await req(201,'POST',review+'/'+saved.proposal_uid+'/review',{decision:'reviewed_internal',confirmed:true},owner);assert.deepEqual(take(),before)
 const stored=db.prepare('SELECT * FROM custom_invoice_price_proposals').all(),reviews=db.prepare('SELECT * FROM custom_invoice_price_reviews').all()
 await server.stop();await start(oldDemo)
 await req([401,403],'GET',path,undefined,actor);await req([401,403],'POST',path,body,actor);await req([401,403],'GET','/api/invoices',undefined,actor);await req([401,403],'POST','/api/invoices',body,actor)
 // The old authorized owner can perform ordinary operations; a saved proposal
 // is never a payment requirement. Durable triggers invalidate an ABA currency change.
 db.prepare("UPDATE settings SET value='USD' WHERE key='currency'").run();db.prepare("UPDATE settings SET value='RUB' WHERE key='currency'").run();await req(200,'GET','/api/invoices',undefined,owner)
 assert.deepEqual(take(),before);assert.deepEqual(db.prepare('SELECT * FROM custom_invoice_price_proposals').all(),stored);assert.deepEqual(db.prepare('SELECT * FROM custom_invoice_price_reviews').all(),reviews)
 await server.stop();await start(candidate)
 const restored=await login(employee.email,pass),latest=(await req(200,'GET',path,undefined,restored)).data
 assert.equal(latest.previous.proposal_uid,saved.proposal_uid);assert.equal(latest.previous.decision,'reviewed_internal');assert.equal(latest.previous.source_current,false);assert.equal(latest.previous.issued,false);await req(409,'POST',path,body,restored)
 assert.deepEqual(take(),before);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new; old custom authority denies financial/proposal routes, owner remains functional, saved internal proposal and review survive, old currency round trip invalidates source, no commercial/business writes')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
