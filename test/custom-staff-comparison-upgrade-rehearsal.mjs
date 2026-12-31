/** Synthetic previous-runtime → candidate → previous → candidate on one unchanged data set. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

const old=process.argv[2]&&resolve(process.argv[2]);if(!old)throw Error('Pass the previous source checkout.')
const temp=mkdtempSync(join(tmpdir(),'eskiz-staff-compare-rehearsal-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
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
 const pass='Synthetic-Migration-Comparison-2027',employee='migration-comparison-rehearsal@example.test'
 await request(200,'POST','/members',{name:'Old staff',email:employee,password:pass,role:'staff'},owner)
 const id=control.prepare('SELECT id FROM members WHERE email=?').get(employee).id
 const staff=await login(employee,pass),base='/custom-access/staff-assessment/'+id,options=base+'/role-options'
 const grants=[{id:'finance.invoices.read',scope:'all'},{id:'production.tasks.specification.read',scope:'own'},{id:'sales.orders.read',scope:'department'}]
 const role=(await request(201,'POST','/custom-access/roles',{name:'Old custom role',grants},owner)).data.role
 const department=(await request(201,'POST','/production/departments',{code:'SALES',name:'Sales'},owner)).data.department
 const query=new URLSearchParams({role_id:role.id,role_revision:String(role.revision),layout_revision:String(role.workspace_layout.revision),department_selection:department.code+'@'+department.revision})
 const preview=base+'/role-preview?'+query.toString()
 const take=(db,tables)=>tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])
 const business=()=>take(db,['jobs','production_tasks','production_execution_events','department_registry','inventory_positions','invoices','payments'])
 const controls=()=>take(control,['members','sessions','password_resets','agent_keys','custom_access_accounts','custom_access_roles','custom_access_layouts','custom_access_events'])
 const businessBefore=business(),controlBefore=controls()
 const verifyOldLogin=async()=>assert.equal((await request(200,'GET','/auth/me',undefined,staff)).data.role,'staff')
 await verifyOldLogin();await request(200,'GET',base,undefined,owner);await request(404,'GET',options,undefined,owner);await request(404,'GET',preview,undefined,owner)
 await server.stop();await start(candidate)
 const check=async()=>{
  const opts=(await request(200,'GET',options,undefined,owner)).data
  assert(opts.roles.some(r=>r.id===role.id));assert(opts.departments.some(d=>d.code===department.code))
  const r=(await request(200,'GET',preview,undefined,owner)).data
  assert.equal(r.migration_available,false);assert.equal(r.assessment_complete,false)
  assert.deepEqual(r.target.effective_grants,[{id:'finance.invoices.read',scope:'all'},{id:'sales.orders.read',scope:'department'}])
  assert.deepEqual(r.target.suppressed_grants,[{id:'production.tasks.specification.read',scope:'own',reason:'prerequisite_missing'}])
  await request(403,'GET',preview,undefined,staff);await verifyOldLogin()
  assert.deepEqual(controls(),controlBefore);assert.deepEqual(business(),businessBefore)
 }
 await check()
 await server.stop();await start(oldDemo);await request(404,'GET',preview,undefined,owner);await request(200,'GET',base,undefined,owner);await verifyOldLogin()
 await server.stop();await start(candidate,{ESKIZ_CUSTOM_ACCESS_PILOT:'0'});await request(403,'GET',options,undefined,owner);await request(403,'GET',preview,undefined,owner);await verifyOldLogin()
 await server.stop();await start(candidate);await check()
 console.log('PASS actual eb793ce previous → candidate → rollback → explicit opt-out → candidate; staff identity, sessions, role and business records unchanged')
}finally{control?.close();db?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
