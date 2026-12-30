/** Synthetic real-browser workplace navigation, with the same demo server as the normal UI. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from '../helpers/http-test-server.mjs'
import {readDemoEmail} from '../helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './isolation.mjs'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
const output=process.env.PSC_NAV_SCREENSHOTS||join(tmpdir(),'eskiz-friendly-nav-evidence');mkdirSync(output,{recursive:true})
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')))
const temp=mkdtempSync(join(tmpdir(),'eskiz-friendly-nav-')),server=await createHttpTestServer();let browser,db,control;const guards=[],secrets=[]
try{
 const dest=join(temp,'instance'),built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000});assert.equal(built.status,0)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();env.PSC_TICK_MS='3600000';secrets.push(password,env.PSC_SECRET)
 control=new DatabaseSync(join(dest,'data/control.db'));const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const token=(role)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Synthetic '+role,role+'-navigation@example.test',member.password_hash,role,'active').lastInsertRowid);const key='navigation-fixture-'+role;secrets.push(key);control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return key}
 const manager=token('manager'),staff=token('staff')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-NAVIGATION','Тестовый заказ','active','new')").run().lastInsertRowid)
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const write=async(path,payload)=>{const r=await fetch(server.base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(payload)});assert.equal(r.status,201);return r.json()}
 const warehouse=(await write('inventory/warehouses',{code:'NAV-WH',name:'Тестовый склад'})).warehouse
 const cell=(await write('storage/locations',{kind:'bin',warehouse_id:warehouse.id,code:'NAV-01',name:'Тестовая ячейка'})).location
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,lang='ru',scheme='light'){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',colorScheme:scheme})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};const guard=await isolateBrowser(c,server.base,evidence);guards.push(guard)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,c,async end(){await guard.waitForIdle();await guard.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const screenshot=(p,name)=>p.screenshot({path:join(output,name+'.png'),fullPage:true,animations:'disabled'})
 const assertNoOverflow=async p=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'horizontal overflow')
 const navSelect=p=>p.locator('#nav-workspace-select')
 const pinned=p=>p.locator('#nav .nav-pinned a').evaluateAll(a=>a.map(x=>x.getAttribute('href')))
 const active=(p,href)=>p.locator('#nav a[href="#'+href+'"][aria-current=page]').waitFor({state:'attached'})
 const nav=p=>p.locator('#nav a').evaluateAll(a=>a.map(x=>x.getAttribute('href')))
 const unique=async p=>{const all=await nav(p);assert.equal(all.length,new Set(all).size)}
 const openGroup=async(p,id)=>{const trigger=p.locator('[data-nav-group="'+id+'"]');if(await trigger.getAttribute('aria-expanded')==='false')await trigger.click();assert.equal(await trigger.getAttribute('aria-expanded'),'true')}
 const desktop=await context(owner,false),p=desktop.p
 await p.goto(server.base+'/#/');await p.locator('.daily-workspace').waitFor()
 assert.equal(await navSelect(p).inputValue(),'lead')
 assert.deepEqual(await pinned(p),['#/cml-dispatch','#/board','#/production-stats','#/reports'])
 await unique(p);await assertNoOverflow(p);await screenshot(p,'leader-home')
 await p.locator('#nav .nav-pinned a[href="#/production-stats"]').click();await p.waitForURL('**/#/production-stats');await active(p,'/production-stats')
 await navSelect(p).selectOption('warehouse');assert.equal(p.url().split('#')[1],'/production-stats');await active(p,'/production-stats');assert.equal(await p.locator('[data-nav-group="production"]').getAttribute('aria-expanded'),'true')
 assert.deepEqual(await pinned(p),['#/inventory','#/storage','#/catalog','#/handling-transfers/mine'])
 await p.locator('#nav .nav-pinned a[href="#/storage"]').click();await p.locator('.storage').waitFor();await p.locator('#sl-warehouse').selectOption(String(warehouse.id));await p.locator('#sl-addresses a[href="#/storage/'+cell.uid+'"]').click();await p.locator('.sl-qr').waitFor()
 await active(p,'/storage');await screenshot(p,'warehouse-cell')
 await p.locator('#new-trigger').click();await p.locator('.modal .daily-workspace').waitFor();assert.equal(await p.locator('.modal [data-workspace-action="/storage"]').count(),1);await p.locator('.modal .other-actions summary').click();await p.locator('.modal [data-task=newjob]').waitFor();await p.keyboard.press('Escape')
 await p.goto(server.base+'/#/');await p.locator('.daily-workspace').waitFor();assert.equal(await navSelect(p).inputValue(),'warehouse');assert.equal(await p.locator('.home-launch [data-workspace-action="/storage"]').count(),1)
 await openGroup(p,'extra');assert.equal(await p.locator('.nav-group-trigger[aria-expanded=true]').count(),1);await screenshot(p,'warehouse-extras')
 // Secondary direct link opens its parent automatically and remains a real page.
 await p.goto(server.base+'/#/products');await active(p,'/products');assert.equal(await p.locator('[data-nav-group=extra]').getAttribute('aria-expanded'),'true')
 await unique(p)
 await p.locator('#search-trigger').click();await p.locator('#cmd-q').fill('Адресное хранение');await p.locator('#cmd-list [role=option]').filter({hasText:'Адресное хранение'}).first().click();await p.waitForURL('**/#/storage')
 await desktop.end()
 const orders=await context(manager,false,'ru','dark'),m=orders.p
 await m.goto(server.base+'/#/');await m.locator('.daily-workspace').waitFor();assert.equal(await navSelect(m).inputValue(),'orders')
 assert.deepEqual(await pinned(m),['#/board','#/estimates','#/contacts','#/conversations']);await assertNoOverflow(m);await screenshot(m,'manager-home')
 await m.locator('.home-launch [data-workspace-action="/board"]').click();await m.locator('.jcard[data-id="'+job+'"] a[href="#/work-order/job/'+job+'"]').click();await m.locator('.ow').waitFor();await active(m,'/board')
 await m.locator('#new-trigger').click();assert.equal(await m.locator('.modal .task-grid.big [data-task]').first().getAttribute('data-task'),'newjob');await m.keyboard.press('Escape')
 await openGroup(m,'extra');await m.locator('#nav a[href="#/orders"]').click();await active(m,'/orders');assert.equal(await m.locator('#nav a[href="#/board"][aria-current=page]').count(),0)
 await orders.end()
 const phone=await context(staff,true,'en','dark'),f=phone.p
 await f.goto(server.base+'/#/');await f.locator('.daily-workspace').waitFor();assert.equal(await navSelect(f).inputValue(),'floor');assert.equal(await f.locator('.home-overview').evaluate(x=>x.open),false)
 assert.deepEqual(await pinned(f),['#/production-execution/mine','#/handling-transfers/mine','#/production','#/scan'])
 assert.equal(await f.locator('#tabbar a[href="#/production-execution/mine"]').count(),1)
 await assertNoOverflow(f);await screenshot(f,'floor-mobile')
 await f.locator('#tabbar a[href="#/production-execution/mine"]').click();await f.locator('.ex-page').waitFor();await active(f,'/production-execution/mine')
 await f.locator('#tabbar [data-more]').click();await f.locator('.sidebar.open').waitFor();await screenshot(f,'floor-mobile-menu')
 await navSelect(f).selectOption('warehouse');assert.equal(await f.locator('#tabbar a[href="#/storage"]').count(),1);await unique(f)
 const allowed=await nav(f);for(const h of ['#/production-stats','#/production-rules','#/handling-units','#/admin','#/billing'])assert.ok(!allowed.includes(h),h)
 await f.locator('#nav .nav-pinned a[href="#/storage"]').click();await f.locator('.storage').waitFor()
 // Direct external QR route has exactly one active item, retains permissions and fits screen.
 await f.goto(server.base+'/#/storage/'+cell.uid);await f.locator('.sl-qr').waitFor();assert.equal(await f.locator('[data-storage-action=place]').count(),0);await active(f,'/storage');await assertNoOverflow(f);await screenshot(f,'warehouse-mobile-staff')
 await phone.end()
 console.log('PASS desktop owner/manager, mobile staff, four presets, direct routes, search, actions, persisted preference, role filtering, no overflow',output)
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{for(const guard of guards)await guard.close();await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
