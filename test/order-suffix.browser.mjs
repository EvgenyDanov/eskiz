import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {makeIdentityFixture} from './helpers/order-identity-fixture.mjs'
import {insertSuffixCollision} from './helpers/order-suffix-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeIdentityFixture('https://eskiz.example.com'),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[]
const make=async(cookie,mobile,lang)=>{const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'});const iso=await isolateBrowser(context,f.server.base,evidence);contexts.push({context,iso});if(cookie)await context.addCookies([{name:'psc_session',value:cookie.split('=')[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(lang=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme','light')},lang);return context.newPage()}
const shots=process.env.PSC_ORDER_SUFFIX_SCREENSHOTS;if(shots)mkdirSync(shots,{recursive:true})
try{
 const job=await f.expect(200,'/api/jobs',{contact_id:f.contact,title:'Synthetic manager suffix search'})
 const identity=await f.expect(200,'/api/jobs/'+job.id+'/order-identity'),suffix=identity.number.slice(-4),collision=insertSuffixCollision(f,identity.number.slice(1,7))
 for(const [mobile,lang] of [[false,'ru'],[true,'en']]){
  const page=await make(f.manager,mobile,lang),requests=[],errors=[];page.on('pageerror',err=>errors.push(err.message));page.on('request',req=>requests.push(req.url()))
  await page.goto(f.server.base+'/#/work-order/job/'+job.id);const card=page.locator('[data-order-identity]');await card.locator('.ow-code-suffix').waitFor();assert.equal(await card.locator('.ow-code-suffix').innerText(),suffix)
  assert.equal((await card.locator('.ow-code-number').innerText()).replace(/\s/g,''),identity.number)
  assert.equal(await card.locator('[data-order-qr-image]').count(),1)
  await card.locator('.ow-code-suffix-help').click();await page.locator('#il-form').waitFor();assert.equal(await page.locator('[data-lookup-mode=suffix]').getAttribute('aria-pressed'),'true')
  await page.locator('#il-code').fill(suffix.slice(0,2).toLowerCase()+'-'+suffix.slice(2));await page.locator('#il-form').evaluate(form=>form.requestSubmit())
  await page.locator('#il-result .il-row').waitFor();assert.equal(await page.locator('#il-result .il-row').count(),1);assert(page.url().includes('#/lookup'),'unique hint never opens automatically')
  assert(!(await page.locator('#il-result').innerText()).includes(identity.number))
  await page.locator('#il-code').fill(collision.suffix.slice(0,2)+' '+collision.suffix.slice(2));await page.locator('#il-form').evaluate(form=>form.requestSubmit())
  await page.waitForFunction(()=>document.querySelectorAll('#il-result .il-row').length===2)
  assert.match(await page.locator('#il-result').innerText(),lang==='ru'?/одинаковое окончание/:/same code ending/)
  for(const row of collision.rows)assert(!(await page.locator('#il-result').innerText()).includes(row.code))
  assert(await page.locator('#il-result').getByText('Synthetic second customer',{exact:false}).count())
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'no overflow')
  if(shots)await page.screenshot({path:join(shots,'suffix-collision-'+lang+'.png'),fullPage:true,animations:'disabled'})
  await page.locator('#il-result .il-row').filter({hasText:'Synthetic collision B'}).locator('a').click();await page.locator('[data-order-identity]').waitFor();assert(page.url().includes('/work-order/job/'+collision.rows[1].job))
  assert.equal(f.db.prepare('SELECT count(*) n FROM pickup_receipts').get().n,0)
  assert(!requests.some(r=>r.includes(collision.suffix)||r.includes(identity.number)), 'search suffix and bearer are not in network URL')
  assert.deepEqual(errors,[])
 }
 const anonymous=await make(null,true,'ru')
 await anonymous.goto(f.server.base+'/'+identity.number);await anonymous.locator('#tracking-detail').waitFor();await anonymous.locator('[data-tracking-lang=ru]').click()
 assert.equal(await anonymous.locator('.tracking-suffix').innerText(),suffix)
 assert((await anonymous.locator('#tracking-number').innerText()).replace(/\s/g,'').includes(identity.number))
 assert.equal(await anonymous.locator('#tracking-short-hint').innerText(),'Для поиска назовите последние 4 символа')
 if(shots)await anonymous.screenshot({path:join(shots,'suffix-public-mobile.png'),fullPage:true,animations:'disabled'})
 const staff=await make(f.staff,true,'ru');await staff.goto(f.server.base+'/#/lookup');await staff.locator('#il-form').waitFor();assert.equal(await staff.locator('[data-lookup-mode=suffix]').count(),0)
 for(const {iso} of contexts)await iso.waitForIdle()
 assert.deepEqual(evidence.blockedRequests,[]);assert.deepEqual(evidence.networkErrors,[])
 console.log('PASS RU desktop/EN mobile manager last-four collision search, no automatic open or issuance; customer exact last quartet; staff hidden')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
