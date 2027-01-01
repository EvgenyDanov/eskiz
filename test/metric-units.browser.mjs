import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const project=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-units-browser-')),dest=join(temp,'demo')
const server=await createHttpTestServer();let browser,context,isolation
const secrets=[]
const near=(a,b)=>assert(Math.abs(Number(a)-b)<1e-8, String(a)+' != '+b)
try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:project,encoding:'utf8',timeout:120000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
  secrets.push(password,env.PSC_SECRET)
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})})
  assert.equal(login.status,200)
  const session=login.headers.getSetCookie().find(c=>c.startsWith('psc_session='))?.split(';')[0].slice('psc_session='.length)
  assert(session);secrets.push(session)
  browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
  context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};isolation=await isolateBrowser(context,server.base,evidence)
  await context.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'))
  let page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message))
  const api=async(path,method='GET',body)=>{const r=await context.request.fetch(server.base+path,{method,...(body===undefined?{}:{data:body})});assert.equal(r.status(),200,await r.text());return r.json()}
  await api('/api/settings','PUT',{locale:'ru-RU',dtf_sheet_width:22,dtf_price_per_inch:.95})
  await page.goto(server.base+'/#/dtf')
  await page.locator('#gs-w').waitFor();near(await page.locator('#gs-w').inputValue(),25.4);near(await page.locator('#gs-h').inputValue(),30.48);near(await page.locator('#gs-g').inputValue(),.635)
  assert.match(await page.locator('#gs-out').innerText(),/см/)
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=300;c.height=300;const ctx=c.getContext('2d');ctx.fillStyle='#ff0000';ctx.fillRect(0,0,300,300);return c.toDataURL('image/png').split(',')[1]})
  await page.locator('#dtf-file').setInputFiles({name:'metric-fixture.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  await page.locator('#dtf-w').waitFor({state:'visible'})
  await page.locator('#dtf-w').fill('25.4');await page.locator('#dtf-h').waitFor();near(await page.locator('#dtf-h').inputValue(),25.4)
  assert.match(await page.locator('#dtf-quality').innerText(),/см/)
  await page.locator('#dtf-apply').click();await page.locator('#dtf-dl').waitFor({state:'visible'})
  assert.match(await page.locator('#dtf-stats').innerText(),/3000×3000/)
  await page.goto(server.base+'/#/gangsheet');await page.locator('#gsb-gap').waitFor();near(await page.locator('#gsb-gap').inputValue(),.635)
  await page.locator('#gsb-file').setInputFiles({name:'metric-fixture.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  await page.locator('[data-f=w]').waitFor();near(await page.locator('[data-f=w]').inputValue(),25.4)
  assert.match(await page.locator('#gsb-facts').innerText(),/см/)
  await page.goto(server.base+'/#/studio');await page.locator('#st-t-roll').waitFor()
  await page.locator('#st-t-roll').click();await page.locator('#st-rw').waitFor();near(await page.locator('#st-rw').inputValue(),55.88);near(await page.locator('#st-gap').inputValue(),.635)
  await page.locator('#st-rw').fill('50.8');await page.locator('#st-rw').blur();near(await page.locator('#st-rw').inputValue(),50.8)
  await page.locator('#st-t-art').click();await page.locator('#st-in').setInputFiles({name:'metric-studio.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  await page.locator('.st-lines').waitFor();assert.match(await page.locator('.st-lines').innerText(),/см/);assert.match(await page.locator('.st-lines').innerText(),/DPI/)
  await page.goto(server.base+'/?metric-pricing=1#/pricing');await page.locator('[data-c=dtf]').click();await page.locator('[name=per_sq_in]').waitFor()
  assert.match(await page.locator('.pm-table thead').innerText(),/см/i)
  const pReq=page.waitForRequest(r=>r.url().includes('/api/pricing/matrix?')&&new URL(r.url()).searchParams.get('per_sq_in')==='0.064516')
  await page.locator('[name=per_sq_in]').fill('0.01');await page.locator('[name=per_sq_in]').blur();await pReq
  const contact=(await api('/api/contacts')).contacts[0];assert(contact)
  await page.goto(server.base+'/#/do/estimate?contact='+contact.id)
  await page.locator('[data-deco="DTF Transfer"]').click();await page.locator('#g-area').waitFor()
  assert.match(await page.locator('label[for=g-area]').innerText(),/см²/i)
  await page.locator('#g-total').fill('48')
  const quoteReq=page.waitForRequest(r=>r.url().endsWith('/api/quick-price')&&Number(r.postDataJSON()?.order?.print_area)>0)
  await page.locator('#g-area').fill('1200')
  near((await quoteReq).postDataJSON().order.print_area,1200/(2.54**2))
  // Browser hard navigation to settings; nothing has been created or sent.
  await page.goto(server.base+'/?metric-settings=1#/settings');await page.locator('[data-settings-jump=costing]').click();await page.locator('#fs-dtf_sheet_width').waitFor({state:'visible'});near(await page.locator('#fs-dtf_sheet_width').inputValue(),55.88)
  near(await page.locator('#fs-dtf_price_per_inch').inputValue(),.95*100/2.54)
  // Actual settings UI save; only this isolated demo DB is changed.
  await page.locator('#fs-dtf_sheet_width').fill('60.96')
  const req=page.waitForResponse(r=>r.url().endsWith('/api/settings')&&r.request().method()==='PUT')
  await page.locator('#save').click();assert.equal((await req).status(),200)
  const saved=(await api('/api/settings')).settings;near(saved.dtf_sheet_width,24);near(saved.dtf_price_per_inch,.95)
  // EN and non-Russian locale: existing inch values, no new canonical changes.
  await api('/api/settings','PUT',{locale:'en-US',dtf_sheet_width:22})
  await isolation.close();context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});isolation=await isolateBrowser(context,server.base,evidence)
  await context.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message))
  await page.goto(server.base+'/#/dtf');await page.locator('#gs-w').waitFor();near(await page.locator('#gs-w').inputValue(),10)
  assert.match(await page.locator('#gs-out').innerText(),/ in/)
  assert.deepEqual(errors,[])
  assert.deepEqual(evidence.networkErrors,[])
  console.log('PASS real Chrome metric DTF resize/pixels, gangsheet, studio roll, pricing canonical API, saved settings and EN regression')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await isolation?.close();await browser?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
