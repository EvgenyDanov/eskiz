import assert from 'node:assert/strict'
import {assertStyledFields} from './browser/input-appearance.mjs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makeBinReturnFixture} from './helpers/handling-bin-return-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeBinReturnFixture();let browser
try{
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(cookie,lang,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,evidence)
  await c.addInitScript(mobile=>localStorage.setItem('psc-theme',mobile?'dark':'light'),mobile)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  const token=cookie.match(/psc_session=([^;]+)/)[1]
  await c.addCookies([{name:'psc_session',value:token,url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 for(const [lang,mobile,qty] of [['ru',false,2],['en',true,4]]){
  const c=await context(f.manager.cookie,lang,mobile),p=c.p
  await p.goto(f.server.base+'/#/handling-units/'+f.unitId)
  const panel=p.locator('#hu-bin-return'),button=panel.locator('#hu-return-bin')
  await button.waitFor();assert.match(await panel.innerText(),lang==='ru'?/Возврат в ячейку/:/Return to storage bin/)
  await button.click();await p.locator('#hbr-cell option[value="'+f.b.uid+'"]').waitFor({state:'attached'})
 await assertStyledFields(p.locator('#hbr-inputs'),{count:4});assert(await p.locator('#hbr-confirm').isHidden())
  await p.locator('#hbr-cell').selectOption(f.b.uid);await p.locator('#hbr-qty').fill(String(qty));await p.locator('#hbr-reason').fill('Observed return')
  await p.locator('#hbr-preview').click()
  await p.locator('#hbr-confirm').waitFor({state:'visible'})
 assert(await p.locator('#hbr-confirm input[type=checkbox]').evaluateAll(nodes=>nodes.every(x=>{const r=x.getBoundingClientRect();return !x.classList.contains('input')&&r.width>=16&&r.width<=22&&r.height>=16&&r.height<=22})))
  assert(await p.locator('#hbr-apply').isDisabled())
  await p.locator('#hbr-physical').check();assert(await p.locator('#hbr-apply').isDisabled())
  await p.locator('#hbr-fit').check();assert.equal(await p.locator('#hbr-apply').isDisabled(),false)
  assert(await p.locator('#hbr-root').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Return dialog overflows')
  if(lang==='ru'){
   let sent=null,attempts=0
   await p.route('**/api/handling-bin-returns',async route=>{
    const data=route.request().postDataJSON();attempts++
    if(attempts===1){sent=data;const committed=await route.fetch();assert.equal(committed.status(),201);await route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:'Synthetic response loss'})})}
    else{assert.deepEqual(data,sent);await route.continue()}
   })
   await p.locator('#hbr-apply').click()
   await p.getByRole('button',{name:'Повторить тот же запрос'}).waitFor()
   await p.locator('#hbr-apply').click();await p.locator('#hbr-root').waitFor({state:'detached'})
   assert.equal(attempts,2);await p.unroute('**/api/handling-bin-returns')
  }else{await p.locator('#hbr-apply').click();await p.locator('#hbr-root').waitFor({state:'detached'})}
  await panel.getByText('Observed return').first().waitFor()
  const summary=await f.summary();assert.equal(summary.recent[0].quantity_minor,qty)
  if(qty===4)assert.equal(summary.can_return,false)
  await c.end()
 }
 const staff=await context(f.worker.cookie,'en',true)
 await staff.p.goto(f.server.base+'/#/handling-units/'+f.unitId)
 await staff.p.locator('.pd [role=alert]').first().waitFor();assert.equal(await staff.p.locator('#hu-return-bin').count(),0);await staff.end()
 console.log('Return-to-bin Chromium RU desktop and EN mobile, partial/full quantity, explicit confirmation, history and staff protection; no external traffic.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
