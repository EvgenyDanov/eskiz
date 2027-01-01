import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 const {db,server,manager,worker}=f
 const buyer=Number(db.prepare("INSERT INTO contacts(name,email) VALUES('Synthetic buyer','pricing-browser@example.test')").run().lastInsertRowid)
 db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const job=Number(db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,'JOB-PRICING-USE','Synthetic order','active','new',?,?)").run(buyer,JSON.stringify([{description:'Synthetic garment',sizes:{M:3,L:2}}]),'{"M":3,"L":2}').lastInsertRowid)
 const estimateJob=Number(db.prepare("INSERT INTO jobs(contact_id,job_number,title,status,stage,line_sizes,sizes) VALUES(?,'JOB-PRICING-ESTIMATE','Synthetic exact order','active','new',?,?)").run(buyer,JSON.stringify([{description:'Synthetic exact garment',sizes:{M:5},sku:f.variant.sku,catalog_variant_id:f.variant.id}]),'{"M":5}').lastInsertRowid)
 const path='/pricing/profiles'
 const config={kind:'dtf',currency:'RUB',quantity_mode:'bands',allow_format_rotation:true,grouping:'none',limits:{max_width_mm:400,max_height_mm:500,max_forms:null},setup_minor:301,minimum_total_minor:1000,minimum_scope:'quote',minimum_quantity_threshold:null,minimum_rate_multiplier_bps:null,material_factor_bps:null,formats:[{id:'p',name:'Synthetic format',width_mm:200,height_mm:300}],tariffs:[{qty_min:1,qty_max:null,format_id:'p',forms:null,unit_minor:125}],effects:[]}
 const create=async(id,value)=>f.expect(200,path,{id,name:'Private '+id,config:value,expected_revision:0,request_id:'fixture-create-'+id},manager.cookie)
 await create('ready',config)
 const adjusted={...config,minimum_scope:'application',material_factor_bps:12500,formats:[{...config.formats[0],setup_minor:341}]}
 await create('adjusted',adjusted)
 await create('empty',{...config,tariffs:[]})
 // Currency mismatch is tested on a saved profile, not a forged quote.
 await create('other',{...config,currency:'USD'})
 const before=()=>JSON.stringify(['invoices','jobs','estimates','payments'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
 const old=before()
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
 async function open(who,mobile,lang){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:920},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[],writes=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  p.on('request',r=>{if(r.method()==='POST'&&/\/api\/(invoices|jobs|estimates|payments)(?:\/|\?|$)/.test(r.url()))writes.push(r.url())})
  await c.addCookies([{name:'psc_session',value:who.cookie.split('=')[1],url:server.base,httpOnly:true,sameSite:'Lax'}])
  await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);assert.deepEqual(writes,[]);await c.close()}}
 }
 const fields=(p,key)=>p.locator('[data-pr-path="'+key+'"]'),apply=p=>p.locator('[data-draft-apply]')
 async function calc(p,id='ready'){
  const selection=p.locator('#pr-embedded-profile')
  await selection.selectOption(id)
  await fields(p,'quantity').fill('3')
  await fields(p,'placements.0.width_mm').fill('100')
  await fields(p,'placements.0.height_mm').fill('100')
  await p.locator('#pr-calculate').click()
  if(id==='ready'||id==='adjusted')await p.locator('#pr-preview-result .pr-result:not(.pr-unconfigured)').waitFor()
 }
 async function start(p,jobId=''){
  await p.goto(server.base+'/#/invoices/new'+(jobId?'?job='+jobId:''))
  await p.locator('#di-form').waitFor()
  if(!jobId)await p.locator('#di-buyer').selectOption(String(buyer))
  await p.locator('[data-desc]').fill('Synthetic manual row')
  await p.locator('[data-price]').fill('9.87')
  await p.locator('#di-basis').fill('Preserve basis')
  await p.locator('#di-mode').selectOption('included')
  await p.locator('#di-rate').fill('5')
  await p.locator('#di-confirm').check()
  await p.locator('#di-pricing-reference summary').click()
  await p.locator('#pr-embedded-profile').waitFor()
 }
 const d=await open(manager,false,'ru'),p=d.p
 await start(p)
 await p.locator('#pr-embedded-profile').selectOption('ready')
 await fields(p,'quantity').fill('3')
 assert(await apply(p).isDisabled(),'missing sizes cannot transfer')
 await calc(p,'empty');await p.waitForTimeout(300);assert(await apply(p).isDisabled());assert.equal(await p.locator('.di-line').count(),1)
 await calc(p,'other');await p.waitForTimeout(300);assert(await apply(p).isDisabled());assert.equal(await p.locator('.di-line').count(),1)
 await calc(p)
 assert.equal(await p.locator('#di-confirm').isChecked(),true)
 assert(await apply(p).isDisabled(),'tax included cannot accept pre-tax tariff')
 await p.locator('#di-mode').selectOption('none')
 await p.locator('#di-confirm').check()
 assert.equal(await apply(p).isEnabled(),true)
 // Contact creation and quote transfer are mutually exclusive draft operations.
 const quick=p.locator('#di-new-buyer')
 await quick.locator('summary').click()
 await quick.locator('[data-contact-field=name]').fill('Synthetic new buyer')
 assert(await apply(p).isDisabled());assert(await p.locator('#di-save').isDisabled())
 let contactRelease,contactSeen;const contactFound=new Promise(r=>contactSeen=r),contactWait=new Promise(r=>contactRelease=r)
 const contactsUrl='**/api/contacts'
 const contactDelay=async route=>{if(route.request().method()!=='POST')return route.continue();contactSeen();await contactWait;return route.continue()}
 await p.route(contactsUrl,contactDelay)
 await quick.locator('[data-contact-create]').click();await contactFound
 assert(await apply(p).isDisabled());assert(await p.locator('#di-save').isDisabled())
 assert.equal(await p.locator('[data-price]').inputValue(),'9.87')
 contactRelease()
 await p.waitForFunction(()=>!document.querySelector('#di-new-buyer').open)
 await p.unroute(contactsUrl,contactDelay)
 const created=db.prepare('SELECT id FROM contacts WHERE name=?').get('Synthetic new buyer')
 assert.equal(await p.locator('#di-buyer').inputValue(),String(created.id))
 assert.equal(await p.locator('[data-price]').inputValue(),'9.87');assert.equal(await p.locator('#di-basis').inputValue(),'Preserve basis')
 await p.locator('#di-confirm').check()
 // A delayed real recheck cannot overwrite changed draft fields.
 let release,seen;const found=new Promise(r=>seen=r),wait=new Promise(r=>release=r)
 const quoteUrl='**/api/pricing/profiles/ready/quote'
 const delay=async route=>{seen();await wait;return route.continue()}
 await p.route(quoteUrl,delay)
 await apply(p).click();await found
 assert.equal(await quick.locator('summary').getAttribute('aria-disabled'),'true')
 await quick.locator('summary').click()
 assert.equal(await quick.evaluate(n=>n.open),false)
 assert(await p.locator('#di-save').isDisabled())
 await p.locator('#di-basis').fill('Changed during calculation');release()
 await p.waitForFunction(()=>!document.querySelector('[data-draft-apply]').disabled)
 await p.unroute(quoteUrl,delay)
 assert.equal(await p.locator('.di-line').count(),1)
 await p.locator('#di-confirm').check()
 await apply(p).click();await p.waitForFunction(()=>document.querySelectorAll('.di-line').length===4)
 assert.deepEqual(await p.locator('[data-price]').evaluateAll(es=>es.map(e=>e.value)),['9.87','1.25','3.01','3.24'])
 assert.deepEqual(await p.locator('[data-qty]').evaluateAll(es=>es.map(e=>e.value)),['1','3','1','1'])
 assert.deepEqual(await p.locator('[data-unit]').evaluateAll(es=>es.map(e=>e.value)),['piece','service','service','service'])
 assert.equal(await p.locator('#di-basis').inputValue(),'Changed during calculation');assert.equal(await p.locator('#di-confirm').isChecked(),false)
 assert(await apply(p).isDisabled(),'same preview cannot be duplicated')
 assert(!(await p.locator('[data-desc]').evaluateAll(es=>es.map(e=>e.value))).some(v=>v.includes('Private ready')))
 await p.locator('#di-mode').selectOption('included');await p.locator('#di-rate').fill('5');await p.locator('#di-confirm').check();assert(await p.locator('#di-save').isDisabled())
 assert.equal(before(),old)
 // Reopen a known preview, then change the profile on server: stale transfer must fail.
 await p.locator('#di-mode').selectOption('none')
 await calc(p,'adjusted')
 await f.expect(200,path,{id:'adjusted',name:'Private adjusted revision two',config:adjusted,expected_revision:1,request_id:'fixture-adjusted-stale'},manager.cookie)
 await apply(p).click()
 await p.waitForFunction(()=>document.querySelector('[data-draft-transfer-status]').textContent.includes('Не удалось подтвердить'))
 assert(await apply(p).isDisabled())
 assert.equal(await p.locator('.di-line').count(),4)
 assert.match(await p.locator('[data-draft-transfer-status]').innerText(),/подтвердить актуальный расчёт/iu)
 await d.end()
 const m=await open(manager,true,'en');await start(m.p);await calc(m.p,'adjusted');await m.p.locator('#di-mode').selectOption('exclusive');await m.p.locator('#di-rate').fill('10')
 await apply(m.p).click();await m.p.waitForFunction(()=>document.querySelectorAll('.di-line').length===5)
 assert.deepEqual(await m.p.locator('[data-price]').evaluateAll(es=>es.map(e=>e.value)),['9.87','1.25','3.41','1.79','1.05'])
 assert.equal(await m.p.locator('[data-price]').first().inputValue(),'9.87')
 assert(await m.p.locator('body').evaluate(n=>n.scrollWidth<=window.innerWidth+2))
 await m.end()
 const linked=await open(manager,false,'ru');await start(linked.p,job);await calc(linked.p)
 assert.equal(await apply(linked.p).count(),0);assert.equal(await linked.p.locator('[data-price]').inputValue(),'9.87');await linked.end()
 const estimate=await open(manager,true,'en'),ep=estimate.p
 await ep.goto(server.base+'/#/work-order/job/'+estimateJob+'?tab=finance')
 await ep.locator('[data-ow-estimate-draft]').click()
 await ep.locator('[data-draft-price]').fill('8.76')
 await ep.locator('#od-tax').fill('0')
 await ep.locator('#od-pricing-reference summary').click()
 await ep.locator('#pr-embedded-profile').waitFor()
 await calc(ep)
 assert.equal(await apply(ep).count(),0)
 assert.equal(await ep.locator('[data-draft-price]').inputValue(),'8.76')
 assert.equal(await ep.locator('#od-tax').inputValue(),'0')
 await ep.getByRole('button',{name:'Cancel',exact:true}).click()
 await estimate.end()
 const w=await open(worker,true,'en');await w.p.goto(server.base+'/#/invoices/new');await w.p.waitForTimeout(500);assert.equal(await w.p.locator('[data-draft-pricing]').count(),0);await w.end()
 assert.equal(before(),old)
 console.log('PASS real browser: preserved manual draft, explicit separate pre-tax service rows, no commercial writes, invalid/mismatched profiles, delayed draft edit, RU/EN mobile, fixed linked order reference only, worker denial.')
}finally{await browser?.close();await f.close()}
