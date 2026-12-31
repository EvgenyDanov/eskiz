/** Synthetic local browser test. No actual social account is opened or looked up. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const root=resolve(fileURLToPath(new URL('..',import.meta.url)))
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-contact-channels-')),dest=join(tmp,'instance'),server=await createHttpTestServer()
let browser,db,control
const secrets=[],shots=process.env.PSC_CONTACT_CHANNEL_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0,prepared.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET,password)
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 control=new DatabaseSync(join(dest,'data/control.db'));const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Synthetic staff','channels-staff@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staff='channels-staff-session';secrets.push(staff);control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(staff,member.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const call=async(path,payload,method=payload===undefined?'GET':'POST',token=owner,status=200)=>{
  const r=await fetch(server.base+'/api/'+path,{method,headers:{'Content-Type':'application/json',Cookie:'psc_session='+token},...(payload===undefined?{}:{body:JSON.stringify(payload)})});assert.equal(r.status,status);return r.json()
 }
 await call('settings',{currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow',confirm_currency_change:true},'PUT')
 const contact=await call('contacts',{name:'Учебный клиент',company:'Демо организация',email:'fictional@example.test',phone:'+79990000001'})
 const job=await call('jobs',{contact_id:contact.id,title:'Тестовый заказ для каналов связи'})
 const path='contacts/'+contact.id+'/channels'
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,lang,theme){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',colorScheme:theme,locale:lang==='ru'?'ru-RU':'en-US'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',err=>errors.push(String(err.message||err)));await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}]);await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,async end(){await iso.waitForIdle();await iso.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const desk=await context(owner,false,'ru','light'),p=desk.p
 await p.goto(server.base+'/#/contacts/'+contact.id);const panel=p.locator('#contact-channels');await panel.locator('#cc-edit').waitFor()
 if(await p.locator('html').getAttribute('data-theme')!=='light')await p.locator('#theme-toggle').click()
 await panel.locator('#cc-edit').click()
 const row=i=>panel.locator('[data-cc-row]').nth(i)
 await row(0).locator('[data-cc-field=identifier]').fill('@fixture_account')
 await row(0).locator('[data-cc-field=url]').fill('https://t.me/fixture_account')
 await panel.locator('#cc-add').click();await row(1).locator('[data-cc-field=type]').selectOption('vk')
 await row(1).locator('[data-cc-field=identifier]').fill('@fictional_brand');await row(1).locator('[data-cc-field=url]').fill('https://vk.com/fictional_brand')
 await row(1).locator('[data-cc-primary]').check()
 assert.equal(await row(0).locator('[data-cc-primary]').isChecked(),false)
 await panel.locator('#cc-add').click();await row(2).locator('[data-cc-field=type]').selectOption('whatsapp')
 await row(2).locator('[data-cc-field=identifier]').fill('+7 999 000 00 01');await row(2).locator('[data-cc-field=url]').fill('https://wa.me/79990000001')
 await panel.locator('#cc-add').click();await row(3).locator('[data-cc-field=type]').selectOption('other')
 await row(3).locator('[data-cc-field=label]').fill('MAX');await row(3).locator('[data-cc-field=identifier]').fill('Учебный профиль');await row(3).locator('[data-cc-field=url]').fill('https://example.test/fixture')
 // No account requests, no partial write, and a cross-network link cannot be saved.
 assert.deepEqual((await call(path)).profiles,[])
 if(shots){await p.locator('#contact-channels').scrollIntoViewIfNeeded();await p.screenshot({path:join(shots,'contact-channels-edit-ru.png'),animations:'disabled'})}
 await row(0).locator('[data-cc-field=url]').fill('https://vk.com/fixture_account')
 await panel.locator('#cc-save').click();await panel.locator('#cc-error').waitFor({state:'visible'})
 assert.deepEqual((await call(path)).profiles,[]);assert.equal(await row(0).locator('[data-cc-field=identifier]').inputValue(),'@fixture_account')
 await row(0).locator('[data-cc-field=url]').fill('https://t.me/fixture_account')
 await panel.locator('#cc-save').click();await panel.locator('.cc-profile').first().waitFor()
 assert.equal(await panel.locator('.cc-profile').count(),4);assert.match(await panel.locator('.cc-profile').first().innerText(),/ВКонтакте.*Основной/s)
 assert.equal(await panel.locator('a.cc-open').count(),4)
 for(const link of await panel.locator('a.cc-open').all()){assert.match(await link.getAttribute('href'),/^https:\/\//);assert.equal(await link.getAttribute('target'),'_blank');assert.equal(await link.getAttribute('rel'),'noopener noreferrer')}
 assert.match(await p.locator('#view').innerText(),/fictional@example.test/)
 // A second editor changes the record while this draft is open. Never silently overwrite.
 await panel.locator('#cc-edit').click()
 await row(0).locator('[data-cc-field=identifier]').fill('Draft preserved')
 const prior=await call(path)
 const changed=prior.profiles.map(r=>({...r,primary:r.type==='telegram'}))
 await call(path,{revision:prior.revision,profiles:changed},'PUT')
 await panel.locator('#cc-save').click();await panel.locator('#cc-error').waitFor({state:'visible'})
 assert.match(await panel.locator('#cc-error').innerText(),/другой сотрудник/)
 assert.equal(await row(0).locator('[data-cc-field=identifier]').inputValue(),'Draft preserved')
 await panel.locator('#cc-cancel').click();await p.getByRole('dialog').getByRole('button',{name:'Отменить изменения',exact:true}).click()
 // Refresh after explicit discard and restore VK as the primary for the first screenshot.
 const latest=await call(path)
 await call(path,{revision:latest.revision,profiles:prior.profiles},'PUT')
 await p.reload();await panel.locator('.cc-profile').first().waitFor()

 if(shots){await p.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0)});await p.screenshot({path:join(shots,'contact-channels-ru-light.png'),animations:'disabled'})}
 // The order workspace uses the actual saved customer, not an order's guessed account.
 await p.goto(server.base+'/#/work-order/job/'+job.id);const order=p.locator('[data-order-contact-channels]');await order.locator('.cc-profile').first().waitFor()
 assert.equal(await order.locator('.cc-profile').count(),4);assert.match(await order.locator('.cc-profile').first().innerText(),/ВКонтакте.*Основной/s)
 if(shots)await p.screenshot({path:join(shots,'order-customer-channels-ru-light.png'),animations:'disabled'})
 await desk.end()
 const phone=await context(owner,true,'en','dark'),m=phone.p
 await m.goto(server.base+'/#/contacts/'+contact.id);const mobile=m.locator('#contact-channels');await mobile.locator('#cc-edit').waitFor()
 if(await m.locator('html').getAttribute('data-theme')!=='dark')await m.locator('#theme-toggle').click()
 assert.match(await mobile.innerText(),/Social networks and messengers/)
 await mobile.locator('#cc-edit').click();const mr=mobile.locator('[data-cc-row]')
 await mr.nth(0).locator('[data-cc-primary]').check();await mr.nth(3).locator('[data-cc-remove]').click()
 await mobile.locator('#cc-save').click();await mobile.locator('.cc-profile').first().waitFor()
 assert.equal(await mobile.locator('.cc-profile').count(),3)
 assert.match(await mobile.locator('.cc-profile').first().innerText(),/Telegram.*Primary/s)
 assert(await mobile.evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 if(shots){await m.reload();await mobile.locator('.cc-profile').first().waitFor();await mobile.scrollIntoViewIfNeeded();await m.screenshot({path:join(shots,'contact-channels-en-dark-mobile.png'),animations:'disabled'})}
 await phone.end()
 const readOnly=await context(staff,true,'ru','dark'),s=readOnly.p
 await s.goto(server.base+'/#/contacts/'+contact.id);await s.locator('#contact-channels .cc-profile').first().waitFor();assert.equal(await s.locator('#cc-edit').count(),0)
 await s.goto(server.base+'/#/work-order/job/'+job.id);await s.locator('.ow-identity').waitFor();assert.equal(await s.locator('[data-order-contact-channels]').count(),0)
 await readOnly.end()
 console.log('PASS actual contact channels RU/light desktop and EN/dark mobile, add/edit/delete primary, direct HTTPS links, rejected mismatch, existing email retained, order private manager view/staff contact readonly, no outside requests.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(tmp,{recursive:true,force:true})}
