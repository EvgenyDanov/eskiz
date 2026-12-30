/** Браузерная проверка личного профиля. Только одноразовая синтетическая установка. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,basename} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import pngjs from 'pngjs'
import {createHttpTestServer} from '../helpers/http-test-server.mjs'
import {isolateBrowser,redact} from './isolation.mjs'
const root=new URL('../..',import.meta.url),temp=mkdtempSync(join(tmpdir(),'eskiz-profile-browser-')),dest=join(temp,'demo')
const {chromium}=await import(pathToFileURL(process.env.ESKIZ_PLAYWRIGHT_PATH || join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
let server,browser
const secrets=[]
try{
  server=await createHttpTestServer()
  const p=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
  assert.equal(p.status,0,'demo preparation failed')
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),txt=readFileSync(join(dest,'LOGIN.txt'),'utf8'),ownerEmail=txt.match(/^Email: (.+)$/m)?.[1]?.trim(),ownerPassword=txt.match(/^Password: (.+)$/m)?.[1]?.trim()
  assert(ownerEmail&&ownerPassword);secrets.push(ownerPassword,env.PSC_SECRET)
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const request=(path,{method='GET',cookie,body}={})=>fetch(server.base+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const signIn=async(email,password)=>{const r=await request('/api/auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);const c=r.headers.getSetCookie().find(c=>c.startsWith('psc_session='))?.split(';')[0];assert(c);secrets.push(c);return c}
  const ownerCookie=await signIn(ownerEmail,ownerPassword)
  const members=[{role:'owner',email:ownerEmail,password:ownerPassword,cookie:ownerCookie},{role:'manager',name:'Руководитель тест',email:'browser-manager@example.test',password:'Synthetic-manager-password-88'},{role:'staff',name:'Сотрудник тест',email:'browser-staff@example.test',password:'Synthetic-staff-password-88'}]
  for(const m of members.slice(1)){secrets.push(m.password);const r=await request('/api/members',{method:'POST',cookie:ownerCookie,body:m});assert.equal(r.status,200);m.cookie=await signIn(m.email,m.password)}
  browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},jsErrors=[],snap=process.env.ESKIZ_PROFILE_SCREENSHOTS
  for(const m of members)for(const language of ['ru','en']){
    const mobile=m.role==='staff',context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1400,height:1000},locale:language==='ru'?'ru-RU':'en-US',serviceWorkers:'block'})
    const guard=await isolateBrowser(context,server.base,evidence)
    try{
      await context.addCookies([{name:'psc_session',value:m.cookie.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}])
      await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
      const page=await context.newPage()
      page.on('pageerror',error=>jsErrors.push(String(error.message||error)))
      await page.goto(server.base+'/#/')
      await page.locator('#profile-link[href="#/profile"]').waitFor({state:'attached'})
      if(mobile)await page.locator('#menu-btn').click()
      await page.locator('#profile-link').click()
      await page.locator('#profile-info-form').waitFor()
      await guard.waitForIdle({quietMs:500,timeoutMs:10000})
      assert.equal(await page.locator('#page-title').innerText(),language==='ru'?'Личный профиль':'Personal profile')
      assert.equal(await page.locator('#profile-email').inputValue(),m.email)
      for(const field of ['email','role','organization','position','department'])assert(await page.locator('#profile-'+field).evaluate(e=>e.readOnly))
      let newName=language==='ru'?'Профиль '+m.role+' <test>':'Profile '+m.role+' <test>'
      await page.locator('#profile-name').fill(newName)
      await page.locator('#profile-phone').fill('+7 999 555 1234')
      await page.locator('#profile-contact-email').fill('contact@example.test')
      await page.locator('#profile-about').fill('Synthetic bio <test>')
      const response=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname==='/api/auth/profile')
      await page.locator('#profile-save-name').click()
      assert.equal((await response).status(),200)
      await page.waitForFunction(value=>document.getElementById('shop-name')?.textContent===value,newName)
      assert.equal(await page.locator('#profile-name').inputValue(),newName)
      assert.equal(await page.locator('#profile-avatar').textContent(),newName.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase())
      assert.equal(await page.locator('#shop-name test').count(),0,'name is text, never an injected tag')
      assert.equal(await page.locator('#profile-info-status').innerText(),language==='ru'?'Профиль сохранён.':'Profile saved.')
      if(mobile)assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'mobile no horizontal overflow')
      if(m.role==='owner'&&language==='en'){
        await page.goto(server.base+'/#/settings')
        await page.locator('#view a[href="#/team"]').click()
        const personnel=page.locator('[data-member-profile]').first()
        await personnel.waitFor({state:'attached'})
        await personnel.click()
        await page.locator('input[name=position]').fill('Production Lead')
        await page.locator('input[name=department]').fill('Production')
        const save=page.waitForResponse(r=>r.request().method()==='PATCH'&&/\/api\/members\/\d+\/profile$/.test(new URL(r.url()).pathname))
        await page.locator('#staff-profile-save').click();assert.equal((await save).status(),200)
        await page.goto(server.base+'/#/profile')
        await page.locator('#profile-info-form').waitFor()
        assert.equal(await page.locator('#profile-position').inputValue(),'Production Lead')
      }
      if(snap&&language==='ru')await page.screenshot({path:join(snap,'profile-'+m.role+'-ru.png'),animations:'disabled'})
      if(m.role==='staff'&&language==='en'){
        const image=pngjs.PNG.sync.write({width:32,height:32,data:Buffer.alloc(32*32*4,220)})
        const uploaded=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/auth/profile/avatar')
        await page.locator('#profile-avatar-file').setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:image})
        assert.equal((await uploaded).status(),200)
        await page.waitForFunction(()=>document.querySelector('#profile-avatar img')?.naturalWidth===256)
        assert.equal(await page.locator('#shop-initials img').count(),1)
        const prefs=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname==='/api/auth/profile')
        await page.locator('#profile-theme').selectOption('dark')
        await page.locator('#profile-save-preferences').click();assert.equal((await prefs).status(),200)
        await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark')
        await page.reload();await page.locator('#profile-info-form').waitFor()
        assert.equal(await page.locator('#profile-theme').inputValue(),'dark')
        assert.equal(await page.locator('#profile-phone').inputValue(),'+7 999 555 1234')
        assert.equal(await page.locator('#profile-contact-email').inputValue(),'contact@example.test')
        await page.waitForFunction(()=>document.querySelector('#profile-avatar img')?.naturalWidth===256)
        const remove=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/auth/profile/avatar')
        await page.locator('#profile-avatar-remove').click();assert.equal((await remove).status(),200)
        await page.waitForFunction(()=>!document.querySelector('#profile-avatar img'))
        // Server-side language wins over device fallback across a reload.
        const news=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname==='/api/auth/profile')
        await page.locator('#profile-language').selectOption('ru')
        await page.locator('#profile-save-preferences').click();assert.equal((await news).status(),200)
        await page.waitForFunction(()=>document.documentElement.lang==='ru')
        await page.locator('#profile-info-form').waitFor()
        assert.equal(await page.locator('#profile-language').inputValue(),'ru')
        // Restore English through shell selector to exercise its member-specific persistence.
        page.once('dialog',d=>d.accept())
        await page.locator('#app-language').evaluate(e=>{e.value='en';e.dispatchEvent(new Event('change'))})
        await page.waitForFunction(()=>document.documentElement.lang==='en')
        await page.locator('#profile-info-form').waitFor()
        assert.equal(await page.locator('#profile-language').inputValue(),'en')
        const current=page.locator('#profile-current-password'),next=page.locator('#profile-new-password'),repeat=page.locator('#profile-confirm-password'),newPassword='Synthetic-browser-staff-next-99';secrets.push(newPassword)
        await current.fill(m.password);await next.fill(newPassword);await repeat.fill('Mismatch')
        await page.locator('#profile-save-password').click();assert.match(await page.locator('#profile-password-status').innerText(),/do not match/)
        await repeat.fill(newPassword)
        const pwresponse=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/auth/password')
        await page.locator('#profile-save-password').click();assert.equal((await pwresponse).status(),200)
        await page.waitForFunction(()=>document.getElementById('profile-password-status')?.textContent.includes('Password changed'))
        assert.equal(await current.inputValue(),'');assert.equal(await next.inputValue(),'');assert.equal(await repeat.inputValue(),'')
        assert.equal((await request('/api/auth/profile',{cookie:m.cookie})).status,401)
        const fresh=await signIn(m.email,newPassword),p=await request('/api/auth/profile',{cookie:fresh});assert.equal(p.status,200);assert.equal((await p.json()).profile.role,'staff')
      }
    }finally{await guard.close()}
  }
  assert.deepEqual(jsErrors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  console.log('PASS Chrome profile owner/manager/staff, RU/EN, sidebar entry, responsive mobile, escaped name, password form and rotated session; no errors or external requests')
}catch(error){console.error(redact(error.stack||error,secrets));process.exitCode=1}
finally{await browser?.close();await server?.close();const absolute=realpathSync(temp);assert.equal(dirname(absolute),realpathSync(tmpdir()));assert(basename(absolute).startsWith('eskiz-profile-browser-'));rmSync(absolute,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
