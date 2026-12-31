/** Opt-in: node test/custom-sales-orders-upgrade-rehearsal.mjs <old local checkout>. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

const old=resolve(process.argv[2]||'.');assert.notEqual(old,process.cwd())
const temp=mkdtempSync(join(tmpdir(),'eskiz-sales-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
const server=await createHttpTestServer();let db
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){
  const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)
 }
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 const slug=readdirSync(join(oldDemo,'data/tenants'))[0]
 db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 const start=dir=>server.start({cwd:dir,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(status,method,path,body,cookie='')=>{
  const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
  assert.ok([status].flat().includes(r.status),method+' '+path+' '+raw.slice(0,200));return {data,headers:r.headers}
 }
 const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 const salesEmail='fixture-sales@example.test',salesPassword='Synthetic-Sales-Password-58'
 const contact=db.prepare('SELECT id FROM contacts LIMIT 1').get().id
 const initial=db.prepare('SELECT id,job_number FROM jobs ORDER BY id').all()
 await start(candidate)
 const owner=await login(email,password)
 await request(200,'GET','/api/custom-access/orders',undefined,owner)
 assert.deepEqual(db.prepare('SELECT id,job_number FROM jobs ORDER BY id').all(),initial)
 assert.equal(db.prepare('SELECT count(*) n FROM sales_order_responsibility').get().n,0)
 const role=(await request(201,'POST','/api/custom-access/roles',{name:'Sales',grants:[{id:'sales.orders.read',scope:'own'}]},owner)).data.role
 const account=(await request(201,'POST','/api/custom-access/accounts',{name:'Sales',email:salesEmail,password:salesPassword,role_id:role.id,department_codes:[]},owner)).data.account
 const cookie=await login(salesEmail,salesPassword)
 const oldJob=(await request(200,'POST','/api/jobs',{contact_id:contact,title:'Target old order',quantities:'4 M'},owner)).data
 const originalUid=db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(oldJob.id).order_uid
 await request(200,'PATCH','/api/custom-access/orders/'+originalUid+'/responsibility',{revision:0,member_id:account.id,department_code:null},owner)
 await request(200,'GET','/api/custom-workspace/orders/'+originalUid,undefined,cookie)
 await server.stop();await start(oldDemo)
 await request(403,'GET','/api/custom-workspace/orders/'+originalUid,undefined,cookie)
 await request(403,'GET','/api/jobs/'+oldJob.id,undefined,cookie)
 await request(200,'DELETE','/api/jobs/'+oldJob.id,undefined,owner)
 const newJob=(await request(200,'POST','/api/jobs',{contact_id:contact,title:'New legacy order',quantities:'5 M'},owner)).data
 assert.equal(newJob.id,oldJob.id,'preceding executable reused numeric job ID')
 assert.notEqual(newJob.job_number,oldJob.job_number)
 const replacementUid=db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=?').get(newJob.id).order_uid
 assert.notEqual(replacementUid,originalUid)
 assert.equal(db.prepare('SELECT count(*) n FROM sales_order_responsibility WHERE order_uid=?').get(originalUid).n,0)
 assert.equal(db.prepare('SELECT count(*) n FROM sales_order_responsibility_events WHERE order_uid=?').get(originalUid).n,1)
 await server.stop();await start(candidate)
 await request(404,'GET','/api/custom-workspace/orders/'+originalUid,undefined,cookie)
 await request(404,'GET','/api/custom-workspace/orders/'+replacementUid,undefined,cookie)
 assert.equal((await request(200,'GET','/api/custom-workspace/orders',undefined,cookie)).data.total,0)
 const replacement=(await request(200,'GET','/api/custom-access/orders/resolve?job_id='+newJob.id+'&job_number='+encodeURIComponent(newJob.job_number),undefined,owner)).data
 assert.equal(replacement.order_uid,replacementUid);assert.equal(replacement.responsibility.revision,0)
 console.log('PASS actual preceding binary: migration preserves old orders, rollback denies custom sales routes, legacy deletion/ID reuse gets new UID without old assignment, re-upgrade denies unassigned order')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
