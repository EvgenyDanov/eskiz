import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {readFileSync,mkdirSync} from 'node:fs'
import {makeIdentityFixture} from './helpers/order-identity-fixture.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,appRequestAllowed} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeIdentityFixture('https://eskiz.example.com')
const browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
const job=await f.expect(200,'/api/jobs',{contact_id:f.contact,title:'Synthetic Unified Scan Order'}),identity=await f.expect(200,'/api/jobs/'+job.id+'/order-identity')
const code=identity.number,path='/'+code,localUrl=f.server.base+path
const contexts=[]
try{
 const make=async(cookie)=>{const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'ru-RU',serviceWorkers:'block'});const iso=await isolateBrowser(context,f.server.base,evidence);contexts.push({context,iso});if(cookie)await context.addCookies([{name:'psc_session',value:cookie.split('=')[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(()=>{localStorage.setItem('eskiz-interface-language','ru');localStorage.setItem('psc-theme','light')});return context.newPage()}
 const manager=await make(f.manager);
 // The general demo network guard rejects every redirect. Permit exactly the
 // observed local, validated root-code redirect and no arbitrary destination.
 await manager.context().route(localUrl,async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/#/work-order/job/'+job.id+'?focus=pickup');await route.fulfill({response})})
 await manager.goto(localUrl.toUpperCase());await manager.locator('[data-ow-fold=pickup]').waitFor();assert(manager.url().includes('/work-order/job/'+job.id));assert(await manager.locator('[data-ow-fold=pickup]').evaluate(el=>el.open));assert(!manager.url().includes(code));assert.equal(f.db.prepare('SELECT count(*) n FROM pickup_receipts').get().n,0)
 const customer=await make();await customer.goto(localUrl.toUpperCase());await customer.locator('#tracking-detail').waitFor();assert((await customer.locator('#tracking-number').innerText()).replace(/ /g,'').includes(code));assert(!await customer.locator('body').getByText('Synthetic Unified Scan Order').count())
 if(process.env.PSC_TRACKING_SCREENSHOTS){mkdirSync(process.env.PSC_TRACKING_SCREENSHOTS,{recursive:true});await customer.screenshot({path:join(process.env.PSC_TRACKING_SCREENSHOTS,'unified-status-mobile.png'),fullPage:true})}
 await customer.context().route(f.server.base+'/',async route=>{const response=await route.fetch({maxRedirects:0});if(response.status()>=300&&response.status()<400)assert.equal(response.headers().location,'/login');else assert.equal(response.status(),200);await route.fulfill({response})})
 await customer.locator('#tracking-staff-open').click();await customer.locator('#f-email').waitFor();assert(customer.url().includes('/login#/lookup?code='+code))
 const dest=join(f.dir,'demo');await customer.locator('#f-email').fill(readDemoEmail(dest));await customer.locator('#f-password').fill(readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim());await customer.locator('button[type=submit]').click()
 await customer.locator('#il-result .il-row').waitFor();assert.equal(await customer.locator('#il-result .il-row').count(),1);assert(!customer.url().includes(code));await customer.locator('#il-result .il-row a').click();await customer.locator('[data-order-identity]').waitFor();assert(customer.url().includes('/work-order/job/'+job.id))
 assert.equal(f.db.prepare('SELECT count(*) n FROM pickup_receipts').get().n,0)
 for(const {iso} of contexts)await iso.waitForIdle()
 assert.deepEqual(evidence.blockedRequests,[]);assert.deepEqual(evidence.networkErrors,[])
 console.log('PASS one root QR, customer status, authenticated mobile manager direct exact order, real login continuation, no issuance')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
