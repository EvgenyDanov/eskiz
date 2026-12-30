/** Direct native label handling must reject wrong-tenant numeric references before requesting a record. */
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const f=await makeStatsFixture();let browser
try{
 const id=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('QA-WRONG-TENANT','QA OWN ORDER TITLE','active','new')").run().lastInsertRowid)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const c=await browser.newContext({serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,f.server.base,evidence)
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
 await c.addCookies([{name:'psc_session',value:f.manager.cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true}])
 await p.addInitScript(()=>localStorage.setItem('eskiz-interface-language','en'))
 const nativeRequests=[];p.on('request',r=>nativeRequests.push(new URL(r.url()).pathname))
 await p.goto(f.server.base+'/#/work-order/job/'+id+'?shop=stats-other');await p.waitForURL(/#\/lookup\?code=/)
 await p.locator('#il-result [role=alert]').getByText(/another organization/).waitFor()
 const me=await p.evaluate(()=>window.__me);assert.notEqual(me.slug,'stats-other')
 assert(!nativeRequests.some(x=>x.startsWith('/api/order-workspace/job/'+id)||x.startsWith('/api/jobs/'+id)||x.startsWith('/api/production/jobs/'+id)))
 for(const route of ['jobs','production/jobs','work-order/job']){
  nativeRequests.length=0
  await p.goto(f.server.base+'/#/'+route+'/'+id+'?shop=stats-other');await p.waitForURL(/#\/lookup\?code=/)
  await p.locator('#il-result [role=alert]').getByText(/another organization/).waitFor()
  assert(!nativeRequests.some(x=>x.startsWith('/api/order-workspace/job/'+id)||x.startsWith('/api/jobs/'+id)||x.startsWith('/api/production/jobs/'+id)))
  assert(!nativeRequests.includes('/api/internal-lookup'))
 }
 await p.goto(f.server.base+'/#/work-order/job/'+id+'?shop='+me.slug)
 await p.getByText('QA OWN ORDER TITLE',{exact:true}).first().waitFor()
 assert(nativeRequests.some(x=>x.startsWith('/api/order-workspace/job/'+id)))
 await p.goto(f.server.base+'/#/work-order/job/'+id)
 await p.getByText('QA OWN ORDER TITLE',{exact:true}).first().waitFor()
 await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()
 console.log('Direct foreign numeric labels all refused before record or lookup request; same-shop and ordinary unscoped work-order navigation preserved.')
}catch(e){console.error(redact(e.stack||e,f.secrets));process.exitCode=1}
finally{await browser?.close();await f.close()}
