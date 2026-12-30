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
const temp=mkdtempSync(join(tmpdir(),'eskiz-storage-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
const shotDir=process.env.PSC_STORAGE_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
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
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const write=async(path,payload)=>{const r=await fetch(server.base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(payload)});assert.equal(r.status,201);return r.json()}
 const item=(await write('catalog/items',{supplier:'PRIVATE-SUPPLIER',prices:{currency:'RUB',sale_minor:99999},article:'MAT-01',name:'Материал',kind:'raw_material',supply_mode:'mixed',unit:'kg',precision:3})).item
 const variant=(await write('catalog/items/'+item.id+'/variants',{barcodes:[{type:'EAN13',code:'0000000012348'}],sku:'MAT-A',parameters:{Материал:'Сталь'}})).variant
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const unset=(await write('catalog/items/'+item.id+'/variants',{sku:'OTHER-MAT',parameters:{Материал:'Хлопок'}})).variant
 const warehouse=(await write('inventory/warehouses',{code:'WH-BROWSER',name:'Склад тест'})).warehouse
 await write('inventory/documents',{kind:'opening',request_id:'fixture-opening-stock',reason:'Fixture',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:5000,revision:0}]})
 const demand=(await write('production-demands/job/'+job,{request_id:'fixture-demand-job',variant_id:variant.id,quantity_minor:3000,source:'from_stock',purpose:'Fixture job'})).demand

 async function openLocation(page,action,code,name,kind){
  const inside=page.locator('.sl-main [data-storage-action='+action+']');if(await inside.count())await inside.first().click();else await page.locator('[data-storage-action='+action+']').first().click()
  const form=page.locator('#sl-form');if(kind)await form.locator('[name=kind]').selectOption(kind)
  await form.locator('[name=code]').fill(code);await form.locator('[name=name]').fill(name)
  await page.locator('button[form=sl-form]').click()
  await page.locator('.sl-main h2').getByText(name,{exact:true}).waitFor()
  return page.url()
 }
 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/inventory')
 await page.locator('.inventory a[href="#/storage"]').click()
 await page.locator('#sl-warehouse').selectOption(String(warehouse.id))
 const zone=await openLocation(page,'create','A','Зона А','zone')
 const rack=await openLocation(page,'create','01','Стеллаж 01','rack')
 const first=await openLocation(page,'create','01','Ячейка 01','bin')
 assert.match(await page.locator('.sl-path').innerText(),/A \/ 01 \/ 01$/)
 await page.goto(rack)
 await page.locator('.sl-main h2').getByText('Стеллаж 01',{exact:true}).waitFor()
 const second=await openLocation(page,'create','02','Ячейка 02','bin')
 assert.match(await page.locator('.sl-path').innerText(),/A \/ 01 \/ 02$/)
 await page.locator('[data-storage-action=rename]').click();await page.locator('#sl-form input[name=name]').fill('Ячейка 02 — отбор');await page.locator('button[form=sl-form]').click();await page.locator('.sl-main h2').getByText('Ячейка 02 — отбор',{exact:true}).waitFor()
 await page.goto(first)
 await page.locator('[data-storage-action=place]').click()
 await page.locator('#sl-product-query').fill('0000000012348')
 await page.locator('#sl-product-find').click()
 await page.locator('#sl-unique button').waitFor();assert(await page.locator('button[form=sl-form]').isDisabled());await page.locator('#sl-unique button').click()
 await page.locator('#sl-operation-note').getByText(/5/).waitFor()
 await page.locator('#sl-form [name=quantity]').fill('2,5')
 await page.locator('button[form=sl-form]').click()
 await page.locator('.sl-stock').first().getByText('MAT-A',{exact:true}).waitFor()
 assert.match(await page.locator('.sl-stock').first().innerText(),/2[.,]5/)
 assert(await page.locator('.sl-qr img').evaluate(el=>el.complete&&el.naturalWidth>0))
 await screenshot(page,'storage-desktop')
 await page.locator('[data-storage-action=move]').click()
 await page.locator('#sl-form [name=destination]').selectOption(second.split('/').pop())
 await page.locator('#sl-form [name=quantity]').fill('1,25')
 await page.locator('button[form=sl-form]').click()
 await page.locator('.sl-stock').first().getByText(/1[.,]25/).waitFor()
 await page.goto(second)
 await page.locator('[data-storage-action=remove]').click()
 await page.locator('#sl-form [name=quantity]').fill('0,25')
 await page.locator('button[form=sl-form]').click()
 await page.locator('.sl-stock').first().getByText(/1 кг/).waitFor()
 await page.goto(server.base+'/#/work-order/job/'+job)
 await page.locator('#ow-tab-production').click()
 await page.locator('a[href="#/production-demands/job/'+job+'"]').click()
 await page.locator('[data-pick]').click()
 await page.locator('#sl-picking .sl-stats').waitFor()
 assert.match(await page.locator('#sl-picking').innerText(),/Стеллаж|01 \/ 01/)
 assert.match(await page.locator('#sl-picking').innerText(),/Предварительный список/)
 await screenshot(page,'picking-desktop')
 const balance=await (await fetch(server.base+'/api/inventory/position?warehouse_id='+warehouse.id+'&variant_id='+variant.id,{headers:{Cookie:'psc_session='+owner}})).json()
 assert.equal(balance.quantity_minor,5000)
 assert.equal(balance.cell_allocated_minor,2250)
 const commandCount=db.prepare('SELECT COUNT(*) n FROM storage_commands').get().n;assert.equal(commandCount,3)
 await page.goto(server.base+'/#/inventory')
 await page.locator('.inv-row').getByText(/В ячейках: 2[.,]25/).waitFor()
 await page.locator('.inv-row').getByText(/Без адреса: 2[.,]75/).waitFor()
 await page.locator('.inventory select[name=item]').selectOption(String(item.id))
 await page.locator('.inventory select[name=variant] option[value="'+variant.id+'"]').waitFor({state:'attached'})
 await page.locator('.inventory select[name=variant]').selectOption(String(variant.id))
 await page.locator('.inventory select[name=warehouse]').selectOption(String(warehouse.id))
 await page.locator('#inv-selected').getByText(/В ячейках: 2[.,]25/).waitFor()
 await page.locator('[data-action=movement]').click()
 await page.locator('#inv-dialog-form select[name=kind]').selectOption('issue')
 await page.locator('#inv-quantity').fill('3')
 await page.locator('#inv-dialog-form textarea[name=reason]').fill('Fixture over allocated')
 await page.locator('button[form=inv-dialog-form]').click()
 await page.locator('.inv-error').getByText(/Освободите необходимое количество из ячеек/).waitFor()
 await page.locator('.modal-f [data-close]').click()
 assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_documents').get().n,1)

 await page.goto(server.base+'/#/catalog/items/'+item.id)
 await page.locator('[data-cat-action=stock-lookup][data-id="'+variant.id+'"]').click()
 await page.locator('.sl-lookup-results .sl-warehouse-balance').waitFor()
 assert.match(await page.locator('.sl-lookup-results').innerText(),/2[.,]25/)
 assert.equal(await page.locator('.sl-lookup-results').getByText(/PRIVATE-SUPPLIER/).count(),0)
 await page.locator('.sl-lookup-results a').first().click();await page.locator('.sl-main h2').waitFor()
 assert.equal(await page.locator('.sl-lookup').count(),0)
 await page.locator('#sl-lookup').click()
 await page.locator('.sl-lookup-search input').fill('OTHER-MAT');await page.locator('.sl-lookup-search button').click()
 await page.locator('[data-look-variant="'+unset.id+'"]').click()
 await page.locator('.sl-lookup-results').getByText(/Остатки на складах ещё не учтены/).waitFor()
 await page.locator('.modal-f [data-close]').click()
 await manager.end()
 const staff=await context(staffToken,true)
 await staff.p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
 await staff.p.goto(second)
 await staff.p.getByText('Storage locations',{exact:true}).first().waitFor()
 await staff.p.getByText('MAT-A',{exact:true}).first().waitFor()
 assert.equal(await staff.p.locator('[data-storage-action=place]').count(),0)
 assert(await staff.p.locator('.storage').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Storage UI overflows on mobile')
 await staff.p.locator('#sl-lookup').click()
 await staff.p.locator('.sl-lookup-search input').fill('0000000012348');await staff.p.locator('.sl-lookup-search button').click()
 await staff.p.locator('[data-look-variant="'+variant.id+'"]').click()
 await staff.p.locator('.sl-lookup-results .sl-warehouse-balance').waitFor()
 assert.equal(await staff.p.locator('.sl-lookup-results').getByText(/PRIVATE-SUPPLIER/).count(),0)
 assert(await staff.p.locator('.sl-lookup').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Lookup UI overflows on mobile')
 await screenshot(staff.p,'lookup-mobile')
 await staff.end()
 const phone=await context(staffToken,true);await phone.p.goto(second);await phone.p.locator('.sl-main h2').getByText('Ячейка 02 — отбор').waitFor();await screenshot(phone.p,'storage-mobile')
 await phone.p.goto(server.base+'/#/production-demands/job/'+job);await phone.p.locator('[data-pick]').click();await phone.p.locator('#sl-picking .sl-stats').waitFor();await screenshot(phone.p,'picking-mobile');await phone.end()
 const publicContext=await browser.newContext({serviceWorkers:'block'})
 const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};const guard=await isolateBrowser(publicContext,server.base,evidence)
 const unauth=await publicContext.newPage();await unauth.goto(second);await unauth.waitForURL(/\/login#\/storage\//)
 assert.equal(unauth.url().split('#')[1],second.split('#')[1])
 await unauth.locator('input[name=email]').fill(readDemoEmail(dest));await unauth.locator('input[name=password]').fill(password)
 await unauth.locator('#submit').click()
 await unauth.waitForURL(second);await unauth.locator('.sl-main h2').getByText('Ячейка 02').waitFor()
 await guard.close();await publicContext.close()
 assert.equal(db.prepare('SELECT COUNT(*) n FROM storage_commands').get().n,commandCount)
 console.log('Storage: real browser desktop place/move/remove, preview, balance breakdown and guarded issue, stock unchanged; mobile staff read-only and QR/login return passed.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
