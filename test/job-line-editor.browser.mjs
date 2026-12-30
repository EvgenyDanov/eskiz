/** Synthetic manager workflow through the actual order workspace; no real records touched.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/path/chromium node test/job-line-editor.browser.mjs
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
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-line-editor-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer(),secrets=[]
let browser,db,control
const shotDir=process.env.PSC_LINE_EDITOR_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
const shot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 secrets.push(env.PSC_SECRET,password);env.PSC_TICK_MS='3600000'
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 const member=control.prepare("SELECT * FROM members WHERE role='owner' LIMIT 1").get()
 const worker=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Staff','line-editor-worker@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='fixture-line-editor-staff';secrets.push(staffToken)
 control.prepare("INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,datetime('now','+1 hour'))").run(staffToken,member.tenant_id,worker)
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const call=async(path,body,status=body===undefined?200:201,method=body===undefined?'GET':'POST',token=owner)=>{const r=await fetch(server.base+'/api/'+path,{method,headers:{'Content-Type':'application/json',Cookie:'psc_session='+token},...(body===undefined?{}:{body:JSON.stringify(body)})});assert.equal(r.status,status);return r.json()}
 let contact,job
 const item=(await call('inventory/items',{article:'LINE-ITEM',name:'Футболка проверка',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const m=(await call('inventory/items/'+item.id+'/variants',{sku:'LINE-M',parameters:{Размер:'M',Цвет:'Красный'}})).variant
 const l=(await call('inventory/items/'+item.id+'/variants',{sku:'LINE-L',parameters:{Размер:'L',Цвет:'Синий'}})).variant
 const money=()=>JSON.stringify(['invoices','payments','estimates','inventory_documents','inventory_positions'].map(name=>db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()))
 const initialMoney=money()
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/board')
 await page.locator('#new-job').click()
 const shell=page.getByRole('dialog')
 await shell.locator('[name=title]').fill('Проверка позиций')
 await shell.locator('[name=notes]').fill('Сохранить заметку')
 await shell.locator('#job-new-customer summary').click()
 await shell.locator('#job-customer-name').fill('Клиент проверки')
 await shell.locator('#add-contact').click()
 await page.waitForFunction(()=>!document.querySelector('#job-new-customer')?.open)
 contact=db.prepare('SELECT id FROM contacts WHERE name=?').get('Клиент проверки');assert(contact)
 // Dispatch both ordinary and guided create actions in the same event loop turn.
 // The guided action must win, with one job number and no duplicate POST.
 await shell.locator('#save-and-fill').evaluate(button=>{
  const plain=button.closest('.modal-bg').querySelector('#save')
  button.click();plain.click()
 })
 await page.locator('#jle-save').waitFor()
 job=db.prepare('SELECT * FROM jobs WHERE title=?').get('Проверка позиций');assert(job)
 assert.equal(job.contact_id,contact.id);assert.equal(job.stage,'new')
 assert.equal(job.invoice_id,null);assert.equal(job.estimate_id,null)
 assert.match(await page.getByRole('dialog').innerText(),/Заказ создан/)
 await page.getByRole('dialog').getByRole('button',{name:'Позже',exact:true}).click()
 await page.locator('#jle-save').waitFor({state:'detached'})
 assert.equal(db.prepare('SELECT COUNT(*) n FROM jobs WHERE title=?').get(job.title).n,1)
 await page.reload();await page.locator('#ow-edit-lines').waitFor()
 assert.equal(await page.locator('#jle-save').count(),0)
 await page.locator('#ow-edit-lines').click()

 const line=i=>page.locator('[data-jle-row="'+i+'"]')
 async function fill(i,{sku,description,garment,size,qty,color,deco}){
  let row=line(i)
  await row.locator('[data-jle-field=description]').fill(description)
  await row.locator('[data-jle-field=garment]').fill(garment)
  await row.locator('[data-action=lookup]').click()
  await row.locator('[data-picker] input').fill(sku)
  await row.locator('[data-action=search]').click()
  const pick=row.locator('[data-pick]').filter({hasText:sku});await pick.waitFor();await pick.click()
  row=line(i)
  await row.locator('[data-size-name]').fill(size);await row.locator('[data-size-count]').fill(String(qty))
  await row.locator('details summary').click()
  await row.locator('[data-jle-field=color]').fill(color)
  await row.locator('[data-jle-field=decoration]').fill(deco)
  await row.locator('[data-jle-field=detail]').fill('Проверенный макет')
 }
 await fill(0,{sku:'LINE-M',description:'Изделие М',garment:'Швейная модель А',size:'M',qty:5,color:'Красный',deco:'DTF'})
 await page.locator('#jle-add').click()
 await fill(1,{sku:'LINE-L',description:'Изделие L',garment:'Швейная модель Б',size:'L',qty:7,color:'Синий',deco:'Screen Print'})
 assert.match(await page.locator('#jle-total').innerText(),/12/)
 await shot(page,'line-editor-desktop')
 await page.locator('#jle-save').click()
 await page.locator('.modal-bg').waitFor({state:'detached'})
 await page.locator('#ow-panel-items').getByText(/LINE-M/).waitFor()
 const read=()=>db.prepare('SELECT * FROM jobs WHERE id=?').get(job.id),stored=JSON.parse(read().line_sizes)
 assert.deepEqual(stored.map(x=>[x.catalog_variant_id,x.sku,x.color,x.decoration,x.sizes]),[[m.id,m.sku,'Красный','DTF',{M:5}],[l.id,l.sku,'Синий','Screen Print',{L:7}]])
 assert.deepEqual(JSON.parse(read().sizes),{M:5,L:7});assert.equal(read().notes,'Сохранить заметку');assert.equal(money(),initialMoney)
 const source='order-workspace/job/'+job.id+'/spec-revisions'
 async function approveUI(){
  await page.locator('[data-ow-review-spec]').click()
  const panel=page.locator('#ow-panel-revisions')
  await panel.getByRole('button',{name:'Сохранить текущий заказ как версию ТЗ'}).click()
  await panel.getByRole('button',{name:'Отметить как переданное'}).click()
  await panel.locator('[name=client_name]').fill('Клиент проверки')
  const yesterday=await page.evaluate(()=>{const d=new Date(Date.now()-86400000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)})
  await panel.locator('[name=client_at]').fill(yesterday);await panel.locator('[name=source]').selectOption('email')
  await panel.locator('[name=evidence]').fill('Синтетическое согласование')
  await panel.getByRole('button',{name:'Зафиксировать согласование'}).click()
  await panel.getByText('Согласование зафиксировано именно',{exact:false}).waitFor()
  const list=await call(source);return (await call(source+'/'+list.latest_id)).revision
 }
 const old=await approveUI();assert.deepEqual(old.snapshot.positions.map(p=>[p.catalog_variant_id,p.sku,p.decoration]),[[m.id,m.sku,'DTF'],[l.id,l.sku,'Screen Print']])
 const demand=(await call('production-demands/job/'+job.id,{request_id:randomUUID(),variant_id:m.id,quantity_minor:5,source:'manufactured',purpose:'Synthetic demand'})).demand
 await call('production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Test',operations:[{id:'cut',title:'Раскрой',department_id:'sewing',quantity:'line',requires:[]}]})
 const endpoint='production-demands/'+demand.uid+'/execution',inputs={ruleset_revision:1,facts:{},spec_revision_id:old.id,position_index:0}
 const preview=await call(endpoint+'/preview',inputs,200);assert.equal(preview.binding.position_index,0)
 await page.getByRole('tab',{name:'Изделия и макеты',exact:true}).click();await page.locator('#ow-edit-lines').click()
 await line(0).locator('details summary').click();await line(0).locator('[data-jle-field=color]').fill('Бордовый')
 // A no-op save on the second row must retain its exact technical values, not recopy by title.
 await page.setViewportSize({width:390,height:844});assert(await page.locator('.jle').evaluate(e=>e.scrollWidth<=e.clientWidth+2))
 await shot(page,'line-editor-mobile');await page.locator('#jle-save').click();await page.locator('.modal-bg').waitFor({state:'detached'})
 await page.locator('#ow-panel-items').getByText(/Бордовый/).waitFor()
 const revised=JSON.parse(read().line_sizes)
 assert.deepEqual(revised[1],stored[1]);assert.equal(revised[0].catalog_variant_id,m.id)
 const stale=await call(endpoint+'/preview',inputs,409);assert.equal(stale.code,'execution_spec_stale')
 const renewed=await approveUI();assert.equal(renewed.snapshot.positions[0].color,'Бордовый')
 assert.equal((await call(source+'/'+old.id)).revision.snapshot.positions[0].color,'Красный')
 assert.equal((await call(endpoint+'/preview',{...inputs,spec_revision_id:renewed.id},200)).binding.position_index,0)
 assert.equal(money(),initialMoney);assert.equal(db.prepare('SELECT count(*) n FROM production_execution_plans').get().n,0)
 // The separate onboarding form on mobile retains the original quick create as well as the guided path.
 await page.goto(server.base+'/#/do/job')
 await page.locator('#cp-q').fill('Клиент проверки')
 await page.locator('.cp-row[data-id="'+contact.id+'"]').click()
 await page.locator('#dj-title').fill('Guided mobile order')
 await page.locator('#dj-fill').click()
 await page.locator('#jle-save').waitFor()
 const guidedMobile=db.prepare('SELECT * FROM jobs WHERE title=?').get('Guided mobile order');assert(guidedMobile);assert.equal(guidedMobile.stage,'new')
 assert.equal(await page.getByRole('dialog').evaluate(n=>n.scrollWidth<=n.clientWidth+1),true)
 await page.getByRole('dialog').getByRole('button',{name:'Позже',exact:true}).click()
 await page.goto(server.base+'/#/do/job')
 await page.locator('#cp-q').fill('Клиент проверки')
 await page.locator('.cp-row[data-id="'+contact.id+'"]').click()
 await page.locator('#dj-title').fill('Quick mobile order');await page.locator('#dj-go').click()
 await page.locator('#edit').waitFor()
 assert.equal(await page.locator('#jle-save').count(),0)
 await manager.end()
 const staff=await context(staffToken,true)
 await staff.p.goto(server.base+'/#/work-order/job/'+job.id+'?tab=items&fill=1')
 await staff.p.locator('#ow-panel-items').getByText(/LINE-M/).waitFor()
 assert.equal(await staff.p.locator('#ow-edit-lines').count(),0);assert.equal(await staff.p.locator('#jle-save').count(),0)
 const current=await call('jobs/'+job.id+'/line-editor')
 await call('jobs/'+job.id+'/line-editor',undefined,403,'GET',staffToken)
 await call('jobs/'+job.id+'/line-editor/variants?q=LINE',undefined,403,'GET',staffToken)
 await call('jobs/'+job.id,{line_sizes_base:current.base,line_sizes:[{source_index:0,description:'forbidden',garment:'forbidden',sizes:{M:5}}]},403,'PUT',staffToken)
 await staff.end()
 // Actual converted estimate carries only explicit technical non-financial fields forward.
 const quote=await call('estimates',{contact_id:contact.id,items:[{description:'Legacy quote tee',sizes:{M:3},unit_price:12,sku:'QUOTE-LITERAL',color:'Зелёный',decoration:'Embroidery',detail:'QUOTE PRICE DETAIL'}]},200)
 await call('estimates/'+quote.id+'/approve',{},200);const converted=await call('estimates/'+quote.id+'/convert',{},200)
 const quoteRaw=JSON.parse(db.prepare('SELECT line_sizes FROM jobs WHERE id=?').get(converted.job_id).line_sizes)
 assert.equal(quoteRaw[0].sku,'QUOTE-LITERAL');assert.equal(quoteRaw[0].color,'Зелёный');assert.equal(quoteRaw[0].decoration,'Embroidery')
 assert(!Object.hasOwn(quoteRaw[0],'unit_price'));assert(!Object.hasOwn(quoteRaw[0],'detail'))
 const quoteBefore=money(),quoteEditor=await call('jobs/'+converted.job_id+'/line-editor')
 await call('jobs/'+converted.job_id,{line_sizes_base:quoteEditor.base,line_sizes:[{source_index:0,description:quoteRaw[0].description,garment:quoteRaw[0].garment,sizes:{M:4}}]},200,'PUT')
 const pkg=await call('jobs/'+converted.job_id+'/print-package');assert.equal(pkg.lines[0].sizes.M,4);assert.equal(money(),quoteBefore)
 // Old stored supplier metadata is not silently discarded and not transferred to a different garment.
 const legacyLine={description:'Old supplier item',garment:'Old supplier item',sizes:{L:2},skus:{L:'SUPPLIER-L'},sku_color:'Blue',sku_source:'S&S Activewear'}
 const legacy=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage,line_sizes,sizes) VALUES('J-LEGACY-LINES','Legacy supplier order','active','production',?,?)").run(JSON.stringify([legacyLine]),JSON.stringify({L:2})).lastInsertRowid)
 const legacyEndpoint='jobs/'+legacy,legacyEditor=await call(legacyEndpoint+'/line-editor')
 await call(legacyEndpoint,{line_sizes:[{description:legacyLine.description,garment:legacyLine.garment,sizes:{L:3}}]},409,'PUT')
 await call(legacyEndpoint,{line_sizes_base:legacyEditor.base,line_sizes:[{source_index:0,description:legacyLine.description,garment:legacyLine.garment,sizes:{L:3}}]},200,'PUT')
 const legacyStored=JSON.parse(db.prepare('SELECT line_sizes FROM jobs WHERE id=?').get(legacy).line_sizes)[0]
 assert.deepEqual(legacyStored.skus,legacyLine.skus);assert.equal(legacyStored.sku_color,legacyLine.sku_color);assert.equal(legacyStored.sizes.L,3)
 await call(legacyEndpoint,{line_sizes_base:legacyEditor.base,line_sizes:[{source_index:0,description:legacyStored.description,garment:legacyStored.garment,sizes:{L:4}}]},409,'PUT')
 const newLegacyEditor=await call(legacyEndpoint+'/line-editor')
 await call(legacyEndpoint,{line_sizes_base:newLegacyEditor.base,line_sizes:[{source_index:0,description:'Other',garment:'Other',sizes:{L:3}}]},409,'PUT')
 // A mismatched ID/SKU cannot be assigned even with a current token.
 const cur=await call('jobs/'+job.id+'/line-editor')
 await call('jobs/'+job.id,{line_sizes_base:cur.base,line_sizes:[{source_index:0,description:stored[0].description,garment:stored[0].garment,sizes:{M:5,m:1}}]},400,'PUT')
 await call('jobs/'+job.id,{line_sizes_base:cur.base,line_sizes:[{source_index:0,description:stored[0].description,garment:stored[0].garment,sizes:{M:5},catalog_variant_id:l.id,sku:m.sku}]},400,'PUT')
 console.log('Order line editor browser: real manager creates two exact catalog variants, edits metadata and preserves old approval, actual reapproval and stale proof, no money/stock changes, staff forbidden, converted quote and supplier metadata round-trip, stale edit and mismatched catalog rejected.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
