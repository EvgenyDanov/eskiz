import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './http-test-server.mjs'
import {readDemoEmail} from './demo-credentials.mjs'

export async function makeStatsFixture(){
 const temp=mkdtempSync(join(tmpdir(),'eskiz-stats-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 async function close(){db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
 try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('../..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const token=(tenant,role,name)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='stats-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return {id,cookie:'psc_session='+key}}
 const worker=token(member.tenant_id,'staff','stats-worker'),other=token(member.tenant_id,'staff','stats-worker-two'),manager=token(member.tenant_id,'manager','stats-manager')
 const tenant2=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('stats-other','Other fixture','stats-other-owner@example.test',member.password_hash,'stats-other-key').lastInsertRowid)
 const foreign=token(tenant2,'owner','stats-other-owner');mkdirSync(join(dest,'data/tenants/stats-other'))
 db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/stats-other/eskiz.db'))
 const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
 const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
 const req=async(path,body,cookie=owner)=>{const r=await fetch(server.base+'/api'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return{status:r.status,headers:r.headers,body:await r.json()}}
 const expect=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
 const item=(await expect(201,'/inventory/items',{article:'STATS',name:'Private item',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const variant=(await expect(201,'/inventory/items/'+item.id+'/variants',{sku:'PRIVATE-STATS-SKU',parameters:{size:'M'}})).variant
 const otherItem=(await expect(201,'/inventory/items',{article:'STATS-KG',name:'Private fabric',kind:'raw_material',unit:'kg',precision:3,supply_mode:'mixed'})).item
 const kgVariant=(await expect(201,'/inventory/items/'+otherItem.id+'/variants',{sku:'PRIVATE-STATS-KG',parameters:{}})).variant
 const op=id=>({id,title:id==='cut'?'Раскрой':'Пошив',department_id:'sewing',quantity:'line',requires:[]})
 await expect(201,'/production/route-rules',{expected_revision:0,request_id:'stats-rule-v1',reason:'Pilot',operations:[op('cut'),op('sew')]})
 const release=async(variant_id,quantity_minor)=>{
  const d=(await expect(201,'/production-demands/stock',{request_id:randomUUID(),variant_id,quantity_minor,source:'manufactured',purpose:'Private purpose'})).demand
  const path='/production-demands/'+d.uid+'/execution',inputs={ruleset_revision:1,facts:{}}
  const p=await expect(200,path+'/preview',inputs,manager.cookie)
  return {d,e:(await expect(201,path,{...inputs,review_sha256:p.review_sha256,verified_release:true,release_note:'Private note',request_id:randomUUID()},manager.cookie)).execution}
 }
 const first=await release(variant.id,5),second=await release(kgVariant.id,5000)
 // Fixed historical clock fixture (only this disposable database). Normal app writes exact
 // server UTC; INSERT below prepares known intervals without changing immutable events.
 const event=db.prepare('INSERT INTO production_execution_events(task_id,action,assignee_id,reported_minor,actor_id,actor,created_at,request_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?)')
 const today=new Date().toISOString().slice(0,10),yesterday=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10)
 const day=new Date(Date.parse(today+'T00:00:00Z')-2*86400000).toISOString().slice(0,10)
 const stamp=(h,d=day)=>d+' '+h
 const write=(task,action,h,who=worker,reported=0,d=day)=>event.run(task.task_id,action,action==='assign'?who.id:null,reported,who.id,'Private employee name',stamp(h,d),randomUUID(),'0'.repeat(64))
 const cut=first.e.tasks.find(t=>t.operation_id==='cut'),sew=first.e.tasks.find(t=>t.operation_id==='sew'),kg=second.e.tasks.find(t=>t.operation_id==='cut')
 write(cut,'assign','08:00:00');write(cut,'start','09:00:00');write(cut,'finish','09:10:00',worker,3)
 write(cut,'start','10:00:00');write(cut,'finish','10:20:00',worker,2)
 write(sew,'assign','08:00:00');write(sew,'start','10:05:00');write(sew,'pause','10:15:00',manager)
 write(sew,'start','11:00:00');write(sew,'finish','11:00:00',worker,1)
 // Open session on a different worker; contributes count only.
 write(sew,'assign','12:00:00',other);write(sew,'start','12:01:00',other)
 write(kg,'assign','08:00:00',other);write(kg,'start','13:00:00',other);write(kg,'finish','13:10:00',other,3000)
 await expect(201,'/production-demands/'+second.d.uid+'/cancel',{request_id:randomUUID(),revision:1,reason:'Cancelled fixture'},manager.cookie)
 return {db,server,req,expect,owner,worker,manager,foreign,day,today,yesterday,variant,close,
  secrets:[env.PSC_SECRET,password,owner,manager.cookie,worker.cookie]}
 }catch(e){await close();throw e}
}
