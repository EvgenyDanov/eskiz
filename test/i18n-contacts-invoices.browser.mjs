import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,basename,resolve,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
import {parseLanguageIni,createTranslator} from '../public/js/i18n.js'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const tools=process.env.PSC_PLAYWRIGHT_MODULE || join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')
const {chromium}=await import(pathToFileURL(tools).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-i18n-customer-invoice-'))
let server,browser
const secrets=[]
try {
  const destination=join(temp,'instance')
  server=await createHttpTestServer()
  const prepared=spawnSync(process.execPath,['bin/demo.mjs',destination,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
  assert.equal(prepared.status,0,'Isolated demo preparation failed')
  const env=JSON.parse(readFileSync(join(destination,'demo-env.json'),'utf8'))
  const password=readFileSync(join(destination,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
  assert(password,'Demo password missing');secrets.push(password,env.PSC_SECRET)
  assert.equal(env.PSC_HOST,'127.0.0.1');assert.equal(env.PSC_DEMO,'1')
  await server.start({cwd:destination,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(destination),password})})
  assert.equal(login.status,200)
  const session=login.headers.getSetCookie().find(c=>c.startsWith('psc_session='))?.split(';')[0].slice('psc_session='.length)
  assert(session);secrets.push(session)
  const read=async pathname=>{const r=await fetch(server.base+pathname,{headers:{cookie:'psc_session='+session}});assert.equal(r.status,200,pathname);return r.json()}
  const contacts=(await read('/api/contacts')).contacts,invoices=await read('/api/invoices?status=all')
  assert(contacts.length&&invoices.length,'demo must have contacts and invoices')
  const contact=contacts[0],invoice=invoices.find(i=>i.status!=='void'&&i.amount_due>i.amount_paid)||invoices[0]
  const beforeContact=await read('/api/contacts/'+contact.id),beforeInvoice=await read('/api/invoices/'+invoice.id)
  for(const name of ['contacts','invoices']){
    const dict={}
    for(const lang of ['ru','en']){const r=await fetch(server.base+'/lang/'+lang+'/'+name+'.ini');assert.equal(r.status,200);dict[lang]=parseLanguageIni(await r.text())}
    assert.deepEqual(Object.keys(dict.ru).sort(),Object.keys(dict.en).sort())
    const fallback=createTranslator({language:'ru',messages:{},english:dict.en});assert.equal(fallback.t(name+'.title'),name==='contacts'?'Customers':'Invoices')
    const translator=createTranslator({language:'ru',messages:dict.ru,english:dict.en})
    if(name==='contacts'){assert.equal(translator.tp('contacts.filter.count',2,'x'),'2 клиента');assert.equal(translator.tp('contacts.filter.count',5,'x'),'5 клиентов');assert(!translator.th('contacts.detail.delete-title','x',{name:'<script>'}).includes('<script>'))}
  }
  browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
  const check=async (lang,mobile)=>{
    const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
    const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};const isolation=await isolateBrowser(context,server.base,evidence)
    const page=await context.newPage(),errors=[],writes=[]
    page.on('pageerror',e=>errors.push(String(e.message || e)))
    page.on('request',r=>{if(['POST','PUT','PATCH','DELETE'].includes(r.method())&&new URL(r.url()).pathname.startsWith('/api/'))writes.push(new URL(r.url()).pathname)})
    const checkText=async (selector,value)=>{const l=page.locator(selector);await l.waitFor({state:'visible'});await page.waitForFunction(({selector,value})=>document.querySelector(selector)?.innerText.trim()===value,{selector,value});assert.equal((await l.innerText()).trim(),value,selector)}
    const ru=lang==='ru'
    try {
      await context.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
      await page.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
      await page.goto(server.base+'/#/contacts');await page.locator('#list [data-id]').first().waitFor()
      assert.equal(await page.locator('html').getAttribute('lang'),lang)
      await checkText('#page-title',ru?'Клиенты':'Customers')
      await checkText('#new-c',ru?'+ Новый клиент':'+ New customer')
      assert.equal(await page.locator('#export-customers').getAttribute('download'),'eskiz-contacts.csv')
      assert.equal(await page.locator('#tag-mode option').first().getAttribute('value'),'all')
      assert((await page.locator('#list [data-id="'+contact.id+'"]').innerText()).includes(contact.name))
      await page.locator('#new-c').click();await checkText('.modal-bg .modal-h h3',ru?'Новый клиент':'New customer')
      await page.locator('#customer-more summary').click()
      assert.deepEqual(await page.locator('#customer-payment-term option').evaluateAll(nodes=>nodes.map(n=>n.value)),['due_on_receipt','net_15','net_30','net_45'])
      assert.equal(await page.locator('#customer-payment-term option[value="net_15"]').textContent(),ru?'Оплата в течение 15 дней':'Net 15')
      await page.locator('.modal-bg [data-close]').first().click()
      await page.goto(server.base+'/#/contacts/'+contact.id);await page.locator('#edit').waitFor()
      await checkText('#page-title',contact.name);await checkText('#edit',ru?'Редактировать':'Edit')
      await page.locator('#edit').click();assert.equal(await page.locator('.modal-bg input[name="name"]').inputValue(),beforeContact.contact.name);await page.locator('.modal-bg [data-close]').first().click()
      await page.goto(server.base+'/#/invoices');await page.locator('#list [data-id]').first().waitFor()
      await checkText('#page-title',ru?'Счета':'Invoices');await checkText('#tabs [data-s="all"]',ru?'Все':'All')
      assert.deepEqual(await page.locator('#tabs button').evaluateAll(nodes=>nodes.map(n=>n.dataset.s)),['all','unpaid','overdue','partial','paid','void'])
      assert((await page.locator('#list [data-id="'+invoice.id+'"]').innerText()).includes(invoice.invoice_number))
      await page.goto(server.base+'/#/invoices/'+invoice.id);await checkText('#page-title',invoice.invoice_number)
      assert((await page.locator('#view').innerText()).includes(ru?'Осталось оплатить':'Balance due'))
      if(await page.locator('#pay').count()){
        await page.locator('#pay').click()
        await checkText('.modal-bg .modal-h h3',ru?'Записать оплату':'Record payment')
        assert.deepEqual(await page.locator('.modal-bg select[name="method"] option').evaluateAll(nodes=>nodes.map(n=>n.value)),['card','check','cash','ach','other'])
        assert.equal(await page.locator('.modal-bg select[name="method"] option[value="cash"]').textContent(),ru?'Наличные':'Cash')
        await page.locator('.modal-bg [data-close]').first().click()
      }
      assert.deepEqual(writes,[],'language and opened dialogs must create no API mutations')
      assert.deepEqual(errors,[],'browser errors');assert.deepEqual(evidence.networkErrors,[],'network errors')
      console.log('PASS',lang,mobile?'mobile':'desktop','contacts, customer card, form, invoices, invoice card, payment, stable IDs')
    } finally {await isolation.close()}
  }
  for(const lang of ['ru','en'])await check(lang,false)
  await check('ru',true)
  assert.deepEqual(await read('/api/contacts/'+contact.id),beforeContact)
  assert.deepEqual(await read('/api/invoices/'+invoice.id),beforeInvoice)
  console.log('PASS dictionaries, HTTP, exact stored data, Chrome desktop and mobile')
} catch(error){console.error(redact(error.stack||error,secrets));process.exitCode=1}
finally{
  await browser?.close();await server?.close()
  const absolute=realpathSync(temp)
  assert.equal(dirname(absolute),realpathSync(tmpdir()));assert(basename(absolute).startsWith('eskiz-i18n-customer-invoice-'))
  rmSync(absolute,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
