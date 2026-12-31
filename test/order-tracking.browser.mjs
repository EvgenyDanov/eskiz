/** Synthetic local browser smoke. Set PSC_PLAYWRIGHT_MODULE and optionally PSC_CHROMIUM_EXECUTABLE. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,mkdirSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-tracking-browser-')),destination=join(temp,'instance'),server=await createHttpTestServer()
let browser
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',destination,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0,prepared.stderr)
 const env=JSON.parse(readFileSync(join(destination,'demo-env.json'),'utf8'));env.PSC_CUSTOMER_LANGUAGE='ru';env.PSC_TICK_MS='3600000'
 const password=readFileSync(join(destination,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 await server.start({cwd:destination,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(destination),password})});assert.equal(login.status,200)
 const session=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length)
 const api=async(path,body)=>{const r=await fetch(server.base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Cookie:'psc_session='+session},...(body?{body:JSON.stringify(body)}:{})});assert.equal(r.status,200,await r.clone().text());return r.json()}
 const contact=await api('/api/contacts',{name:'PRIVATE_BROWSER_CONTACT'})
 const job=await api('/api/jobs',{contact_id:contact.id,title:'PRIVATE_BROWSER_JOB'})
 const custom=process.env.PSC_CHROMIUM_EXECUTABLE
 browser=await chromium.launch(custom?{executablePath:custom,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const checks=[];const shotDir=process.env.PSC_TRACKING_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
 const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
 const run=async(mobile,language)=>{
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const isolation=await isolateBrowser(context,server.base,evidence),page=await context.newPage()
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  try{
   await context.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
   await context.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
   await page.goto(server.base+'/#/work-order/job/'+job.id)
   const fold=page.locator('[data-ow-fold=tracking]');await fold.waitFor();if(!await fold.evaluate(n=>n.open))await fold.locator(':scope > summary').click();const card=page.locator('[data-order-tracking]');await card.waitFor()
   const ru=language==='ru',create=ru?'Создать ссылку':'Create link',rotate=ru?'Перевыпустить ссылку':'Reissue link',revoke=ru?'Отозвать ссылку':'Revoke link',confirm=ru?'Подтвердить':'Confirm'
   await card.getByRole('button',{name:mobile?rotate:create,exact:true}).click()
   await card.getByRole('button',{name:confirm,exact:true}).click()
   const url=await card.locator('#ow-tracking-url').inputValue({timeout:15000})
   assert.match(url,/#k=[A-Za-z0-9_-]{43}$/)
   assert(await card.locator('img').evaluate(img=>img.complete&&img.naturalWidth>=180&&img.naturalHeight>img.naturalWidth))
   assert.equal(await card.locator('label').getAttribute('for'),'ow-tracking-url')
   assert(await card.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'mobile card overflow')
   const publicContext=await browser.newContext({viewport:{width:mobile?390:1280,height:mobile?844:900},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
   const pubIsolation=await isolateBrowser(publicContext,server.base,evidence),customer=await publicContext.newPage()
   const requests=[],customerErrors=[];customer.on('pageerror',e=>customerErrors.push(e.message));customer.on('request',r=>requests.push({url:r.url(),method:r.method(),referer:r.headers().referer||'',cookie:r.headers().cookie||'',body:r.method()==='POST'?r.postDataJSON():null}))
   try{
    await customer.goto(url)
    await customer.locator('#tracking-detail').waitFor({state:'visible'})
    assert.match(await customer.locator('#tracking-number').innerText(),new RegExp(job.job_number))
    const body=await customer.locator('body').innerText()
    assert(!body.includes('PRIVATE_BROWSER'));assert.match(body,/не подтверждает право на получение/)
    const key=new URLSearchParams(new URL(url).hash.slice(1)).get('k')
    assert.equal(new URL(url).pathname,'/p/o')
    // An older full-form URL for the same generation still runs the actual public
    // browser script. Do not copy or infer any customer information into that path.
    const db=new DatabaseSync(join(destination,'data/tenants',readdirSync(join(destination,'data/tenants'))[0],'eskiz.db'))
    const publicId=db.prepare('SELECT public_id FROM order_tracking_links WHERE job_id=?').get(job.id).public_id;db.close()
    const old=new URL(url);old.pathname='/p/order-status/'+publicId
    const oldPage=await publicContext.newPage();await oldPage.goto(old.href);await oldPage.locator('#tracking-detail').waitFor({state:'visible'})
    assert.match(await oldPage.locator('#tracking-number').innerText(),new RegExp(job.job_number))
    await oldPage.close()

    assert(requests.every(r=>!r.url.includes(key)&&!r.referer.includes(key)&&!r.cookie))
    assert.equal(requests.filter(r=>r.method==='POST'&&r.body?.k===key).length,1)
    assert.equal(await customer.locator('.tracking-record').count(),1)
    assert.match(await customer.locator('.tracking-record').innerText(),/при выдаче ссылки/)
    assert.equal(await customer.locator('.tracking-milestones .now').count(),1)
    // An actual existing board API transition and then a rewind, followed by
    // the customer's own explicit read-only refresh. No invented stages/dates.
    const move=async(stage)=>{const r=await fetch(server.base+'/api/jobs/'+job.id+'/stage',{method:'PATCH',headers:{'Content-Type':'application/json',Cookie:'psc_session='+session},body:JSON.stringify({stage})});assert.equal(r.status,200,await r.clone().text())}
    await move('prepress')
    await customer.locator('#tracking-refresh').click()
    await customer.locator('#tracking-state').getByText('Подготовка',{exact:true}).waitFor()
    await move('new')
    await customer.locator('#tracking-refresh').click()
    await customer.locator('#tracking-state').getByText('Принят',{exact:true}).waitFor()
    assert.deepEqual(await customer.locator('.tracking-record strong').allTextContents(),['Принят','Подготовка','Принят'])
    assert.equal(await customer.locator('.tracking-record time').count(),3)
    assert.equal(await customer.locator('.tracking-milestones .now').count(),1)
    assert.equal(await customer.locator('.tracking-milestones .done').count(),0)
    assert.equal(await customer.locator('.tracking-milestones .now').innerText(),'Принят')
    assert(await customer.locator('.tracking-card').evaluate(node=>node.scrollWidth<=node.clientWidth+1),'public tracking overflow')
    assert(!await customer.locator('body').getByText('PRIVATE_BROWSER',{exact:false}).count())
    if(mobile){await customer.locator('[data-tracking-lang=en]').click();await customer.locator('#tracking-history-title').getByText('Status history',{exact:true}).waitFor();assert.deepEqual(await customer.locator('.tracking-record strong').allTextContents(),['Received','Preparation','Received'])}
    if(shotDir)await customer.screenshot({path:join(shotDir,mobile?'journey-mobile.png':'journey-desktop.png'),fullPage:true,animations:'disabled'})
    assert(requests.every(r=>!r.url.includes(key)&&!r.referer.includes(key)&&!r.cookie))
    assert.equal(requests.filter(r=>r.method==='POST'&&r.body?.k===key).length,3)
    assert.equal(customerErrors.length,0)
    await pubIsolation.waitForIdle()
    // Revoke from a manager UI; refreshing the old QR clears previously held state.
    if(!mobile){
      await card.getByRole('button',{name:revoke,exact:true}).click();await card.getByRole('button',{name:confirm,exact:true}).click()
      await card.locator('#ow-tracking-url').waitFor({state:'detached'})
      await customer.locator('#tracking-refresh').click();await customer.getByText('Статус недоступен.',{exact:false}).waitFor();assert(!await customer.locator('#tracking-detail').isVisible());assert.equal(await customer.locator('#tracking-number').textContent(),'')
    }
   }finally{await pubIsolation.close();await publicContext.close()}
   await isolation.waitForIdle();assert.equal(errors.length,0,errors.join('\n'));checks.push(language+' '+(mobile?'mobile':'desktop')+' OK')
  }finally{await isolation.close();await context.close()}
 }
 await run(false,'ru');await run(true,'en')
 assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log(checks.join('; ')+'; no JS errors or external requests')
}finally{await browser?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
