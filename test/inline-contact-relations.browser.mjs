/** Browser coverage with real fixture data, contact identity and writes on exact isolated origin. */
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 const {db,server,manager,worker}=f
 db.exec('UPDATE automations SET enabled=0')
 db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
 const tally=()=>Object.fromEntries(['contacts','invoices','jobs','estimates','opportunities','inventory_movements','payments'].map(t=>[t,db.prepare('SELECT count(*) n FROM '+t).get().n]))
 const onlyContact=(before,after)=>assert.deepEqual(after,{...before,contacts:before.contacts+1})
 const find=name=>db.prepare('SELECT id FROM contacts WHERE name=?').all(name)
 async function session(who,width,lang,fn){
  const c=await browser.newContext({viewport:{width,height:width<500?844:920},isMobile:width<500,hasTouch:width<500,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'}),ev={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(c,server.base,ev),p=await c.newPage(),errors=[],posts=[]
  p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)})
  await c.addCookies([{name:'psc_session',value:who.cookie.split('=')[1],url:server.base,httpOnly:true,sameSite:'Lax'}])
  await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  try{await fn(p,posts);await iso.waitForIdle();assert.deepEqual(errors,[]);assert.deepEqual(ev.networkErrors,[]);assert.deepEqual(ev.blockedRequests,[])}finally{await iso.close()}
 }
 const fillQuick=async(root,name)=>{await root.locator('summary').click();await root.locator('[data-contact-field=name]').fill(name);await root.locator('[data-contact-field=company]').fill('Synthetic fixture company')}
 async function invoice(p,posts,lang){
  await p.goto(server.base+'/#/invoices/new');await p.locator('#di-form').waitFor()
  const root=p.locator('#di-new-buyer'),before=tally(),name='Invoice buyer '+lang
  await p.locator('#di-basis').fill('keep basis');await p.locator('[data-desc]').fill('keep line');await p.locator('[data-qty]').fill('3');await p.locator('[data-price]').fill('250');await p.locator('#di-mode').selectOption('none')
  await fillQuick(root,'discard this');await root.locator('[data-contact-cancel]').click();assert.equal(await root.evaluate(e=>e.open),false);assert.equal(find('discard this').length,0);assert.deepEqual(tally(),before)
  await fillQuick(root,name)
  assert(await p.locator('#di-save').isDisabled())
  if(lang==='ru'){
   assert.match(await root.locator('summary').innerText(),/Новый контрагент/);assert.match(await root.locator('[data-contact-create]').innerText(),/Создать и выбрать/)
   await p.route(server.base+'/api/contacts',async route=>{
    if(route.request().method()!=='POST')return route.fallback()
    return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Name is required'})})
   })
   await root.locator('[data-contact-create]').click();await p.waitForFunction(()=>!document.querySelector('#di-new-buyer [data-contact-create]').disabled)
   assert.match(await root.locator('[data-contact-status]').innerText(),/Укажите|имя/i)
   assert.equal(await root.locator('[data-contact-field=name]').inputValue(),name);assert.deepEqual(tally(),before)
   await p.unroute(server.base+'/api/contacts')
  }else assert.match(await root.locator('summary').innerText(),/New counterparty/)
  // Delayed real write. A rapid double press cannot make two contacts.
  let writes=0
  await p.route(server.base+'/api/contacts',async route=>{
   if(route.request().method()!=='POST')return route.fallback()
   writes++;await new Promise(r=>setTimeout(r,200));const response=await route.fetch({maxRedirects:0});await route.fulfill({response})
  })
  await root.locator('[data-contact-create]').evaluate(b=>{b.click();b.click()})
  await p.waitForFunction(()=>document.querySelector('#di-buyer').value!=='')
  const rows=find(name);assert.equal(rows.length,1);assert.equal(await p.locator('#di-buyer').inputValue(),String(rows[0].id));assert.equal(writes,1);onlyContact(before,tally())
  assert.equal(await p.locator('#di-basis').inputValue(),'keep basis');assert.equal(await p.locator('[data-desc]').inputValue(),'keep line');assert.equal(await p.locator('[data-qty]').inputValue(),'3');assert.equal(await p.locator('[data-price]').inputValue(),'250');assert.equal(await p.locator('#di-mode').inputValue(),'none')
  assert.equal(await root.evaluate(e=>e.open),false);assert(await p.locator('#di-buyer').evaluate(e=>e===document.activeElement));assert(await root.evaluate(e=>e.scrollWidth<=e.clientWidth+1))
  assert(!posts.includes('/api/invoices'),'Inline contact must not issue an invoice')
  await p.unroute(server.base+'/api/contacts')
  // Lost acknowledgement after actual contact creation: refresh explicitly and choose, no duplicate writes.
  if(lang==='en'){
   const prior=await p.locator('#di-buyer').inputValue(),unknown='Invoice buyer lost response'
   await fillQuick(root,unknown)
   let unknownWrites=0
   await p.route(server.base+'/api/contacts',async route=>{
    if(route.request().method()!=='POST')return route.fallback()
    unknownWrites++;const real=await route.fetch({maxRedirects:0});assert.equal(real.status(),200)
    return route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:'Synthetic lost acknowledgment'})})
   })
   await root.locator('[data-contact-create]').click();await root.locator('[data-contact-refresh]').waitFor()
   assert(await root.locator('[data-contact-create]').isDisabled());assert.match(await root.locator('[data-contact-status]').innerText(),/not confirmed/);assert.equal(await p.locator('#di-buyer').inputValue(),prior)
   await root.locator('[data-contact-refresh]').click()
   const id=String(find(unknown)[0].id);await p.locator('#di-buyer option[value="'+id+'"]').waitFor({state:'attached'});assert.equal(await p.locator('#di-buyer').inputValue(),prior);assert.equal(unknownWrites,1)
   await p.locator('#di-buyer').selectOption(id);assert.equal(await p.locator('#di-buyer').inputValue(),id)
   await p.unroute(server.base+'/api/contacts')
  }
 }
 await session(manager,1440,'ru',(p,posts)=>invoice(p,posts,'ru'))
 await session(manager,390,'en',(p,posts)=>invoice(p,posts,'en'))
 await session(manager,390,'ru',async(p,posts)=>{
  await p.goto(server.base+'/#/pipeline');await p.locator('#new-opp').click();const modal=p.locator('#modal-root'),root=modal.locator('#opp-new-contact'),before=tally()
  await modal.locator('[name=title]').fill('Сделка с черновиком');await modal.locator('[name=value]').fill('1200');await modal.locator('[name=notes]').fill('keep notes')
  await fillQuick(root,'Cancel opportunity');await root.locator('[data-contact-field=name]').press('Escape');assert.equal(await root.evaluate(e=>e.open),false);assert.equal(await modal.locator('[name=title]').inputValue(),'Сделка с черновиком');assert.deepEqual(tally(),before)
  const name='Opportunity buyer';await fillQuick(root,name);assert(await modal.locator('#save').isDisabled())
  await p.route(server.base+'/api/contacts',async route=>{
   if(route.request().method()!=='POST')return route.fallback()
   await new Promise(r=>setTimeout(r,700));const response=await route.fetch({maxRedirects:0});await route.fulfill({response})
  })
  await root.locator('[data-contact-create]').click();await p.keyboard.press('Escape')
  // During the contact POST, Escape and the modal's close button cannot accidentally discard the document.
  assert(await modal.locator('.modal').isVisible());await modal.locator('.modal-h .x').evaluate(b=>b.click())
  assert(await modal.locator('.modal').isVisible())
  await p.waitForFunction(()=>document.querySelector('#opp-contact')?.value)
  assert(await modal.locator('#opp-contact').evaluate(e=>e===document.activeElement))
  await p.unroute(server.base+'/api/contacts')
  const id=find(name)[0].id;assert.equal(await modal.locator('#opp-contact').inputValue(),String(id));assert.equal(await modal.locator('[name=title]').inputValue(),'Сделка с черновиком');assert.equal(await modal.locator('[name=value]').inputValue(),'1200');assert.equal(await modal.locator('[name=notes]').inputValue(),'keep notes');onlyContact(before,tally())
  assert(!posts.includes('/api/opportunities'));await modal.locator('#save').click();await modal.locator('.modal').waitFor({state:'detached'})
  assert.equal(db.prepare('SELECT contact_id FROM opportunities WHERE title=?').get('Сделка с черновиком').contact_id,id)
 })
 await session(manager,1440,'ru',async(p,posts)=>{
  await p.goto(server.base+'/#/move-in');await p.locator('#constructor-preview').waitFor()
  const panel=p.locator('#constructor-preview'),queue=p.locator('#constructor-intake')
  await panel.locator('#cmp-source').fill('inline-fixture-labs');const original=readFileSync(new URL('./fixtures/constructor-manifest-v1.synthetic.json',import.meta.url));await panel.locator('#cmp-file').setInputFiles({name:'manifest.json',mimeType:'application/json',buffer:original});await panel.locator('#cmp-preview').click();await panel.locator('#cmp-queue-save').click()
  await queue.locator('#cqi-review').click();await queue.locator('#cqi-customer').waitFor()
  await queue.locator('#cqi-title').fill('Сохранить заголовок');const sizes=queue.locator('[data-size]');for(let i=0;i<await sizes.count();i++)await sizes.nth(i).fill('KEEP'+i)
  const root=queue.locator('#cqi-new-customer'),before=tally(),name='Constructor buyer';await fillQuick(root,name);assert(await queue.locator('#cqi-order-preview').isDisabled());await root.locator('[data-contact-create]').click()
  await p.waitForFunction(()=>document.querySelector('#cqi-customer')?.value)
  assert.equal(await queue.locator('#cqi-customer').inputValue(),String(find(name)[0].id));assert(await queue.locator('#cqi-customer').evaluate(e=>e===document.activeElement));assert.equal(await queue.locator('#cqi-title').inputValue(),'Сохранить заголовок')
  for(let i=0;i<await sizes.count();i++)assert.equal(await sizes.nth(i).inputValue(),'KEEP'+i)
  onlyContact(before,tally());assert(!posts.some(x=>x.endsWith('/order')));assert(!posts.includes('/api/jobs'))
 })
 await session(worker,390,'ru',async(p,posts)=>{
  await p.goto(server.base+'/#/invoices/new');await p.waitForTimeout(500);assert.equal(await p.locator('#di-new-buyer').count(),0)
  await p.goto(server.base+'/#/move-in');await p.locator('#mi-drop').waitFor();assert.equal(await p.locator('#cqi-new-customer').count(),0);assert(!posts.includes('/api/contacts'))
 })
 console.log('PASS direct invoice RU/EN, opportunity mobile, constructor intake explicit create/select exact ID; drafts preserved; cancel, validation, double click, ambiguous acknowledgement refresh, role restriction; no production/finance side effects.')
}finally{await browser?.close();await f.close()}
