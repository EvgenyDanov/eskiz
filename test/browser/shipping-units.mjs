/** Проверка языкового пакета в настоящем Chrome на одноразовых вымышленных данных.
 * Playwright устанавливается отдельно: PSC_PLAYWRIGHT_MODULE указывает на его index.mjs.
 * Запуск: node test/i18n.browser.mjs
 */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,basename,resolve,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from '../helpers/http-test-server.mjs'
import {readDemoEmail} from '../helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './isolation.mjs'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
const tools=process.env.PSC_PLAYWRIGHT_MODULE || join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')
const {chromium}=await import(pathToFileURL(tools).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-shipping-units-browser-'))
let server,browser
const secrets=[]
try {
  const destination=join(temp,'instance')
  server=await createHttpTestServer()
  const prepared=spawnSync(process.execPath,['bin/demo.mjs',destination,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
  assert.equal(prepared.status,0,'Isolated demo preparation failed')
  const env=JSON.parse(readFileSync(join(destination,'demo-env.json'),'utf8'))
  const password=readFileSync(join(destination,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
  assert(password,'Demo password missing')
  secrets.push(password,env.PSC_SECRET)
  assert.equal(env.PSC_HOST,'127.0.0.1')
  assert.equal(env.PSC_DEMO,'1')
  await server.start({cwd:destination,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(destination),password})})
  assert.equal(login.status,200)
  const session=login.headers.getSetCookie().find(c=>c.startsWith('psc_session='))?.split(';')[0].slice('psc_session='.length)
  assert(session)
  secrets.push(session)
  browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true})
  const context=await browser.newContext({serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
  const isolation=await isolateBrowser(context,server.base,evidence)
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(String(e.message || e)))
  const writes=[]
  page.on('request',req=>{if(req.method()==='PUT' && new URL(req.url()).pathname==='/api/shipping/labels/setup') writes.push(req.postDataJSON())})
  try {
    await context.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
    const headers={'Content-Type':'application/json',Cookie:'psc_session='+session}
    const initial={weight_lb:1.3,weight_oz:5.7,length:12.3,width:6.7,height:5.6}
    const r=await fetch(server.base+'/api/shipping/labels/setup',{method:'PUT',headers,body:JSON.stringify({parcel_default:initial})})
    assert.equal(r.status,200)
    await page.goto(server.base+'/#/shipping-labels');await page.locator('#lp-weight_kg').waitFor()
    assert.equal(await page.locator('#lp-length').inputValue(),'31,242')
    assert.equal(await page.locator('#lp-weight_kg').inputValue(),'0,751')
    assert.match(await page.locator('label[for="lp-weight_kg"]').textContent(),/кг/)
    assert.match(await page.locator('label[for="lp-length"]').textContent(),/см/)
    const save=async()=>{const [res]=await Promise.all([page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/shipping/labels/setup'),page.locator('#label-save').click()]);assert.equal(res.status(),200);await page.locator('#label-save:not([disabled])').waitFor()}
    await save();assert.deepEqual(writes.at(-1).parcel_default,initial)
    await page.locator('#lp-weight_kg').fill('1,5');await page.locator('#lp-length').fill('20,32');await save()
    assert.deepEqual(writes.at(-1).parcel_default,{weight_lb:3,weight_oz:4.9,length:8,width:6.7,height:5.6})
    let saved=await (await fetch(server.base+'/api/shipping/labels/setup',{headers})).json()
    assert.deepEqual(saved.parcel_default,writes.at(-1).parcel_default)
    await page.goto(server.base+'/#/settings');await page.locator('#app-language').waitFor()
    const accept=async d=>d.accept();page.on('dialog',accept);await page.locator('#app-language').selectOption('en');await page.locator('html[lang=en] #app-language').waitFor();page.off('dialog',accept)
    await page.goto(server.base+'/#/shipping-labels');await page.locator('#lp-weight_lb').waitFor()
    assert.equal(await page.locator('#lp-weight_lb').inputValue(),'3');assert.equal(await page.locator('#lp-weight_oz').inputValue(),'4.9');assert.equal(await page.locator('#lp-length').inputValue(),'8')
    assert.match(await page.locator('label[for="lp-weight_lb"]').textContent(),/lb/)
    assert.match(await page.locator('label[for="lp-length"]').textContent(),/in/)
    await save();assert.equal(Number(writes.at(-1).parcel_default.weight_lb),3)
    await page.goto(server.base+'/#/settings');await page.locator('#app-language').waitFor();page.on('dialog',accept);await page.locator('#app-language').selectOption('ru');await page.locator('html[lang=ru] #app-language').waitFor();page.off('dialog',accept)
    // Real production page loads normal shipment ledger. Mock ONLY label provider readiness and quote response, never external calls.
    const setup={connected:true,ship_from_ready:true,manager:true,key_mode:'test',parcel_default:{weight_lb:3,weight_oz:4.9,length:8,width:6.7,height:5.6}}
    const labelData={setup,ship_to:{name:'Fixture',street1:'Example',city:'Example',state:'TX',zip:'12345',country:'US'},ship_to_text:'Fixture',can_buy:true,labels:[]}
    let quote
    await page.route('**/api/production/jobs/*/labels',route=>route.fulfill({status:200,json:labelData}))
    await page.route('**/api/production/jobs/*/labels/rates',async route=>{quote=route.request().postDataJSON();await route.fulfill({status:200,json:{...labelData,rated:[]}})})
    await page.goto(server.base+'/#/production/jobs/1')
    const open=page.locator('[data-open-form]');await open.waitFor({state:'attached',timeout:10000}).catch(async e=>{console.error('shipping fixture',JSON.stringify({errors,labels:await page.locator('#prod-labels').count(),view:(await page.locator('#view').textContent()).slice(0,350),label:await page.locator('#prod-labels').textContent({timeout:500}).catch(()=>null)}));throw e});if(!await open.isVisible())await page.locator('details').filter({has:page.locator('#prod-labels')}).locator('summary').first().click()
    await open.waitFor({timeout:10000});await open.click();await page.locator('[data-b="weight_kg"]').waitFor()
    await page.locator('[data-b="weight_kg"]').fill('2,0');await page.locator('[data-b="length"]').fill('25,4')
    const quoteResponse=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/labels/rates'))
    await page.locator('[data-label-form] button[type="submit"]').click();await quoteResponse
    assert.equal(quote.boxes[0].length,10);assert.equal(quote.boxes[0].weight_lb,4);assert.equal(quote.boxes[0].weight_oz,6.5)
    assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[])
    console.log('PASS Chrome RU/EN shipping settings, persisted imperial defaults, production label rate form mock')
  } finally {await isolation.close()}

} catch(error){console.error(redact(error.stack||error,secrets));process.exitCode=1}
finally{
  await browser?.close()
  await server?.close()
  const absolute=realpathSync(temp)
  assert.equal(dirname(absolute),realpathSync(tmpdir()))
  assert(basename(absolute).startsWith('eskiz-shipping-units-browser-'))
  rmSync(absolute,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
