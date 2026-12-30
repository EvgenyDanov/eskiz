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
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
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
  const check=async (mobile)=>{
    const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
    const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
    const isolation=await isolateBrowser(context,server.base,evidence)
    const page=await context.newPage()
    const errors=[]
    page.on('pageerror',e=>errors.push(String(e.message || e)))
    try{
      await context.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
      const route='#/estimates/new'
      await page.goto(server.base+'/'+route)
      await page.locator('#notes').waitFor({state:'visible'})
      assert.equal(await page.locator('html').getAttribute('lang'),'ru')
      assert.equal(await page.locator('#nav a[href="#/"]').innerText(),'Главная')
      assert.equal(await page.locator('#nav a[href="#/estimates"]').innerText(),'Предложения')
      assert.equal(await page.locator('#new-trigger .lbl').innerText(),'Создать')
      if(mobile) await page.locator('#menu-btn').click()
      // Первое переключение отменяется. Черновик намеренно вымышленный.
      // На мобильной сначала закрываем drawer, чтобы ввести текст, затем открываем снова.
      if(mobile) await page.keyboard.press('Escape')
      await page.locator('#notes').fill('Локальный тест: не сохранено')
      if(mobile) await page.locator('#menu-btn').click()
      let dismissed=0
      page.once('dialog',async d=>{assert.equal(d.type(),'confirm');dismissed++;await d.dismiss()})
      await page.locator('#app-language').selectOption('en')
      await page.waitForFunction(()=>document.querySelector('#app-language').value==='ru'&&!document.querySelector('#app-language').disabled)
      assert.equal(dismissed,1)
      assert.equal(await page.locator('#notes').inputValue(),'Локальный тест: не сохранено')
      assert.equal(new URL(page.url()).hash,route)
      assert.equal(await page.evaluate(()=>localStorage.getItem('eskiz-interface-language')),null)
      console.log('PASS',mobile?'mobile':'desktop','default Russian, cancel preserves dirty input and hash')
      // В синтетическом черновике явно разрешаем смену и штатную защиту beforeunload.
      const dialogs=[]
      const accept=async d=>{dialogs.push(d.type());await d.accept()}
      page.on('dialog',accept)
      await page.locator('#app-language').selectOption('en')
      await page.waitForFunction(()=>document.documentElement.lang==='en')
      await page.locator('#notes').waitFor({state:'visible'})
      page.off('dialog',accept)
      assert(dialogs.includes('confirm'),'Explicit confirmation missing')
      assert.equal(new URL(page.url()).hash,route)
      assert.equal(await page.evaluate(()=>localStorage.getItem('eskiz-interface-language')),'en')
      assert.equal(await page.locator('#nav a[href="#/estimates"]').innerText(),'Estimates')
      await page.reload()
      await page.locator('#notes').waitFor({state:'visible'})
      assert.equal(await page.locator('html').getAttribute('lang'),'en')
      assert.equal(new URL(page.url()).hash,route)
      if(mobile) await page.locator('#menu-btn').click()
      page.on('dialog',accept)
      await page.locator('#app-language').selectOption('ru')
      await page.waitForFunction(()=>document.documentElement.lang==='ru')
      await page.locator('#notes').waitFor()
      page.off('dialog',accept)
      assert.equal(await page.locator('#nav a[href="#/estimates"]').innerText(),'Предложения')
      assert.equal(await page.evaluate(()=>localStorage.getItem('eskiz-interface-language')),'ru')
      assert.deepEqual(errors,[],'Unexpected browser JavaScript errors')
      assert.deepEqual(evidence.networkErrors,[],'Unexpected browser network errors')
      console.log('PASS',mobile?'mobile':'desktop','confirmed EN/RU changes, persistent preference and hash')
    } finally {await isolation.close()}
  }
  await check(false)
  await check(true)
  console.log('PASS Chrome language integration')
} catch(error){console.error(redact(error.stack||error,secrets));process.exitCode=1}
finally{
  await browser?.close()
  await server?.close()
  const absolute=realpathSync(temp)
  assert.equal(dirname(absolute),realpathSync(tmpdir()))
  assert(basename(absolute).startsWith('eskiz-i18n-browser-'))
  rmSync(absolute,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
