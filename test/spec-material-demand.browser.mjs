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
const temp=mkdtempSync(join(tmpdir(),'eskiz-spec-demand-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer(),secrets=[]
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
 const staffToken='fixture-spec-demand-staff';secrets.push(staffToken)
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
 await shell.locator('#save-and-fill').click()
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

 // The candidate panel is available only after the current version was manually approved.
 const panel=page.locator('.ow-smd')
 await panel.getByRole('button',{name:'Проверить потребности',exact:true}).click()
 const forms=panel.locator('[data-smd-form]');await forms.first().waitFor({state:'attached'})
 await panel.locator('.ow-smd-review summary').first().click()
 assert.equal(await forms.count(),2)
 const first=forms.first()
 assert.match(await panel.locator('.ow-smd-position').first().innerText(),/LINE-M/)
 assert.match(await panel.locator('.ow-smd-position').first().innerText(),/Количество: 5 шт./)
 await panel.scrollIntoViewIfNeeded();await shot(page,'material-demands-desktop')
 await page.setViewportSize({width:390,height:844})
 assert(await panel.evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 await shot(page,'material-demands-mobile')
 const counts=()=>JSON.stringify(['invoices','payments','estimates','inventory_documents','inventory_positions','production_execution_plans'].map(name=>db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()))
 const before=counts(),nBefore=db.prepare('SELECT COUNT(*) n FROM production_demands WHERE job_id=?').get(job.id).n
 await first.locator('[name=source]').selectOption('manufactured')
 await first.locator('[name=reason]').fill('Проверено по согласованному ТЗ')
 await first.locator('[name=verified]').check()
 await first.getByRole('button',{name:'Создать потребность',exact:true}).click()
 await panel.getByText('Потребность создана.',{exact:false}).waitFor()
 assert.equal(db.prepare('SELECT COUNT(*) n FROM production_demands WHERE job_id=?').get(job.id).n,nBefore+1)
 assert.equal(counts(),before);assert.equal(await forms.count(),1)
 await panel.getByText('С этой позицией уже связана потребность.',{exact:true}).waitFor()
 // An approved, current version is linked to the exact SKU and quantity. A live edit invalidates preview.
 const linked=db.prepare('SELECT * FROM production_demands WHERE job_id=?').get(job.id)
 assert.equal(linked.variant_id,m.id);assert.equal(linked.quantity_minor,5)
 const editor=await call('jobs/'+job.id+'/line-editor')
 const lines=editor.rows.map(r=>({source_index:r.source_index,description:r.description,garment:r.garment,sizes:r.sizes}))
 await call('jobs/'+job.id,{line_sizes_base:editor.base,line_sizes:lines.map((l,i)=>i===1?{...l,sizes:{L:8}}:l)},200,'PUT')
 await panel.getByRole('button',{name:'Проверить заново',exact:true}).click()
 await panel.getByText('Эта версия больше не соответствует актуальному согласованному ТЗ.',{exact:false}).waitFor()
 assert.equal(await forms.count(),0)
 await panel.getByRole('link',{name:'Открыть потребности заказа',exact:true}).click()
 const demandCard=page.locator('.pd-row').filter({hasText:'LINE-M'})
 await demandCard.getByText('Согласованное ТЗ изменилось.',{exact:false}).waitFor()
 await demandCard.getByText('По согласованному ТЗ · позиция 1',{exact:true}).waitFor()
 assert.equal(await demandCard.locator('a[href^="#/production-rules?demand="]').count(),0)
 assert.equal(await demandCard.getByRole('link',{name:'Проверить ТЗ',exact:true}).count(),1)
 // Record the changed other position in a new approved version. The original
 // requirement stays held until the manager's explicit reviewed continuation.
 const latest=await call(source),next=(await call(source,{base_id:latest.latest_id,source_hash:latest.source_hash,request_id:randomUUID()},200)).revision
 await call(source+'/'+next.id+'/events',{action:'submit',expected_status:'draft',hash:next.hash,request_id:randomUUID()},200)
 await call(source+'/'+next.id+'/events',{action:'approve',expected_status:'submitted',hash:next.hash,request_id:randomUUID(),source:'email',client_name:'Synthetic client',client_at:new Date().toISOString(),evidence:'Another position changed'},200)
 await demandCard.getByRole('link',{name:'Проверить ТЗ',exact:true}).click()
 const reviewPanel=page.locator('.ow-smd');await reviewPanel.getByRole('button',{name:'Проверить потребности',exact:false}).click()
 const rebind=reviewPanel.locator('[data-smd-rebind]').first();await rebind.waitFor({state:'attached'})
 await reviewPanel.locator('.ow-smd-rebind details summary').first().click()
 assert.match(await reviewPanel.locator('.ow-smd-rebind').innerText(),/ТЗ v1 → v2/)
 await rebind.locator('[name=reason]').fill('Проверено: первая позиция не изменилась')
 await rebind.locator('[name=verified]').check()
 await rebind.getByRole('button',{name:'Подтвердить продолжение',exact:true}).click()
 await reviewPanel.getByText('Работа по существующей потребности продолжена', {exact:false}).waitFor()
 assert.equal(db.prepare('SELECT count(*) n FROM spec_material_rebindings').get().n,1)
 assert.equal(db.prepare('SELECT COUNT(*) n FROM production_demands WHERE job_id=?').get(job.id).n,nBefore+1)
 assert.equal(counts(),before);assert(await reviewPanel.evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 await reviewPanel.getByRole('link',{name:'Открыть потребности заказа',exact:true}).click();await page.locator('.pd-row').filter({hasText:'LINE-M'}).getByText('По согласованному ТЗ · позиция 1',{exact:true}).waitFor()
 assert.equal(await page.locator('.pd-row').filter({hasText:'LINE-M'}).getByText('Согласованное ТЗ изменилось.',{exact:false}).count(),0)
 const staff=await context(staffToken,true)
 await staff.p.goto(server.base+'/#/work-order/job/'+job.id+'?tab=revisions')
 await staff.p.locator('.ow-sr-detail-top').waitFor()
 assert.equal(await staff.p.locator('.ow-smd').count(),0)
 await call(source+'/'+old.id+'/material-demands',undefined,403,'GET',staffToken)
 await call(source+'/'+next.id+'/material-demands/rebind',undefined,403,'GET',staffToken)
 await manager.end();await staff.end()
 console.log('Manager approved exact material requirement and reviewed continuation UI; another position changed, original requirement resumes without duplicates, stock/finance/route side effects; staff access denied.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
