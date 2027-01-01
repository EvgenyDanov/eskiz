/** Synthetic real-browser catalog smoke. No external traffic or actual catalog records. */
import assert from 'node:assert/strict'
import {assertStyledFields} from './browser/input-appearance.mjs'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-replenishment-ui-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser,control,db
const secrets=[]
const shotDir=process.env.PSC_OPENING_SCREENSHOTS
if(shotDir)mkdirSync(shotDir,{recursive:true})
const shot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET)
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const token=(role,name)=>{
  const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid)
  const key='catalog-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));secrets.push(key);return key
 }
 const manager=token('manager','opening-manager'),staff=token('staff','opening-staff')
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1];secrets.push(password)
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');secrets.push(owner)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,lang,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  await c.addInitScript(mobile=>localStorage.setItem('psc-theme',mobile?'dark':'light'),mobile)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,c,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }

 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 const api=async(path,body)=>{const r=await fetch(server.base+'/api/inventory'+path,{method:'POST',headers:{Cookie:owner,'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,201,await r.clone().text());return await r.json()}

 const warehouse=(await api('/warehouses',{code:'PLAN-WH',name:'Synthetic warehouse'})).warehouse
 const item=(await api('/items',{article:'PLAN-ITEM',name:'Synthetic stock item',kind:'product',unit:'piece',precision:0})).item
 const variant=(await api('/items/'+item.id+'/variants',{sku:'PLAN-SKU',parameters:{}})).variant
 await api('/documents',{kind:'opening',request_id:'plan-opening',reason:'Synthetic counted stock',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:9,revision:0}]})
 const jid=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES(?,?,'active','new')").run('PLAN-JOB','Synthetic').lastInsertRowid)
 const post=async(path,body)=>{const r=await fetch(server.base+'/api'+path,{method:'POST',headers:{Cookie:owner,'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,201,await r.clone().text());return await r.json()}
 await post('/production-demands/job/'+jid,{request_id:'plan-demand',variant_id:variant.id,source:'from_stock',quantity_minor:8,purpose:'Synthetic stock requirement'})
 const cell=(await post('/storage/locations',{kind:'bin',name:'A01',code:'A01',warehouse_id:warehouse.id,parent_uid:null})).location
 await post('/storage/commands',{request_id:'plan-placement',kind:'place',variant_id:variant.id,quantity_minor:3,to_uid:cell.uid,to_revision:0})
 for(const mobile of [false,true]){
  const m=await context(manager,'ru',mobile),p=m.p
  await p.goto(server.base+'/#/inventory');await p.locator('.inv-tools > summary').click();await p.getByRole('button',{name:'Потребности склада'}).click()
  const modal=p.getByRole('dialog',{name:'Потребности склада'})
  await modal.getByText('PLAN-SKU · Synthetic stock item').waitFor()
 await assertStyledFields(modal.locator('.inv-replenishment-filter'),{count:2})
  await modal.getByText('Не хватает в ячейках:').waitFor()
  assert.match(await modal.innerText(),/Не хватает в ячейках:\s*5 шт/)
  await modal.locator('select[name=warehouse]').selectOption(String(warehouse.id));await modal.getByRole('button',{name:'Проверить'}).click()
  await modal.getByText('PLAN-SKU · Synthetic stock item').waitFor()
  await modal.getByText('Подробности по складам').click()
  await modal.getByText('Synthetic warehouse',{exact:true}).last().waitFor()
  assert.match(await modal.innerText(),/Учтённый физический остаток:\s*9 шт/)
  await modal.getByRole('button',{name:'Закрыть',exact:true}).last().click()
  await m.end()
 }
 const st=await context(staff,'ru',true);await st.p.goto(server.base+'/#/inventory');await st.p.getByText('Собственные остатки на складах', {exact:false}).waitFor();assert.equal(await st.p.locator('[data-action=replenishment]').count(),0);await st.end()
 console.log('Replenishment browser: RU desktop/mobile scenario and staff guard passed')
}finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(tmp,{recursive:true,force:true})}
