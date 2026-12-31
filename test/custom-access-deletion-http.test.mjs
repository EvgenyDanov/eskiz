import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

test('custom accounts immutable while tenant exists; operator-only whole tenant delete cascades, fails atomically',{timeout:150000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-custom-delete-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),operatorEmail=readDemoEmail(dest)
  Object.assign(env,{PSC_TICK_MS:'3600000',PSC_ADMIN_EMAIL:operatorEmail,ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
  db=new DatabaseSync(join(dest,'data/control.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const request=async(status,method,path,body,cookie='')=>{
   const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.equal(r.status,status,method+' '+path+' '+raw.slice(0,200));return {data,headers:r.headers}
  }
  const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const operator=await login(operatorEmail,readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim())
  const pass='Synthetic-Deletions-Password-27'
  const make=async(n)=>{
   const owner_email='custom-deletion-'+n+'@example.test'
   const {shop}=(await request(200,'POST','/api/admin/shops',{shop_name:'Synthetic deletion '+n,owner_name:'Owner',owner_email,password:pass},operator)).data
   const owner=await login(owner_email,pass)
   const {role}=(await request(201,'POST','/api/custom-access/roles',{name:'Warehouse',grants:[{id:'warehouse.cells.read',scope:'all'}]},owner)).data
   await request(200,'PATCH','/api/custom-access/roles/'+role.id+'/workspace',{revision:0,role_revision:role.revision,order:['warehouse.cells.read'],hidden:[],start:'profile'},owner)
   const {account}=(await request(201,'POST','/api/custom-access/accounts',{name:'Restricted',email:'custom-account-'+n+'@example.test',password:pass,role_id:role.id,department_codes:[]},owner)).data
   const cookie=await login(account.email,pass)
   await request(200,'PATCH','/api/auth/profile',{name:'Own profile',phone:'+12345'},cookie)
   return {shop,owner,role,account,cookie}
  }
  const a=await make(1),b=await make(2)
  const {account:active}=(await request(201,'POST','/api/custom-access/accounts',{name:'Active',email:'custom-active-delete@example.test',password:pass,role_id:a.role.id,department_codes:[]},a.owner)).data
  const activeCookie=await login(active.email,pass)
  await request(200,'PATCH','/api/auth/profile',{phone:'+67890'},activeCookie)
  db.prepare("INSERT INTO password_resets(member_id,token_hash,expires_at) VALUES(?,?,?)").run(active.id,'a'.repeat(64),new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
  const paths=shop=>join(dest,'data/tenants',shop.slug)
  const tableNames=['tenants','members','sessions','custom_access_roles','custom_access_layouts','custom_access_accounts','custom_access_events','member_profiles','password_resets']
  const snapshot=(x)=>Object.fromEntries(tableNames.map(table=>[table,db.prepare('SELECT * FROM '+table+' WHERE '+(table==='tenants'?'id':table==='member_profiles'||table==='password_resets'?'member_id IN (SELECT id FROM members WHERE tenant_id=?)':'tenant_id')+(table==='member_profiles'||table==='password_resets'?'':'=?')+' ORDER BY rowid').all(x.shop.id)]))
  const before=snapshot(a),other=snapshot(b),del='/api/admin/shops/'+a.shop.id
  await request(403,'DELETE',del,undefined,a.owner)
  await request(403,'DELETE',del,undefined,a.cookie)
  await request(403,'DELETE','/api/members/'+a.account.id,undefined,a.owner)
  assert.throws(()=>db.prepare('DELETE FROM members WHERE id=?').run(a.account.id),/custom accounts/)
  assert.throws(()=>db.prepare("UPDATE members SET role='staff',status='active' WHERE id=?").run(a.account.id),/invalid custom account transition/)
  assert.deepEqual(snapshot(a),before)
  assert.throws(()=>db.prepare('DELETE FROM custom_access_events WHERE tenant_id=?').run(a.shop.id),/immutable/)
  // Abort during FK cascade, not before it. The entire parent and every child must return.
  db.exec('CREATE TRIGGER fixture_abort_custom_delete BEFORE DELETE ON custom_access_accounts WHEN OLD.tenant_id='+a.shop.id+" BEGIN SELECT RAISE(ABORT,'synthetic rollback'); END;")
  await request(503,'DELETE',del,undefined,operator)
  assert.deepEqual(snapshot(a),before);assert.deepEqual(snapshot(b),other);assert(existsSync(paths(a.shop)))
  db.exec('DROP TRIGGER fixture_abort_custom_delete')
  // Disabled custom account still remains an immutable identity until whole tenant deletion.
  await request(200,'PATCH','/api/custom-access/accounts/'+a.account.id,{revision:a.account.revision,role_id:a.role.id,department_codes:[],status:'disabled'},a.owner)
  assert.equal((await request(200,'GET','/api/auth/me',undefined,a.cookie)).data.authed,false)
  const result=(await request(200,'DELETE',del,undefined,operator)).data
  assert(result.ok&&result.dataRemoved);assert(!existsSync(paths(a.shop)))
  for(const rows of Object.values(snapshot(a)))assert.equal(rows.length,0)
  for(const id of [a.account.id,active.id]){
   assert.equal(db.prepare('SELECT count(*) n FROM member_profiles WHERE member_id=?').get(id).n,0)
   assert.equal(db.prepare('SELECT count(*) n FROM password_resets WHERE member_id=?').get(id).n,0)
   assert.equal(db.prepare('SELECT count(*) n FROM sessions WHERE member_id=?').get(id).n,0)
  }
  assert.equal((await request(200,'GET','/api/auth/me',undefined,activeCookie)).data.authed,false)
  assert.deepEqual(snapshot(b),other);assert(existsSync(paths(b.shop)))
  await request(200,'GET','/api/custom-workspace/cells',undefined,b.cookie)
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0)
 }finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
})
