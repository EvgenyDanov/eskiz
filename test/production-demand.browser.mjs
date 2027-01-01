/** Synthetic browser smoke, no external traffic.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/usr/bin/chromium node test/production-demand.browser.mjs
 */
import assert from 'node:assert/strict'
import {assertStyledFields} from './browser/input-appearance.mjs'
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-demand-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(built.status,0,'Isolated demo preparation failed')
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
 secrets.push(env.PSC_SECRET,password)
 env.PSC_TICK_MS='3600000'
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-BROWSER','Browser job','active','new')").run().lastInsertRowid)
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Staff','demand-browser@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='fixture-browser-staff-session';secrets.push(staffToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(staffToken,member.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const write=async(path,payload)=>{const r=await fetch(server.base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(payload)});assert.equal(r.status,201);return r.json()}
 const item=(await write('inventory/items',{article:'MAT-01',name:'Материал',kind:'raw_material',supply_mode:'mixed',unit:'kg',precision:3})).item
 const variant=(await write('inventory/items/'+item.id+'/variants',{sku:'MAT-A',parameters:{Материал:'Сталь'}})).variant
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  await c.addInitScript(mobile=>localStorage.setItem('psc-theme',mobile?'dark':'light'),mobile)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/inventory')
 await page.locator('a[href="#/production-demands/stock"]').click()
 await page.locator('#pd-add').click()
 const form=page.locator('#pd-form')
 await form.locator('#pd-item option[value="'+item.id+'"]').waitFor({state:'attached'})
 await form.locator('#pd-item').selectOption(String(item.id))
 await form.locator('#pd-variant option[value="'+variant.id+'"]').waitFor({state:'attached'})
 await form.locator('#pd-variant').selectOption(String(variant.id))
 assert.deepEqual(await form.locator('label').evaluateAll(nodes=>nodes.filter(n=>!n.htmlFor||!document.getElementById(n.htmlFor)).map(n=>n.textContent)),[])
 await form.locator('#pd-quantity').fill('1,234')
 await form.locator('#pd-source').selectOption('manufactured')
 await form.locator('#pd-purpose').fill('Пополнение <img src=x onerror=alert(1)>')
 assert.match(await form.locator('#pd-review').innerText(),/1[.,]234/)
 assert.match(await form.locator('#pd-quantity-label').innerText(),/кг/)
 await page.locator('button[form=pd-form]').click()
 await page.locator('.pd-row').waitFor({state:'visible'})
 assert.match(await page.locator('.pd-row').innerText(),/Пополнение <img src=x onerror=alert\(1\)>/)
 assert.equal(await page.locator('.pd-row img').count(),0)
 assert.match(await page.locator('.pd-row').innerText(),/1[.,]234/)
 assert.match(await page.locator('.pd-row a[href^="#/production-rules?demand="]').getAttribute('href'),/^#\/production-rules\?demand=/)
 assert.equal(await page.locator('.pd-row a[href^="#/handling-units?demand="]').count(),1)
 assert.equal(await page.locator('.pd-row a[href^="#/production-execution/"]').count(),1)
 await page.locator('.pd-row [data-cancel]').click()
 await assertStyledFields(page.locator('#pd-cancel'),{count:1})
 await page.locator('#pd-reason').fill('Потребность отменена')
 await page.locator('button[form=pd-cancel]').click()
 await page.locator('.pd-row').getByText('Отменена',{exact:true}).waitFor()
 assert.equal(await page.locator('.pd-row [data-cancel]').count(),0)
 await page.goto(server.base+'/#/work-order/job/'+job)
 await page.locator('#ow-tab-production').click()
 await page.locator('a[href="#/production-demands/job/'+job+'"]').click()
 await page.locator('#pd-add').click()
 await page.locator('#pd-item option[value="'+item.id+'"]').waitFor({state:'attached'})
 await page.locator('#pd-item').selectOption(String(item.id))
 await page.locator('#pd-variant option[value="'+variant.id+'"]').waitFor({state:'attached'})
 await page.locator('#pd-variant').selectOption(String(variant.id))
 await page.locator('#pd-quantity').fill('0.25');await page.locator('#pd-source').selectOption('from_stock');await page.locator('#pd-purpose').fill('Потребность для заказа')
 await page.locator('button[form=pd-form]').click();await page.locator('.pd-row').waitFor()
 assert.match(await page.locator('.pd-row').innerText(),/J-BROWSER/)
 await manager.end()
 const staff=await context(staffToken,true)
 await staff.p.goto(server.base+'/#/work-order/job/'+job)
 await staff.p.locator('#ow-tab-production').click()
 await staff.p.locator('a[href="#/production-demands/job/'+job+'"]').click()
 await staff.p.locator('.pd-row').waitFor()
 assert.equal(await staff.p.locator('#pd-add,[data-cancel],a[href^="#/production-rules"]').count(),0)
 assert.match(await staff.p.locator('.pd-row').innerText(),/Потребность для заказа/)
 assert(await staff.p.locator('.pd').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Demand view overflows on mobile')
 await staff.end()
 assert.equal(db.prepare('SELECT COUNT(*) n FROM production_demands').get().n,2)
 assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_documents').get().n,0)
 console.log('Production demands browser: manager job/stock create+cancel, labels, escaped content, staff 390px read-only, no external requests.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();control?.close();rmSync(temp,{recursive:true,force:true})}
