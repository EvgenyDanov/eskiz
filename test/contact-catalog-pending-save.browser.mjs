/** Real workspace and form journeys using a disposable synthetic demo. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-pending-editor-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser
const secrets=[]
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:120000});assert.equal(built.status,0,built.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET)
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();secrets.push(password)
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const cookie=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(cookie)
 const read=async path=>{const r=await fetch(server.base+path,{headers:{Cookie:'psc_session='+cookie}});assert(r.ok,path+' '+r.status);return r.json()}
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const lang='ru',width=360,theme='light'
 const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},guard=await isolateBrowser(context,server.base,evidence)
 await context.addCookies([{name:'psc_session',value:cookie,url:server.base,httpOnly:true,sameSite:'Lax'}])
 await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
 const p=await context.newPage(),errors=[]
 p.on('pageerror',e=>errors.push(String(e.message||e)))
 async function delayedRefusal(path,method,formSelector,saveSelector,fieldSelector,expected){
  let entered,release
  const arrived=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve)
  const pattern='**'+path
  const handler=async route=>{if(route.request().method()!==method)return route.continue();entered();await gate;await route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'Synthetic delayed refusal'})})}
  await p.route(pattern,handler)
  try{
   await p.locator(saveSelector).click();await arrived
   const form=p.locator(formSelector),heading=p.locator('.modal-bg .modal-h h3')
   assert.equal(await form.evaluate(el=>el.inert&&el.getAttribute('aria-busy')==='true'),true)
   assert.equal(await p.locator(saveSelector).isDisabled(),true)
   assert.equal(await p.locator('.modal-bg [data-close]').evaluateAll(nodes=>nodes.every(el=>el.disabled)),true)
   assert.equal(await heading.evaluate(el=>el===document.activeElement),true)
   await p.keyboard.press('Escape');await p.keyboard.press('Tab');assert.equal(await heading.evaluate(el=>el===document.activeElement),true)
   await p.locator('.modal-bg').evaluate(el=>el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true})))
   await p.locator('.modal-bg [data-close]').first().evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})))
   const field=form.locator(fieldSelector)
   await field.evaluate(el=>el.focus());await p.keyboard.type('UNSAVED')
   assert.equal(await field.inputValue(),expected,'pending snapshot cannot change from keyboard input')
   assert.equal(await form.count(),1,'Escape/backdrop/close must not discard pending draft')
  }finally{release()}
  await p.locator(formSelector+' [role=alert]:visible').waitFor()
  assert.equal(await p.locator(formSelector).evaluate(el=>!el.inert&&el.getAttribute('aria-busy')!=='true'),true)
  assert.equal(await p.locator(saveSelector).isEnabled(),true)
  assert.equal(await p.locator('.modal-bg [data-close]').evaluateAll(nodes=>nodes.every(el=>!el.disabled)),true)
  assert.equal(await p.locator(formSelector+' '+fieldSelector).inputValue(),expected)
  await p.unroute(pattern,handler)
 }
 await p.goto(server.base+'/#/contacts');await p.locator('#new-c').click();await p.locator('#customer-name').fill('Pending contact')
 await delayedRefusal('/api/contacts','POST','#contact-edit-form','#save','[name=name]','Pending contact')
 await p.locator('#customer-name').fill('Retry contact')
 const contactSaved=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/contacts'));await p.locator('#save').click();const contactResponse=await contactSaved;assert.equal(contactResponse.status(),200)
 const contact=await contactResponse.json();assert.equal((await read('/api/contacts/'+contact.id)).contact.name,'Retry contact')
 await p.goto(server.base+'/#/catalog');await p.locator('[data-cat-action=add]').first().click();const form='#cat-dialog-form'
 await p.locator(form+' [name=name]').fill('Pending item');await p.locator(form+' [name=article]').fill('SYN-PENDING-01')
 await delayedRefusal('/api/catalog/items','POST',form,'button[form=cat-dialog-form]','[name=name]','Pending item')
 await p.locator(form+' [name=name]').fill('Retry item')
 const itemSaved=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/catalog/items'));await p.locator('button[form=cat-dialog-form]').click();const itemResponse=await itemSaved;assert.equal(itemResponse.status(),201)
 const item=(await itemResponse.json()).item;assert.equal((await read('/api/catalog/items/'+item.id)).item.name,'Retry item')
 await p.locator(form).waitFor({state:'detached'})
 // With no pending save, both ordinary Escape and Close still work.
 await p.goto(server.base+'/#/catalog');await p.locator('[data-cat-action=add]').first().click();await p.locator(form).waitFor();await p.keyboard.press('Escape');await p.locator(form).waitFor({state:'detached'})
 await p.goto(server.base+'/#/team');await p.locator('.ca-custom-accounts').waitFor()
 const clipped=await p.locator('.ca-custom-accounts').evaluate(root=>[...root.querySelectorAll('h2,button,a[href],input,select')].filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility==='visible').filter(el=>{const r=el.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1}).map(el=>el.textContent))
 assert.deepEqual(clipped,[],'all controls of custom accounts fit the 360px Russian screen')
 await guard.waitForIdle();await guard.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()
 console.log('PASS pending contact and item save: no edits or close during request, error unlocks and preserves data, exact real retry, modal keyboard restored, custom accounts fit 360px RU')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
