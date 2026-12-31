/** Synthetic full-page order entry, actual managed API with isolated fixtures.
 * Run: PSC_PLAYWRIGHT_MODULE=... PSC_CHROMIUM_PATH=... node test/order-create-page.browser.mjs
 */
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
const tmp=mkdtempSync(join(tmpdir(),'eskiz-create-page-')),dest=join(tmp,'instance'),server=await createHttpTestServer()
let browser,db
const secrets=[]
const shots=process.env.PSC_CREATE_PAGE_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0,prepared.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET,password)
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const call=async(path,payload,status=201)=>{const r=await fetch(server.base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(payload)});assert.equal(r.status,status);return r.json()}
 const region=await fetch(server.base+'/api/settings',{method:'PUT',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify({currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow',confirm_currency_change:true})});assert.equal(region.status,200)
 const contact=await call('contacts',{name:'Create page fixture customer',email:'create-page@example.test'},200)
 const item=(await call('inventory/items',{article:'OC-TEE',name:'Тестовая футболка',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const variant=(await call('inventory/items/'+item.id+'/variants',{sku:'OC-TEE-M',parameters:{Размер:'M',Цвет:'Белый'}})).variant
 const totals=()=>JSON.stringify(['invoices','payments','estimates','inventory_documents','inventory_positions','production_execution_plans'].map(name=>db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()))
 const initial=totals(),start=db.prepare('SELECT count(*) n FROM jobs').get().n
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function flow(mobile,lang,theme,loseAck=false){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',colorScheme:theme,locale:lang==='ru'?'ru-RU':'en-US'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',err=>errors.push(String(err.message||err)))
  try{
   await c.addCookies([{name:'psc_session',value:owner,url:server.base,httpOnly:true,sameSite:'Lax'}])
   await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
   await p.goto(server.base+'/#/board?new=1')
   await p.locator('#order-create').waitFor()
   assert.equal(new URL(p.url()).hash,'#/do/job')
   assert.equal(await p.getByRole('dialog').count(),0)
   assert.equal(await p.locator('html').getAttribute('lang'),lang)
   if(await p.locator('html').getAttribute('data-theme')!==theme)await p.locator('#theme-toggle').click()
   assert.equal(await p.locator('html').getAttribute('data-theme'),theme)
   const prior=db.prepare('SELECT count(*) n FROM jobs').get().n
   // The top save button can report multiple errors without moving through all fields.
   await p.locator('[data-oc-submit]').first().click()
   await p.locator('#oc-error').waitFor({state:'visible'})
   assert.equal(await p.locator('#oc-error button').count(),2)
   assert.equal(await p.locator('#oc-error').evaluate(x=>document.activeElement===x),true)
   assert.equal(await p.locator('#job-customer').getAttribute('aria-invalid'),'true')
   assert.equal(await p.locator('#job-title').getAttribute('aria-invalid'),'true')
   await p.locator('#oc-error button').last().click()
   assert.equal(await p.locator('#job-title').evaluate(x=>document.activeElement===x),true)
   assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,prior)
   await p.locator('#job-customer-search').fill('create-page@example.test')
   assert.equal(await p.locator('#job-customer option').count(),2)
   await p.locator('#job-customer-search').press('Enter')
   assert.equal(await p.locator('#job-customer').inputValue(),String(contact.id))
   assert.equal(await p.locator('#job-customer').getAttribute('aria-invalid'),null)
   await p.locator('#job-customer-search').fill('no-customer-matches-this-query')
   assert.equal(await p.locator('#job-customer').inputValue(),String(contact.id))
   await p.locator('#job-customer-search').press('Enter')
   assert.equal(await p.locator('#job-customer').inputValue(),String(contact.id))
   assert.match(await p.locator('#oc-contact-count').innerText(),lang==='ru'?/не найдены/:/No matching/)
   await p.locator('#oc-contact-clear').click()
   assert.equal(await p.locator('#job-customer-search').inputValue(),'')
   assert.equal(await p.locator('#job-customer').inputValue(),String(contact.id))
   const title='Full create '+lang+' '+theme
   await p.locator('[name=title]').fill(title)
   assert.equal(await p.locator('#oc-error').isVisible(),false)
   await p.locator('[name=due_date]').fill('2027-01-21');assert.equal(await p.locator('#oc-due-preview').innerText(),'21.01.2027')
   await p.locator('[name=assigned_to]').fill('Synthetic employee')
   await p.locator('[name=rush]').check()
   await p.locator('[name=notes]').fill('Preserve exact notes')
   await p.locator('[name=shipping_address]').fill('Test delivery')
   const first=p.locator('[data-oc-line]').first()
   await first.locator('[data-action=lookup]').click()
   await first.locator('[data-picker] input').fill(variant.sku)
   await first.locator('[data-picker] input').press('Enter')
   await first.locator('[data-pick]').filter({hasText:variant.sku}).waitFor()
   await first.locator('[data-picker] input').fill('unknown product')
   assert.equal(await first.locator('[data-pick]').count(),0,'Stale results must not remain selectable')
   await first.locator('[data-picker] input').fill(variant.sku)
   await first.locator('[data-action=search]').click()
   await first.locator('[data-pick]').filter({hasText:variant.sku}).click()
   assert.equal(await first.locator('[data-size-name]').evaluate(x=>document.activeElement===x),true)
   assert.equal(await first.locator('[data-oc-field=sku]').inputValue(),variant.sku)
   await first.locator('[data-oc-field=decoration]').selectOption('Embroidery')
   await first.locator('[data-size-name]').fill('M');await first.locator('[data-size-count]').fill('12')
   await p.locator('#oc-add-line').click()
   const second=p.locator('[data-oc-line]').nth(1)
   await second.locator('[data-oc-field=description]').fill(mobile?'Custom mug':'Custom hoodie')
   await second.locator('[data-oc-field=garment]').fill('HOOD-01')
   await second.locator('[data-oc-field=decoration]').selectOption(mobile?'Sublimation':'DTF Transfer')
   if(mobile){await second.locator('[data-size-name]').fill('OS');await second.locator('[data-size-count]').fill('10')}else{await second.locator('[data-size-name]').fill('L');await second.locator('[data-size-count]').fill('6');await second.locator('[data-action=add-size]').click();await second.locator('[data-size-name]').nth(1).fill('XL');await second.locator('[data-size-count]').nth(1).fill('4')}
   assert.match(await p.locator('#oc-total').innerText(),/22/)
   await second.locator('[data-action=remove-line]').click()
   await p.getByRole('dialog').waitFor()
   await p.getByRole('dialog').locator('.modal-f [data-close]').click()
   assert.equal(await p.locator('[data-oc-line]').count(),2,'Accidental removal can be cancelled')
   assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,prior)
   // Guards: a manual realtime-style repaint and cancelled navigation keep every field.
   await p.evaluate(async()=>{const {runRouter}=await import('/js/core.js');await runRouter()})
   assert.equal(await p.locator('[name=title]').inputValue(),title)
   await p.evaluate(()=>{const a=document.createElement('a');a.href='#/do/job';document.body.append(a);a.click();a.remove()})
   assert.equal(await p.locator('[name=title]').inputValue(),title)
   assert.equal(await second.locator('[data-size-count]').last().inputValue(),mobile?'10':'4')
   await p.locator('.oc-top-actions a').click();await p.getByRole('dialog').waitFor()
   await p.getByRole('dialog').locator('.modal-f [data-close]').click()
   assert.equal(await p.locator('[name=title]').inputValue(),title)
   if(shots){
    await p.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0)})
    await p.screenshot({path:join(shots,'order-create-'+lang+'-'+theme+(mobile?'-mobile':'-desktop')+'.png'),animations:'disabled'})
    await p.locator('.oc-items').evaluate(el=>{el.scrollIntoView({block:'start'});window.scrollBy(0,-120)})
    await p.screenshot({path:join(shots,'order-items-'+lang+'-'+theme+(mobile?'-mobile':'-desktop')+'.png'),animations:'disabled'})
   }
   // Validate all visible failures, including a hidden general field. Correcting one
   // should not erase the other error or the values entered elsewhere.
   await second.locator('[data-size-count]').last().fill('0')
   await p.locator('#job-legacy-fields summary').click()
   await p.locator('#job-garment').fill('General model conflict')
   await p.locator('#job-legacy-fields summary').click()
   await p.locator('[name=shipping_address]').fill(Array.from({length:9},(_,i)=>'Address line '+i).join('\n'))
   await p.locator('#save').click();await p.locator('#oc-error').waitFor({state:'visible'})
   assert.equal(await p.locator('#oc-error button').count(),3)
   assert.equal(await second.locator('[data-size-count]').last().getAttribute('aria-invalid'),'true')
   assert.equal(await p.locator('#job-garment').getAttribute('aria-invalid'),'true')
   assert.equal(await p.locator('#job-shipping-address').getAttribute('aria-invalid'),'true')
   assert.equal(await p.locator('#oc-error').evaluate(x=>document.activeElement===x),true)
   if(shots)await p.screenshot({path:join(shots,'order-errors-'+lang+'-'+theme+'.png'),animations:'disabled'})
   await p.locator('#oc-error button').nth(1).click()
   assert.equal(await p.locator('#job-legacy-fields').evaluate(x=>x.open),true)
   assert.equal(await p.locator('#job-garment').evaluate(x=>document.activeElement===x),true)
   await p.locator('#job-garment').fill('')
   assert.equal(await p.locator('#oc-error button').count(),2)
   assert.equal(await p.locator('#job-garment').getAttribute('aria-invalid'),null)
   assert.equal(await second.locator('[data-size-count]').last().getAttribute('aria-invalid'),'true')
   assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,prior)
   await p.locator('[name=shipping_address]').fill('Test delivery')
   assert.equal(await p.locator('#oc-error button').count(),1)
   await p.locator('#oc-error button').click()
   assert.equal(await second.locator('[data-size-count]').last().evaluate(x=>document.activeElement===x),true)
   await second.locator('[data-size-count]').last().fill(mobile?'10':'4')
   assert.equal(await p.locator('#oc-error').isVisible(),false)
   assert.equal(await second.locator('[data-size-count]').last().getAttribute('aria-invalid'),null)
   assert(await p.locator('#order-create').evaluate(x=>x.scrollWidth<=x.clientWidth+1))
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))

   const reqs=[]
   if(loseAck)await p.route('**/api/jobs/create/structured',async route=>{
    reqs.push(route.request().postDataJSON())
    const response=await route.fetch()
    if(reqs.length===1){assert.equal(response.status(),201);await route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:'Synthetic acknowledgement loss'})})}
    else await route.fulfill({response})
   })
   await p.locator('#save').evaluate(button=>{const top=button.closest('form').querySelector('[data-oc-submit]');top.click();button.click()})
   if(loseAck){
    await p.locator('#oc-error').waitFor({state:'visible'})
    assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,prior+1)
    assert.equal(await p.locator('[name=title]').isDisabled(),true)
    assert.equal(await p.locator('#save').isEnabled(),true)
    await p.locator('#save').click()
   }
   await p.locator('#ow-panel-items').waitFor({state:'visible'})
   const job=db.prepare('SELECT * FROM jobs WHERE title=?').get(title)
   assert(job);assert.equal(job.stage,'new');assert.equal(job.contact_id,contact.id);assert.equal(job.rush,1);assert.equal(job.shipping_address,'Test delivery')
   const rows=JSON.parse(job.line_sizes);assert.equal(rows.length,2);assert.equal(rows[0].catalog_variant_id,variant.id);assert.equal(rows[0].decoration,'Embroidery');assert.deepEqual(rows[1].sizes,mobile?{OS:10}:{L:6,XL:4});assert.equal(rows[1].decoration,mobile?'Sublimation':'DTF Transfer')
   assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,prior+1)
   assert.equal(totals(),initial)
   if(loseAck){assert.equal(reqs.length,2);assert.deepEqual(reqs[0],reqs[1])}
   // Edit actual stored lines in the order workspace; the modal footer stays reachable
   // and local removal can be reversed with its exact source/SKU metadata.
   await p.locator('#ow-edit-lines').click();await p.locator('#jle-save').waitFor()
   const jle=p.locator('.order-lines-edit')
   assert.equal(await jle.locator('[data-jle-row]').count(),2)
   await jle.locator('[data-jle-row]').last().locator('[data-action=remove-line]').click()
   assert.equal(await jle.locator('[data-jle-row]').count(),1)
   await jle.locator('#jle-restore').click()
   assert.equal(await jle.locator('[data-jle-row]').count(),2)
   const item=jle.locator('[data-jle-row]').last()
   assert.equal(await item.locator('[data-jle-field=description]').inputValue(),mobile?'Custom mug':'Custom hoodie')
   await item.locator('[data-size-count]').first().fill('0')
   await jle.locator('#jle-save').click()
   assert.equal(await jle.locator('#jle-error').isVisible(),true)
   assert.equal(await jle.locator('#jle-error').evaluate(x=>document.activeElement===x),true)
   assert.equal(await item.locator('[data-size-count]').first().getAttribute('aria-invalid'),'true')
   await jle.locator('#jle-error button').first().click()
   assert.equal(await item.locator('[data-size-count]').first().evaluate(x=>document.activeElement===x),true)
   await item.locator('[data-size-count]').first().fill(mobile?'10':'6')
   assert.equal(await jle.locator('#jle-error').isVisible(),false)
   assert.equal(await item.locator('[data-size-count]').first().getAttribute('aria-invalid'),null)
   assert.equal(db.prepare('SELECT line_sizes FROM jobs WHERE id=?').get(job.id).line_sizes,job.line_sizes)
   if(shots)await p.screenshot({path:join(shots,'order-edit-lines-'+lang+'-'+theme+'.png'),animations:'disabled'})
   await jle.locator('#jle-save').click();await jle.waitFor({state:'detached'})
   await p.locator('#ow-edit-lines').waitFor()
   assert.deepEqual(JSON.parse(db.prepare('SELECT line_sizes FROM jobs WHERE id=?').get(job.id).line_sizes),JSON.parse(job.line_sizes))
   // Header edit uses the actual legacy detail entry without changing stored line metadata.
   await p.locator('.ow-hero-actions a[href="#/jobs/'+job.id+'"]').click();await p.locator('#edit').click()
   const header=p.locator('.order-header-edit');await header.waitFor()
   await header.locator('[name=title]').fill('');await header.locator('#save').click()
   assert.equal(await header.locator('#job-header-error button').count(),1)
   await header.locator('#job-header-error button').click()
   assert.equal(await header.locator('[name=title]').evaluate(x=>document.activeElement===x),true)
   await header.locator('[name=title]').fill(title)
   await header.locator('[name=notes]').fill('Edited header only')
   assert.equal(await header.locator('#job-header-error').isVisible(),false)
   if(shots)await p.screenshot({path:join(shots,'order-edit-header-'+lang+'-'+theme+'.png'),animations:'disabled'})
   await header.locator('#save').click();await header.waitFor({state:'detached'})
   assert.equal(db.prepare('SELECT notes FROM jobs WHERE id=?').get(job.id).notes,'Edited header only')
   assert.deepEqual(JSON.parse(db.prepare('SELECT line_sizes FROM jobs WHERE id=?').get(job.id).line_sizes),JSON.parse(job.line_sizes))
   assert.equal(totals(),initial)
   await iso.waitForIdle();assert.deepEqual(errors,[]);assert.deepEqual(evidence.blockedRequests,[])
   if(!loseAck)assert.deepEqual(evidence.networkErrors,[])
  }finally{await iso.close();await c.close()}
 }
 await flow(false,'ru','light',true)
 await flow(true,'en','dark')
 assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,start+2)
 console.log('PASS full-page actual atomic create RU desktop/light + EN mobile/dark, exact SKU, multiple lines, cancellation, realtime, linked field errors, catalog/customer search, remove/cancel/restore, header and line editing, duplicate/retry, no finance/stock mutation or outside traffic.')
}catch(err){console.error(redact(err.stack||err,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();await server.close();rmSync(tmp,{recursive:true,force:true})}
