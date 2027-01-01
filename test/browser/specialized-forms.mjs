/** Synthetic application UI audit. No production data.
 * PSC_PLAYWRIGHT_MODULE, PSC_CHROMIUM_PATH and ESKIZ_SPECIAL_SCREENSHOTS are optional.
 * ESKIZ_SPECIAL_BASELINE=1 enables the same visits before the redesign.
 */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {PNG} from 'pngjs'
import {createHttpTestServer} from '../helpers/http-test-server.mjs'
import {readDemoEmail} from '../helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './isolation.mjs'
const root=resolve(fileURLToPath(new URL('../..',import.meta.url))), tmp=mkdtempSync(join(tmpdir(),'eskiz-special-ui-')),dest=join(tmp,'instance'),server=await createHttpTestServer()
const screenshotDir=process.env.ESKIZ_SPECIAL_SCREENSHOTS, baseline=process.env.ESKIZ_SPECIAL_BASELINE==='1'
if(screenshotDir)mkdirSync(screenshotDir,{recursive:true})
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const img=new PNG({width:200,height:160});for(let y=20;y<140;y++)for(let x=20;x<180;x++){const i=(y*200+x)*4;img.data[i]=230;img.data[i+1]=60;img.data[i+2]=90;img.data[i+3]=255}
const png={name:'synthetic.png',mimeType:'image/png',buffer:PNG.sync.write(img)}
let browser,db;const secrets=[],results=[]
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000});assert.equal(prepared.status,0,prepared.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET,password)
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 for(const [key,value] of [['locale','ru-RU'],['currency','RUB'],['timezone','Europe/Moscow']])db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value)
 db.exec('UPDATE automations SET enabled=0')
 const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage,sizes) VALUES('J-SPECIAL-001','Synthetic order','active','new',?)").run(JSON.stringify({M:6})).lastInsertRowid)
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 for(const {lang,width,theme} of [{lang:'ru',width:1440,theme:'light'},{lang:'ru',width:390,theme:'dark'},{lang:'en',width:1440,theme:'dark'},{lang:'en',width:390,theme:'light'}]){
  const context=await browser.newContext({viewport:{width,height:width<500?844:1000},isMobile:width<500,hasTouch:width<500,serviceWorkers:'block',colorScheme:theme,acceptDownloads:true})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}, guard=await isolateBrowser(context,server.base,evidence)
  const p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await context.addCookies([{name:'psc_session',value:owner,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  const visit=async(route,ready)=>{await p.goto(server.base+'/#'+route);await p.locator(ready).waitFor({state:'attached'});await p.waitForTimeout(100)}
  const capture=async (name,selector)=>{const report=await p.locator(selector).evaluate(node=>({height:Math.round(node.getBoundingClientRect().height),scrollWidth:document.documentElement.scrollWidth,width:innerWidth,theme:document.documentElement.getAttribute('data-theme'),unlabelled:[...node.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(e=>e.getClientRects().length&&!(e.labels?.length||e.getAttribute('aria-label')||e.getAttribute('aria-labelledby'))).map(e=>e.id||e.name||e.outerHTML.slice(0,100))}));results.push({name,lang,width,theme,...report});if(!baseline){assert.equal(report.theme,theme,name+' theme');assert(report.scrollWidth<=report.width+2,name+' overflow');assert.deepEqual(report.unlabelled,[],name+' labels')};if(screenshotDir)await p.screenshot({path:join(screenshotDir,[name,lang,width,theme].join('-')+'.png'),fullPage:true,animations:'disabled'})}
  try{
   await visit('/scan','#scan-input');await capture('scan','.scan-wrap');if(!baseline)assert(await p.locator('.scan-entry-card').evaluate(el=>el.getBoundingClientRect().top<=document.querySelector('.scan-cam-card').getBoundingClientRect().top),'manual/scanner entry is visible before camera')
   await p.locator('#scan-input').fill('J-SPECIAL-001');await p.locator('#scan-input').press('Enter');await p.waitForURL('**/#/lookup?*')
   await p.locator('#il-result a[href="#/work-order/job/'+job+'"]').waitFor();assert.equal(db.prepare('SELECT stage FROM jobs WHERE id=?').get(job).stage,'new')
   await visit('/cml-dispatch','#cml-dispatch-search');await capture('dispatch','.cml-dispatch')
   await p.locator('#cml-dispatch-search').fill('J-SPECIAL-001');assert.equal(await p.locator('.cml-job').count(),1)
   await p.locator('#cml-dispatch-search').fill('no match ever');assert.equal(await p.locator('.cml-job').count(),0)
   await visit('/move-in','#mi-drop');await p.locator('#cqi-list-message').waitFor();await capture('intake-empty','.mi')
   await p.locator('#cmp-source').fill('synthetic-source');await p.locator('#cmp-file').setInputFiles({name:'manifest.json',mimeType:'application/json',buffer:readFileSync(join(root,'test/fixtures/constructor-manifest-v1.synthetic.json'))});await p.locator('#cmp-preview').click();await p.locator('#cmp-queue-save').waitFor();await capture('intake-preview','.mi')
   await visit('/dtf','#dtf-file');await capture('dtf-empty','.dtf-wrap')
   await p.locator('#dtf-file').setInputFiles(png);await p.locator('#dtf-controls').waitFor({state:'visible'});await capture('dtf-loaded','.dtf-wrap');if(!baseline)assert(await p.locator('#dtf-quality').evaluate(el=>el.getBoundingClientRect().top<document.querySelector('#dtf-preview-pane').getBoundingClientRect().top),'quality visible before preview')
   await p.locator('#dtf-apply').click();await p.locator('#dtf-dl').waitFor({state:'visible'});assert.match(await p.locator('#dtf-dl').getAttribute('href'),/^blob:/);if(!baseline){await p.locator('#dtf-w').fill('2');assert(await p.locator('#dtf-dl').isHidden(),'old print-ready file is unavailable after new size');assert(await p.locator('#dtf-output-empty').isVisible())}
   await visit('/gangsheet','#gsb-file');await capture('gang-empty','.gsb')
   await p.locator('#gsb-file').setInputFiles(png);await p.locator('.gsb-item').waitFor();await p.locator('[data-f=qty]').fill('2');await capture('gang-loaded','.gsb');assert.match(await p.locator('#gsb-facts').innerText(),/2/);if(!baseline){await p.locator('[data-f=w]').fill('2.54');await p.locator('#gsb-export').click();await p.locator('#gsb-dl').waitFor({state:'visible'});assert.match(await p.locator('#gsb-dl').getAttribute('href'),/^blob:/);await p.locator('[data-f=qty]').fill('3');assert(await p.locator('#gsb-dl').isHidden(),'old sheet no longer downloadable after changing quantity')}
   await visit('/studio','#st-in');await capture('studio-empty','.st');await p.locator('#st-in').setInputFiles(png);await p.locator('#st-w').waitFor();await capture('studio-loaded','.st')
   if(!baseline){await p.locator('#st-t-mockup').click();await p.locator('#gp-p').waitFor({state:'attached'});assert.equal(await p.locator('#gp-q').count(),0,'core never offers disabled supplier integration');await p.locator('#gp-p').setInputFiles(png);await p.locator('#st-spot').waitFor();await capture('studio-mockup','.st');await p.locator('#st-sheet').click();await p.locator('#st-out').waitFor();assert.equal(await p.locator('.st-item').count(),1);await capture('studio-roll','.st')}else{await p.locator('#st-t-roll').click();await p.locator('#st-stage').waitFor()}
   if(!baseline){await p.goto(server.base+'/#/jobs/'+job+'/mockup');await p.getByRole('dialog').getByRole('button',{name:lang==='ru'?'Выйти':'Leave',exact:true}).click();await p.locator('#mc-photo-input').waitFor({state:'attached'});assert.equal(await p.locator('#mc-supplier-form').isVisible(),false);assert.equal(await p.locator('.mc-placement-panel').isVisible(),false);await capture('mockup-empty','.mockup-composer');await p.locator('#mc-photo-input').setInputFiles(png);await p.locator('#mc-canvas').waitFor({state:'visible'});await p.waitForFunction(()=>!document.querySelector('#mc-artwork-input').disabled);await p.locator('#mc-artwork-input').setInputFiles(png);await p.locator('.mc-placement-panel').waitFor({state:'visible'});await p.locator('#mc-x').fill('42');await capture('mockup-loaded','.mockup-composer')}
   await guard.waitForIdle();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  }finally{await guard.close();await context.close()}
 }
 console.log(JSON.stringify(results,null,2))
}catch(e){console.error(redact(e.stack||e,secrets));console.error(JSON.stringify(results,null,2));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();rmSync(tmp,{recursive:true,force:true})}
