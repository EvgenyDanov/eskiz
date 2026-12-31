/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-finance-invoices-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
 * Рабочие данные и сеть внешних сервисов не затрагиваются.
 */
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-finance-read-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
const server=await createHttpTestServer();let db
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){
  const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)
 }
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 const slug=readdirSync(join(oldDemo,'data/tenants'))[0]
 db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
 const start=dir=>server.start({cwd:dir,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(status,method,path,body,cookie='')=>{
  const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
  assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {status:r.status,data,headers:r.headers}
 }
 const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()




 const pass='Synthetic-Finance-Read-Rollback-59'
 const grant={id:'finance.invoices.read',scope:'all'},base='/api/custom-workspace/finance/invoices'
 await start(oldDemo)
 const owner=await login(email,password)
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const reader=await account('rollback-finance-other',await makeRole('Старое чтение заказов',[{id:'sales.orders.read',scope:'all'}]))
 const buyer=(await request(200,'POST','/api/contacts',{name:'SECRET_CUSTOMER'},owner)).data
 const settings=(await request(200,'GET','/api/settings',undefined,owner)).data.settings,currency=settings.currency
 const invoice=(await request(201,'POST','/api/invoices',{request_id:randomUUID(),contact_id:buyer.id,currency,tax_mode:'none',tax_rate:0,basis:'SECRET_BASIS',due_date:'2030-01-01',verified:true,items:[{description:'SECRET_ITEM',qty:1,unit:'piece',unit_price:100}]},owner)).data
 const path=base+'/'+invoice.id+'?number='+invoice.invoice_number
 await request(403,'GET',path,undefined,reader.cookie)
 const protectedTables=['invoices','payments','invoice_credits','payment_attempts','payment_collections','payment_collection_receipts','payment_reversals','contacts','jobs','estimates','email_log','messages','activities','production_demands','inventory_positions','inventory_documents']
 const take=()=>Object.fromEntries(protectedTables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]))
 const before=take()
 await server.stop();await start(candidate)
 const actor=await account('rollback-finance-reader',await makeRole('Просмотр счетов',[grant]))
 const original=(await request(200,'GET',path,undefined,actor.cookie)).data
 assert.equal(original.invoice.currency,currency);assert.equal(original.invoice.issued_total_minor,10000);assert.equal(original.invoice.paid_minor,0);assert.equal(original.invoice.outstanding_minor,10000)
 assert(!JSON.stringify(original).includes('SECRET'));assert.deepEqual(take(),before)
 await server.stop();await start(oldDemo)
 await request(403,'GET',path,undefined,actor.cookie)
 await request(403,'GET','/api/invoices/'+invoice.id,undefined,actor.cookie)
 await request(403,'POST','/api/invoices/'+invoice.id+'/payments',{amount:10},actor.cookie)
 await request(200,'GET','/api/invoices/'+invoice.id,undefined,owner)
 // Previous authorized owner records a manual amount with no denomination
 // in the old payment schema. New scoped view must not invent currency proof.
 await request(200,'POST','/api/invoices/'+invoice.id+'/payments',{amount:25,method:'cash',note:'SECRET_MANUAL_NOTE'},owner)
 const after=take()
 await server.stop();await start(candidate)
 const current=(await request(200,'GET',path,undefined,actor.cookie)).data
 assert.equal(current.invoice.currency,currency);assert.equal(current.invoice.issued_total_minor,10000);assert.equal(current.invoice.claim_minor,10000)
 assert.equal(current.invoice.recorded_status,'partial');assert.equal(current.invoice.status,'unknown');assert.equal(current.invoice.ledger_state,'manual_currency_unknown')
 assert.equal(current.invoice.paid_minor,null);assert.equal(current.invoice.outstanding_minor,null);assert.equal(current.payments,null)
 assert(!JSON.stringify(current).includes('SECRET'))
 assert.deepEqual(take(),after)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: prior binary denies scoped invoice route and payment writes; ordinary owner manual payment works, new view retains original currency and claim without inventing denomination, no reads write any financial data.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
