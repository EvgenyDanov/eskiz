import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeManufacturedReceiptFixture} from './helpers/manufactured-receipt-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeManufacturedReceiptFixture();let browser
try{
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(actor,lang,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:actor.cookie.slice('psc_session='.length),url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const path='/#/production-execution/'+f.route.d.uid
 const ru=await context(f.manager,'ru',false),p=ru.p
 await p.goto(f.server.base+'/#/production-demands/stock')
 await p.locator('.pd-row').filter({hasText:f.route.d.number}).locator('a[href^="#/production-execution/"]').click()
 await p.getByRole('button',{name:'Принять готовые бланки на склад'}).click()
 await p.getByText('Отчитано годных изделий',{exact:true}).waitFor()
 const modal=p.getByRole('dialog',{name:'Принять готовые бланки на склад'})
 await modal.locator('#ms-warehouse').selectOption(String(f.warehouse.id))
 await modal.locator('#ms-quantity').fill('2');await modal.locator('#ms-reason').fill('Фактически пересчитано на складе')
 await modal.getByRole('button',{name:'Проверить приход'}).click()
 await modal.getByText('Проверьте документ',{exact:true}).waitFor();assert(await modal.locator('#ms-confirm').isDisabled())
 await modal.locator('#ms-attest').check();await modal.getByRole('button',{name:'Подтвердить приход'}).click()
 await modal.getByText(/Приход записан INV-/).waitFor()
 await modal.getByRole('button',{name:'Разместить поступивший товар'}).last().click()
 const place=p.getByRole('dialog',{name:'Разместить поступивший товар'})
 await place.locator('#rp-bin').selectOption(f.cell.uid);await place.locator('#rp-quantity').fill('1')
 await place.getByRole('button',{name:'Проверить размещение'}).click()
 await place.locator('#rp-confirm').check();await place.getByRole('button',{name:'Подтвердить размещение'}).click()
 await place.locator('#rp-review [role=status]').waitFor()
 let s=await f.expect(200,'/inventory/position?warehouse_id='+f.warehouse.id+'&variant_id='+f.variant.id,undefined,f.manager.cookie)
 assert.deepEqual([s.quantity_minor,s.cell_allocated_minor],[9,1]);await ru.end()
 const en=await context(f.manager,'en',true),q=en.p
 await q.goto(f.server.base+path);await q.getByRole('button',{name:'Receive manufactured stock'}).click()
 const m=q.getByRole('dialog',{name:'Receive manufactured stock'});await m.getByText('Unreceived reported output',{exact:true}).waitFor()
 await m.locator('#ms-warehouse').selectOption(String(f.destination.id));await m.locator('#ms-quantity').fill('1');await m.locator('#ms-reason').fill('Physically counted')
 await m.getByRole('button',{name:'Review receipt'}).click();await m.getByText('Review the document',{exact:true}).waitFor()
 await m.locator('#ms-attest').check();await m.getByRole('button',{name:'Confirm stock receipt'}).click();await m.getByText(/Receipt recorded INV-/).waitFor()
 s=await f.expect(200,'/inventory/position?warehouse_id='+f.destination.id+'&variant_id='+f.variant.id,undefined,f.manager.cookie);assert.equal(s.quantity_minor,1)
 await m.getByText('No new reported good output is available for receipt.',{exact:true}).waitFor()
 assert(await m.locator('#ms-preview').isDisabled());await en.end()
 const staff=await context(f.worker,'en',true);await staff.p.goto(f.server.base+path);await staff.p.locator('.ex-task').first().waitFor();assert.equal(await staff.p.locator('#ex-made-stock-receipt').count(),0);await staff.end()
 console.log('Manufactured receipt actual Chromium RU desktop receive/place, EN mobile remaining receipt and employee guard PASS')
}finally{await browser?.close();await f.close()}
