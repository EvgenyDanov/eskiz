/** Synthetic demo only. Run: node test/browser/spec-revisions.mjs
 * Optional ESKIZ_PLAYWRIGHT_PATH (module), ESKIZ_CHROMIUM_PATH (local executable),
 * ESKIZ_SPEC_SCREENSHOTS (existing destination folder). Never uses a production URL.
 */
import assert from 'node:assert/strict'
import { mkdtempSync,readFileSync,readdirSync,rmSync,realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,dirname,basename } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL,fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { createHttpTestServer } from '../helpers/http-test-server.mjs'
import { readDemoEmail } from '../helpers/demo-credentials.mjs'
import { isolateBrowser,redact } from './isolation.mjs'

const cwd=fileURLToPath(new URL('../..',import.meta.url))
const server=await createHttpTestServer()
const temp=mkdtempSync(join(tmpdir(),'eskiz-spec-browser-')),dest=join(temp,'demo')
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},secrets=[],errors=[]
let browser,db,guard,staffGuard
try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000})
  assert.equal(built.status,0,'Synthetic demo preparation failed')
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'))
  const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
  assert(password);secrets.push(password,env.PSC_SECRET)
  const owner=readDemoEmail(dest),staff='spec-browser-staff@example.test',staffPassword='Synthetic-staff-password-123'
  secrets.push(staffPassword)
  const slug=readdirSync(join(dest,'data','tenants'))[0]
  db=new DatabaseSync(join(dest,'data','tenants',slug,'eskiz.db'))
  const contact=Number(db.prepare('INSERT INTO contacts(name,company) VALUES(?,?)').run('Клиент проверки','ООО Тест').lastInsertRowid)
  const estimate=Number(db.prepare('INSERT INTO estimates(contact_id,estimate_number,status,items,total) VALUES(?,?,?,?,?)').run(contact,'BROWSER-SPEC','approved',JSON.stringify([{description:'Футболка',sizes:{M:3},unit_price:777}]),2331).lastInsertRowid)
  const job=Number(db.prepare('INSERT INTO jobs(contact_id,estimate_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,?,?,?,?,?,?,?)').run(contact,estimate,'BROWSER-SPEC-JOB','Исходный заказ','active','production',JSON.stringify([{description:'Футболка',sizes:{M:3}}]),JSON.stringify({M:3})).lastInsertRowid)
  for(const [key,value] of [['currency','RUB'],['locale','ru-RU'],['timezone','Europe/Moscow']])db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value)
  db.close();db=null
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const request=(path,{method='GET',cookie,body}={})=>fetch(server.base+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const login=async(email,password)=>{
    const r=await request('/api/auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200)
    const cookie=r.headers.getSetCookie().find(c=>c.startsWith('psc_session='))?.split(';')[0];assert(cookie);secrets.push(cookie,cookie.split('=').slice(1).join('='))
    return cookie
  }
  const ownerCookie=await login(owner,password)
  assert.equal((await request('/api/members',{method:'POST',cookie:ownerCookie,body:{name:'Synthetic staff',email:staff,password:staffPassword,role:'staff'}})).status,200)
  const staffCookie=await login(staff,staffPassword)
  const {chromium}=await import(pathToFileURL(process.env.ESKIZ_PLAYWRIGHT_PATH||join(tmpdir(),'eskiz-browser-tools','node_modules/playwright/index.mjs')).href)
  const options=process.env.ESKIZ_CHROMIUM_PATH?{executablePath:process.env.ESKIZ_CHROMIUM_PATH,chromiumSandbox:process.env.ESKIZ_BROWSER_SANDBOX!=='0'}:{channel:'chrome',chromiumSandbox:true}
  browser=await chromium.launch({headless:true,...options})
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:960},locale:'ru-RU'})
  guard=await isolateBrowser(context,server.base,evidence)
  const addSession=async(ctx,cookie,lang)=>{
    await ctx.addCookies([{name:'psc_session',value:cookie.split('=').slice(1).join('='),url:server.base,httpOnly:true,sameSite:'Lax'}])
    await ctx.addInitScript(language=>localStorage.setItem('eskiz-interface-language',language),lang)
  }
  await addSession(context,ownerCookie,'ru')
  const page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)))
  await page.goto(server.base+'/#/board')
  await page.locator('.jcard[data-id="'+job+'"] a[href="#/work-order/job/'+job+'"]').click()
  await page.getByRole('tab',{name:'Версии ТЗ',exact:true}).click()
  const panel=page.locator('#ow-panel-revisions')
  const capture=()=>panel.getByRole('button',{name:'Сохранить текущий заказ как версию ТЗ'})
  const submitted=()=>panel.getByRole('button',{name:'Отметить как переданное'})
  const decide=async({source,evidence,action})=>{
    await panel.getByText('Зафиксировать решение клиента').waitFor()
    await panel.locator('[name=client_name]').fill('Тестовый клиент')
    // Convert a known previous timestamp to this browser's datetime-local input.
    const yesterday=await page.evaluate(()=>{const d=new Date(Date.now()-86400000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)})
    await panel.locator('[name=client_at]').fill(yesterday)
    await panel.locator('[name=source]').selectOption(source)
    await panel.locator('[name=evidence]').fill(evidence)
    await panel.getByRole('button',{name:action}).click()
  }
  await capture().waitFor()
  assert.ok(await panel.getByText('Версии ТЗ ещё не сохранены.').count())
  await panel.locator('[name=note]').fill('Исходное ТЗ')
  await capture().click();await submitted().waitFor()
  await submitted().click()
  await decide({source:'email',evidence:'Письмо подтверждение №123 <test>',action:'Зафиксировать согласование'})
  await panel.getByText('Согласование зафиксировано именно',{exact:false}).waitFor()
  assert.match(await panel.innerText(),/Письмо подтверждение №123 <test>/)
  assert.equal(await panel.locator('test').count(),0)
  const liveJobBefore=await (await request('/api/jobs/'+job,{cookie:ownerCookie})).json()
  assert.equal(liveJobBefore.title,'Исходный заказ')
  assert.equal(liveJobBefore.stage,'production')
  assert.equal((await request('/api/jobs/'+job,{method:'PUT',cookie:ownerCookie,body:{title:'ТЗ после изменения <test>',notes:'Внутреннее примечание'}})).status,200)
  await page.locator('#ow-refresh').click()
  await capture().waitFor()
  await panel.locator('[name=note]').fill('Изменили название заказа')
  await capture().click();await panel.getByText('Изменения относительно предыдущей версии').waitFor()
  assert.match(await panel.innerText(),/ТЗ после изменения <test>/)
  assert.equal(await panel.locator('test').count(),0)
  assert.equal(await panel.locator('.ow-sr-version').count(),2)
  assert.equal(await panel.locator('.ow-sr-detail-top').getByText('Черновик').count(),1)
  assert.equal(await panel.locator('.ow-sr-version').filter({hasText:'Версия 1'}).getByText('Согласование зафиксировано').count(),1)
  const snap=process.env.ESKIZ_SPEC_SCREENSHOTS
  if(snap)await page.screenshot({path:join(snap,'spec-history-desktop.png'),fullPage:true,animations:'disabled'})
  await page.setViewportSize({width:390,height:844})
  await page.reload();await page.getByRole('tab',{name:'Версии ТЗ',exact:true}).click()
  await panel.getByText('Изменения относительно предыдущей версии').waitFor()
  assert.ok(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth+2),'mobile panel overflow')
  if(snap)await page.screenshot({path:join(snap,'spec-history-mobile.png'),fullPage:true,animations:'disabled'})
  await panel.locator('.ow-sr-version').filter({hasText:'Версия 1'}).click()
  await panel.getByText('Согласование зафиксировано именно',{exact:false}).waitFor()
  assert.equal(await panel.locator('[data-spec-submit],.ow-sr-decision').count(),0)
  await panel.locator('.ow-sr-version').filter({hasText:'Версия 2'}).click()
  await submitted().click()
  await decide({source:'messenger',evidence:'Нужны правки текста',action:'Зафиксировать запрос изменений'})
  await panel.locator('.ow-sr-detail-top').getByText('Запрошены изменения').waitFor()
  const liveJobAfter=await (await request('/api/jobs/'+job,{cookie:ownerCookie})).json()
  assert.equal(liveJobAfter.stage,liveJobBefore.stage)
  assert.equal(liveJobAfter.art_approved_at,liveJobBefore.art_approved_at)
  assert.equal(liveJobAfter.title,'ТЗ после изменения <test>')
  await guard.waitForIdle({quietMs:500,timeoutMs:10000});await guard.close();guard=null
  const st=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844},locale:'en-US'})
  staffGuard=await isolateBrowser(st,server.base,evidence);await addSession(st,staffCookie,'en')
  const sp=await st.newPage();sp.on('pageerror',e=>errors.push(String(e)))
  await sp.goto(server.base+'/#/work-order/job/'+job)
  await sp.getByRole('tab',{name:'Specification versions',exact:true}).click()
  const staffPanel=sp.locator('#ow-panel-revisions')
  await staffPanel.locator('.ow-sr-version').first().waitFor()
  assert.equal(await staffPanel.locator('.ow-sr-version').count(),2)
  assert.equal(await staffPanel.locator('.ow-sr-capture,.ow-sr-decision,[data-spec-submit]').count(),0)
  await staffPanel.locator('.ow-sr-version').filter({hasText:'Version 1'}).click()
  await staffPanel.getByText('Approval was recorded for this exact historical version',{exact:false}).waitFor()
  assert.doesNotMatch(await staffPanel.innerText(),/Письмо подтверждение|Commercial data/)
  assert.ok(await staffPanel.evaluate(e=>e.scrollWidth<=e.clientWidth+2))
  await staffGuard.waitForIdle({quietMs:500,timeoutMs:10000});await staffGuard.close();staffGuard=null
  assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  console.log('PASS: specification versions through job board; immutable v1 approval, second version compare and rejection, evidence, production state unchanged, RU/EN read-only staff, desktop/mobile, no browser or network errors.')
}catch(error){console.error(redact(error.stack||error,secrets));process.exitCode=1}
finally{
  await guard?.close();await staffGuard?.close();await browser?.close();db?.close();await server.close()
  const absolute=realpathSync(temp)
  assert.equal(dirname(absolute),realpathSync(tmpdir()));assert(basename(absolute).startsWith('eskiz-spec-browser-'))
  rmSync(absolute,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
