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
const temp=mkdtempSync(join(tmpdir(),'eskiz-receipt-placement-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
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
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Staff','receipt-placement-browser@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='fixture-receipt-placement-browser-staff-session';secrets.push(staffToken)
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

 const w=(await write('inventory/warehouses',{name:'Placement fixture',code:'PLACEMENT-WH'})).warehouse
 const cell=(await write('storage/locations',{kind:'bin',code:'PLACEMENT-BIN',name:'Fixture',warehouse_id:w.id,parent_uid:null})).location
 const item=(await write('inventory/items',{article:'PLACE-I',name:'Fixture placement',kind:'product',unit:'kg',precision:3,supply_mode:'purchased'})).item
 const v=(await write('inventory/items/'+item.id+'/variants',{sku:'PLACE-V',parameters:{}})).variant
 await write('inventory/documents',{kind:'opening',request_id:'fixture-place-opening',reason:'Fixture baseline',lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:5000,revision:0}]})
 const manager=await context(owner,false),p=manager.p
 await p.goto(server.base+'/#/inventory')
 await p.locator('#inv-search input').fill('PLACE-I');await p.locator('#inv-search button').click()
 const itemSelector=p.locator('select[name=item]')
 await itemSelector.locator('option[value="'+item.id+'"]').waitFor({state:'attached'});await itemSelector.selectOption(String(item.id))
 const variantSelector=p.locator('select[name=variant]')
 await variantSelector.locator('option[value="'+v.id+'"]').waitFor({state:'attached'});await variantSelector.selectOption(String(v.id))
 const warehouseSelector=p.locator('select[name=warehouse]')
 await warehouseSelector.locator('option[value="'+w.id+'"]').waitFor({state:'attached'});await warehouseSelector.selectOption(String(w.id))
 await p.locator('[data-action=movement]').click()
 await p.locator('.modal [name=quantity]').fill('2')
 await p.locator('.modal [name=reason]').fill('Receipt fixture')
 await p.locator('.modal [type=submit]').click()
 await p.locator('#rp-bin option[value="'+cell.uid+'"]').waitFor({state:'attached'})
 await assertStyledFields(p.locator('#rp-fields'),{count:4})
 assert.equal(db.prepare("SELECT count(*) n FROM inventory_documents WHERE kind='receipt'").get().n,1)
 assert.equal(db.prepare('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(w.id,v.id).quantity_minor,7000)
 await p.locator('#rp-bin').selectOption(cell.uid);await p.locator('#rp-quantity').fill('1')
 await p.locator('#rp-preview').click();await p.locator('#rp-confirm').waitFor()
 assert.equal(db.prepare('SELECT count(*) n FROM receipt_placements').get().n,0)
 await p.locator('#rp-confirm').check();await p.locator('#rp-apply').click();await p.locator('#rp-review [role=status]').waitFor()
 assert.equal(db.prepare('SELECT quantity_minor FROM storage_current WHERE location_uid=? AND variant_id=?').get(cell.uid,v.id).quantity_minor,1000)
 assert.equal(db.prepare('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(w.id,v.id).quantity_minor,7000)
 await p.locator('.modal-f [data-close]').click();await p.locator('[data-action=receipt-placement]').first().click();await p.locator('#rp-line-stats').waitFor()
 assert((await p.locator('#rp-line-stats').innerText()).includes('1'))
 await p.locator('.modal-f [data-close]').click();await manager.end()
 const phone=await context(owner,true,'en'),m=phone.p;await m.goto(server.base+'/#/inventory');await m.locator('[data-tab=journal]').click()
 await m.locator('[data-action=receipt-placement]').first().click();await m.locator('#rp-bin option[value="'+cell.uid+'"]').waitFor({state:'attached'})
 await assertStyledFields(m.locator('#rp-fields'),{count:4});await m.locator('.modal-f [data-close]').click();await phone.end()
 const staff=await context(staffToken,true,'en'),s=staff.p;await s.goto(server.base+'/#/inventory');await s.locator('[data-tab=journal]').click();await s.locator('.inventory').waitFor()
 assert.equal(await s.locator('[data-action=receipt-placement]').count(),0);await staff.end()
 console.log('Ordinary receipt UI: actual receipt, distinct review, allocation only, history reopen and staff hidden.')
}catch(e){console.error(redact(String(e?.stack||e),secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
