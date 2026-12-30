/** Synthetic regional/locale audit. Uses actual routes and API, never touches live data. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,mkdirSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-current-locale-')),dest=join(temp,'instance'),server=await createHttpTestServer(),secrets=[]
let browser
const out=process.env.PSC_LOCALE_AUDIT_DIR;if(out)mkdirSync(out,{recursive:true})
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 secrets.push(env.PSC_SECRET,password);env.PSC_TICK_MS='3600000'
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(path,{cookie,method='GET',body}={})=>fetch(server.base+'/api/'+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
 const signin=async(email,password)=>{const r=await request('auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);const token=r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0];secrets.push(token);return token}
 const owner=await signin(readDemoEmail(dest),password)
 const members=[]
 for(const role of ['manager','staff']){
  const email=role+'-locale@example.test',password='Synthetic-locale-pass-88';secrets.push(password)
  const r=await request('members',{cookie:owner,method:'POST',body:{role,name:role==='manager'?'Менеджер тест':'Сотрудник тест',email,password}});assert.equal(r.status,200);members.push({role,cookie:await signin(email,password)})
 }
 let settings=await request('settings',{cookie:owner});assert.equal(settings.status,200)
 const before=(await settings.json()).settings
 assert.equal((await request('settings',{cookie:owner,method:'PUT',body:{currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow',confirm_currency_change:true}})).status,200)
 const jobs=await request('jobs',{cookie:owner});assert.equal(jobs.status,200);const jobData=await jobs.json(),job=(jobData.jobs||jobData.rows||[])[0]
 assert(job?.id)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const reports=[]
 for(const m of members)for(const language of ['ru','en']){
  const mobile=m.role==='staff',c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,timezoneId:'America/New_York',locale:language==='ru'?'ru-RU':'en-US',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:m.cookie.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}])
  await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
  const routes=m.role==='manager'?[['home','/','.tdy-pulse'],['board','/board','#new-job'],['settings','/settings','#fs-shop_name'],['inventory','/inventory','.inv'],['catalog','/catalog','.cat'],['storage','/storage','.storage'],['costing','/costing/jobs/'+job.id,'#view']]:[['home','/','.tdy-pulse'],['tasks','/production-execution/mine','#view'],['warehouse','/warehouse-picks','#view'],['production','/production','#view']]
  try{
   for(const [name,path,selector] of routes){
    await p.goto(server.base+'/#'+path);await p.locator(selector).first().waitFor({state:'attached',timeout:10000}).catch(()=>{})
    await iso.waitForIdle({quietMs:700,timeoutMs:10000})
    assert.equal(await p.locator('html').getAttribute('lang'),language)
    if(name==='settings')await p.locator('#view details').evaluateAll(nodes=>nodes.forEach(n=>n.open=true))
    const result=await p.evaluate(()=>{
      const view=document.querySelector('#view')
      const texts=(view.innerText||'').split('\n').map(s=>s.trim()).filter(Boolean)
      const placeholders=[...view.querySelectorAll('input[placeholder],textarea[placeholder],select option,[title],[aria-label]')].filter(n=>n.offsetParent!==null||n.tagName==='OPTION').map(n=>n.getAttribute('placeholder')||n.getAttribute('title')||n.getAttribute('aria-label')||n.textContent).filter(Boolean)
      const doc=document.documentElement
      const clipped=[...view.querySelectorAll('button,a,label,h1,h2,h3,.input')].filter(n=>n.offsetParent&&n.scrollWidth>n.clientWidth+3&&n.clientWidth>0).map(n=>[n.tagName,n.innerText?.trim()||n.value||n.getAttribute('aria-label'),n.scrollWidth,n.clientWidth]).slice(0,30)
      return {pageTitle:document.querySelector('#page-title')?.textContent,texts,placeholders,docWidth:doc.scrollWidth,viewport:window.innerWidth,clipped}
    })
    reports.push({role:m.role,language,name,...result})
    if(out&&language==='ru')await p.screenshot({path:join(out,m.role+'-'+name+'.png'),fullPage:true,animations:'disabled'})
   }
   assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  }finally{await iso.close()}
 }
 if(out)writeFileSync(join(out,'audit.json'),JSON.stringify(reports,null,2))
 const after=(await(await request('settings',{cookie:owner})).json()).settings
 assert.equal(after.currency,'RUB');assert.equal(after.locale,'ru-RU');assert.equal(after.timezone,'Europe/Moscow')
 console.log('Current localization audit: '+reports.length+' actual RU/EN route visits, synthetic organization RUB/ru-RU/Moscow, no settings overwritten by language; output '+!!out)
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
