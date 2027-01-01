/** Проверяет экран обновлений в настоящем Chrome с ПОДМЕНЁННЫМ API обновлений.
 * Ни один запрос управления обновлениями не покидает перехватчик Playwright.
 * Запуск: node test/updates-ui.browser.mjs ; PSC_PLAYWRIGHT_MODULE — необязательный путь к index.mjs.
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-updates-browser-'))
let server,browser
const secrets=[]
const old='1'.repeat(40), target='2'.repeat(40)
const baseEnabled={enabled:true,pending:false,state:'idle',current_sha:old,repository:'https://github.com/EvgenyDanov/eskiz',branch:'main'}
try {
  const dest=join(temp,'instance')
  server=await createHttpTestServer()
  const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
  assert.equal(prepared.status,0,'Isolated demo preparation failed')
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'))
  const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
  assert(password,'Demo password missing')
  secrets.push(password,env.PSC_SECRET)
  assert.equal(env.PSC_HOST,'127.0.0.1');assert.equal(env.PSC_DEMO,'1')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})})
  assert.equal(login.status,200)
  const session=login.headers.getSetCookie().find(c=>c.startsWith('psc_session='))?.split(';')[0].slice('psc_session='.length)
  assert(session);secrets.push(session)
  browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
  const exercise=async (operator,mobile=false,lang='ru',theme='light')=>{
    const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
    const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
    const isolation=await isolateBrowser(context,server.base,evidence)
    await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
    const page=await context.newPage()
    const errors=[], calls=[]
    page.on('pageerror',e=>errors.push(String(e.message || e)))
    let disabled=true,polls=0,terminal=null,started=false,revoked=false
    const testBranch='feature/test', selectable=mobile
    let branchRequests=0
    const enabled={...baseEnabled,...(selectable?{branch_selection:true,branch_mode:'repository',branches:[],default_branch:'main'}:{})}
    const reply=(route,json,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(json)})
    // Только точный синтетический origin. Авторизация подменена исключительно для проверки видимости UI.
    await context.route(server.base+'/api/auth/me',async route=>{
      const response=await route.fetch({maxRedirects:0})
      const me=await response.json()
      await reply(route,{...me,is_admin:['admin','staff','support','unknown'].includes(operator),is_owner:operator!=='staff',single_tenant:false})
    })
    await context.route(server.base+'/api/admin/shops',route=>reply(route,{shops:[]}))
    await context.route(server.base+'/api/admin/usage',route=>reply(route,{available:false}))
    await context.route(server.base+'/api/admin/updates/**',async route=>{
      const req=route.request(), url=new URL(req.url()), path=url.pathname
      calls.push({path,method:req.method(),body:req.postDataJSON?.()})
      assert.equal(url.origin,server.base)
      if(path.endsWith('/status')&&req.method()==='GET'){
        if(revoked||operator==='support')return reply(route,{error:'operator only',code:'operator_only'},403)
        if(operator==='unknown')return reply(route,{error:'maintenance',code:'update_maintenance'},503)
        if(disabled)return reply(route,{enabled:false,pending:false,state:'disabled',reason:'unmanaged',repository:enabled.repository,branch:enabled.branch})
        if(terminal)return reply(route,{...enabled,...terminal})
        if(started){
          polls++
          if(polls===1)return reply(route,{error:'maintenance',code:'update_maintenance'},503)
          if(polls===2)return reply(route,{...enabled,pending:true,state:'restarting',target_sha:target,request_id:'ui-test'})
          return reply(route,{...enabled,state:'succeeded',current_sha:target,target_sha:target,request_id:'ui-test',code:'<img src=x onerror=alert(1)>'})
        }
        return reply(route,enabled)
      }
      if(path.endsWith('/branches')&&req.method()==='GET'){
        assert(selectable);branchRequests++
        if(branchRequests===1)return reply(route,{error:'branch list unavailable',code:'branch_list_unavailable'},502)
        return reply(route,{branches:['main',testBranch],truncated:false,unsupported:0})
      }
      if(path.endsWith('/check')&&req.method()==='GET'){
        const branch=url.searchParams.get('branch'); if(selectable)assert(['main',testBranch].includes(branch));else assert.equal(branch,null)
        return reply(route,{...enabled,latest_sha:target,available:true,...(selectable?{checked_branch:branch,fast_forward:true}:{})})
      }
      if(path.endsWith('/start')&&req.method()==='POST'){
        assert.deepEqual(req.postDataJSON(),{target_sha:target,...(selectable?{branch:testBranch}:{})})
        assert.equal(started,false,'POST start must not be repeated')
        started=true
        return reply(route,{...enabled,pending:true,state:'queued',target_sha:target,request_id:'ui-test'},202)
      }
      // Даже при регрессии маршрута ни один вызов не достигает сервера.
      return reply(route,{error:'unexpected mocked endpoint'},400)
    })
    try{
      await context.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
      if(operator==='admin'&&!mobile){
        await page.goto(server.base+'/#/admin')
        await page.locator('#page-actions a[href="#/admin/updates"]').waitFor()
        await page.locator('#page-actions a[href="#/admin/updates"]').click()
        await page.waitForURL(/#\/admin\/updates$/)
      } else await page.goto(server.base+'/#/admin/updates')
      if(operator!=='admin'){
        await page.getByText(operator==='unknown'?'Не удалось подтвердить полномочия оператора сервера.':'Экран доступен только оператору сервера.',{exact:true}).waitFor()
        assert.equal(await page.locator('#section-links a[href="#/admin/updates"]').count(),0)
        assert.equal(await page.locator('#upd-repo').count(),0)
        assert.equal(await page.locator('#upd-install').count(),0)
        assert.equal(await page.locator('#upd-diagnostics').count(),0)
        assert.equal(calls.length,['support','unknown'].includes(operator)?1:0,'only operator capability probe allowed')
        assert(calls.every(c=>c.method==='GET' && c.path.endsWith('/status')))
        if(operator==='unknown'){await page.waitForTimeout(3300);assert.equal(calls.length,1,'unconfirmed session must not poll')}
        console.log('PASS',operator,'hidden; no update data/controls; no POST')
        return
      }
      await page.getByText(/Эта установка не управляется службой|This installation is not managed/).waitFor()
      assert.equal(await page.locator('#upd-check').isDisabled(),true)
      assert.equal(await page.locator('#upd-install').isVisible(),false)
      assert.equal(await page.locator('#upd-repo').textContent(),enabled.repository)
      assert.equal(await page.locator('#section-links a[href="#/admin/updates"]').count(),1)
      assert.equal(await page.locator('#section-links a[aria-current="page"]').count(),1)
      assert.equal(await page.locator('#section-links a[aria-current="page"]').getAttribute('href'),'#/admin/updates')
      disabled=false
      await page.locator('#upd-refresh').click()
      if(selectable){
        await page.getByText(/Не удалось получить список веток|Could not retrieve the branch list/).waitFor()
        assert.equal(await page.locator('#upd-check').isDisabled(),true)
        await page.locator('#upd-refresh').click()
      }
      await page.waitForFunction(()=>!document.querySelector('#upd-check').disabled)
      await page.locator('#upd-check').click()
      await page.locator('#upd-install').waitFor({state:'visible'})
      if(selectable){
        assert.equal(branchRequests,2)
        assert.equal(await page.locator('#upd-select').isVisible(),true);assert.equal(await page.locator('#upd-select').inputValue(),'main')
        await page.locator('#upd-select').selectOption(testBranch)
        assert.equal(await page.locator('#upd-install').isVisible(),false,'branch change invalidates check')
        await page.locator('#upd-check').click();await page.locator('#upd-install').waitFor({state:'visible'})
      }else assert.equal(await page.locator('#upd-select').isVisible(),false)
      assert.equal(await page.locator('#upd-current').textContent(),old)
      assert.equal(await page.locator('#upd-latest').textContent(),target)
      // Local preview, explicit copy and download. No update API calls or external network needed.
      const beforeDiagnostics=calls.length
      await page.locator('#upd-diagnostics').click()
      const preview=page.locator('#upd-diagnostic-report')
      await preview.waitFor()
      const expected=await preview.inputValue()
      assert(await preview.getAttribute('readonly')!==null)
      assert(expected.includes('installed_revision: '+old));assert(expected.includes('checked_revision: '+target))
      assert(!expected.includes(enabled.repository));assert(!expected.includes(testBranch));assert(!expected.includes('branch:'))
      assert.equal(calls.length,beforeDiagnostics)
      await page.evaluate(()=>{window.__diagnosticClipboard=null;Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__diagnosticClipboard=text}}})})
      await page.locator('#upd-diagnostic-copy').click()
      await page.getByText(lang==='ru'?'Отчёт скопирован.':'Report copied.',{exact:true}).waitFor()
      assert.equal(await page.evaluate(()=>window.__diagnosticClipboard),expected)
      await page.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('denied')}}});document.execCommand=()=>false})
      await page.locator('#upd-diagnostic-copy').click()
      await page.getByText(/Автоматическое копирование недоступно|Automatic copying is unavailable/).waitFor()
      assert(await preview.evaluate(e=>e.selectionStart===0&&e.selectionEnd===e.value.length))
      const downloaded=page.waitForEvent('download')
      await page.locator('#upd-diagnostic-download').click()
      const file=await downloaded
      assert.equal(file.suggestedFilename(),'eskiz-update-diagnostics.txt')
      assert.equal(readFileSync(await file.path(),'utf8'),expected)
      if(mobile) assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth && document.querySelector('.modal-f').getBoundingClientRect().bottom<=innerHeight+1))
      await page.keyboard.press('Escape')
      assert.equal(await preview.count(),0)
      assert.equal(await page.locator('#upd-diagnostics').evaluate(e=>e===document.activeElement),true)
      assert.equal(calls.length,beforeDiagnostics)

      page.once('dialog',async d=>{assert.equal(d.type(),'confirm');assert(d.message().includes(target));if(selectable)assert(d.message().includes(testBranch));assert(d.message().includes(lang==='ru'?'резервную копию':'back up data'));await d.dismiss()})
      await page.locator('#upd-install').click()
      assert.equal(calls.filter(c=>c.method==='POST').length,0)
      assert.equal(await page.locator('#upd-install').isVisible(),true)
      page.once('dialog',async d=>{assert.equal(d.type(),'confirm');await d.accept()})
      await page.locator('#upd-install').click()
      await page.getByText(/Ожидаем восстановления связи|Waiting for the server to reconnect/).waitFor({timeout:10000})
      await page.getByText(/Обновление завершено|Update completed/).waitFor({timeout:15000})
      assert.equal(await page.locator('#upd-current').textContent(),target)
      assert.equal(await page.locator('#upd-reload').isVisible(),true)
      assert.equal(calls.filter(c=>c.method==='POST').length,1)
      assert.equal(await page.locator('#upd-request img').count(),0)
      assert((await page.locator('#upd-request').textContent()).includes('<img src=x onerror=alert(1)>'))
      await page.locator('#upd-diagnostics').click()
      const terminalDiagnostic=await page.locator('#upd-diagnostic-report').inputValue()
      assert(terminalDiagnostic.includes('view_status: succeeded'))
      assert(terminalDiagnostic.includes('result_code: unknown'))
      assert(!terminalDiagnostic.includes('<img'));assert(!terminalDiagnostic.includes('ui-test'))
      await page.keyboard.press('Escape')

      terminal={state:'reverted',current_sha:old,target_sha:target}
      await page.locator('#upd-refresh').click()
      await page.getByText(/Предыдущая версия восстановлена|The previous version was restored/).waitFor()
      assert.equal(await page.locator('#upd-install').isVisible(),false)
      assert.equal(await page.locator('#upd-current').textContent(),old)
      // Revocation while preview is open: existing polling observes 403 and removes it.
      terminal={state:'building',pending:true,target_sha:target}
      await page.locator('#upd-refresh').click()
      await page.getByText(/Подготавливаем и проверяем новую сборку|Preparing and verifying the new build/).waitFor()
      await page.locator('#upd-diagnostics').click()
      assert((await page.locator('#upd-diagnostic-report').inputValue()).includes('pending_revision: '+target))
      revoked=true
      await page.locator('#upd-diagnostic-report').waitFor({state:'detached',timeout:6000})
      assert((await page.locator('#upd-diagnostics').count())===0||await page.locator('#upd-diagnostics').isDisabled())
      assert.equal(calls.filter(c=>c.method==='POST').length,1)
      assert.deepEqual(errors,[],'Unexpected browser JavaScript errors')
      assert.deepEqual(evidence.networkErrors,[],'Unexpected browser network errors')
      if(mobile) assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth))
      console.log('PASS',mobile?'mobile':'desktop','disabled gate, read-only repo/branch, navigation, cancel, POST once, 503 reconnect, succeeded/reverted and escaped status')
    } catch (e) { console.error('Browser fixture state',operator,mobile,'errors',errors,'url',page.url(),'body',redact((await page.locator('body').innerText()).slice(0,800),secrets)); throw e } finally {await isolation.close()}
  }
  await exercise('owner')
  await exercise('staff')
  await exercise('support')
  await exercise('unknown')
  await exercise('admin')
  await exercise('admin',true,'en','dark')
  await exercise('admin',true,'ru','light')
  console.log('PASS Chrome fake update API integration (no real update executed)')
} catch(error){console.error(redact(error.stack||error,secrets));process.exitCode=1}
finally{
  await browser?.close()
  await server?.close()
  const absolute=realpathSync(temp)
  assert.equal(dirname(absolute),realpathSync(tmpdir()))
  assert(basename(absolute).startsWith('eskiz-updates-browser-'))
  rmSync(absolute,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
