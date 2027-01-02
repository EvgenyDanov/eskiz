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
  browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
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
      assert.equal(await page.locator('#nav [data-nav-section=company]>span').first().textContent(),'Компания')
      assert.equal(await page.locator('#section-links a[href="#/estimates"]').innerText(),'Предложения')
      assert.equal(await page.locator('#new-trigger .lbl').innerText(),'Создать')
      // Переключатель теперь всегда в шапке; мобильное меню открывать не нужно.
      const lang=page.locator('#app-language'), theme=page.locator('#theme-toggle')
      assert.equal(await lang.count(),1)
      assert.equal(await page.locator('#nav #app-language').count(),0)
      assert.equal(await lang.inputValue(),'ru')
      assert.equal(await lang.getAttribute('aria-label'),'Язык интерфейса')
      assert.equal(await lang.locator('option').count(),2)
      assert.deepEqual(await lang.locator('option').evaluateAll(nodes=>nodes.map(n=>[n.value,n.textContent])),[['ru','RU'],['en','EN']])
      assert(await lang.isVisible() && await theme.isVisible());assert.deepEqual(await theme.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value)),['dark','light','air','storm','glass','system']);assert.equal(await theme.getAttribute('aria-label'),'Тема оформления')
      const bounds=await page.locator('.topbar-preferences').boundingBox(), lb=await lang.boundingBox(), tb=await theme.boundingBox()
      assert(bounds && lb && tb && lb.width <= 70 && Math.abs(lb.y-tb.y)<2 && lb.x>=tb.x+tb.width,'Compact neighboring controls')
      assert(bounds.x>=0 && bounds.x+bounds.width<=(mobile?390:1440),'The preference group must fit in the viewport')
      if(mobile) assert(lb.height>=44 && tb.height>=44,'Mobile touch targets')
      const previousTheme=await page.locator('html').getAttribute('data-theme')
      await theme.selectOption(previousTheme==='light'?'dark':'light')
      // Personal appearance is persisted by the authenticated PATCH before applying the palette.
      await page.waitForFunction(previous=>document.documentElement.dataset.theme!==previous,previousTheme)
      const newTheme=await page.locator('html').getAttribute('data-theme')
      assert.notEqual(newTheme,previousTheme)
      assert.equal(await lang.inputValue(),'ru')
      // Verify Escape does not change the selected language or reload the current document.
      await lang.focus(); await page.keyboard.press('Escape')
      assert.equal(await lang.inputValue(),'ru')
      assert.equal(new URL(page.url()).hash,route)
      await page.locator('#notes').fill('Локальный тест: не сохранено')
      await lang.focus()
      let dismissed=0
      page.once('dialog',async d=>{assert.equal(d.type(),'confirm');dismissed++;await d.dismiss()})
      if(mobile) await lang.selectOption('en'); else await page.keyboard.press('ArrowDown')
      await page.waitForFunction(()=>document.querySelector('#app-language').value==='ru'&&!document.querySelector('#app-language').disabled)
      assert.equal(dismissed,1)
      assert(await lang.evaluate(el=>document.activeElement===el),'Focus returns after cancelled language change')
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
      assert.equal(await page.evaluate(()=>window.__me.profile_preferences.language),'en')
      assert.equal(await page.evaluate(()=>localStorage.getItem('eskiz-interface-language')),null,'Authenticated language is saved in the employee profile, not browser storage')
      assert.equal(await page.locator('#section-links a[href="#/estimates"]').innerText(),'Estimates')
      assert.equal(await lang.getAttribute('aria-label'),'Interface language')
      assert.equal(await lang.inputValue(),'en')
      assert.equal(await page.locator('html').getAttribute('data-theme'),newTheme)
      await page.reload()
      await page.locator('#notes').waitFor({state:'visible'})
      assert.equal(await page.locator('html').getAttribute('lang'),'en')
      assert.equal(new URL(page.url()).hash,route)
      await lang.focus()
      page.on('dialog',accept)
      await page.locator('#app-language').selectOption('ru')
      await page.waitForFunction(()=>document.documentElement.lang==='ru')
      await page.locator('#notes').waitFor()
      page.off('dialog',accept)
      assert.equal(await page.locator('#section-links a[href="#/estimates"]').innerText(),'Предложения')
      assert.equal(await page.evaluate(()=>window.__me.profile_preferences.language),'ru')
      assert.equal(await page.evaluate(()=>localStorage.getItem('eskiz-interface-language')),null,'Authenticated language is saved in the employee profile, not browser storage')
      assert.equal(await lang.inputValue(),'ru')
      assert.equal(await page.locator('html').getAttribute('data-theme'),newTheme)
      assert(await theme.isVisible())
      if(process.env.PSC_I18N_ARTIFACTS) {
        const {mkdirSync}=await import('node:fs'); mkdirSync(process.env.PSC_I18N_ARTIFACTS,{recursive:true});
        await page.locator('.topbar').screenshot({path:join(process.env.PSC_I18N_ARTIFACTS,mobile?'mobile.png':'desktop.png')})
      }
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
