import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './http-test-server.mjs'
import {readDemoEmail} from './demo-credentials.mjs'
export async function makeIdentityFixture(origin=''){
 const dir=mkdtempSync(join(tmpdir(),'eskiz-order-identity-')),dest=join(dir,'demo'),server=await createHttpTestServer();let db,control
 async function close(){db?.close();control?.close();await server.close();rmSync(dir,{recursive:true,force:true})}
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('../..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.PSC_PUBLIC_URL=origin
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));control=new DatabaseSync(join(dest,'data/control.db'));db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000');control.exec('PRAGMA busy_timeout=5000')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get(),token=(role)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Synthetic '+role,role+'-identity@example.test',member.password_hash,role,'active').lastInsertRowid);const s='identity-session-'+role;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(s,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+s}
  const manager=token('manager'),staff=token('staff')
  const start=()=>server.start({cwd:dest,env,publicUrl:env.PSC_PUBLIC_URL,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const contact=Number(db.prepare('INSERT INTO contacts(name,email,notes) VALUES(?,?,?)').run('PRIVATE_SYNTHETIC_CLIENT','identity-client@example.test','PRIVATE_SYNTHETIC_NOTE').lastInsertRowid)
  const req=(path,body,cookie=manager,headers={})=>fetch(server.base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  const expect=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,await r.clone().text());return r.json()}
  const restart=async(o)=>{await server.stop();env.PSC_PUBLIC_URL=o;await start()}
  return {db,control,server,slug,manager,staff,owner,contact,req,expect,restart,close,dir}
 }catch(e){await close();throw e}
}
