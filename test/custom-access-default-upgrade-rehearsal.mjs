/** Обычный вход и переход на новую версию с настройками по умолчанию.
 * node test/custom-access-default-upgrade-rehearsal.mjs <локальная предыдущая ревизия>
 * Необязательный PSC_PLAYWRIGHT_MODULE/PSC_CHROMIUM_PATH добавляет проверку настоящего UI.
 * Только временная демонстрационная организация, внешняя сеть отключена.
 */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const old=resolve(process.argv[2]||'.');assert.notEqual(old,process.cwd())
const temp=mkdtempSync(join(tmpdir(),'eskiz-roles-default-')),candidate=join(temp,'candidate'),oldDemo=join(temp,'previous')
const server=await createHttpTestServer();let db,browser
try{
 for(const [cwd,dest] of [[process.cwd(),candidate],[old,oldDemo]]){
  const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)
 }
 const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'))
 assert.equal(env.PSC_AUTH,'1');assert.equal(Object.hasOwn(env,'ESKIZ_CUSTOM_ACCESS_PILOT'),false)
 env.PSC_TICK_MS='3600000'
 db=new DatabaseSync(join(oldDemo,'data/control.db'));db.exec('PRAGMA busy_timeout=5000')
 const start=(dir,override={})=>server.start({cwd:dir,env:{...env,...override},args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(status,method,path,body,cookie='')=>{
  const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status)
  const type=r.headers.get('content-type')||''
  return {data:type.includes('json')?await r.json():await r.text(),headers:r.headers}
 }
 const login=async(email,password)=>(await request(200,'POST','/api/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 const passwordFixture='Synthetic-Default-Access-59'
 await start(oldDemo)
 const owner=await login(email,password),people={owner}
 for(const role of ['manager','staff','worker']){
  const email='legacy-'+role+'@example.test'
  await request(200,'POST','/api/members',{role,name:'Legacy '+role,email,password:passwordFixture},owner)
  people[role]=await login(email,passwordFixture)
 }
 const legacyRows=()=>db.prepare("SELECT id,email,role,status,password_hash,scoped_uid FROM members WHERE role!='custom' ORDER BY id").all()
 const before=legacyRows()
 const ordinaryState=async()=>{
  const result={}
  for(const [role,cookie] of Object.entries(people)){
   const {data:m}=await request(200,'GET','/api/auth/me',undefined,cookie)
   assert.equal(m.authed,true);assert.equal(m.role,role)
   result[role]={role:m.role,owner:m.is_owner,manage:m.can_manage,profile:m.can_edit_profile}
  }
  for(const role of ['owner','manager','staff'])await request(200,'GET','/api/orders',undefined,people[role])
  await request(200,'GET','/api/worker/tasks',undefined,people.worker)
  return result
 }
 const baseline=await ordinaryState()
 assert.equal((await request(200,'GET','/api/auth/me',undefined,owner)).data.custom_access_admin,undefined)
 await request(403,'GET','/api/custom-access',undefined,owner)
 await server.stop();await start(candidate)
 assert.deepEqual(await ordinaryState(),baseline);assert.deepEqual(legacyRows(),before)
 for(const [role,cookie] of Object.entries(people)){
  const {data:m}=await request(200,'GET','/api/auth/me',undefined,cookie)
  assert.equal(m.custom_access_admin,role==='owner'?true:undefined)
  if(role!=='owner')await request(403,'GET','/api/custom-access',undefined,cookie)
 }
 const initial=(await request(200,'GET','/api/custom-access',undefined,owner)).data
 assert.equal(initial.roles.length,0);assert.equal(initial.accounts.length,0)
 if(process.env.PSC_PLAYWRIGHT_MODULE){
  const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
  browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
  const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block',locale:'ru-RU'})
  const iso=await isolateBrowser(context,server.base,evidence)
  try{
   await context.addCookies([{name:'psc_session',value:owner.split('=')[1],url:server.base,httpOnly:true,sameSite:'Lax'}])
   await context.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'))
   const page=await context.newPage();await page.goto(server.base+'/#/team/roles')
   await page.locator('[data-ca-role-new]').waitFor();assert.equal(await page.locator('#section-links a[href="#/team/roles"]').count(),1)
   await iso.waitForIdle();assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  }finally{await iso.close();await context.close()}
 }
 const role=(await request(201,'POST','/api/custom-access/roles',{name:'Warehouse reader',grants:[{id:'warehouse.cells.read',scope:'all'}]},owner)).data.role
 const account=(await request(201,'POST','/api/custom-access/accounts',{name:'New reader',email:'new-reader@example.test',password:passwordFixture,role_id:role.id,department_codes:[]},owner)).data.account
 const custom=await login(account.email,passwordFixture)
 assert.equal((await request(200,'GET','/api/auth/me',undefined,custom)).data.workspace,'/custom-workspace')
 await request(200,'GET','/api/custom-workspace/cells',undefined,custom)
 const customBefore=db.prepare('SELECT id,email,role,status,password_hash FROM members WHERE id=?').get(account.id)
 for(const flag of ['0','unknown']){
  await server.stop();await start(candidate,{ESKIZ_CUSTOM_ACCESS_PILOT:flag})
  assert.deepEqual(await ordinaryState(),baseline);assert.equal((await request(200,'GET','/api/auth/me',undefined,owner)).data.custom_access_admin,undefined)
  await request(403,'GET','/api/custom-access',undefined,owner)
  assert.equal((await request(200,'GET','/api/auth/me',undefined,custom)).data.authed,false)
  await request(403,'POST','/api/auth/login',{email:account.email,password:passwordFixture})
 }
 await server.stop();await start(candidate)
 assert.equal((await request(200,'GET','/api/auth/me',undefined,owner)).data.custom_access_admin,true)
 await request(200,'GET','/api/custom-workspace/cells',undefined,custom)
 assert.deepEqual(await ordinaryState(),baseline);assert.deepEqual(legacyRows(),before)
 assert.deepEqual(db.prepare('SELECT id,email,role,status,password_hash FROM members WHERE id=?').get(account.id),customBefore)
 await server.stop();await start(candidate,{PSC_AUTH:'0',PSC_DB:join(temp,'single.db'),PSC_CONTROL_DB:join(temp,'single-control.db'),ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 const local=(await request(200,'GET','/api/auth/me')).data
 assert.equal(local.single_tenant,true);assert.equal(local.custom_access_admin,undefined)
 await request(403,'GET','/api/custom-access')
 console.log('PASS actual previous→new default→0/unknown→default: unchanged legacy roles, owner controls, explicit role/account, custom sign-in and workspace preserved; no-auth excludes custom management'+(browser?' + actual browser owner navigation':''))
}finally{await browser?.close();await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
