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
  browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
  const context=await browser.newContext({serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
  const isolation=await isolateBrowser(context,server.base,evidence)
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(String(e.message || e)))
  let baseline
  try {
    await context.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
    for(const language of ['ru','en']){
      await page.goto(server.base+'/#/')
      await page.evaluate(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
      await page.reload()
      await page.locator('.tdy-pulse').waitFor()
      assert.equal(await page.locator('html').getAttribute('lang'),language)
      assert.equal(await page.locator('.home-sub').innerText(),language==='ru'?'Показатели производства':'How the shop is doing')
      const pulse=await page.locator('.tdy-stat-v').allTextContents()
      assert.equal(pulse.length,4)
      await page.goto(server.base+'/#/dashboard')
      await page.locator('.kpis').waitFor()
      assert.equal(await page.locator('.kpi .lbl').first().textContent(),language==='ru'?'Выручка за месяц':'Revenue MTD')
      assert.equal(await page.locator('#dashboard-new').innerText(),language==='ru'?'+ Новый заказ':'+ New order')
      const values=await page.locator('.kpi .val').allTextContents()
      assert.equal(values.length,4)
      await page.goto(server.base+'/#/welcome?step=welcome')
      await page.locator('#ob-configure').waitFor()
      assert.equal(await page.locator('#ob-configure').textContent(),language==='ru'?'Настроить по описанию':'Configure from this')
      await page.goto(server.base+'/#/welcome?step=quote')
      await page.locator('#ob-req').waitFor()
      const sample=await page.locator('#ob-req').inputValue()
      assert.match(sample,/48 navy Gildan 18500 hoodies/)
      assert.equal(await page.locator('#ob-price').textContent(),language==='ru'?'Рассчитать →':'Price it →')
      await page.goto(server.base+'/#/pricing')
      await page.locator('#pm-tabs').waitFor()
      assert.equal(await page.locator('[name=deco]').inputValue(),'Screen Print')
      assert.equal(await page.locator('#pm-tabs [data-c=screen]').textContent(),language==='ru'?'Шелкография':'Screen Print')
      assert.equal(await page.locator('[name=deco] option:checked').textContent(),language==='ru'?'Шелкография':'Screen Print')
      const prices=await page.locator('.pm-price').allTextContents()
      assert(prices.length>1)
      await page.locator('#pm-tabs [data-c=book]').click()
      await page.locator('#mx-save').waitFor()
      assert.equal(await page.locator('#mx-save').textContent(),language==='ru'?'Сохранить матрицу':'Save matrix')
      assert((await page.locator('#mx-svc').inputValue()).length>0)
      await page.goto(server.base+'/#/products')
      await page.locator('#g-add').waitFor()
      assert.equal(await page.locator('#g-add').textContent(),language==='ru'?'Добавить заготовку':'Add a blank')
      await page.locator('#g-add').click()
      await page.locator('#gf-type').waitFor()
      assert.equal(await page.locator('#gf-type').inputValue(),'tee')
      assert.equal(await page.locator('#gf-type option:checked').textContent(),language==='ru'?'Футболка':'Tee')
      await page.locator('#gf-save').locator('..').locator('[data-close]').click()
      await page.goto(server.base+'/#/matrices')
      await page.locator('#mx-new-blank').waitFor()
      assert.equal(await page.locator('#mx-new-blank').textContent(),language==='ru'?'+ Пустая матрица':'+ Blank matrix')
      await page.locator('#mx-new').click()
      await page.locator('#mx-n-unit').waitFor()
      assert.equal(await page.locator('#mx-n-unit').inputValue(),'piece')
      assert.equal(await page.locator('#mx-n-rl').inputValue(),'Quantity')
      assert.equal(await page.locator('#mx-n-go').textContent(),language==='ru'?'Создать и редактировать':'Create & edit')
      await page.locator('#mx-n-go').locator('..').locator('[data-close]').click()
      if(language==='ru')baseline={pulse,values,prices}
      else {assert.deepEqual(pulse,baseline.pulse);assert.deepEqual(values,baseline.values);assert.deepEqual(prices,baseline.prices)}
    }
    assert.deepEqual(errors,[])
    assert.deepEqual(evidence.networkErrors,[])
    console.log('PASS Chrome Home/Dashboard/Onboarding/Pricing/Products/Matrices RU/EN and unchanged metrics and enum values')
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
