// Actual prior proposal-version -> copy-enabled -> prior -> copy-enabled.
// A temporary demo data directory is shared; no production writes or network.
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-price-preload-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old'),server=await createHttpTestServer();let db
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)}
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 const slug=readdirSync(join(oldDemo,'data/tenants'))[0];db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
 const start=dir=>server.start({cwd:dir,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const req=async(status,method,path,body,cookie='')=>{const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}}
 const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim(),pass='Synthetic-Price-Copy-Rollback-59'
 await start(oldDemo);const owner=await login(email,password)
 const role=(await req(201,'POST','/api/custom-access/roles',{name:'Proposal writer',grants:[{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'all'},{id:'sales.orders.create',scope:'own'},{id:'finance.invoice_proposals.prepare',scope:'own'}]},owner)).data.role,employee=(await req(201,'POST','/api/custom-access/accounts',{name:'Employee',email:'price-copy-rollback@example.test',password:pass,role_id:role.id,department_codes:[]},owner)).data.account,actor=await login(employee.email,pass)
 const buyer=(await req(200,'POST','/api/contacts',{name:'SECRET_BUYER'},owner)).data,item=(await req(201,'POST','/api/inventory/items',{article:'COPY-ROLLBACK',name:'Synthetic item',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},owner)).data.item,variant=(await req(201,'POST','/api/inventory/items/'+item.id+'/variants',{sku:'SYNTHETIC-COPY-ROLLBACK',parameters:{size:'M'}},owner)).data.variant
 const contact_uid=db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(buyer.id).contact_uid;db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const order=(await req(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'SECRET_ORDER',line_sizes:[{catalog_variant_id:variant.id,sku:variant.sku,sizes:{M:3},description:'SECRET_RAW_DESCRIPTION'}]},actor)).data.order
 const jobId=db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(order.order_uid).job_id,own='/api/custom-workspace/orders/'+order.order_uid+'/price-proposals',review='/api/custom-access/orders/'+order.order_uid+'/price-proposals',source=(await req(200,'GET',own,undefined,actor)).data
 const proposal=(await req(201,'POST',own,{request_id:randomUUID(),preview:source.preview,currency:source.source.currency,prices_minor:[4200],confirmed:true},actor)).data.proposal
 await req(201,'POST',review+'/'+proposal.proposal_uid+'/review',{decision:'reviewed_internal',confirmed:true},owner)
 const form=async()=> (await req(200,'GET','/api/invoices/new/order/'+jobId,undefined,owner)).data,base=(await form()).base,path=review+'/'+proposal.proposal_uid+'/invoice-preload?base='+base
 await req(404,'GET',path,undefined,owner)
 const tables=['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','order_code_identities','activities','email_log','messages','custom_invoice_price_proposals','custom_invoice_price_reviews']
 const take=()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=take()
 await server.stop();await start(candidate)
 const copied=(await req(200,'GET',path,undefined,owner)).data;assert.equal(copied.rows[0].unit_price_minor,4200);assert.equal(copied.issued,false);assert.equal(copied.commercial_approval,false);await req(403,'GET',path,undefined,actor);assert.deepEqual(take(),before)
 await server.stop();await start(oldDemo);await req(404,'GET',path,undefined,owner);assert.equal((await form()).base,base)
 db.prepare("UPDATE settings SET value='USD' WHERE key='currency'").run();db.prepare("UPDATE settings SET value='RUB' WHERE key='currency'").run();assert.deepEqual(take(),before)
 await server.stop();await start(candidate);await req(409,'GET',path,undefined,owner);assert.equal((await req(200,'GET',review,undefined,owner)).data.rows[0].source_current,false);assert.deepEqual(take(),before);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual prior proposal release→copy→prior→copy: copy endpoint absent on rollback, old owner form works, immutable proposals survive; old currency ABA blocks transfer, no business writes.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
