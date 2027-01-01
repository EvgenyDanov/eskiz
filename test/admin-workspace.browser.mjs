/** Real platform-admin session, not a regular tenant fixture (which cannot see #/admin).
 * Does not touch production or external services. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-admin-workspace-')),dest=join(tmp,'demo')
const server=await createHttpTestServer();let browser
const out=process.env.PSC_ADMIN_AUDIT_OUTPUT
if(out)mkdirSync(out,{recursive:true})
try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:120000})
  assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'))
  env.PSC_ADMIN_EMAIL=readDemoEmail(dest);env.PSC_TICK_MS='3600000'
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:env.PSC_ADMIN_EMAIL,password})})
  assert.equal(login.status,200)
  const cookie=login.headers.getSetCookie().find(c=>c.startsWith('psc_session='))?.split(';')[0]
  assert(cookie)
  const req=(path,method='GET',body)=>fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},body:body===undefined?undefined:JSON.stringify(body)})
  // Two synthetic accounts, including a long Russian name, long email and actual nonzero fixture data.
  const second=await req('/api/admin/shops','POST',{shop_name:'Испытательная организация с длинным названием для проверки карточки',owner_name:'Тестовый владелец',owner_email:'long-synthetic-fixture-for-localization@example.test',password:'fixture-only-12345'})
  assert.equal(second.status,200);const secondId=(await second.json()).shop.id
  const get=async()=>{const r=await req('/api/admin/usage');assert.equal(r.status,200);return r.json()}
  const first=(await get()).shops.find(s=>s.id!==secondId).id
  browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,chromiumSandbox:false})
  for(const [width,lang,theme] of [[1440,'ru','dark'],[1440,'en','light'],[360,'ru','light'],[390,'en','dark']]){
    const context=await browser.newContext({viewport:{width,height:width<500?844:920},isMobile:width<500,hasTouch:width<500,colorScheme:theme,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'})
    const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};const iso=await isolateBrowser(context,server.base,evidence);const p=await context.newPage();const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    await context.addCookies([{name:'psc_session',value:cookie.split('=')[1],url:server.base,httpOnly:true,sameSite:'Lax'}])
    await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
    try{
      await p.goto(server.base+'/#/admin');await p.locator('.admin-shop').first().waitFor();await iso.waitForIdle()
      assert.equal(await p.locator('.admin-shop').count(),2)
      const select=p.locator('#ad-kind-'+secondId), save=p.locator('.admin-shop').filter({has:select}).locator('[data-act=classification]')
      assert.equal(await select.evaluate(el=>el.labels[0]?.htmlFor),await select.getAttribute('id'))
      assert(await select.evaluate(el=>{const s=getComputedStyle(el);return el.classList.contains('input')&&parseFloat(s.borderRadius)>=5&&parseFloat(s.height)>=36&&s.appearance==='none'}))
      assert(await save.isDisabled())
      const text=await p.locator('.admin-workspace').innerText()
      if(lang==='ru'){
        for(const needle of ['Организации','Активны за 7 дней','Без классификации','Тип аккаунта','Приостановить'])assert(text.includes(needle),needle)
        assert(!/Shop accounts|Enabled accounts|Suspended organizations|Measurement started|work days|uncertain actions|Reactivate|\bnever\b|\bunreviewed\b/.test(text))
        assert.deepEqual(await select.locator('option').allTextContents(),['Без классификации','Подтверждённый клиент','Демонстрационная','Тестовая','Внутренняя'])
      }else assert.deepEqual(await select.locator('option').allTextContents(),['Not classified','Confirmed customer','Demo','Test','Internal'])
      await p.locator('.admin-method summary').click()
      assert(await p.locator('.admin-method').evaluate(el=>el.open))
      assert(await p.locator('.admin-method-copy').innerText().then(x=>x.includes('UTC')))
      await p.locator('.admin-method summary').click()
      if(out)await p.screenshot({path:join(out,`${width}-${lang}-${theme}.png`),fullPage:true,animations:'disabled'})
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
      const outside=await p.locator('.admin-workspace :is(button,select,summary,h2,h3)').evaluateAll(els=>els.filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.left<-2||r.right>innerWidth+2)}).map(e=>e.textContent))
      assert.deepEqual(outside,[])
      if(width===1440&&lang==='ru'){
        // Real write + persist exact enum; other unsaved classification stays visible.
        await p.locator('#ad-kind-'+first).selectOption('internal')
        await select.selectOption('customer');assert(await save.isEnabled())
        const response=p.waitForResponse(r=>r.url().endsWith('/classification')&&r.request().method()==='POST')
        await save.click();assert.equal((await response).status(),200)
        await p.waitForFunction(id=>document.querySelector('#ad-kind-'+id)?.dataset.original==='customer',secondId)
        assert.equal((await get()).shops.find(x=>x.id===secondId).kind,'customer')
        assert.equal(await select.inputValue(),'customer')
        assert.equal(await p.locator('#ad-kind-'+first).inputValue(),'internal')
        assert.equal((await get()).shops.find(x=>x.id===first).kind,'unreviewed')
        // Failure preserves selection, does not claim save or double write.
        let calls=0
        await p.route('**/api/admin/shops/*/classification',async route=>{
          calls++;await new Promise(r=>setTimeout(r,200));await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Usage measurement unavailable. Classification was not saved.'})})
        })
        await select.selectOption('test');await save.click();await p.waitForFunction(id=>document.querySelector('#ad-kind-'+id)?.disabled,secondId)
        await p.waitForFunction(id=>!document.querySelector('#ad-kind-'+id)?.disabled,secondId)
        assert.equal(calls,1);assert.equal(await select.inputValue(),'test');assert.equal((await get()).shops.find(x=>x.id===secondId).kind,'customer')
        await p.unroute('**/api/admin/shops/*/classification')
      }
      await p.locator('#ad-new').click();await p.locator('#ns-shop').waitFor()
      assert(await p.locator('#modal-root input').evaluateAll(nodes=>nodes.every(el=>el.classList.contains('input')&&el.labels?.length===1)))
      await p.locator('#ns-go').click()
      assert.match(await p.locator('#ns-err').innerText(),lang==='ru'?/Укажите название/:/Organization name/)
      assert(await p.locator('#modal-root .modal-f').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight+2))
      if(out)await p.screenshot({path:join(out,`${width}-${lang}-new.png`),animations:'disabled'})
      await p.keyboard.press('Escape');await p.locator('#ns-shop').waitFor({state:'detached'})
      const row=p.locator('.admin-shop').filter({has:select})
      await row.locator('[data-act=delete]').click();await p.locator('#shop-delete-go').waitFor()
      assert.match(await p.locator('.modal-h').innerText(),lang==='ru'?/Удалить организацию/:/Delete/)
      await p.keyboard.press('Escape')
      await row.locator('[data-act=signin]').click();await p.locator('#yes').waitFor()
      assert.match(await p.locator('.modal-h').innerText(),lang==='ru'?/Войти в организацию/:/Sign in as/)
      await p.keyboard.press('Escape')
      // Service unavailable must not make unknown usage look like zero nor allow classification.
      await p.route(server.base+'/api/admin/usage',r=>r.fulfill({status:200,contentType:'application/json',body:'{"available":false}'}))
      await p.reload();await p.locator('.admin-shop').first().waitFor()
      assert.equal(await p.locator('.admin-usage-kpis').count(),0)
      assert(await p.locator('#ad-kind-'+secondId).isDisabled());assert(await save.isDisabled())
      // Actual create under a deliberately delayed synthetic response: one write,
      // draft/credential cannot be dismissed by a second tap or Escape during pending.
      if(width===390&&lang==='en'){
        await p.locator('#ad-new').click();await p.locator('#ns-shop').fill('Synthetic created inline')
        await p.locator('#ns-name').fill('Synthetic owner')
        await p.locator('#ns-email').fill('another-synthetic-admin@example.test')
        await p.locator('#ns-pw').fill('fixture-only-123456')
        let count=0
        await p.route(server.base+'/api/admin/shops',async r=>{
          if(r.request().method()!=='POST')return r.fallback()
          count++;await new Promise(r=>setTimeout(r,450));await r.fallback()
        })
        await p.locator('#ns-go').click()
        await p.waitForFunction(()=>document.querySelector('#ns-go')?.disabled)
        await p.keyboard.press('Escape')
        assert(await p.locator('#ns-shop').isVisible())
        assert(await p.locator('#ns-go').isDisabled())
        await p.locator('#ns-go').evaluate(el=>el.click())
        await p.getByText('Done',{exact:true}).waitFor()
        assert.equal(count,1)
        assert(await p.locator('.modal-b').innerText().then(x=>x.includes('another-synthetic-admin@example.test')))
        await p.getByText('Done',{exact:true}).click()
        await p.waitForFunction(()=>document.querySelectorAll('.admin-shop').length===3)
        await p.unroute(server.base+'/api/admin/shops')
      }
      await iso.waitForIdle();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
      console.log('PASS',width,lang,theme)
    }finally{await iso.close();await context.close()}
  }
}finally{await browser?.close();await server.close()}
