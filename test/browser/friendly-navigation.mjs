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
 const navSelect=p=>p.locator('#section-select')
 const active=(p,href)=>p.locator('#section-links a[href="#'+href+'"][aria-current=page]').waitFor({state:'visible'})
 const nav=p=>p.locator('#section-links a[data-nav-page]').evaluateAll(a=>a.map(x=>x.getAttribute('href')))
 const unique=async p=>{const all=await nav(p);assert.equal(all.length,new Set(all).size);assert.equal(await p.locator('#section-links a[aria-current=page]').count(),1)}
 const section=async(p,id)=>{
  if(await navSelect(p).isVisible())await navSelect(p).selectOption(id)
  else await p.locator('#nav [data-nav-section="'+id+'"]').click()
  await p.locator('#nav [data-nav-section="'+id+'"][aria-current=true]').waitFor({state:'attached'})
 }
 const choose=async(p,href)=>{
  const link=p.locator('#section-links a[href="#'+href+'"]');assert.equal(await link.count(),1)
  if(!await link.isVisible())await p.locator('#section-links summary[data-nav-more]').click()
  await link.click();await active(p,href)
 }
 const allSections=['company','orders','customers','catalog','purchasing','warehouse','production','finance','settings']
 const desktop=await context(owner,false),p=desktop.p
 await p.goto(server.base+'/#/');await p.locator('.daily-workspace').waitFor()
 assert.deepEqual(await p.locator('#nav [data-nav-section]').evaluateAll(a=>a.map(x=>x.dataset.navSection)),allSections)
 assert.equal(await p.locator('#nav-workspace-select').count(),0)
 assert.equal(await p.locator('#nav').evaluate(el=>el.scrollWidth<=el.clientWidth+2),true,'all primary sections fit at 1440')
 await active(p,'/');await unique(p);await assertNoOverflow(p);await screenshot(p,'company-light')
 assert.equal(await p.locator('#nav .section-link>svg[aria-hidden=true] use').count(),9)
 assert(await p.locator('#nav .section-link>svg').evaluateAll(icons=>icons.every(svg=>{const use=svg.querySelector('use');return svg.getAttribute('viewBox')==='0 0 24 24'&&use.getAttribute('href').startsWith('#i-')&&use.getBBox().width>0})))
 await p.locator('#new-trigger').click()
 assert(await p.locator('.create-action-icon svg use').evaluateAll(uses=>uses.length>0&&uses.every(use=>use.getAttribute('href').startsWith('#i-')&&use.getBBox().width>0)))
 await screenshot(p,'create-light');await p.keyboard.press('Escape')

 await section(p,'warehouse');await active(p,'/inventory');await unique(p)
 assert.ok(!(await nav(p)).includes('#/procurement')&&!(await nav(p)).includes('#/catalog'))
 await choose(p,'/storage');await p.locator('.storage').waitFor();await p.locator('#sl-warehouse').selectOption(String(warehouse.id));await p.locator('#sl-addresses a[href="#/storage/'+cell.uid+'"]').click();await p.locator('.sl-qr').waitFor();await active(p,'/storage');await screenshot(p,'warehouse-light')
 await section(p,'production');await active(p,'/production-execution/mine');await unique(p)
 await p.locator('#section-links summary[data-nav-more]').click();assert.equal(await p.locator('#section-links details[open]').count(),1);await screenshot(p,'production-more-light');await p.keyboard.press('Escape');assert.equal(await p.locator('#section-links details[open]').count(),0)
 await choose(p,'/production-stats');await active(p,'/production-stats');assert.equal(await p.locator('#section-links .section-visible a[href="#/production-stats"]').count(),1)
 await p.goto(server.base+'/#/products');await active(p,'/products');assert.equal(await p.locator('#nav [data-nav-section=catalog][aria-current=true]').count(),1)
 await p.locator('#search-trigger').click();await p.locator('#cmd-q').fill('Адресное хранение');await p.locator('#cmd-list [role=option]').filter({hasText:'Адресное хранение'}).first().click();await p.waitForURL('**/#/storage');await active(p,'/storage')
 await desktop.end()
 const orders=await context(manager,false,'ru','dark'),m=orders.p
 await m.goto(server.base+'/#/');await m.locator('.daily-workspace').waitFor();await assertNoOverflow(m);await screenshot(m,'company-dark')
 await section(m,'orders');await m.locator('.jcard[data-id="'+job+'"] a[href="#/work-order/job/'+job+'"]').click();await m.locator('.ow').waitFor();await active(m,'/board')
 await m.locator('#new-trigger').click();assert.equal(await m.locator('.modal.create-dialog [data-create-action]').first().getAttribute('data-create-action'),'newjob');await m.keyboard.press('Escape')
 await choose(m,'/orders');assert.equal(await m.locator('#section-links a[href="#/board"][aria-current=page]').count(),0);await screenshot(m,'orders-dark')
 await m.setViewportSize({width:1024,height:768});await assertNoOverflow(m);assert.equal(await navSelect(m).isVisible(),true);await section(m,'warehouse');await active(m,'/inventory');await assertNoOverflow(m);await screenshot(m,'warehouse-1024')
 await orders.end()
 const phone=await context(staff,true,'ru','dark'),f=phone.p
 await f.goto(server.base+'/#/');await f.locator('.daily-workspace').waitFor();assert.equal(await navSelect(f).inputValue(),'company');assert.equal(await f.locator('.home-overview').evaluate(x=>x.open),false)
 assert.deepEqual(await f.locator('.home-launch [data-workspace-action]').evaluateAll(a=>a.map(x=>x.getAttribute('data-workspace-action'))),['/production-execution/mine','/lookup','/handling-transfers/mine','/production'])
 await assertNoOverflow(f);await screenshot(f,'staff-mobile-home')
 await section(f,'production');await f.locator('.ex-page').waitFor();await active(f,'/production-execution/mine');await unique(f)
 const allowed=await nav(f);for(const h of ['#/production-stats','#/production-rules','#/production-workload'])assert.ok(!allowed.includes(h),h)
 await f.locator('#section-links summary[data-nav-more]').click();assert.equal(await f.locator('#section-links details[open]').count(),1);await screenshot(f,'staff-mobile-production');await f.keyboard.press('Escape')
 await section(f,'warehouse');await active(f,'/inventory');assert.ok(!(await nav(f)).includes('#/handling-units'));await choose(f,'/storage');await f.locator('.storage').waitFor()
 await f.goto(server.base+'/#/storage/'+cell.uid);await f.locator('.sl-qr').waitFor();assert.equal(await f.locator('[data-storage-action=place]').count(),0);await active(f,'/storage');await assertNoOverflow(f);await screenshot(f,'staff-mobile-warehouse')
 assert.equal(await f.locator('#profile-link').getAttribute('href'),null,'synthetic sessions may not edit personal profiles')
 await phone.end()
 const phoneOwner=await context(owner,true,'ru','light'),o=phoneOwner.p
 await o.goto(server.base+'/#/');await o.locator('.daily-workspace').waitFor();await o.locator('#profile-link').click();await o.waitForURL('**/#/profile');await assertNoOverflow(o);await screenshot(o,'owner-mobile-profile');await phoneOwner.end()
 console.log('PASS desktop owner/manager, mobile staff, nine sections, contextual More, deep links, search, actions, role filtering, no overflow',output)
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{for(const guard of guards)await guard.close();await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
