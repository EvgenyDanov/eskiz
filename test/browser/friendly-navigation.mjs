import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..'), output=join(tmpdir(),'eskiz-friendly-nav-evidence');mkdirSync(output,{recursive:true})
process.env.PSC_NAV_CAPTURE='after'
const {createHttpTestServer}=await import(pathToFileURL(join(root,'test/helpers/http-test-server.mjs')))
const {readDemoEmail}=await import(pathToFileURL(join(root,'test/helpers/demo-credentials.mjs')))
const {isolateBrowser}=await import(pathToFileURL(join(root,'test/browser/isolation.mjs')))
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')))
const temp=mkdtempSync(join(tmpdir(),'eskiz-friendly-nav-'));let server,browser
try {
 const destination=join(temp,'instance');server=await createHttpTestServer()
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',destination,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000});assert.equal(prepared.status,0,prepared.stderr)
 const env=JSON.parse(readFileSync(join(destination,'demo-env.json'),'utf8')),password=readFileSync(join(destination,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 await server.start({cwd:destination,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(destination),password})});assert.equal(login.status,200)
 const session=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length)
 browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true})
 for (const mobile of [false,true]) {
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',colorScheme:'dark'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};await isolateBrowser(context,server.base,evidence);const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e.message)))
  await context.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
  for(const name of ['','settings','orders','board']) {
   await page.goto(server.base+'/#/'+name);await page.locator('#nav a[href="#/"]').waitFor();await page.waitForTimeout(500)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`overflow ${name} ${mobile}`)
   await page.screenshot({path:join(output,`${process.env.PSC_NAV_CAPTURE}-${mobile?'mobile':'desktop'}-${name||'home'}.png`)})
  }
  if(mobile){await page.locator('#menu-btn').click();await page.locator('.sidebar.open').waitFor();await page.waitForTimeout(300);await page.screenshot({path:join(output,`${process.env.PSC_NAV_CAPTURE}-mobile-menu.png`)})}
  if(process.env.PSC_NAV_CAPTURE==='after') {
   if(mobile&&!(await page.locator('.sidebar').evaluate(el=>el.classList.contains('open')))) await page.locator('#menu-btn').click();
   if(mobile) await page.locator('.sidebar.open').waitFor();
   assert.equal(await page.locator('.nav-group-trigger').count(),5);
   const hrefs=await page.locator('#nav a').evaluateAll(a=>a.map(x=>x.getAttribute('href')));assert.equal(hrefs.length,new Set(hrefs).size);
   for(const [group,href] of [['orders','/estimates'],['customers','/contacts'],['production','/board'],['finance','/invoices'],['settings','/settings']]) {
    if(mobile&&!(await page.locator('.sidebar').evaluate(el=>el.classList.contains('open')))) await page.locator('#menu-btn').click();
    const trigger=page.locator('[data-nav-group="'+group+'"]');if(await trigger.getAttribute('aria-expanded')==='false') await trigger.click();
    assert.equal(await trigger.getAttribute('aria-expanded'),'true');assert.equal(await page.locator('.nav-group-trigger[aria-expanded=true]').count(),1);
    await page.locator('#nav a[href="#'+href+'"]').click();await page.waitForURL('**/#'+href);await page.locator('#nav a[href="#'+href+'"][aria-current=page]').waitFor({state:'attached'});
    await page.waitForTimeout(300);
   }
  }
  assert.deepEqual(errors,[]);await context.close()
 }
 const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});await isolateBrowser(ctx,server.base,{networkErrors:[],blockedRequests:[],mockedWebSockets:[]});const p=await ctx.newPage();await p.goto(server.base+'/login');await p.waitForTimeout(400);if(process.env.PSC_NAV_CAPTURE==='after'){assert.equal(await p.locator('#tab-signup').isVisible(),false);assert.equal(await p.locator('#foot').isVisible(),false)}await p.screenshot({path:join(output,`${process.env.PSC_NAV_CAPTURE}-login.png`)});await ctx.close()
 console.log('PASS',output)
} finally {await browser?.close();await server?.close();rmSync(temp,{recursive:true,force:true})}
