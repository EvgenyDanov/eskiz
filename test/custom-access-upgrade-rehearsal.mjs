/** Opt-in: node test/custom-access-upgrade-rehearsal.mjs <old local checkout>. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {WebSocket} from 'ws'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
const old=resolve(process.argv[2]||'.');assert.notEqual(old,process.cwd())
const temp=mkdtempSync(join(tmpdir(),'eskiz-custom-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
const server=await createHttpTestServer();let db
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){
  const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)
 }
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
 db=new DatabaseSync(join(oldDemo,'data/control.db'));db.exec('PRAGMA busy_timeout=5000')
 const membersBefore=db.prepare('SELECT id,email,role,status,password_hash FROM members ORDER BY id').all()
 const start=(dir,override={})=>server.start({cwd:dir,env:{...env,...override},args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(status,method,path,body,cookie='')=>{
  const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
  assert.ok([status].flat().includes(r.status),method+' '+path+' '+raw.slice(0,200));return {data,headers:r.headers}
 }
 const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const wsCode=async(cookie)=>new Promise((resolve,reject)=>{const ws=new WebSocket(server.base.replace('http','ws')+'/ws',{headers:{Cookie:cookie,Origin:server.base}});ws.on('message',()=>{ws.terminate();reject(Error('Restricted realtime data'))});ws.on('close',resolve);ws.on('error',reject);setTimeout(()=>{ws.terminate();reject(Error('realtime remained open'))},2500).unref()})
 await start(candidate)
 assert.deepEqual(db.prepare('SELECT id,email,role,status,password_hash FROM members ORDER BY id').all(),membersBefore)
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 const owner=await login(email,password)
 const role=(await request(201,'POST','/api/custom-access/roles',{name:'Warehouse',grants:[{id:'warehouse.cells.read',scope:'all'}]},owner)).data.role
 const layout=(await request(200,'PATCH','/api/custom-access/roles/'+role.id+'/workspace',{revision:0,role_revision:role.revision,order:['warehouse.cells.read'],hidden:['warehouse.cells.read'],start:'profile'},owner)).data.role.workspace_layout
 const account=(await request(201,'POST','/api/custom-access/accounts',{name:'Restricted',email:'custom-restricted@example.test',password:'Synthetic-Custom-Password-58',role_id:role.id,department_codes:[]},owner)).data.account
 const cookie=await login(account.email,'Synthetic-Custom-Password-58')
 const manager=(await request(200,'POST','/api/members',{role:'manager',name:'Legacy manager',email:'legacy-manager@example.test',password:'Synthetic-Legacy-Password-59'},owner)).data
 const mgrCookie=await login(manager.email,'Synthetic-Legacy-Password-59')
 await request(200,'PATCH','/api/auth/profile',{name:'Restricted updated',phone:'+12345',about:'Private profile fixture'},cookie)
 const profileBefore=db.prepare('SELECT * FROM member_profiles WHERE member_id=?').get(account.id)
 assert(profileBefore?.phone)
 assert.throws(()=>db.prepare('DELETE FROM member_profiles WHERE member_id=?').run(account.id),/custom account profiles are preserved/)
 await request(200,'GET','/api/custom-workspace/cells',undefined,cookie)
 assert.equal(await wsCode(cookie),4001)
 await request(403,'GET','/api/contacts',undefined,cookie)
 await server.stop();await start(oldDemo)
 await request(403,'POST','/api/auth/login',{email:account.email,password:'Synthetic-Custom-Password-58'})
 assert.equal((await request(200,'GET','/api/auth/me',undefined,cookie)).data.authed,false)
 await request(401,'GET','/api/contacts',undefined,cookie)
 assert.equal(await wsCode(cookie),4001)
 await request([400,409],'PATCH','/api/members/'+account.id,{role:'staff',status:'active'},owner)
 await request([400,409],'PATCH','/api/members/'+account.id,{status:'active'},owner)
 // The old binary executes a profile DELETE before it attempts the member DELETE.
 // Both owner and manager must now fail before destroying personally edited fields.
 await request([400,409],'DELETE','/api/members/'+account.id,undefined,mgrCookie)
 await request([400,409],'DELETE','/api/members/'+account.id,undefined,owner)
 assert.deepEqual(db.prepare('SELECT * FROM member_profiles WHERE member_id=?').get(account.id),profileBefore)
 // Ordinary legacy account deletion remains possible, including its own profile.
 await request(200,'PATCH','/api/auth/profile',{phone:'+67890'},mgrCookie)
 assert(db.prepare('SELECT * FROM member_profiles WHERE member_id=?').get(manager.id))
 await request(200,'DELETE','/api/members/'+manager.id,undefined,owner)
 assert(!db.prepare('SELECT * FROM member_profiles WHERE member_id=?').get(manager.id))
 assert.deepEqual({...db.prepare('SELECT role,status FROM members WHERE id=?').get(account.id)},{role:'custom',status:'custom_active'})
 await request(200,'GET','/api/contacts',undefined,owner)
 await server.stop();await start(candidate,{ESKIZ_CUSTOM_ACCESS_PILOT:'0'})
 assert.equal((await request(200,'GET','/api/auth/me',undefined,cookie)).data.authed,false)
 await request(403,'GET','/api/custom-access',undefined,owner)
 await request(403,'POST','/api/auth/login',{email:account.email,password:'Synthetic-Custom-Password-58'})
 await server.stop();await start(candidate)
 await request(200,'GET','/api/custom-workspace/cells',undefined,cookie)
 assert.deepEqual((await request(200,'GET','/api/auth/me',undefined,cookie)).data.workspace_layout,layout)
 const restoredProfile=(await request(200,'GET','/api/auth/profile',undefined,cookie)).data.profile
 assert.equal(restoredProfile.phone,profileBefore.phone)
 await request(200,'PATCH','/api/auth/profile',{phone:'+54321'},cookie)
 assert.equal(db.prepare('SELECT phone FROM member_profiles WHERE member_id=?').get(account.id).phone,'+54321')
 await request(403,'GET','/api/contacts',undefined,cookie)
 console.log('PASS actual preceding executable upgrade, rollback login/role/WS isolation, disabled flag and re-upgrade; existing owner preserved')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
