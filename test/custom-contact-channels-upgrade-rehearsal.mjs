/** Реальное обновление/откат на временной демо-БД.
 * node test/custom-contact-channels-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
 * Рабочие данные, сеть внешних сервисов и сервер не затрагиваются.
 */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

const old=resolve(process.argv[2]||'.');assert.notEqual(old,process.cwd())
const temp=mkdtempSync(join(tmpdir(),'eskiz-channels-rollback-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'old')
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
 const pass='Synthetic-Contact-Channels-Rollback-59'
 const row=(table,key,value)=>db.prepare('SELECT * FROM '+table+' WHERE '+key+'=?').get(value)
 const profile={type:'telegram',label:'',identifier:'@synthetic',url:'https://t.me/synthetic',primary:true}
 const profile2={type:'vk',label:'',identifier:'@synthetic',url:'https://vk.com/synthetic',primary:false}
 const hasTrigger=()=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='contact_channels_address_revision'").get()
 await start(oldDemo)
 const owner=await login(email,password)
 const c=(await request(200,'POST','/api/contacts',{name:'Контрагент до обновления',email:'old@example.test',phone:'+12345678',notes:'private note',tax_exempt:true,tax_exempt_id:'hidden',billing_address:'private legal'},owner)).data
 const uid=row('sales_contact_identities','contact_id',c.id).contact_uid
 const legacy='/api/contacts/'+c.id,legacyChannels=legacy+'/channels',base='/api/custom-workspace/contacts/'+uid,path=base+'/channels'
 const original=(await request(200,'GET',legacyChannels,undefined,owner)).data
 const oldSocial=(await request(200,'PUT',legacyChannels,{revision:original.revision,profiles:[profile]},owner)).data
 assert(!hasTrigger())
 const read={id:'sales.contacts.read',scope:'all'}
 const makeRole=async(name,grants)=>(await request(201,'POST','/api/custom-access/roles',{name,grants},owner)).data.role
 const account=async(name,role)=>{
  const email=name+'@example.test',a=(await request(201,'POST','/api/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]},owner)).data.account
  return {...a,cookie:await login(email,pass)}
 }
 const reader=await account('rollback-channels-reader',await makeRole('Старое чтение',[read]))
 await request(200,'GET',base,undefined,reader.cookie)
 await request(403,'GET',path,undefined,reader.cookie)
 const protectedTables=['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','email_log','messages','campaigns','webhook_deliveries','contact_counterparty_details','loyalty_members','loyalty_transactions'].filter(t=>db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'").get(t))
 const take=()=>Object.fromEntries(protectedTables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
 const protectedBefore=take(),originalContact=row('contacts','id',c.id)
 await server.stop();await start(candidate)
 await request(200,'GET',base,undefined,reader.cookie)
 assert(hasTrigger());assert.deepEqual(row('contacts','id',c.id),originalContact)
 assert.deepEqual((await request(200,'GET',legacyChannels,undefined,owner)).data,oldSocial)
 const actor=await account('rollback-channels-editor',await makeRole('Каналы связи',[read,{id:'sales.contacts.channels.read',scope:'all'},{id:'sales.contacts.channels.edit',scope:'all'}]))
 const first=(await request(200,'GET',path,undefined,actor.cookie)).data
 assert.equal(first.email,c.email);assert.equal(first.phone,c.phone);assert.deepEqual(first.profiles,[profile]);assert(first.can_edit)
 const saved=(await request(200,'PUT',path,{revision:first.revision,email:'new@example.test',phone:'+79995551234',profiles:[profile,profile2]},actor.cookie)).data
 assert.notEqual(saved.revision,first.revision);assert.deepEqual(saved.profiles,[profile,profile2])
 await server.stop();await start(oldDemo)
 await request(403,'GET',path,undefined,actor.cookie)
 await request(403,'PUT',path,{revision:saved.revision,email:'forbidden@example.test',phone:'',profiles:[]},actor.cookie)
 await request(403,'GET',legacyChannels,undefined,actor.cookie)
 await request(403,'GET',path,undefined,reader.cookie)
 await request(200,'GET',base,undefined,reader.cookie)
 // Genuine prior executable first sees the new canonical profiles, then changes
 // email/phone through its normal legacy contact editor. Persistent trigger
 // invalidates both old social and new combined drafts.
 const beforeRollback=(await request(200,'GET',legacyChannels,undefined,owner)).data
 assert.deepEqual(beforeRollback.profiles,saved.profiles);assert.equal(beforeRollback.revision,saved.revision)
 await request(200,'PUT',legacy,{email:'rollback@example.test',phone:'+70001112233'},owner)
 const afterRollback=(await request(200,'GET',legacyChannels,undefined,owner)).data
 assert.notEqual(afterRollback.revision,beforeRollback.revision)
 assert.deepEqual(afterRollback.profiles,saved.profiles)
 await request(409,'PUT',legacyChannels,{revision:saved.revision,profiles:[]},owner)
 // Legacy social edits remain legal and use the exact same persisted CAS.
 const oldSaved=(await request(200,'PUT',legacyChannels,{revision:afterRollback.revision,profiles:[profile2]},owner)).data
 assert.notEqual(oldSaved.revision,afterRollback.revision)
 await server.stop();await start(candidate)
 await request(409,'PUT',path,{revision:saved.revision,email:'stale@example.test',phone:'',profiles:[]},actor.cookie)
 const current=(await request(200,'GET',path,undefined,actor.cookie)).data
 assert.equal(current.email,'rollback@example.test');assert.equal(current.phone,'+70001112233')
 assert.equal(current.revision,oldSaved.revision);assert.deepEqual(current.profiles,[profile2])
 const final=(await request(200,'PUT',path,{revision:current.revision,email:'final@example.test',phone:current.phone,profiles:current.profiles},actor.cookie)).data
 assert.notEqual(final.revision,current.revision);assert.deepEqual(final.profiles,current.profiles)
 assert.equal((await request(200,'GET',legacyChannels,undefined,owner)).data.revision,final.revision)
 const finalContact=row('contacts','id',c.id)
 for(const key of Object.keys(originalContact))if(!['email','phone','updated_at'].includes(key))assert.deepEqual(finalContact[key],originalContact[key],key)
 assert.deepEqual(take(),protectedBefore)
 assert.equal(row('sales_contact_identities','contact_id',c.id).contact_uid,uid)
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new: legacy address invalidates combined CAS, social profiles preserved, new custom permissions denied on rollback, stale edits rejected and fresh edits retained, other rows unchanged.')
}finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
