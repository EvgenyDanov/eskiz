import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeIdentityFixture} from './helpers/order-identity-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeIdentityFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
const snapshot=()=>JSON.stringify(['jobs','invoices','estimates','contacts'].map(t=>[t,f.db.prepare('SELECT count(*) n FROM '+t).get().n]))
const baseline=snapshot()
try{
 for(const [cookie,lang,role] of [[f.manager,'ru','manager'],[f.staff,'en','staff']]){
  const context=await browser.newContext({viewport:{width:1440,height:900},locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'}),iso=await isolateBrowser(context,f.server.base,evidence),p=await context.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  try{
   await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
   await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
   const open=async path=>{
    await p.goto(f.server.base+'/#'+path);await p.locator('#page-title').waitFor()
    await iso.waitForIdle({quietMs:500,timeoutMs:10000})
    await p.locator('#page-title').click()
   }
   await open('/invoices');await p.keyboard.press('n')
   if(role==='manager'){
    await p.locator('#di-order').waitFor();assert.equal(new URL(p.url()).hash,'#/invoices/new')
   }else{
    const menu=p.locator('.create-dialog');await menu.waitFor();assert.equal(await menu.locator('[data-create-action=invoice]').count(),0)
    assert.equal(new URL(p.url()).hash,'#/invoices');await p.keyboard.press('Escape');await menu.waitFor({state:'detached'})
   }
   await open('/estimates');await p.keyboard.press('n');await p.locator('#g-picker').waitFor();assert.equal(new URL(p.url()).hash,'#/do/estimate')
   await open('/');await p.keyboard.press('n');await p.locator('#order-create').waitFor();assert.equal(new URL(p.url()).hash,'#/do/job')
   await open('/');await p.keyboard.press('?');await p.locator('.kbd-card').waitFor()
   assert.match(await p.locator('.kbd-card').innerText(),lang==='ru'?/Создать заказ, счёт или другой документ/:/Create \(order \/ invoice \/ other document/)
   await p.keyboard.press('Escape');assert.equal(await p.locator('.kbd-card').count(),0)
   assert.deepEqual(errors,[])
  }finally{await iso.close();await context.close()}
 }
 assert.equal(snapshot(),baseline);assert.deepEqual(evidence.blockedRequests,[]);assert.deepEqual(evidence.networkErrors,[])
 console.log('PASS contextual n: actual order / invoice / quote editors; unauthorized invoice shortcut opens role-filtered directory; localized help; no writes.')
}finally{await browser.close();await f.close()}
