import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 const {db,server,manager,worker}=f
 db.exec('UPDATE automations SET enabled=0')
 const warehouse=(await f.expect(201,'/inventory/warehouses',{code:'INLINE-PROC',name:'Synthetic warehouse'})).warehouse
 const demand=(await f.expect(201,'/production-demands/stock',{request_id:randomUUID(),variant_id:f.variant.id,quantity_minor:7,source:'purchased',purpose:'Synthetic purchase draft'})).demand
 const count=t=>db.prepare('SELECT count(*) n FROM '+t).get().n
 const snapshot=()=>Object.fromEntries(['contacts','procurement_orders','procurement_counterparties','inventory_documents','inventory_movements','invoices','payments','jobs'].map(t=>[t,count(t)]))
 browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,chromiumSandbox:false})
 async function session(who,lang,w,fn){
  const c=await browser.newContext({viewport:{width:w,height:900},isMobile:w<500,hasTouch:w<500,serviceWorkers:'block'}),ev={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(c,server.base,ev),p=await c.newPage(),errors=[],posts=[]
  p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)})
  await c.addCookies([{name:'psc_session',value:who.cookie.split('=')[1],url:server.base,httpOnly:true,sameSite:'Lax'}]);await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  try{await p.goto(server.base+'/#/procurement/demand/'+demand.uid);await fn(p,posts);await iso.waitForIdle();assert.deepEqual(errors,[]);assert.deepEqual(ev.networkErrors,[]);assert.deepEqual(ev.blockedRequests,[])}finally{await iso.close()}
 }
 await session(manager,'ru',390,async(p,posts)=>{
  await p.locator('[data-procurement-action=create]').click()
  const form=p.locator('#pc-form'),root=form.locator('#pc-new-supplier'),save=p.locator('button[form=pc-form]'),before=snapshot()
  await form.locator('select[name=warehouse]').selectOption(String(warehouse.id));await form.locator('input[name=quantity]').fill('2')
  await root.locator('summary').click();await root.locator('[data-contact-field=name]').fill('Отмена поставщика');assert(await save.isDisabled());await root.locator('[data-contact-cancel]').click();assert.deepEqual(snapshot(),before)
  await root.locator('summary').click();await root.locator('[data-contact-field=name]').fill('Поставщик на месте');await root.locator('[data-contact-field=company]').fill('Тестовая компания')
  await root.locator('[data-contact-create]').click();await form.locator('#pc-supplier-selected').waitFor()
  const id=db.prepare('SELECT id FROM contacts WHERE name=?').get('Поставщик на месте').id
  assert.match(await form.locator('#pc-supplier-selected').innerText(),new RegExp('#'+id+'\\b'))
  assert.deepEqual(snapshot(),{...before,contacts:before.contacts+1})
  assert.equal(await form.locator('select[name=warehouse]').inputValue(),String(warehouse.id));assert.equal(await form.locator('input[name=quantity]').inputValue(),'2')
  assert.equal(await form.locator('input[name=supplier_confirmed]').isChecked(),false);assert(await save.isDisabled());assert.deepEqual(posts,['/api/contacts'])
  assert(await p.locator('.modal').evaluate(e=>e.scrollWidth<=e.clientWidth+2))
  await form.locator('input[name=supplier_confirmed]').check();await save.click();await p.locator('.pc-supplier-snapshot a[href="#/contacts/'+id+'"]').waitFor()
  assert.equal(db.prepare('SELECT contact_id FROM procurement_counterparties').get().contact_id,id)
  assert.equal(count('inventory_movements'),before.inventory_movements);assert.equal(count('inventory_documents'),before.inventory_documents)
 })
 await session(worker,'ru',390,async(p,posts)=>{await p.locator('.pc-page [role=alert]').waitFor();assert.equal(await p.locator('#pc-new-supplier').count(),0);assert.deepEqual(posts,[])})
 console.log('PASS manager quick supplier, verified canonical selection SHA, separate checkbox, preserved quantity/warehouse, one contact write only before purchase draft; staff denied, no stock change.')
}finally{await browser?.close();await f.close()}
