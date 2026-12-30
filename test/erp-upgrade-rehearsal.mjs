/** Isolated, opt-in upgrade/rollback rehearsal. Baseline is a local clean source checkout.
 * node test/erp-upgrade-rehearsal.mjs /path/to/old/eskiz
 * No managed services, actual user databases, external network or credentials are used.
 */
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync,cpSync,copyFileSync,existsSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
const baseline=process.argv[2]&&resolve(process.argv[2]),current=resolve(fileURLToPath(new URL('..',import.meta.url)))
assert(baseline&&baseline!==current&&existsSync(join(baseline,'bin/demo.mjs')),'Supply a different local baseline source checkout.')
const temp=mkdtempSync(join(tmpdir(),'eskiz-erp-rehearsal-')),old=join(temp,'baseline-demo'),next=join(temp,'upgrade-demo'),rollback=join(temp,'rollback-demo'),snap=join(temp,'verified-snapshot')
const server=await createHttpTestServer()
const hash=x=>createHash('sha256').update(x).digest('hex')
const run=(cwd,args)=>{const done=spawnSync(process.execPath,args,{cwd,encoding:'utf8',timeout:120000});assert.equal(done.status,0,'Synthetic preparation failed: '+args[0]);return done.stdout}
const make=(root,dest)=>{run(root,['bin/demo.mjs',dest,String(server.port)]);return JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'))}
const boot=(dest,env)=>server.start({cwd:dest,env:{...env,PSC_DB:join(dest,'data','eskiz.db'),PSC_TICK_MS:'3600000'},args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
const req=async(path,{cookie=null,method='GET',body,status=200}={})=>{
 const r=await fetch(server.base+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});assert.equal(r.status,status,`${method} ${path}`);return r
}
const tenantPath=(dest,slug)=>join(dest,'data/tenants',slug,'eskiz.db')
const business=['contacts','jobs','estimates','invoices','payments','inventory_items','inventory_variants','inventory_documents','inventory_movements','production_demands','spec_revisions','spec_revision_events']
const quote=x=>'"'+x.replaceAll('"','""')+'"'
function baselineColumns(path){
 const db=new DatabaseSync(path,{readOnly:true});try{return Object.fromEntries(business.filter(t=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t)).map(t=>[t,db.prepare('PRAGMA table_info('+quote(t)+')').all().map(c=>c.name)]))}
 finally{db.close()}
}
function fingerprint(path,cols){
 const db=new DatabaseSync(path,{readOnly:true})
 try{
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok')
  return Object.fromEntries(Object.entries(cols).map(([table,fields])=>[table,hash(JSON.stringify(db.prepare('SELECT '+fields.map(quote).join(',')+' FROM '+quote(table)+' ORDER BY rowid').all()))]))
 }finally{db.close()}
}
const files=dest=>{const dir=join(dest,'public/uploads');return Object.fromEntries(readdirSync(dir,{recursive:true}).sort().filter(f=>statSync(join(dir,f)).isFile()).map(f=>[f,hash(readFileSync(join(dir,f)))]))}
function copySnapshot(dest,slug){
 // Only inside an OS-created disposable test directory, never an actual data directory.
 const data=join(dest,'data')
 assert(data.startsWith(temp+'/')||data.startsWith(temp+'\\'))
 rmSync(data,{recursive:true,force:true})
 mkdirSync(join(data,'tenants',slug),{recursive:true})
 copyFileSync(join(snap,'control.db'),join(data,'control.db'))
 copyFileSync(join(snap,'tenants__'+slug+'__eskiz.db'),tenantPath(dest,slug))
 if(existsSync(join(snap,'eskiz.db')))copyFileSync(join(snap,'eskiz.db'),join(data,'eskiz.db'))
 const uploads=join(dest,'public/uploads')
 rmSync(uploads,{recursive:true,force:true});cpSync(join(old,'public/uploads'),uploads,{recursive:true})
}
try{
 const env=make(baseline,old),oldPass=readFileSync(join(old,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 const slug=readdirSync(join(old,'data/tenants'))[0]
 await boot(old,env)
 const login=await req('/api/auth/login',{method:'POST',body:{email:readDemoEmail(old),password:oldPass}})
 const cookie=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const contact=await (await req('/api/contacts',{method:'POST',cookie,status:200,body:{name:'Тест миграции',company:'Синтетическое предприятие',email:'upgrade-fixture@example.test'}})).json()
 const job=await (await req('/api/jobs',{method:'POST',cookie,status:200,body:{title:'Сохранить заказ после обновления',contact_id:contact.id,quantities:'3 M'}})).json()
 assert(job.id)
 // Use actual backup command while the old synthetic server is alive. Snapshot
 // is independent of WAL and verified by the shipped script before a restore.
 run(current,['bin/snapshot.mjs',join(old,'data'),snap])
 await server.stop()
 const source=join(snap,'tenants__'+slug+'__eskiz.db'),cols=baselineColumns(source),before=fingerprint(source,cols),beforeUploads=files(old)
 const controlCols={members:['id','tenant_id','name','email','role','status','password_hash'],tenants:['id','slug','shop_name','owner_email','status']}
 const beforeControl=fingerprint(join(snap,'control.db'),controlCols)
 // Generate fresh working binaries, overwrite ONLY their test DB directory with
 // the old verified copy, and retain the original app secret for real old sessions.
 make(current,next);copySnapshot(next,slug)
 await boot(next,env)
 assert.equal((await (await req('/health?strict=1')).json()).ok,true)
 const afterJob=await (await req('/api/jobs/'+job.id,{cookie})).json()
 assert.equal(afterJob.title,job.title);assert.equal(afterJob.contact_id,contact.id)
 assert.equal((await (await req('/api/contacts/'+contact.id,{cookie})).json()).contact.name,contact.name)
 for(const path of ['/api/integrations/constructor/intake','/api/production/route-rules','/api/production/release-payment-policy','/api/storage/locations'])await req(path,{cookie})
 await server.stop()
 assert.deepEqual(fingerprint(tenantPath(next,slug),cols),before,'Existing business records preserved through migration')
 assert.deepEqual(fingerprint(join(next,'data/control.db'),controlCols),beforeControl,'Existing users and credentials preserved')
 assert.deepEqual(files(next),beforeUploads,'Existing uploaded files unchanged')
 const migrated=new DatabaseSync(tenantPath(next,slug),{readOnly:true})
 try{
  for(const name of ['spec_material_demands','storage_locations','receipt_placements','warehouse_transfer_tasks','constructor_intake_requests','production_execution_rebindings','production_execution_plans'])
   assert(migrated.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name),'Missing migrated table '+name)
 }finally{migrated.close()}
 // Migration is repeatable on the upgraded copy; never run old binaries against
 // a newer DB. Rollback uses the same original independent snapshot.
 await boot(next,env);assert.equal((await (await req('/health?strict=1')).json()).ok,true);await server.stop()
 assert.deepEqual(fingerprint(tenantPath(next,slug),cols),before)
 make(baseline,rollback);copySnapshot(rollback,slug)
 await boot(rollback,env);assert.equal((await (await req('/health?strict=1')).json()).ok,true)
 assert.equal((await (await req('/api/jobs/'+job.id,{cookie})).json()).title,job.title)
 await server.stop()
 assert.deepEqual(fingerprint(tenantPath(rollback,slug),cols),before)
 assert.deepEqual(files(rollback),beforeUploads)
 assert.deepEqual(fingerprint(source,cols),before,'Original backup never mutated')
 console.log('PASS isolated baseline -> verified online snapshot -> updated runtime migration & repeat -> independent old runtime restoration; exact business data/user identities preserved')
}finally{await server.close();rmSync(temp,{recursive:true,force:true})}
