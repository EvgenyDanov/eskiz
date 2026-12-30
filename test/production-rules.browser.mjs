/** Real browser integration, isolated synthetic demo and no external network. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const tools=process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')
const {chromium}=await import(pathToFileURL(tools).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-route-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(built.status,0,'Isolated demo preparation failed')
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
 secrets.push(env.PSC_SECRET,password);env.PSC_TICK_MS='3600000'
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Staff','route-browser@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='fixture-browser-route-staff';secrets.push(staffToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(staffToken,member.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const write=async(path,payload)=>{const r=await fetch(server.base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(payload)});assert.equal(r.status,201);return r.json()}
 const item=(await write('inventory/items',{article:'ROUTE-01',name:'Материал',kind:'product',supply_mode:'mixed',unit:'piece',precision:0})).item
 const variant=(await write('inventory/items/'+item.id+'/variants',{sku:'ROUTE-A',parameters:{Материал:'Сталь'}})).variant
 const demand=(await write('production-demands/stock',{request_id:'browser-route-demand-1',variant_id:variant.id,source:'manufactured',quantity_minor:30,purpose:'Test production demand'})).demand
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/production-demands/stock')
 await page.locator('.pd-row a[href^="#/production-rules?demand="]').click()
 const field=path=>page.locator('[data-rr-path="'+path+'"]')
 const add=(a,path)=>page.locator('[data-rr-action="'+a+'"][data-rr-target="'+path+'"]').click()
 await page.locator('.rr-departments summary').click()
 const df=k=>page.locator('[data-dept-field="'+k+'"]')
 await df('code').fill('cut-center');await df('name').fill('Раскройный цех')
 await df('route_department_id').fill('cutting')
 await add('dept-create','')
 await page.locator('[data-dept-name="cut-center"]').waitFor()
 assert.equal(await page.locator('#rr-route-departments option[value="cutting"]').getAttribute('label'),'Раскройный цех (cutting)')
 await page.locator('[data-dept-name="cut-center"]').fill('Раскрой')
 await add('dept-rename','cut-center')
 await page.waitForFunction(()=>document.querySelector('#rr-route-departments option[value="cutting"]')?.label==='Раскрой (cutting)')
 await add('add-operation','operations');await field('operations.0.title').fill('Раскрой');await field('operations.0.department_id').fill('cutting');await field('operations.0.id').fill('cut')
 await add('add-operation','operations');await field('operations.1.title').fill('Печать');await field('operations.1.department_id').fill('printing');await field('operations.1.id').fill('print')
 await page.locator('.rr-operation').nth(1).locator('summary').nth(0).click()
 await add('add-condition','operations.1.when');await field('operations.1.when.0.fact').fill('method');await field('operations.1.when.0.values.0.value').fill('dtf')
 await page.locator('.rr-operation').nth(1).locator('summary').nth(1).click()
 await add('add-dependency','operations.1.requires');await field('operations.1.requires.0.operation_id').selectOption('cut');await field('operations.1.requires.0.mode').selectOption('quantity')
 await page.locator('#rr-reason').fill('Правила производства');const save=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/production/route-rules')
 await page.locator('[data-rr-action="save"]').click();assert.equal((await save).status(),201)
 await page.locator('[data-rr-path="facts.0.kind"]').waitFor()
 await field('facts.0.kind').selectOption('text');await field('facts.0.value').fill('dtf')
 const preview=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/route-preview'))
 await page.locator('[data-rr-action="preview"]').click();const response=await preview;assert.equal(response.status(),200)
 const body=await response.json();assert.equal(body.approved_spec,false);assert.equal(body.demand_uid,demand.uid);assert.equal(body.plan.nodes.length,2)
 await page.locator('.rr-node').last().waitFor();assert.equal(await page.locator('.rr-node').count(),2)
 assert.equal(body.readiness.find(x=>x.node_id.endsWith('/print')).status,'blocked')
 await field('facts.0.value').fill('screen');assert.equal(await page.locator('.rr-result').count(),0)
 await page.locator('[data-rr-action="to-advanced"]').click();const raw=await page.locator('#rr-json').inputValue();assert.equal(JSON.parse(raw).operations.length,2)
 await page.locator('#rr-json').fill('{"operations":[],"unexpected":true}');await page.locator('[data-rr-action="to-guided"]').last().click()
 assert.equal(await page.locator('#rr-json').inputValue(),'{"operations":[],"unexpected":true}')
 await page.locator('#rr-json').fill(raw);await page.locator('[data-rr-action="to-guided"]').last().click();assert.equal(await page.locator('.rr-operation').count(),2)
 await field('operations.0.title').fill('Незавершённое изменение')
 await page.locator('[data-rr-action="reload"]').click()
 await page.locator('.modal-bg [data-close]').first().click()
 assert.equal(await field('operations.0.title').inputValue(),'Незавершённое изменение')
 await page.locator('[data-rr-action="reload"]').click()
 await page.locator('.modal-bg #yes').click()
 await page.waitForFunction(()=>document.querySelector('[data-rr-path="operations.0.title"]')?.value==='Раскрой')
 await page.setViewportSize({width:390,height:844});assert(await page.locator('.rr-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Rules editor overflows on mobile')
 const fields=await page.locator('.rr-page input,.rr-page select,.rr-page textarea').evaluateAll(ns=>ns.filter(n=>!n.labels?.length||![...n.labels].some(l=>l.textContent.trim())).map(n=>n.dataset.rrPath||n.id))
 assert.deepEqual(fields,[],'Every rules editor control has an accessible label')
 await manager.end()
 const staff=await context(staffToken,true)
 await staff.p.goto(server.base+'/#/production-rules?demand='+demand.uid)
 await staff.p.locator('.rr-card [role="alert"]').waitFor();assert.equal(await staff.p.locator('[data-rr-action="save"]').count(),0)
 await staff.end()
 assert.equal(db.prepare('SELECT COUNT(*) n FROM route_rule_versions').get().n,1)
 assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_documents').get().n,0)
 console.log('Production rules browser: accessible visual editor + real save and route preview, advanced roundtrip, mobile, staff guard, no external traffic.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();control?.close();rmSync(temp,{recursive:true,force:true})}
