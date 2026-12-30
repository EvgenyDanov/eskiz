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
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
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
 const hu=(await write('handling-commands',{request_id:'fixture-unit',kind:'create',reason:'Fixture',demand_uid:demand.uid,warehouse_id:warehouse.id})).units[0]
 const ownerDefect=(await write('quarantine/reports',{request_id:'fixture-owner-defect',warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:1000,reason:'OWNER PRIVATE'})).report
 const task=(await write('picking/tasks',{request_id:'fixture-pick',demand_uid:demand.uid,warehouse_id:warehouse.id,assigned_id:staffId,requested_minor:1000,allow_partial:false,reason:'PRIVATE PICK',lines:[{location_uid:bin.uid,quantity_minor:1000,stock_revision:1}]})).task
 const staffReportReq=await fetch(server.base+'/api/quarantine/reports',{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+staffToken},body:JSON.stringify({request_id:'fixture-staff-defect',warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:100,reason:'PRIVATE STAFF'})})
 assert.equal(staffReportReq.status,201);const defect=(await staffReportReq.json()).report
 const manager=await context(owner,false),page=manager.p
 async function find(p,code){await p.locator('#il-code').fill(code);await p.locator('#il-form button').click()}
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
 await phone.locator('#scan-form button').click()
 await phone.waitForURL(/#\/lookup\?code=/)
 const expected='#/production/jobs/'+job+'?shop='+shop
 await phone.locator('.il-row a[href="'+expected+'"]').waitFor()
 assert.equal(await phone.locator('.il-row').count(),1)
 await phone.locator('.il-row a').click()
 await phone.waitForURL(server.base+'/'+expected)
 assert.equal(db.prepare('SELECT count(*) n FROM job_scans WHERE job_id=?').get(job).n,0)
 assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,1)
 await staff.end()
 const other=await context(otherToken,true)
 await other.p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
 await other.p.goto(server.base+'/#/lookup')
 await find(other.p,'#/quarantine/'+defect.uid)
 await other.p.locator('#il-result').getByText(/No authorized exact match found/).waitFor()
 await find(other.p,'#/warehouse-picks/'+task.uid)
 await other.p.locator('#il-result').getByText(/No authorized exact match found/).waitFor()
 await other.end()
 console.log('Internal lookup browser: manager ambiguous order/HU/DEF, staff mobile bin ambiguity and own task/defect, hidden unauthorized HU/DEF, external/public links never sent, old floor QR routes to explicit read-only choice, no movement.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
