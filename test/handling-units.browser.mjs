/** Synthetic browser smoke, no external traffic.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/usr/bin/chromium node test/handling-units.browser.mjs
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-handling-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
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
 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/work-order/job/'+job)
 await page.locator('#ow-tab-production').click()
 await page.locator('a[href="#/production-demands/job/'+job+'"]').click()
 await page.locator('.pd-row a[href^="#/handling-units?demand="]').click()
 await page.locator('#hu-create').click()
 await page.locator('#hu-warehouse option[value="'+warehouse.id+'"]').waitFor({state:'attached'})
 await assertStyledFields(page.locator('#hu-form'),{count:2})
 await page.locator('#hu-warehouse').selectOption(String(warehouse.id))
 await page.locator('#hu-reason').fill('Новая тара')
 await page.locator('button[form=hu-form]').click()
 await page.locator('.pd-row a[href^="#/handling-units/"]').click()
 await page.locator('[data-kind=pack]').click()
 await assertStyledFields(page.locator('#hu-form'),{count:2})
 await page.locator('#hu-quantity').fill('1,250')
 await page.locator('#hu-reason').fill('Укладка')
 await page.locator('button[form=hu-form]').click()
 await page.locator('.pd-row').getByText('Укладка',{exact:true}).waitFor()
 const detailURL=page.url()
 assert.match(await page.locator('.pd-row').first().innerText(),/J-BROWSER-1/)
 assert(await page.locator('img[alt="QR-код"]').evaluate(el=>el.complete&&el.naturalWidth>0))
 await page.locator('[data-kind=split]').click()
 await page.locator('#hu-quantity').fill('0,25')
 await page.locator('#hu-reason').fill('Разделение')
 await page.locator('button[form=hu-form]').click()
 await page.locator('.pd-row').getByText('Разделение',{exact:true}).waitFor()
 await page.goto(server.base+'/#/handling-units')
 await page.locator('#hu-code').waitFor();await assertStyledFields(page.locator('#hu-search'),{count:1})
 await page.locator('#hu-code').fill('J-BROWSER-2')
 await page.locator('#hu-search button').click()
 await page.locator('.pd-row').first().getByText('J-BROWSER-2',{exact:true}).waitFor()
 assert.match(await page.locator('.pd-row').first().innerText(),/0[.,]25/)

 await page.goto(server.base+'/#/work-order/job/'+job)
 const orderUnits=page.locator('[data-order-handling]');await orderUnits.locator('.ow-order-unit').first().waitFor()
 assert.equal(await orderUnits.locator('.ow-order-unit').count(),2)
 assert.match(await orderUnits.innerText(),/J-BROWSER-1/);assert.match(await orderUnits.innerText(),/J-BROWSER-2/)
 assert.equal(await orderUnits.locator('a[href$="label.svg"]').count(),2)
 await orderUnits.locator('a[href^="#/handling-units/"]').first().click();await page.locator('a[href="#/work-order/job/'+job+'"]').waitFor()
 await page.locator('a[href="#/work-order/job/'+job+'"]').click();await page.locator('[data-order-handling] .ow-order-unit').first().waitFor()
 await manager.end()
 const mobile=await context(owner,true)
 await mobile.p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
 await mobile.p.goto(detailURL)
 await mobile.p.getByText('Handling units',{exact:true}).first().waitFor()
 await mobile.p.locator('[data-kind=unpack]').waitFor()
 assert(await mobile.p.locator('.pd').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Handling UI overflows on mobile')

 // More than one page: list all units, without counting the stock replenishment unit.
 for(let i=0;i<9;i++)await write('handling-commands',{kind:'create',request_id:'fixture-order-unit-'+i,reason:'Fixture order',demand_uid:demand.uid,warehouse_id:warehouse.id})
 const stockDemand=(await write('production-demands/stock',{request_id:'fixture-stock-only',variant_id:variant.id,source:'manufactured',quantity_minor:100,purpose:'Fixture stock'})).demand
 await write('handling-commands',{kind:'create',request_id:'fixture-stock-unit',reason:'Fixture stock',demand_uid:stockDemand.uid,warehouse_id:warehouse.id})
 await mobile.p.goto(server.base+'/#/work-order/job/'+job)
 const mobileUnits=mobile.p.locator('[data-order-handling]');await mobileUnits.locator('.ow-order-unit').first().waitFor()
 assert.equal(await mobileUnits.locator('.ow-order-unit').count(),10);assert.match(await mobileUnits.innerText(),/Recorded containers: 11/)
 assert(await mobileUnits.evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Order container list overflows on mobile')
 await mobileUnits.locator('[data-units-page="2"]').click();await mobileUnits.getByText('Page 2 of 2',{exact:true}).waitFor();assert.equal(await mobileUnits.locator('.ow-order-unit').count(),1)
 await mobileUnits.locator('[data-units-refresh]').click();await mobileUnits.getByText('Page 2 of 2',{exact:true}).waitFor()
 await mobile.end()
 const staff=await context(staffToken,true)
 await staff.p.goto(detailURL)
 await staff.p.getByText('Просматривать и изменять тару могут только руководители.',{exact:true}).waitFor()
 assert.equal(await staff.p.locator('[data-kind]').count(),0)
 await staff.p.goto(server.base+'/#/work-order/job/'+job);await staff.p.locator('.ow').waitFor();assert.equal(await staff.p.locator('[data-order-handling]').count(),0)
 await staff.end()
 assert.equal(db.prepare('SELECT SUM(quantity_minor) n FROM handling_current').get().n,1250)
 assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_documents').get().n,1)
 console.log('Handling browser: RU create, pack, split, label, lookup; EN 390px mobile; staff guard; no external traffic.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();control?.close();rmSync(temp,{recursive:true,force:true})}
