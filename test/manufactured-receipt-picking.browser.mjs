import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeManufacturedReceiptFixture} from './helpers/manufactured-receipt-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeManufacturedReceiptFixture();let browser
const guards=[]
try{
 const route=await f.make(4);await f.assign(route)
 const path='/#/production-execution/'+route.d.uid,api='/production-demands/'+route.d.uid+'/execution/stock-receipts'
 const pos=(warehouse=f.destination)=>f.expect(200,'/inventory/position?warehouse_id='+warehouse.id+'&variant_id='+f.variant.id,undefined,f.manager.cookie)
 const cell=(await f.expect(201,'/storage/locations',{kind:'bin',name:'Independent zero warehouse cell',code:'MFG-VERIFY-CELL',warehouse_id:f.destination.id,parent_uid:null},f.manager.cookie)).location
 const job=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-MADE-VERIFY','Synthetic independent print order','active','new')").run().lastInsertRowid)
 const demand=(await f.post('/production-demands/job/'+job,{variant_id:f.variant.id,quantity_minor:1,source:'from_stock',purpose:'Synthetic independent picking demand'})).demand
 const snapshot=()=>Object.fromEntries(['jobs','invoices','payments','production_demands','procurement_orders'].map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
 const before=snapshot(),initialDocs=f.db.prepare('SELECT count(*) n FROM inventory_documents').get().n
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(actor,lang,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,evidence);guards.push(isolation)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:actor.cookie.slice('psc_session='.length),url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const worker=await context(f.worker,'en',true),p=worker.p
 await p.goto(f.server.base+path)
 const report=async(op,n)=>{
  const task=route.e.tasks.find(t=>t.operation_id===op).task_id
  const previous=(await f.expect(200,'/production-demands/'+route.d.uid+'/execution',undefined,f.manager.cookie)).tasks.find(t=>t.task_id===task).completed_minor
  await p.locator('[data-ex-action=start][data-task="'+task+'"]').click()
  const form=p.locator('[data-ex-finish="'+task+'"]')
  await form.locator('input').fill(String(n));await form.locator('button').click();await form.waitFor({state:'detached'})
  const execution=await f.expect(200,'/production-demands/'+route.d.uid+'/execution',undefined,f.manager.cookie)
  assert.equal(execution.tasks.find(t=>t.task_id===task).completed_minor,previous+n)
 }
 // New route has no prior reports. Employee records actual partial output from own phone.
 await report('cut',3);await report('sew',2)
 assert.equal(f.db.prepare('SELECT count(*) n FROM inventory_documents').get().n,initialDocs)
 assert.equal((await pos()).quantity_minor,0);assert.equal((await pos(f.warehouse)).quantity_minor,7)
 assert.equal(await p.locator('#ex-made-stock-receipt').count(),0)
 assert.equal((await f.expect(200,api,undefined,f.manager.cookie)).remaining_minor,2)
 const manager=await context(f.manager,'ru',false),q=manager.p
 await q.goto(f.server.base+'/#/production-demands/stock');await q.locator('.pd-row').filter({hasText:route.d.number}).locator('a[href^="#/production-execution/"]').click()
 async function receive(warehouse,n,reason){
  await q.getByRole('button',{name:'Принять готовые бланки на склад'}).click();const modal=q.getByRole('dialog',{name:'Принять готовые бланки на склад'})
  await modal.locator('#ms-warehouse').selectOption(String(warehouse.id));await modal.locator('#ms-quantity').fill(String(n));await modal.locator('#ms-reason').fill(reason)
  await modal.getByRole('button',{name:'Проверить приход'}).click();await modal.getByText('Проверьте документ',{exact:true}).waitFor();assert(await modal.locator('#ms-confirm').isDisabled())
  await modal.locator('#ms-attest').check();const result=q.waitForResponse(r=>r.url()===f.server.base+'/api'+api&&r.request().method()==='POST')
  await modal.getByRole('button',{name:'Подтвердить приход'}).click();const response=await result;assert.equal(response.status(),201)
  await modal.getByText(/Приход записан INV-/).waitFor();return {modal,body:await response.json(),request:response.request().postDataJSON()}
 }
 const first=await receive(f.destination,1,'Counted actual finished blanks');const receipt=first.body.receipt
 assert.equal((await pos()).quantity_minor,1);assert.equal((await pos()).cell_allocated_minor,0)
 const replay=await f.expect(200,api,first.request,f.manager.cookie);assert.equal(replay.receipt.document_id,receipt.document_id);assert.equal(replay.replayed,true);assert.equal((await pos()).quantity_minor,1)
 await first.modal.locator('#ms-place-new').click();const place=q.getByRole('dialog',{name:'Разместить поступивший товар'})
 await place.locator('#rp-bin').selectOption(cell.uid);await place.locator('#rp-quantity').fill('1');await place.getByRole('button',{name:'Проверить размещение'}).click();await place.locator('#rp-confirm').check();await place.getByRole('button',{name:'Подтвердить размещение'}).click();await place.locator('#rp-review [role=status]').waitFor()
 let balance=await pos();assert.deepEqual([balance.quantity_minor,balance.cell_allocated_minor,balance.unassigned_minor],[1,1,0])
 await q.locator('.modal-f [data-close]').click()
 // The newly received and placed SKU is actually available to a separate demand.
 await q.goto(f.server.base+'/#/production-demands/job/'+job);await q.locator('a[href="#/warehouse-picks?demand='+demand.uid+'"]').click()
 const pick=q.locator('#pk-create form');await pick.locator('[name=warehouse]').selectOption(String(f.destination.id));await pick.locator('[name=assigned]').selectOption(String(f.worker.id));await pick.locator('[data-pk-qty="0"]').fill('1');await pick.locator('[name=reason]').fill('Reserve the manufactured blank for separate order');await pick.locator('[type=submit]').click()
 await q.waitForURL(/#\/warehouse-picks\/[a-f0-9-]{36}$/);await q.locator('.pk-card .pk-task').first().waitFor()
 balance=await pos();assert.deepEqual([balance.quantity_minor,balance.cell_allocated_minor,balance.reserved_minor],[1,1,1])
 const pickUrl=q.url();await p.goto(pickUrl);await p.locator('[data-pk-action=pick]').click();await p.locator('#pk-command [name=actual]').fill('1');await p.locator('#pk-command [name=reason]').fill('Picked manufactured blank');await p.locator('button[form=pk-command]').click();await p.locator('.pk-unit').waitFor()
 balance=await pos();assert.deepEqual([balance.quantity_minor,balance.cell_allocated_minor,balance.reserved_minor,balance.allocated_minor],[1,0,0,1]);assert.equal(f.db.prepare('SELECT sum(quantity_minor) n FROM handling_current WHERE demand_id=?').get(demand.id).n,1)
 // Independent second receipt into known warehouse, reversal and resulting hold.
 await q.goto(f.server.base+path);const second=await receive(f.warehouse,1,'Counted second blank');const receipt2=second.body.receipt
 const physical=await pos(f.warehouse);assert.equal(physical.quantity_minor,8)
 await second.modal.locator('.modal-f [data-close]').click()
 await f.post('/inventory/documents/'+receipt2.document_id+'/reverse',{reason:'Second receipt physical mismatch',lines:[{warehouse_id:f.warehouse.id,variant_id:f.variant.id,revision:physical.revision}]})
 assert.equal((await pos(f.warehouse)).quantity_minor,7);assert.equal((await pos()).quantity_minor,1)
 await p.goto(f.server.base+path);await report('sew',1)
 const held=await f.expect(200,api,undefined,f.manager.cookie);assert.equal(held.reason,'manufactured_receipt_reversed');assert.equal(held.accepted_minor,2);assert.equal(held.proven_minor,3)
 await f.expect(409,api+'/preview',{warehouse_id:f.warehouse.id,quantity_minor:1,reason:'Do not recount a reversed receipt'},f.manager.cookie)
 const replay2=await f.expect(200,api,second.request,f.manager.cookie);assert.equal(replay2.replayed,true);assert.equal(replay2.receipt.document_id,receipt2.document_id)
 assert.equal(f.db.prepare('SELECT count(*) n FROM inventory_documents').get().n,initialDocs+3);assert.equal(f.db.prepare('SELECT count(*) n FROM manufactured_stock_receipts WHERE demand_id=?').get(route.d.id).n,2)
 assert.deepEqual(snapshot(),before,'Manufacturing acceptance and picking cannot rewrite unrelated customer or commercial documents')
 await q.getByRole('button',{name:'Принять готовые бланки на склад'}).click();await q.getByText('Один из приходов сторнирован. Новая прямая приёмка заблокирована до ручной сверки.',{exact:true}).waitFor();await q.locator('#ms-history summary').click();await q.locator('#ms-history').getByText(/Приход сторнирован INV-/).waitFor();assert(await q.locator('#ms-preview').isDisabled())
 await worker.end();await manager.end()
 console.log('Manufactured route → employee partial output → manager reviewed physical receipt and exact replay → placement → independent order reservation and actual pick → second receipt reversal holds further output: RU/EN Chromium PASS')
}finally{for(const guard of guards)await guard.close();await browser?.close();await f.close()}
