/** Synthetic browser smoke, no external traffic.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/usr/bin/chromium node test/storage-ui.browser.mjs
 */
import assert from 'node:assert/strict'
import {assertStyledFields} from './browser/input-appearance.mjs'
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-storage-count-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
const shotDir=process.env.PSC_STORAGE_BATCH_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
const screenshot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(built.status,0,'Isolated demo preparation failed')
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
 secrets.push(env.PSC_SECRET,password)
 env.PSC_TICK_MS='3600000'
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Staff','storage-count-browser@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='fixture-storage-count-browser-staff-session';secrets.push(staffToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(staffToken,member.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const write=async(path,payload)=>{const r=await fetch(server.base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(payload)});assert.equal(r.status,201);return r.json()}
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,lang='ru'){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  await c.addInitScript(mobile=>localStorage.setItem('psc-theme',mobile?'dark':'light'),mobile)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }

 const w=(await write('inventory/warehouses',{name:'Count fixture',code:'COUNT-UI'})).warehouse
 const cell=(await write('storage/locations',{kind:'bin',code:'A',name:'A',warehouse_id:w.id,parent_uid:null})).location
 const uncounted=(await write('storage/locations',{kind:'bin',code:'UNCOUNTED',name:'Uncounted',warehouse_id:w.id,parent_uid:null})).location
 const item=(await write('catalog/items',{article:'COUNT-I-UI',name:'Ткань',kind:'product',unit:'kg',precision:3})).item
 const v=(await write('catalog/items/'+item.id+'/variants',{sku:'COUNT-A-UI',parameters:{}})).variant,u=(await write('catalog/items/'+item.id+'/variants',{sku:'COUNT-U-UI',parameters:{Color:'Red'}})).variant
 await write('inventory/documents',{kind:'opening',request_id:'count-ui-open',reason:'Fixture',lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:5000,revision:0}]})
 await write('storage/commands',{kind:'place',request_id:'count-ui-place',quantity_minor:3000,variant_id:v.id,to_uid:cell.uid,to_revision:0})
 const count=()=>db.prepare('SELECT count(*) n FROM storage_counts').get().n
 const physical=()=>db.prepare('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(w.id,v.id).quantity_minor
 const manager=await context(owner,false),p=manager.p
 await p.goto(server.base+'/#/storage/'+cell.uid)
 await p.locator('[data-storage-action=count]').click()
 assert.equal(await p.locator('#sl-count-rows input').inputValue(),'')
 assert(await p.locator('#sl-count-apply').isDisabled())
 await p.locator('#sl-count-reason').fill('Проверено')
 await p.locator('#sl-count-rows input').fill('2,5')
 await p.locator('#sl-count-rows select').selectOption('reconcile')
 await p.locator('#sl-count-search').fill('COUNT-U-UI')
 await p.locator('#sl-count-find').click()
 await p.locator('#sl-count-results button').filter({hasText:'COUNT-U-UI'}).click()
 await p.locator('[data-id="'+u.id+'"] input').fill('0')
 await p.locator('#sl-count-preview').click()
 await p.locator('#sl-count-confirm').waitFor()
 assert.equal(count(),0);assert(await p.locator('#sl-count-apply').isDisabled())
 assert((await p.locator('#sl-count-review').innerText()).includes('Складской остаток неизвестен'))
 assert((await p.locator('#sl-count-review').innerText()).includes('Корректировка распределения'))
 await p.locator('#sl-count-confirm').check()
 await p.locator('#sl-count-apply').click()
 await p.locator('#sl-count-done').waitFor()
 assert.equal(count(),1);assert.equal(physical(),5000)
 assert.equal(db.prepare('SELECT quantity_minor FROM storage_current WHERE location_uid=? AND variant_id=?').get(cell.uid,v.id).quantity_minor,2500)
 await p.locator('#sl-count-done').click()
 await p.locator('[data-storage-action=count-history]').click()
 await p.locator('#sl-count-history details').waitFor()
 await p.locator('#sl-count-history summary').click()
 assert((await p.locator('#sl-count-history').innerText()).includes('Проверено'))
 await p.locator('.modal-f [data-close]').click()
 await p.locator('[data-storage-action=count-report]').click()
 await p.locator('.sl-cr-row.observation').first().waitFor()
 assert.equal(await p.locator('.sl-cr-row.observation').count(),2)
 assert((await p.locator('#sl-cr-results').innerText()).includes('Складской остаток не был известен'))
 await p.locator('#sl-cr-form select[name=filter]').selectOption('unresolved');await p.locator('#sl-cr-form [type=submit]').click()
 await p.locator('[data-cr-receipt]').waitFor();assert.equal(await p.locator('.sl-cr-row.observation').count(),1)
 const ruReportPromise=p.waitForEvent('download');await p.locator('#sl-cr-export').click();const ruReport=await ruReportPromise
 const ruReportBytes=readFileSync(await ruReport.path());assert.deepEqual([...ruReportBytes.subarray(0,3)],[239,187,191]);assert(ruReportBytes.toString().includes('Код склада'));assert(ruReportBytes.toString().includes('COUNT-U-UI'));assert(!ruReportBytes.toString().includes('COUNT-A-UI'))
 await p.locator('[data-cr-receipt]').click();await p.locator('#sl-count-history details[open]').waitFor()
 assert((await p.locator('#sl-count-history').innerText()).includes('Проверено'))
 await p.locator('#sl-count-back').click();await p.locator('[data-cr-receipt]').waitFor()
 assert.equal(await p.locator('#sl-cr-form select[name=filter]').inputValue(),'unresolved')
 await p.locator('#sl-cr-form select[name=mode]').selectOption('coverage');await p.locator('#sl-cr-form select[name=filter]').selectOption('unobserved');await p.locator('#sl-cr-form [type=submit]').click()
 await p.locator('.sl-cr-row a[href="#/storage/'+uncounted.uid+'"]').waitFor();assert.equal(await p.locator('.sl-cr-row').count(),1)
 await p.locator('.sl-cr-row a').click();await p.waitForURL(server.base+'/#/storage/'+uncounted.uid);await p.locator('.sl-bin').waitFor()
 assert.equal(count(),1);assert.equal(physical(),5000)
 await p.goto(server.base+'/#/inventory');await p.locator('select[name=warehouse] option[value="'+w.id+'"]').waitFor({state:'attached'});await p.locator('select[name=warehouse]').selectOption(String(w.id))
 await p.locator('[data-action=balance-export]').click();await p.locator('#inv-export-form select[name=warehouse_id] option[value="'+w.id+'"]').waitFor({state:'attached'})
 await assertStyledFields(p.locator('#inv-export-form'),{count:3})
 assert.equal(await p.locator('#inv-export-form select[name=warehouse_id]').inputValue(),String(w.id))
 await p.locator('#inv-export-form input[name=q]').fill('COUNT-')
 const ruStockPromise=p.waitForEvent('download');await p.locator('button[form=inv-export-form]').click();const ruStock=await ruStockPromise
 const ruStockBytes=readFileSync(await ruStock.path());assert.deepEqual([...ruStockBytes.subarray(0,3)],[239,187,191]);assert(ruStockBytes.toString().includes('COUNT-A-UI'));assert(ruStockBytes.toString().includes('COUNT-U-UI'));assert(ruStockBytes.toString().includes('Неизвестен'));assert(ruStockBytes.toString().includes('5,000'))
 assert.equal(count(),1);assert.equal(physical(),5000)
 await manager.end()
 const mob=await context(owner,true,'en'),m=mob.p
 await m.goto(server.base+'/#/storage/'+cell.uid)
 await m.locator('[data-storage-action=count]').click()
 assert((await m.locator('.modal').innerText()).includes('Count this bin'))
 await m.locator('[data-observed]').fill('0')
 await m.locator('#sl-count-reason').fill('No material observed')
 await m.locator('#sl-count-preview').click()
 await m.locator('#sl-count-confirm').waitFor()
 assert((await m.locator('#sl-count-review').innerText()).includes('further investigation needed'))
 assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 await m.locator('#sl-count-confirm').check();await m.locator('#sl-count-apply').click();await m.locator('#sl-count-done').waitFor()
 assert.equal(count(),2);assert.equal(physical(),5000)
 assert.equal(db.prepare('SELECT quantity_minor FROM storage_current WHERE location_uid=? AND variant_id=?').get(cell.uid,v.id).quantity_minor,2500)
 await m.locator('#sl-count-done').click();await m.locator('[data-storage-action=count-report]').click()
 await m.locator('.sl-cr-row.observation').first().waitFor()
 assert((await m.locator('.sl-count-report').innerText()).includes('Bin count review')||await m.getByRole('dialog',{name:'Bin count review'}).count()===1)
 assert((await m.locator('#sl-cr-results').innerText()).includes('Unresolved at count'))
 assert(await m.locator('.modal').evaluate(x=>x.scrollWidth<=x.clientWidth+2),'Report fits mobile')
 await m.locator('#sl-cr-form select[name=filter]').selectOption('zero');await m.locator('#sl-cr-form [type=submit]').click();await m.locator('.sl-cr-row.observation').first().waitFor()
 assert.equal(await m.locator('.sl-cr-row.observation').count(),2)
 assert.equal(count(),2);assert.equal(physical(),5000)
 const enReportPromise=m.waitForEvent('download');await m.locator('#sl-cr-export').click();const enReport=await enReportPromise
 const enReportBytes=readFileSync(await enReport.path());assert(enReportBytes.toString().includes('Warehouse code'));assert(enReportBytes.toString().includes('Observed then'));assert(enReportBytes.toString().includes('0.000'))
 await m.locator('.modal-f [data-close]').click();await m.goto(server.base+'/#/inventory')
 await m.locator('[data-action=balance-export]').click();await m.locator('#inv-export-form select[name=warehouse_id] option[value="'+w.id+'"]').waitFor({state:'attached'})
 await assertStyledFields(m.locator('#inv-export-form'),{count:3})
 await m.locator('#inv-export-form select[name=warehouse_id]').selectOption(String(w.id));await m.locator('#inv-export-form select[name=scope]').selectOption('known')
 const enStockPromise=m.waitForEvent('download');await m.locator('button[form=inv-export-form]').click();const enStock=await enStockPromise
 const enStockBytes=readFileSync(await enStock.path());assert(enStockBytes.toString().includes('Recorded physical'));assert(enStockBytes.toString().includes('COUNT-A-UI'));assert(!enStockBytes.toString().includes('COUNT-U-UI'));assert(enStockBytes.toString().includes('5.000'))
 assert(await m.locator('.modal').evaluate(x=>x.scrollWidth<=x.clientWidth+2),'Export fits mobile')
 await mob.end()
 const employee=await context(staffToken,true),s=employee.p
 await s.goto(server.base+'/#/storage/'+cell.uid);await s.locator('.sl-bin').waitFor()
 assert.equal(await s.locator('[data-storage-action=count]').count(),0)
 assert.equal(await s.locator('[data-storage-action=count-history]').count(),0)
 assert.equal(await s.locator('[data-storage-action=count-report]').count(),0)
 await s.goto(server.base+'/#/inventory');await s.locator('.inv-readonly').waitFor();assert.equal(await s.locator('[data-action=balance-export]').count(),0)
 await employee.end()
 console.log('Count report UI: RU desktop latest/unknown filter, exact receipt and return, active uncounted addresses and drill to cell, EN mobile zero filter, actual RU and EN stock/report CSV downloads with BOM and filters, staff exports hidden, no stock mutation or external traffic.')
}catch(e){console.error(redact(String(e?.stack||e),secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
