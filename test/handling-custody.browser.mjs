/** Synthetic browser smoke, no external traffic.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/usr/bin/chromium node test/handling-custody.browser.mjs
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-custody-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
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
 const warehouse=(await write('inventory/warehouses',{code:'WH-BROWSER',name:'Склад тест'})).warehouse
 await write('inventory/documents',{kind:'opening',request_id:'fixture-opening-stock',reason:'Fixture',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:5000,revision:0}]})
 const demand=(await write('production-demands/job/'+job,{request_id:'fixture-demand-job',variant_id:variant.id,quantity_minor:3000,source:'from_stock',purpose:'Fixture job'})).demand
 const unit=(await write('handling-commands',{kind:'create',request_id:'fixture-unit-create',reason:'Fixture',demand_uid:demand.uid,warehouse_id:warehouse.id})).units[0]
 await write('handling-commands',{kind:'pack',request_id:'fixture-unit-pack',reason:'Fixture',unit_id:unit.id,revision:1,quantity_minor:1250})
 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/work-order/job/'+job)
 await page.locator('#ow-tab-production').click()
 await page.locator('a[href="#/production-demands/job/'+job+'"]').click()
 await page.locator('.pd-row a[href^="#/handling-units?demand="]').click()
 await page.locator('.pd-row a[href^="#/handling-units/"]').click()
 const detailURL=page.url()
 const submit=page.locator('button[form=custody-form]')
 for(const [code,name] of [['CUT','Раскрой'],['PRINT','Печать']]){
  await page.locator('[data-custody-kind=createLocation]').click()
 await assertStyledFields(page.locator('#custody-form'),{count:2})
  await page.locator('#custody-code').fill(code)
  await page.locator('#custody-name').fill(name)
  await submit.click()
  await page.locator('#custody-form').waitFor({state:'detached'})
 }
 await page.locator('[data-custody-kind=place]').click()
 let loc=page.locator('#custody-location')
 await loc.locator('option').filter({hasText:'Раскрой'}).waitFor({state:'attached'})
 await loc.selectOption({label:'CUT · Раскрой'})
 await page.locator('#custody-reason').fill('Фактическое место')
 await submit.click()
 await page.locator('[data-custody-kind=dispatch]').waitFor()
 await page.locator('[data-custody-kind=dispatch]').click()
 loc=page.locator('#custody-location')
 await loc.locator('option').filter({hasText:'Печать'}).waitFor({state:'attached'})
 await loc.selectOption({label:'PRINT · Печать'})
 await page.locator('#custody-receiver option').filter({hasText:'Staff'}).waitFor({state:'attached'})
 await page.locator('#custody-receiver').selectOption(String(staffId))
 await page.locator('#custody-reason').fill('Отправлено в печать')
 await submit.click()
 await page.locator('[data-custody-kind=return]').waitFor()
 assert.equal(await page.locator('[data-kind=pack],[data-custody-kind=receive]').count(),0)
 assert.match(await page.locator('#hu-custody').innerText(),/Ожидает приёмки/)
 const staff=await context(staffToken,true)
 await staff.p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
 await staff.p.goto(server.base+'/#/production')
 await staff.p.locator('#view a[href="#/handling-transfers/mine"]').click()
 await staff.p.locator('.pd-row a[href^="#/handling-transfers/"]').waitFor()
 await staff.p.locator('.pd-row a[href^="#/handling-transfers/"]').click()
 await staff.p.locator('[data-custody-kind=receive]').waitFor()
 // The same authorized snapshot opens when a phone opens the printed QR's unit URL.
 await staff.p.goto(detailURL)
 await staff.p.locator('[data-custody-kind=receive]').click()
 await assertStyledFields(staff.p.locator('#custody-form'),{count:2})
 await staff.p.locator('#custody-actual').fill('1.249')
 await staff.p.locator('#custody-confirm-reason').fill('Counted')
 await staff.p.locator('button[form=custody-form]').click()
 await staff.p.getByText('The counted quantity does not match the dispatch manifest. No receipt or return was recorded.',{exact:true}).waitFor()
 await staff.p.locator('#custody-actual').fill('1.250')
 await staff.p.locator('button[form=custody-form]').click()
 await staff.p.locator('.pd-row h3').getByText('J-BROWSER-1 · Received',{exact:true}).waitFor()
 assert.equal(await staff.p.locator('[data-kind=pack],[data-custody-kind=return]').count(),0)
 assert(await staff.p.locator('.pd').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Handoff UI overflows on mobile')
 await staff.end()
 await page.reload()
 await page.locator('[data-kind=pack]').waitFor()
 await page.locator('#hu-custody').getByText('По адресу',{exact:true}).waitFor()
 assert.match(await page.locator('#hu-custody').innerText(),/По адресу · Печать/)
 assert.match(await page.locator('#hu-custody').innerText(),/Подтвердить приёмку/)
 // Explicit physical return from a second dispatch. This is not a silent cancellation.
 await page.locator('[data-custody-kind=dispatch]').click()
 loc=page.locator('#custody-location')
 await loc.locator('option').filter({hasText:'Раскрой'}).waitFor({state:'attached'})
 await loc.selectOption({label:'CUT · Раскрой'})
 await page.locator('#custody-receiver option').filter({hasText:'Staff'}).waitFor({state:'attached'})
 await page.locator('#custody-receiver').selectOption(String(staffId))
 await page.locator('#custody-reason').fill('Вторая отправка')
 await submit.click()
 await page.locator('[data-custody-kind=return]').click()
 await page.locator('#custody-actual').fill('1,250')
 await page.locator('#custody-confirm-reason').fill('Физически возвращено в печать')
 await submit.click()
 await page.locator('[data-kind=pack]').waitFor()
 await page.locator('#hu-custody').getByText('По адресу',{exact:true}).waitFor()
 assert.match(await page.locator('#hu-custody').innerText(),/По адресу · Печать/)
 assert.match(await page.locator('#hu-custody').innerText(),/Физически возвращено в печать/)
 await manager.end()
 assert.equal(db.prepare('SELECT quantity_minor FROM handling_current WHERE id=?').get(unit.id).quantity_minor,1250)
 assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_documents').get().n,1)
 console.log('Custody browser: RU addresses, place and dispatch; EN 390px designated staff receives on QR link; mismatch rejected; explicit physical return; stock unchanged.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();control?.close();rmSync(temp,{recursive:true,force:true})}
