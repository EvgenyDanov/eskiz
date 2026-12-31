/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-specification-read-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-spec-read-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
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


 const pass='Synthetic-Spec-Read-Rollback-59'
 const read={id:'sales.orders.read',scope:'all'},spec={id:'sales.specifications.read',scope:'all'}
 await start(oldDemo)
 const owner=await login(email,password)
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const reader=await account('rollback-spec-order-reader',await makeRole('Старое чтение заказов',[read]))
 const buyer=(await request(200,'POST','/api/contacts',{name:'SECRET_CUSTOMER'},owner)).data
 const job=(await request(201,'POST','/api/jobs/create/structured',{request_id:randomUUID(),contact_id:buyer.id,title:'SECRET_TITLE',line_sizes:[{description:'SECRET_DESCRIPTION',sizes:{M:5}}]},owner)).data
 const uid=db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(job.id).order_uid
 const legacy='/api/order-workspace/job/'+job.id+'/spec-revisions',base='/api/custom-workspace/orders/'+uid+'/specifications'
 const capture=async()=>{
  const preview=(await request(200,'GET',legacy,undefined,owner)).data
  return (await request(200,'POST',legacy,{base_id:preview.latest_id,source_hash:preview.source_hash,request_id:randomUUID(),note:'SECRET_CAPTURE'},owner)).data.revision
 }
 const first=await capture()
 await request(200,'POST',legacy+'/'+first.id+'/events',{action:'submit',expected_status:'draft',hash:first.hash,request_id:randomUUID()},owner)
 await request(200,'POST',legacy+'/'+first.id+'/events',{action:'approve',expected_status:'submitted',hash:first.hash,request_id:randomUUID(),source:'email',client_name:'SECRET_CLIENT',client_at:new Date().toISOString(),evidence:'SECRET_EVIDENCE'},owner)
 const historyTables=['spec_revision_scopes','spec_revisions','spec_revision_events']
 const protectedTables=['contacts','jobs','estimates','invoices','payments','inventory_positions','production_demands','production_tasks']
 const take=tables=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]))
 const before=take([...historyTables,...protectedTables])
 await request(200,'GET','/api/custom-workspace/orders/'+uid,undefined,reader.cookie)
 await request(403,'GET',base,undefined,reader.cookie)
 await server.stop();await start(candidate)
 const actor=await account('rollback-spec-reader',await makeRole('Чтение ТЗ',[read,spec]))
 const original=(await request(200,'GET',base+'/1',undefined,actor.cookie)).data
 assert.equal(original.revision.status,'recorded');assert.equal(original.revision.positions[0].quantity,5)
 assert(!JSON.stringify(original).includes('SECRET'))
 assert.deepEqual(take([...historyTables,...protectedTables]),before)
 await server.stop();await start(oldDemo)
 await request(403,'GET',base,undefined,actor.cookie)
 await request(403,'GET',legacy,undefined,actor.cookie)
 await request(200,'GET','/api/custom-workspace/orders/'+uid,undefined,reader.cookie)
 // Prior binary can still explicitly capture a subsequent version; historical
 // version remains immutable. No new permission can call the legacy endpoint.
 await request(200,'PUT','/api/jobs/'+job.id,{notes:'SECRET_LATER_NOTE'},owner)
 const second=await capture();assert.equal(second.number,2)
 const nextBefore=take([...historyTables,...protectedTables])
 await server.stop();await start(candidate)
 const list=(await request(200,'GET',base,undefined,actor.cookie)).data
 assert.deepEqual(list.rows.map(r=>[r.number,r.status]),[[2,'draft'],[1,'recorded']])
 assert.equal(list.last_recorded_number,1)
 assert.deepEqual((await request(200,'GET',base+'/1',undefined,actor.cookie)).data,original)
 const next=(await request(200,'GET',base+'/2',undefined,actor.cookie)).data
 assert.deepEqual(next.comparison.changes,[]);assert(next.comparison.visible_only)
 assert(!JSON.stringify(next).includes('SECRET'))
 assert.deepEqual(take([...historyTables,...protectedTables]),nextBefore)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: saved specification unchanged, unknown scoped route denied before and during rollback, ordinary canonical capture works, historical record and hidden-only comparison safe after reupgrade.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
