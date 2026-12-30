import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {csvCell} from '../lib/reports.mjs'

test('CSV formula guard includes invisible and normalized prefixes, preserving real negative amounts',()=>{
 for(const s of ['  =1','\u200b=2','\ufeff+1','＝SUM(A1)','\u00a0＠SUM(A1)','\n=1','\t=1','-2+3','\u200btext']){
  assert.ok(csvCell(s).includes("'"+s),JSON.stringify(s))
 }
 assert.equal(csvCell(-7.75),'-7.75')
 assert.equal(csvCell('-7.75e-2'),'-7.75e-2')
 assert.equal(csvCell(' обычный текст'),' обычный текст')
 assert.equal(csvCell('ordinary, "line"'),'"ordinary, ""line"""')
})

test('actual exports isolate tenants, redact live credentials, neutralize cells and forbid caching', {timeout:120000},async()=>{
 const root=mkdtempSync(join(tmpdir(),'eskiz-export-security-')),dest=join(root,'instance'),server=await createHttpTestServer();let db,control,other
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db')); control.exec('PRAGMA busy_timeout=5000')
  db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;UPDATE automations SET enabled=0')
  const owner=control.prepare('SELECT * FROM members LIMIT 1').get()
  const actor=(tenant,role,name)=>{const uid=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',owner.password_hash,role,'active').lastInsertRowid);const key='export-fixture-'+name;control.prepare("INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,datetime('now','+1 hour'))").run(key,tenant,uid);return 'psc_session='+key}
  const manager=actor(owner.tenant_id,'manager','export-manager'),staff=actor(owner.tenant_id,'staff','export-staff')
  const neighbor=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('export-other','Fixture other','export-other@example.test',owner.password_hash,'fixture-other-embed').lastInsertRowid),foreign=actor(neighbor,'owner','other-manager')
  mkdirSync(join(dest,'data/tenants/export-other'));db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/export-other/eskiz.db'))
  other=new DatabaseSync(join(dest,'data/tenants/export-other/eskiz.db'));other.exec('PRAGMA busy_timeout=5000')
  const fields=['  =1','\u200b=2','\ufeff+1','＝SUM(A1)','\u00a0＠SUM(A1)','\r=1','\n=1','-2+3']
  const add=(database,name,company,notes)=>Number(database.prepare('INSERT INTO contacts(name,company,notes) VALUES(?,?,?)').run(name,company,notes).lastInsertRowid)
  const contact=add(db,'EXPORT-OWN-MARKER','\u200b=UNTRUSTED', 'raw synthetic notes')
  for(const s of fields)add(db,s,'sample','synthetic')
  add(other,'EXPORT-FOREIGN-MARKER','ordinary','synthetic')
  db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('smtp_pass',?)").run('synthetic-smtp-secret-no-export')
  db.prepare("INSERT INTO webhook_subscriptions(url,events,secret,active) VALUES(?,?,?,0)").run('https://example.test/no-network','*','synthetic-webhook-secret-no-export')
  db.prepare("INSERT INTO invoices(contact_id,invoice_number,status,amount_due,created_at) VALUES(?,?, 'unpaid',100,'2025-03-15 12:00:00')").run(contact,'EXPORT-INVOICE-TEST')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const get=(path,cookie=manager)=>fetch(server.base+path,{headers:cookie?{Cookie:cookie}:{},signal:AbortSignal.timeout(15000)})
  const paths=['/api/export/contacts.csv','/api/export/all.json','/api/export/quickbooks.iif','/api/xero/invoices.csv','/api/reports/sales-by-customer.csv?from=2025-03-01&to=2025-03-31']
  // Collect the entire baseline evidence rather than short-circuiting on one missing header.
  const problems=[]
  const inspect=(ok,label)=>{if(!ok)problems.push(label)}
  for(const path of paths){
   for(const [cookie,status] of [[null,401],[staff,403]]){
    const r=await get(path,cookie);assert.equal(r.status,status,path);assert(!((await r.text()).includes('EXPORT-OWN-MARKER')),path)
   }
   const r=await get(path);assert.equal(r.status,200,path);inspect(r.headers.get('cache-control')==='private, no-store',path+' cache-control')
   const body=await r.text();assert(!body.includes('EXPORT-FOREIGN-MARKER'),path)
   if(path.endsWith('contacts.csv')) for(const s of fields)inspect(body.includes("'"+s),'contacts.csv neutralization '+JSON.stringify(s))
   if(path.includes('sales-by-customer.csv')||path.endsWith('invoices.csv'))inspect(body.includes("'\u200b=UNTRUSTED"),path+' formula neutralization')
   if(path.endsWith('all.json')){
    assert(!body.includes('synthetic-smtp-secret-no-export'));assert(!body.includes('synthetic-webhook-secret-no-export'));assert(!body.includes('export-fixture-export-manager'))
    const report=JSON.parse(body);assert.equal(report.complete,true)
    assert(report.tables.contacts.some(c=>c.name==='EXPORT-OWN-MARKER'))
   }
  }
  for(const cookie of [manager,foreign]){
   const own=cookie===manager?'EXPORT-OWN-MARKER':'EXPORT-FOREIGN-MARKER',not=cookie===manager?'EXPORT-FOREIGN-MARKER':'EXPORT-OWN-MARKER'
   const rv=await Promise.all([get(paths[0],cookie),get(paths[1],cookie)])
   for(const r of rv){assert.equal(r.status,200);const body=await r.text();assert(body.includes(own));assert(!body.includes(not))}
  }
  assert.deepEqual(problems,[],'actual HTTP export regressions')
 }finally{db?.close();other?.close();control?.close();await server.close();rmSync(root,{recursive:true,force:true})}
})
