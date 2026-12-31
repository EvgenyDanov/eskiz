/** Synthetic browser smoke, no external traffic.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/usr/bin/chromium node test/tv-department.browser.mjs
 */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const tools=process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')
const {chromium}=await import(pathToFileURL(tools).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-tv-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(built.status,0,'Isolated demo preparation failed')
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
 secrets.push(env.PSC_SECRET,password)
 env.PSC_TICK_MS='3600000'
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Staff','tv-browser@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='fixture-tv-staff-session';secrets.push(staffToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(staffToken,member.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }

 const contact=db.prepare("INSERT INTO contacts(name,company) VALUES('Private Customer','Private Company')").run().lastInsertRowid
 const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage,contact_id,sizes) VALUES('TV-BROWSER','Private General Title','active','production',?,?)").run(contact,'{"M":10}').lastInsertRowid)
 db.prepare("INSERT INTO production_jobs(job_id) VALUES(?)").run(job)
 const task=db.prepare("INSERT INTO production_tasks(job_id,title,department,stage,position,status) VALUES(?,?,?,'new',?,'pending')")
 task.run(job,'Sewing fixture operation','Sewing',0)
 task.run(job,'Printing fixture operation','DTF',1)
 // Reviewed route for a stock demand, with an assigned member and exact task quantity.
 const post=async(path,body,status=201)=>{const r=await fetch(server.base+'/api'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(body)});assert.equal(r.status,status,await r.clone().text());return await r.json()}
 const item=(await post('/inventory/items',{article:'TV-ITEM',name:'Private item',kind:'product',unit:'piece',precision:0})).item
 const variant=(await post('/inventory/items/'+item.id+'/variants',{sku:'TV-SKU',parameters:{}})).variant
 await post('/production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Test route',operations:[{id:'sew',title:'Route fixture operation',department_id:'sewing',quantity:'line',requires:[]}]})
 await post('/production/departments',{code:'sew-center',name:'Швейный цех',legacy_department:'Sewing',route_department_id:'sewing'})
 const demand=(await post('/production-demands/stock',{request_id:randomUUID(),variant_id:variant.id,quantity_minor:5,source:'manufactured',purpose:'Test demand'})).demand
 const executionPath='/production-demands/'+demand.uid+'/execution',inputs={ruleset_revision:1,facts:{}}
 const reviewed=await post(executionPath+'/preview',inputs,200)
 const released=(await post(executionPath,{...inputs,review_sha256:reviewed.review_sha256,verified_release:true,release_note:'Test reviewed release',request_id:randomUUID()})).execution
 await post(executionPath+'/tasks/'+released.tasks[0].task_id,{action:'assign',assigned_id:staffId,revision:0,request_id:randomUUID()})
 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/board')
 await page.locator('#view .board, #view .kanban, #view [data-stage]').first().waitFor({state:'attached'})
 await page.goto(server.base+'/#/tv')
 await page.locator('.tv-card').filter({hasText:'Private General Title'}).waitFor()
 const select=page.locator('[data-department]')
 await select.locator('option[value="legacy:Sewing"]').waitFor({state:'attached'})
 assert.match(await select.locator('option[value="legacy:Sewing"]').textContent(),/Швейный цех.*Sewing/)
 assert.match(await select.locator('option[value="route:sewing"]').textContent(),/Швейный цех.*sewing/)
 await page.locator('.tv-stat.money').waitFor()
 assert.equal(await page.locator('.tv-scope-title').textContent(),'Всё производство')
 await page.waitForFunction(()=>document.querySelectorAll('.tv-lane').length===6&&!document.querySelector('.tv')?.classList.contains('loading'))
 // Delay the real Sewing snapshot, switch to another department and release the old
 // response. The previous response must not repopulate the new board.
 let releaseSlow,receivedSlow
 const responseArrived=new Promise(r=>receivedSlow=r),allowResponse=new Promise(r=>releaseSlow=r)
 await page.route(url=>url.origin===server.base&&url.pathname==='/api/tv'&&url.searchParams.get('department')==='legacy:Sewing',async route=>{
  const response=await route.fetch({maxRedirects:0,timeout:15000})
  receivedSlow()
  await allowResponse
  await route.fulfill({response})
 },{times:1})
 await page.locator('[data-fs]').click()
 await page.waitForFunction(()=>document.fullscreenElement?.classList.contains('tv'))
 await select.selectOption('legacy:Sewing')
 await Promise.race([responseArrived,new Promise((_,reject)=>setTimeout(()=>reject(Error('Delay route was not requested')),10000))])
 assert.equal(await page.locator('.tv-stat.money,.tv-card').count(),0,'old global content cleared while waiting')
 await select.selectOption('legacy:DTF')
 await page.locator('.tv-card').filter({hasText:'Printing fixture operation'}).waitFor()
 releaseSlow()
 await page.waitForTimeout(500)
 assert.equal(await page.locator('.tv-card').filter({hasText:'Sewing fixture operation'}).count(),0)
 assert.equal(await page.locator('.tv-stat.money,.tv-card:has-text("Private General Title")').count(),0)
 await page.waitForFunction(()=>document.querySelectorAll('.tv-lane').length===3&&!document.querySelector('.tv')?.classList.contains('loading'))
 assert.match(await page.locator('.tv-scope-title').textContent(),/Цех:.*DTF/i)
 assert.equal(await page.evaluate(()=>new URLSearchParams(location.hash.split('?')[1]).get('department')),'legacy:DTF')
 assert(await page.evaluate(()=>document.fullscreenElement?.classList.contains('tv')),'filter kept fullscreen')
 // Real change at the server, followed by the same live refresh callback app.js uses.
 db.prepare("UPDATE production_tasks SET status='done' WHERE job_id=? AND department='Sewing'").run(job)
 await page.evaluate(()=>window.__pscTvRefresh())
 await page.locator('.tv-lane[data-stage=ready] .tv-card').filter({hasText:'Printing fixture operation'}).waitFor()
 await select.selectOption('route:sewing')
 await page.locator('.tv-card').filter({hasText:'Route fixture operation'}).waitFor()
 assert.match(await page.locator('.tv-card').filter({hasText:'Route fixture operation'}).innerText(),/0 \/ 5/)
 assert.equal(await page.locator('.tv-card').filter({hasText:'Printing fixture operation'}).count(),0)
 await select.selectOption('')
 await page.locator('.tv-stat.money').waitFor()
 await page.waitForFunction(()=>document.querySelectorAll('.tv-lane').length===6&&!document.querySelector('.tv')?.classList.contains('loading'))
 await page.locator('[data-exit]').click()
 await page.waitForFunction(()=>location.hash==='#/board'&&!document.body.classList.contains('tv-on')&&!document.fullscreenElement)
 await manager.end()
 // The wallboard must not silently clip its queue or jump back to the top on a refresh.
 for(let i=0;i<11;i++){
   const id=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage,contact_id,sizes) VALUES(?,?,'active','production',?,?)").run('TV-QUEUE-'+i,'Queue fixture '+i,contact,'{\"M\":1}').lastInsertRowid)
   db.prepare('INSERT INTO production_jobs(job_id) VALUES(?)').run(id)
   task.run(id,'Queue operation '+i,'DTF',0)
 }
 const queue=await context(owner,false),qp=queue.p
 await qp.setViewportSize({width:1280,height:620})
 await qp.goto(server.base+'/#/tv?department='+encodeURIComponent('legacy:DTF')+'&money=0')
 await qp.locator('.tv-card').filter({hasText:'Queue operation'}).first().waitFor()
 const lane=qp.locator('.tv-lane[data-stage=ready] .tv-lane-b')
 assert(await lane.evaluate(el=>el.scrollHeight>el.clientHeight&&getComputedStyle(el).overflowY==='auto'),'overflowing lane is manually scrollable')
 assert.equal(await lane.locator('.tv-more').count(),1,'server snapshot cap remains visible at the end')
 const offset=await lane.evaluate(el=>{el.focus();el.scrollTop=80;return el.scrollTop})
 assert(offset>0)
 await qp.evaluate(()=>window.__pscTvRefresh())
 assert.equal(await lane.evaluate(el=>el.scrollTop),offset,'snapshot preserves manual scroll')
 assert(await lane.evaluate(el=>document.activeElement===el),'snapshot preserves keyboard focus')
 await qp.mouse.move(8,8)
 await qp.locator('[data-cycle]').click()
 assert.equal(await qp.locator('[data-cycle]').getAttribute('aria-pressed'),'true')
 assert.equal(await qp.evaluate(()=>new URLSearchParams(location.hash.split('?')[1]).get('cycle')),'1')
 assert.equal(await qp.evaluate(()=>new URLSearchParams(location.hash.split('?')[1]).get('money')),'0')
 if(process.env.PSC_DAY_SCREENSHOTS){const dir=process.env.PSC_DAY_SCREENSHOTS;mkdirSync(dir,{recursive:true});await qp.screenshot({path:join(dir,'wallboard-scoped.png')})}
 await qp.waitForFunction(old=>document.querySelector('.tv-lane[data-stage=ready] .tv-lane-b')?.scrollTop!==old,offset,{timeout:16000})
 await qp.mouse.move(8,8)
 await qp.locator('[data-department]').selectOption('route:sewing')
 await qp.locator('.tv-card').filter({hasText:'Route fixture operation'}).waitFor()
 assert.equal(await qp.evaluate(()=>new URLSearchParams(location.hash.split('?')[1]).get('cycle')),'1')
 assert.equal(await qp.locator('.tv-lane[data-stage=ready] .tv-lane-b').evaluate(el=>el.scrollTop),0)
 await qp.reload()
 await qp.locator('.tv-card').filter({hasText:'Route fixture operation'}).waitFor()
 assert.equal(await qp.locator('[data-cycle]').getAttribute('aria-pressed'),'true')
 await qp.locator('[data-cycle]').click()
 assert.equal(await qp.locator('[data-cycle]').getAttribute('aria-pressed'),'false')
 assert.equal(await qp.evaluate(()=>new URLSearchParams(location.hash.split('?')[1]).get('cycle')),null)
 await queue.end()
 const staff=await context(staffToken,true)
 await staff.p.goto(server.base+'/#/tv?department='+encodeURIComponent('legacy:DTF'))
 await staff.p.locator('.tv-card').filter({hasText:'Printing fixture operation'}).waitFor()
 await staff.p.waitForFunction(()=>document.querySelector('[data-department]')?.value==='legacy:DTF')
 assert.equal(await staff.p.locator('.tv-stat.money').count(),0)
 assert(await staff.p.locator('.tv').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'mobile board overflows')
 assert.equal(await staff.p.locator('[data-cycle]').isVisible(),false,'phone scrolls the full board instead of cycling lanes')
 // Direct link with a deleted/invalid department must not expose the global board.
 await staff.p.goto(server.base+'/#/tv?department='+encodeURIComponent('route:sewing'))
 await staff.p.locator('.tv-card').filter({hasText:'Route fixture operation'}).waitFor()
 assert.match(await staff.p.locator('.tv-scope-note').textContent(),/назначенные вам/)
 assert.match(await staff.p.locator('.tv-scope-title').textContent(),/Швейный цех/)
 await staff.p.goto(server.base+'/#/tv?department='+encodeURIComponent('legacy:missing'))
 await staff.p.locator('.tv-status').filter({hasText:'Цех недоступен. Выберите другой цех или всё производство.'}).waitFor()
 assert.equal(await staff.p.locator('.tv-card,.tv-stat.money').count(),0)
 await staff.p.locator('[data-department]').selectOption('')
 await staff.p.locator('.tv-card').filter({hasText:'Private General Title'}).waitFor()
 await staff.end()
 console.log('TV browser: full general wallboard, department selection, out-of-order real response, fullscreen retained, real refresh, return to board, scroll/keyboard focus preserved across refresh, cycling with same-scope URL and reset on scope changes, mobile deep link/invalid fallback, no external traffic.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();control?.close();rmSync(temp,{recursive:true,force:true})}
