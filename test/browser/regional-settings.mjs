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
const temp=mkdtempSync(join(tmpdir(),'eskiz-i18n-browser-'))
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
  page.on('request',req=>{if(req.method()==='PUT' && new URL(req.url()).pathname==='/api/settings') writes.push(req.postDataJSON())})
  try {
    await context.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
    await page.goto(server.base+'/#/settings')
    await page.locator('#fs-currency').waitFor()
    assert.equal(await page.locator('#fs-currency').inputValue(),'USD')
    assert((await page.locator('#fs-currency option[value=RUB]').textContent()).includes('RUB'))
    assert((await page.locator('#fs-locale option[value=ru-RU]').textContent()).includes('Русский'))
    await page.locator('#fs-currency').selectOption('RUB')
    await page.locator('#fs-locale').selectOption('ru-RU')
    await page.locator('#fs-timezone').selectOption('Europe/Moscow')
    page.once('dialog',async d=>{assert.equal(d.type(),'confirm');assert.match(d.message(),/конверт/iu);await d.dismiss()})
    await page.locator('#save').click()
    await page.waitForTimeout(300)
    assert.equal(writes.length,0,'cancel means no settings PUT')
    page.once('dialog',async d=>{assert.equal(d.type(),'confirm');await d.accept()})
    const [response]=await Promise.all([page.waitForResponse(r=>r.request().method()==='PUT' && new URL(r.url()).pathname==='/api/settings'),page.locator('#save').click()])
    assert.equal(response.status(),200)
    assert.equal(writes.length,1);assert.equal(writes[0].confirm_currency_change,true)
    await page.locator('.toast').waitFor()
    await page.reload();await page.locator('#fs-currency').waitFor()
    assert.equal(await page.locator('#fs-currency').inputValue(),'RUB')
    assert.equal(await page.locator('#fs-locale').inputValue(),'ru-RU')
    assert.equal(await page.locator('#fs-timezone').inputValue(),'Europe/Moscow')
    await page.goto(server.base+'/#/')
    await page.locator('.tdy-pulse').waitFor()
    assert.match(await page.locator('.tdy-stat-v').first().textContent(),/₽/)
    // Switch interface language, without touching saved financial/region settings.
    await page.goto(server.base+'/#/settings');await page.locator('#fs-currency').waitFor()
    const accept=async d=>d.accept()
    page.on('dialog',accept)
    await page.locator('#app-language').selectOption('en')
    await page.locator('html[lang=en] #fs-currency').waitFor()
    page.off('dialog',accept)
    assert.equal(await page.locator('#fs-currency').inputValue(),'RUB')
    assert.equal(await page.locator('#fs-locale').inputValue(),'ru-RU')
    assert.equal(await page.locator('#fs-timezone').inputValue(),'Europe/Moscow')
    assert.equal(writes.length,1)
    // The global error mapper translates presentation only, even when route
    // and toast render the same raw server error used by application logic.
    page.on('dialog',accept)
    await page.locator('#app-language').selectOption('ru')
    await page.locator('html[lang=ru] #fs-currency').waitFor()
    page.off('dialog',accept)
    await page.route('**/api/__regional_fixture_error',route=>route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({error:'Contact not found',code:'fixture_missing'})}))
    const raw=await page.evaluate(async () => {
      const core=await import('/js/core.js')
      try { await core.api.get('/api/__regional_fixture_error') }
      catch(e) { core.toast(e.message,true);return [e.message,e.status,e.data.code] }
    })
    assert.deepEqual(raw,['Contact not found',404,'fixture_missing'])
    await page.locator('.toast.err').waitFor()
    assert.equal(await page.locator('.toast.err').textContent(),'Контакт не найден.')
    await page.evaluate(async()=>{
      const core=await import('/js/core.js')
      core.route(/^\/__regional_error$/,()=>core.api.get('/api/__regional_fixture_error'))
      core.go('/__regional_error')
    })
    await page.locator('#route-retry').waitFor()
    assert.match(await page.locator('#view').textContent(),/Контакт не найден\./)
    assert.equal(writes.length,1)
    assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[])
    console.log('PASS Chrome currency/locale/timezone confirmation; EN UI preserves RUB/ru-RU/Moscow')
  } finally {await isolation.close()}

} catch(error){console.error(redact(error.stack||error,secrets));process.exitCode=1}
finally{
  await browser?.close()
  await server?.close()
  const absolute=realpathSync(temp)
  assert.equal(dirname(absolute),realpathSync(tmpdir()))
  assert(basename(absolute).startsWith('eskiz-i18n-browser-'))
  rmSync(absolute,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
