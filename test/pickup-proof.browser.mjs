/** Synthetic manager and employee browser checks. Set PSC_PLAYWRIGHT_MODULE and PSC_CHROMIUM_EXECUTABLE. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-pickup-browser-')),destination=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
const shotDir=process.env.PSC_PICKUP_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',destination,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0,prepared.stderr)
 const env=JSON.parse(readFileSync(join(destination,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET)
 const password=readFileSync(join(destination,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();secrets.push(password)
 control=new DatabaseSync(join(destination,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(destination,'data/tenants',readdirSync(join(destination,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Staff','pickup-browser@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='fixture-pickup-browser-staff';secrets.push(staffToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(staffToken,member.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:destination,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(destination),password})});assert.equal(login.status,200)
 const session=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(session)
 const api=async(path,body,method=body?'POST':'GET')=>{const r=await fetch(server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:'psc_session='+session},...(body?{body:JSON.stringify(body)}:{})});assert.equal(r.status,200,await r.clone().text());return r.json()}
 const contact=await api('/api/contacts',{name:'Fixture Pickup Customer'})
 const job1=await api('/api/jobs',{contact_id:contact.id,title:'Fixture Pickup Job 1'})
 const job2=await api('/api/jobs',{contact_id:contact.id,title:'Fixture Pickup Job 2'})
 await api('/api/jobs/'+job1.id+'/stage',{stage:'shipping'},'PATCH');await api('/api/jobs/'+job2.id+'/stage',{stage:'shipping'},'PATCH')
 const stateBefore=JSON.stringify(db.prepare('SELECT * FROM jobs WHERE id IN (?,?) ORDER BY id').all(job1.id,job2.id)),shippingBefore=db.prepare('SELECT count(*) n FROM shipping_records').get().n,stockBefore=db.prepare('SELECT count(*) n FROM inventory_documents').get().n,paymentBefore=db.prepare('SELECT count(*) n FROM payments').get().n
 const custom=process.env.PSC_CHROMIUM_EXECUTABLE
 browser=await chromium.launch(custom?{executablePath:custom,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
 async function flow(job,mobile,language){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const isolation=await isolateBrowser(c,server.base,evidence),page=await c.newPage(),errors=[],requests=[]
  page.on('pageerror',e=>errors.push(String(e.message)));page.on('request',r=>requests.push({url:r.url(),referer:r.headers().referer||''}))
  try{
   await c.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
   await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
   await page.goto(server.base+'/#/work-order/job/'+job.id)
   const card=page.locator('[data-pickup-proof]'),ru=language==='ru'
   await card.getByRole('button',{name:ru?'Выпустить код получения':'Issue pickup code',exact:true}).click()
   const confirm=()=>card.locator('[data-pickup-confirm]')
   assert(await confirm().isDisabled(),'Issuance must require identity review')
   await card.locator('#ow-pickup-customer-check').check()
   await confirm().click()
   const code=await card.locator('#ow-pickup-code').inputValue({timeout:15000});secrets.push(code)
   assert.match(code,/^PK-(?:[0-9A-F]{4}-){3}[0-9A-F]{4}$/)
   assert(await card.locator('img').evaluate(img=>img.complete&&img.naturalWidth===180))
   assert.equal(await card.locator('a[href^="data:image"]').count(),1)
   if(shotDir)await page.screenshot({path:join(shotDir,mobile?'issued-mobile.png':'issued-desktop.png'),fullPage:true,animations:'disabled'})
   let activeCode=code
   if(mobile){
    await card.getByRole('button',{name:'Reissue code',exact:true}).click()
    await card.locator('#ow-pickup-customer-check').check();await confirm().click()
    await page.waitForFunction(old=>document.querySelector('#ow-pickup-code')?.value&&document.querySelector('#ow-pickup-code')?.value!==old,code);activeCode=await card.locator('#ow-pickup-code').inputValue();secrets.push(activeCode);assert.notEqual(activeCode,code)
   }
   const input=()=>card.locator('#ow-pickup-verify-code')
   await input().fill(mobile?code:'PK-FFFF-FFFF-FFFF-FFFF')
   const verify=()=>card.getByRole('button',{name:ru?'Проверить код получения':'Check pickup code',exact:true})
   await verify().click()
   await card.getByRole('alert').getByText(ru?'Код неверный или недействительный. Это не подтверждённая выдача.':'The code is incorrect or invalid. This is not a verified collection.',{exact:true}).waitFor()
   await input().fill('ESKIZ-PICKUP:'+activeCode);await verify().click()
   await card.locator('.ow-pickup-verified').waitFor()
   const collect=()=>card.getByRole('button',{name:ru?'Записать подтверждённую выдачу':'Record verified collection',exact:true})
   assert(await collect().isDisabled())
   assert.equal(db.prepare('SELECT count(*) n FROM pickup_receipts WHERE order_number=?').get(job.job_number).n,0)
   await card.locator('#ow-pickup-recipient-check').check();assert(await collect().isDisabled())
   await card.locator('#ow-pickup-actual-check').check();assert(!await collect().isDisabled())
   await collect().click()
   await card.locator('.ow-pickup-receipt').waitFor()
   assert.equal(await card.locator('#ow-pickup-code').count(),0)
   assert.equal(await card.locator('#ow-pickup-verify-code').count(),0)
   assert.equal(await card.getByRole('button',{name:ru?'Перевыпустить код':'Reissue code',exact:true}).count(),0)
   assert(await card.evaluate(node=>node.scrollWidth<=node.clientWidth+2),'Pickup card overflows')
   assert(!requests.some(r=>r.url.includes(activeCode)||r.referer.includes(activeCode)))
   assert.equal(await page.evaluate(secret=>Object.values(localStorage).some(x=>x.includes(secret))||Object.values(sessionStorage).some(x=>x.includes(secret)),activeCode),false)
   const get=await api('/api/jobs/'+job.id+'/pickup-proof');assert.equal(get.state,'collected');assert.equal(get.code,undefined)
   if(shotDir)await page.screenshot({path:join(shotDir,mobile?'receipt-mobile.png':'receipt-desktop.png'),fullPage:true,animations:'disabled'})
   await isolation.waitForIdle();assert.deepEqual(errors,[])
  }finally{await isolation.close();await c.close()}
 }
 await flow(job1,false,'ru');await flow(job2,true,'en')
 assert.equal(db.prepare('SELECT count(*) n FROM pickup_receipts').get().n,2)
 assert.equal(JSON.stringify(db.prepare('SELECT * FROM jobs WHERE id IN (?,?) ORDER BY id').all(job1.id,job2.id)),stateBefore)
 assert.equal(db.prepare('SELECT count(*) n FROM shipping_records').get().n,shippingBefore);assert.equal(db.prepare('SELECT count(*) n FROM inventory_documents').get().n,stockBefore);assert.equal(db.prepare('SELECT count(*) n FROM payments').get().n,paymentBefore)
 const employee=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),guard=await isolateBrowser(employee,server.base,evidence),staff=await employee.newPage()
 await employee.addCookies([{name:'psc_session',value:staffToken,url:server.base,httpOnly:true,sameSite:'Lax'}])
 await staff.goto(server.base+'/#/work-order/job/'+job1.id);await staff.locator('.ow').waitFor()
 assert.equal(await staff.locator('[data-pickup-proof]').count(),0)
 await guard.waitForIdle();await guard.close();await employee.close()
 assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('Pickup browser: manager desktop RU/mobile EN, explicit identity-reviewed issuance, reissue, wrong code rejection, separate verify and actual handover confirmation, one receipt/job, employee hidden, no logistics/stock/payment/stage mutation or secret URL.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
