/** Synthetic previous-runtime → candidate → previous → candidate on one unchanged data set. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

const old=process.argv[2]&&resolve(process.argv[2])
if(!old)throw Error('Pass the previous source checkout.')
const temp=mkdtempSync(join(tmpdir(),'eskiz-staff-check-rehearsal-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
const server=await createHttpTestServer();let db,control
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){
  const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)
 }
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
 const slug=readdirSync(join(oldDemo,'data/tenants'))[0]
 db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));control=new DatabaseSync(join(oldDemo,'data/control.db'))
 db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON');control.exec('PRAGMA busy_timeout=5000')
 const start=(dir,override={})=>server.start({cwd:dir,env:{...env,...override},args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(status,method,path,body,cookie='')=>{
  const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
  assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {data,headers:r.headers}
 }
 const login=async(email,password)=>(await request(200,'POST','/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 await start(oldDemo)
 const owner=await login(email,password)
 const pass='Synthetic-Migration-Assessment-2027',employee='migration-rehearsal-staff@example.test'
 const newStaff=(await request(200,'POST','/members',{name:'Old staff',email:employee,password:pass,role:'staff'},owner)).data
 const id=control.prepare('SELECT id FROM members WHERE email=?').get(employee).id
 const staff=await login(employee,pass),path='/custom-access/staff-assessment/'+id
 const before=control.prepare('SELECT * FROM members WHERE id=?').get(id)
 const sessions=()=>control.prepare('SELECT * FROM sessions WHERE member_id=? ORDER BY token').all(id)
 const oldSessions=sessions()
 const business=()=>['jobs','production_tasks','production_execution_events','inventory_positions','invoices','payments'].map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])
 const businessBefore=business()
 const verifyOldLogin=async()=>assert.equal((await request(200,'GET','/auth/me',undefined,staff)).data.role,'staff')
 await verifyOldLogin();await request(404,'GET',path,undefined,owner)
 await server.stop();await start(candidate)
 const check=async()=>{
  const r=(await request(200,'GET',path,undefined,owner)).data
  assert.equal(r.account_state,'ordinary_active_staff');assert.equal(r.migration_available,false);assert.equal(r.assessment_complete,false)
  await request(403,'GET',path,undefined,staff);await verifyOldLogin()
  assert.deepEqual(control.prepare('SELECT * FROM members WHERE id=?').get(id),before)
  assert.deepEqual(sessions(),oldSessions);assert.deepEqual(business(),businessBefore)
 }
 await check()
 await server.stop();await start(oldDemo);await request(404,'GET',path,undefined,owner);await verifyOldLogin()
 await server.stop();await start(candidate,{ESKIZ_CUSTOM_ACCESS_PILOT:'0'});await request(403,'GET',path,undefined,owner);await verifyOldLogin()
 await server.stop();await start(candidate);await check()
 console.log('PASS actual previous → candidate → rollback → explicit opt-out → candidate; staff identity, sessions and business records unchanged')
}finally{control?.close();db?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
