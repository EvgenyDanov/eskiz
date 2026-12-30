import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-constructor-connector-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer(),secrets=[];let browser,guard
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();secrets.push(password,env.PSC_SECRET)
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||'/tmp/chromium',headless:true,chromiumSandbox:false})
 const c=await browser.newContext({viewport:{width:390,height:844},locale:'ru-RU',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};guard=await isolateBrowser(c,server.base,evidence)
 await c.addCookies([{name:'psc_session',value:owner,url:server.base,httpOnly:true,sameSite:'Lax'}]);await c.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'))
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
 await p.goto(server.base+'/#/agent-keys')
 const scope=p.locator('input[name=scope][value="constructor:intake"]')
 await scope.waitFor();await scope.check();assert.equal(await p.locator('input[name=scope]:checked').count(),1)
 await p.locator('#agent-key-form input[name=name]').fill('Недопустимый код')
 await p.locator('#agent-key-create').click();await p.locator('#agent-key-status').getByText(/код источника/).waitFor()
 await p.locator('#agent-key-form input[name=name]').fill('browser-labs-source')
 await p.locator('#agent-key-create').click();await p.locator('#agent-key-secret pre').waitFor()
 const key=await p.locator('#agent-key-secret pre').textContent();secrets.push(key)
 assert(/^psc_agent_[A-Za-z0-9_-]{43}$/.test(key))
 assert.match(await p.locator('#agent-key-secret').innerText(),/защищённом хранилище/)
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'mobile form overflow')
 const raw=readFileSync(new URL('./fixtures/constructor-manifest-v1.synthetic.json',import.meta.url))
 const body={manifest_base64:raw.toString('base64'),sha256:createHash('sha256').update(raw).digest('hex')}
 const send=()=>fetch(server.base+'/api/v1/constructor/intake',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify(body)})
 const saved=await send();assert.equal(saved.status,201);const data=await saved.json()
 await p.locator('#agent-secret-done').click();await p.locator('[data-agent-revoke][data-name="browser-labs-source"]').waitFor()
 await p.locator('[data-agent-revoke][data-name="browser-labs-source"]').click()
 const confirm=p.getByRole('dialog').getByRole('button',{name:'Отозвать доступ',exact:true});await confirm.click()
 await p.locator('[data-agent-revoke][data-name="browser-labs-source"]').waitFor({state:'detached'})
 assert.equal((await send()).status,401)
 const queue=await fetch(server.base+'/api/integrations/constructor/intake/'+data.request_id,{headers:{Cookie:'psc_session='+owner}})
 assert.equal(queue.status,200);const receipt=await queue.json();assert.equal(receipt.request.state,'pending');assert.equal(receipt.request.source_label,'browser-labs-source');assert.equal(receipt.actual_order_created,false)
 await guard.waitForIdle();await guard.close();guard=null;assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('Constructor connector real mobile RU key provisioning, exclusive scope, exact intake and revoke; no order created')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await guard?.close();await browser?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
