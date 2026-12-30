/** Synthetic browser smoke, no external traffic.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/usr/bin/chromium node test/storage-ui.browser.mjs
 */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-internal-lookup-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
const shotDir=process.env.PSC_LOOKUP_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
const screenshot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}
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
 const otherId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Second worker','picking-other@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const otherToken='fixture-picking-other-session';secrets.push(otherToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(otherToken,member.tenant_id,otherId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const write=async(path,payload)=>{const r=await fetch(server.base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(payload)});assert.equal(r.status,201);return r.json()}
 const item=(await write('catalog/items',{article:'MAT-01',name:'Материал',kind:'raw_material',supply_mode:'mixed',unit:'kg',precision:3})).item
 const variant=(await write('catalog/items/'+item.id+'/variants',{barcodes:[{type:'EAN13',code:'0000000012348'}],sku:'MAT-A',parameters:{Материал:'Сталь'}})).variant
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  if(token)await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const shop=control.prepare('SELECT slug FROM tenants WHERE id=?').get(member.tenant_id).slug
 const secondJob=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('j-browser','Other case','active','new')").run().lastInsertRowid)
 const warehouse=(await write('inventory/warehouses',{code:'WH-BROWSER',name:'Склад тест'})).warehouse
 const w2=(await write('inventory/warehouses',{code:'OTHER-WH',name:'Другой склад'})).warehouse
 await write('inventory/documents',{kind:'opening',request_id:'fixture-opening-stock',reason:'Fixture',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:5000,revision:0}]})
 const bin=(await write('storage/locations',{kind:'bin',warehouse_id:warehouse.id,parent_uid:null,code:'01',name:'Ячейка 01'})).location
 const bin2=(await write('storage/locations',{kind:'bin',warehouse_id:w2.id,parent_uid:null,code:'01',name:'Ячейка 01'})).location
 await write('storage/commands',{request_id:'fixture-place1',kind:'place',variant_id:variant.id,quantity_minor:3000,to_uid:bin.uid,to_revision:0})
 const demand=(await write('production-demands/job/'+job,{request_id:'fixture-demand-job',variant_id:variant.id,quantity_minor:4000,source:'from_stock',purpose:'PRIVATE JOB NOTES'})).demand
 await write('inventory/documents',{kind:'opening',request_id:'fixture-opening-target',reason:'Fixture target',lines:[{warehouse_id:w2.id,variant_id:variant.id,quantity_minor:0,revision:0}]})
 const legacyAlias=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('JOB-918273645','Legacy fixture','active','new')").run().lastInsertRowid)
 const transfer=(await write('warehouse-transfers',{request_id:'fixture-scan-transfer',from_warehouse_id:warehouse.id,to_warehouse_id:w2.id,variant_id:variant.id,quantity_minor:100,from_revision:1,to_revision:1,receiver_id:staffId,reason:'Synthetic transfer'})).transfer
 const hu=(await write('handling-commands',{request_id:'fixture-unit',kind:'create',reason:'Fixture',demand_uid:demand.uid,warehouse_id:warehouse.id})).units[0]
 const ownerDefect=(await write('quarantine/reports',{request_id:'fixture-owner-defect',warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:1000,reason:'OWNER PRIVATE'})).report
 const task=(await write('picking/tasks',{request_id:'fixture-pick',demand_uid:demand.uid,warehouse_id:warehouse.id,assigned_id:staffId,requested_minor:1000,allow_partial:false,reason:'PRIVATE PICK',lines:[{location_uid:bin.uid,quantity_minor:1000,stock_revision:1}]})).task
 const staffReportReq=await fetch(server.base+'/api/quarantine/reports',{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+staffToken},body:JSON.stringify({request_id:'fixture-staff-defect',warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:100,reason:'PRIVATE STAFF'})})
 assert.equal(staffReportReq.status,201);const defect=(await staffReportReq.json()).report
 const manager=await context(owner,false),page=manager.p
 async function find(p,code){await p.locator('#il-code').fill(code);await p.locator('#il-form button[type=submit]').click()}
 await page.goto(server.base+'/#/lookup')
 await find(page,'J-BROWSER')
 await page.locator('#il-result').getByText(/Найдено несколько/).waitFor()
 assert.equal(await page.locator('.il-row').count(),2)
 assert.equal(page.url(),server.base+'/#/lookup')
 await screenshot(page,'ambiguous-desktop')
 await find(page,hu.display_code)
 await page.locator('.il-row a[href="#/handling-units/'+hu.id+'"]').waitFor()
 await find(page,ownerDefect.display_code)
 await page.locator('.il-row a[href="#/quarantine/'+ownerDefect.uid+'"]').waitFor()
 assert.equal(await page.getByText('OWNER PRIVATE').count(),0)
 await page.locator('.il-row a').click();await page.locator('.q-status').waitFor()
 assert.equal(await page.locator('[data-q-action=accept]').count(),1)
 const nativeRequests=[];page.on('request',r=>nativeRequests.push(r.url()))
 await page.goto(server.base+'/#/storage/'+bin.uid+'?shop=other')
 await page.waitForURL(/#\/lookup\?code=/)
 await page.locator('#il-result [role=alert]').getByText(/другой организации/).waitFor()
 assert(!nativeRequests.some(u=>u.includes('/api/storage/locations/'+bin.uid)))
 await page.goto(server.base+'/#/storage/'+bin.uid+'?shop='+shop);await page.locator('.sl-bin').waitFor()
 await manager.end()
 const staff=await context(staffToken,true),phone=staff.p
 const lookupRequests=[];phone.on('request',r=>{if(r.url().includes('/api/internal-lookup'))lookupRequests.push(r.url())})
 await phone.goto(server.base+'/#/lookup')
 await find(phone,'01')
 await phone.locator('#il-result').getByText(/Найдено несколько/).waitFor()
 assert.deepEqual(new Set(await phone.locator('.il-row a').evaluateAll(as=>as.map(a=>a.getAttribute('href')))),new Set(['#/storage/'+bin.uid,'#/storage/'+bin2.uid]))
 await find(phone,hu.display_code);await phone.locator('#il-result').getByText(/Нет доступного точного совпадения/).waitFor()
 await find(phone,ownerDefect.display_code);await phone.locator('#il-result').getByText(/Нет доступного точного совпадения/).waitFor()
 await find(phone,defect.display_code);await phone.locator('.il-row a[href="#/quarantine/'+defect.uid+'"]').waitFor()
 assert.equal(await phone.getByText('PRIVATE STAFF').count(),0)
 await find(phone,server.base+'/#/warehouse-picks/'+task.uid)
 await phone.locator('.il-row a[href="#/warehouse-picks/'+task.uid+'"]').waitFor()
 assert.equal(await phone.getByText('PRIVATE PICK').count(),0)
 assert(await phone.locator('.il').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Lookup mobile overflow')
 await screenshot(phone,'staff-mobile')
 const secret='SYNTHETIC-NOT-A-REAL-TRACKING-TOKEN'
 const before=lookupRequests.length
 await find(phone,server.base+'/p/order-status/0123456789abcdef0123456789abcdef#k='+secret)
 await phone.locator('#il-result').getByText(/Клиентские ссылки/).waitFor()
 assert.equal(lookupRequests.length,before)
 assert(!lookupRequests.some(u=>u.includes(secret)))
 await find(phone,server.base+'/#/production/jobs/'+job+'?shop=other')
 await phone.locator('#il-result').getByText(/другой организации/).waitFor()
 assert.equal(lookupRequests.length,before)
 await phone.goto(server.base+'/#/scan')
 await phone.locator('#scan-input').fill(server.base+'/#/production/jobs/'+job+'?shop='+shop)
 await phone.locator('#scan-form button[type=submit]').click()
 await phone.waitForURL(/#\/lookup\?code=/)
 const expected='#/production/jobs/'+job+'?shop='+shop
 await phone.locator('.il-row a[href="'+expected+'"]').waitFor()
 assert.equal(await phone.locator('.il-row').count(),1)
 await phone.locator('.il-row a').click()
 await phone.waitForURL(server.base+'/'+expected);await phone.locator('.production-page').waitFor()
 assert.equal(db.prepare('SELECT count(*) n FROM job_scans WHERE job_id=?').get(job).n,0)
 assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,2)
 // Keyboard scanner sends characters plus Enter; no implicit movement.
 await phone.goto(server.base+'/#/scan');await phone.locator('#scan-input').fill('01');await phone.locator('#scan-input').press('Enter')
 await phone.waitForURL(/#\/lookup\?code=/);await phone.locator('.il-row').first().waitFor();assert.equal(await phone.locator('.il-row').count(),2)
 await phone.goto(server.base+'/#/scan');await phone.locator('#scan-legacy').check()
 await phone.locator('#scan-input').fill('918273645');await phone.locator('#scan-input').press('Enter')
 await phone.locator('[data-advance]').first().waitFor()
 assert.equal(db.prepare('SELECT count(*) n FROM job_scans WHERE job_id=?').get(legacyAlias).n,0)
 assert.equal(await phone.evaluate(()=>document.activeElement?.id),'scan-input')
 await staff.end()
 const other=await context(otherToken,true)
 await other.p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
 await other.p.goto(server.base+'/#/lookup')
 await find(other.p,'#/quarantine/'+defect.uid)
 await other.p.locator('#il-result').getByText(/No authorized exact match found/).waitFor()
 await find(other.p,'#/warehouse-picks/'+task.uid)
 await other.p.locator('#il-result').getByText(/No authorized exact match found/).waitFor()
 await other.end()
 // Browser camera pipeline with a real synthetic MediaStream track, no
 // physical camera or BarcodeDetector hardware. All lookup requests remain local.
 const camera=await context(staffToken,true),cam=camera.p
 const cameraRequests=[]
 cam.on('request',r=>cameraRequests.push({method:r.method(),url:r.url()}))
 await cam.addInitScript(()=>{
  const f=window.scanFixture={calls:0,stops:0,detects:0,codes:[],pending:false,fail:false,resolve:null,track:null}
  const createStream=()=>{const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const stream=canvas.captureStream(1),track=stream.getVideoTracks()[0];f.track=track;const stop=track.stop.bind(track);track.stop=()=>{f.stops++;stop()};return stream}
  Object.defineProperty(window,'BarcodeDetector',{configurable:true,value:class{static async getSupportedFormats(){return ['qr_code','code_128']}async detect(){f.detects++;return f.codes.map(rawValue=>({rawValue}))}}})
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{f.calls++;if(f.fail)throw new Error('synthetic denied');if(f.pending)return new Promise(resolve=>{f.resolve=()=>resolve(createStream())});return createStream()}})
  HTMLMediaElement.prototype.play=()=>Promise.resolve()
 })
 await cam.goto(server.base+'/#/scan');await cam.locator('#scan-start').waitFor()
 assert.equal(await cam.evaluate(()=>scanFixture.calls),0,'explicit camera start required')
 await cam.evaluate(()=>{scanFixture.fail=true})
 await cam.locator('#scan-start').click()
 await cam.locator('#scan-cam-hint').getByText(/Камера недоступна/).waitFor()
 await cam.evaluate(()=>{scanFixture.fail=false;scanFixture.pending=true})
 await cam.locator('#scan-start').click()
 await cam.waitForFunction(()=>!!scanFixture.resolve)
 // Cancel while permission is unresolved; late stream must be stopped.
 await cam.locator('#scan-stop').click();await cam.evaluate(()=>scanFixture.resolve());await cam.waitForFunction(()=>scanFixture.stops===1)
 assert.equal(await cam.locator('#scan-video').isVisible(),false)
 await cam.evaluate(()=>{scanFixture.pending=false;scanFixture.resolve=null;scanFixture.codes=['01','J-BROWSER']})
 await cam.locator('#scan-start').click();await cam.locator('#scan-cam-hint').getByText(/несколько кодов/).waitFor()
 assert.equal(cam.url(),server.base+'/#/scan')
 await cam.evaluate(()=>{scanFixture.codes=[];scanFixture.track.dispatchEvent(new Event('ended'))})
 await cam.locator('#scan-cam-hint').getByText(/Камера отключена/).waitFor()
 // Late permission after actual route change is cleaned up and cannot draw.
 await cam.evaluate(()=>{scanFixture.pending=true;scanFixture.resolve=null});await cam.locator('#scan-start').click();await cam.waitForFunction(()=>!!scanFixture.resolve)
 await cam.evaluate(()=>{location.hash='#/lookup'});await cam.waitForURL(server.base+'/#/lookup');await cam.evaluate(()=>scanFixture.resolve());await cam.waitForFunction(()=>scanFixture.stops===3)
 await cam.evaluate(()=>{location.hash='#/scan';scanFixture.pending=false;scanFixture.codes=['https://external.invalid/#/storage/00000000-0000-4000-8000-000000000001']})
 await cam.locator('#scan-start').click();await cam.locator('#scan-error').getByText(/другому сайту/).waitFor()
 assert.equal(cam.url(),server.base+'/#/scan')
 await cam.evaluate(code=>{scanFixture.codes=[code]},transfer.display_code)
 await cam.locator('#scan-start').click();await cam.waitForURL(/#\/lookup\?code=/)
 await cam.locator('.il-row a[href="#/warehouse-transfers/'+transfer.uid+'"]').waitFor()
 assert.equal(await cam.evaluate(()=>scanFixture.stops),5)
 assert(!cameraRequests.some(r=>r.method==='POST'&&/\/api\/(scan|storage\/commands|warehouse-transfers)/.test(r.url)))
 assert(!cameraRequests.some(r=>r.url.includes('external.invalid')))
 await camera.end()
 const unsupported=await context(staffToken,true),up=unsupported.p
 await up.addInitScript(()=>{Object.defineProperty(window,'BarcodeDetector',{configurable:true,value:undefined})})
 await up.goto(server.base+'/#/scan');await up.locator('#scan-cam-hint').getByText(/не поддерживает/).waitFor()
 assert.equal(await up.locator('#scan-start').count(),0)
 await up.locator('#scan-input').fill('01');await up.locator('#scan-input').press('Enter');await up.locator('.il-row').first().waitFor();await unsupported.end()
 const insecure=await context(staffToken,true),ip=insecure.p
 await ip.addInitScript(()=>{Object.defineProperty(window,'isSecureContext',{configurable:true,value:false});Object.defineProperty(window,'BarcodeDetector',{configurable:true,value:class{}})})
 await ip.goto(server.base+'/#/scan');await ip.locator('#scan-cam-hint').getByText(/HTTPS или localhost/).waitFor();assert.equal(await ip.locator('#scan-start').count(),0);await insecure.end()
 assert.equal(db.prepare('SELECT count(*) n FROM job_scans WHERE job_id=?').get(job).n,0)
 const guest=await context(null,true),g=guest.p
 const huHash='#/handling-units/'+hu.id+'?shop='+shop
 await g.goto(server.base+'/login'+huHash)
 await g.waitForURL(server.base+'/login'+huHash)
 await g.locator('#f-email').fill(readDemoEmail(dest));await g.locator('#f-password').fill(password);await g.locator('#submit').click()
 await g.waitForURL(server.base+'/'+huHash);await g.locator('.pd-row h2').getByText(hu.display_code,{exact:true}).waitFor()
 await guest.end()

 console.log('Internal lookup browser: manager ambiguous order/HU/DEF, staff mobile bin ambiguity and own task/defect, hidden unauthorized HU/DEF, external/public links never sent, camera permission deny/cancel/late-route cleanup, multiple labels, external rejection, native tenant guard, keyboard Enter, LAN and unsupported fallbacks, no movement.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
