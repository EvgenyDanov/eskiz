import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from '../helpers/http-test-server.mjs'
import {readDemoEmail} from '../helpers/demo-credentials.mjs'
import {isolateBrowser} from './isolation.mjs'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')))
const temp=mkdtempSync(join(tmpdir(),'eskiz-embeds-language-')),server=await createHttpTestServer();let browser
try{
 const dest=join(temp,'instance');const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000});assert.equal(prepared.status,0,prepared.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_CUSTOMER_LANGUAGE='ru';env.PSC_TICK_MS='3600000';const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()})});assert.equal(login.status,200)
 const cookie=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');const api=(url,body,method=body?'PUT':'GET')=>fetch(server.base+url,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})})
 const info=await (await api('/api/auth/me')).json();assert(info.embed_key);const q='?shop='+encodeURIComponent(info.embed_key)
 assert.equal((await api('/api/agent/config',{enabled:false})).status,200)
 browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true})
 let priorPrice,priorCode,priorCanonical,priorTotal
 for(const language of ['ru','en']){
  if(language==='en'){await server.stop();env.PSC_CUSTOMER_LANGUAGE='en';await start()}
  const docs=await (await fetch(server.base+'/docs-api.html')).text(),code=[...docs.matchAll(/<pre>[\s\S]*?<\/pre>/g)].map(m=>m[0]);assert(docs.includes(`<html lang="${language}"`));assert(docs.includes('class="source-link"'));assert(docs.includes('/api/v1/customers'));assert(docs.includes(language==='ru'?'Аутентификация':'Authentication'));if(priorCode)assert.deepEqual(code,priorCode);priorCode=code
  const explicit=await (await fetch(server.base+'/docs-api.html?lang='+ (language==='ru'?'en':'ru'))).text();assert(explicit.includes(`<html lang="${language==='ru'?'en':'ru'}"`))
  const js=await (await fetch(server.base+'/embed/chat.js')).text();new Function(js);assert(js.includes(`var LANG='${language}'`))
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};await isolateBrowser(context,server.base,evidence);const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e.message)))
  await page.goto(server.base+'/embed/gangsheet'+q);await page.locator('#gs-drop').waitFor();assert.equal(await page.locator('.gs-title').textContent(),language==='ru'?'Раскладка принтов DTF':'DTF Gang Sheet Builder')
  await page.locator('#gs-file').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRfkAAAAASUVORK5CYII=','base64')});await page.locator('#gs-checkout').waitFor();assert.equal(await page.locator('#gs-name').getAttribute('placeholder'),language==='ru'?'Ваше имя':'Your name');const width=page.locator('[data-w="0"]');assert.equal(Number(await width.getAttribute('max')),language==='ru'?55.88:22);await width.fill(language==='ru'?'27.94':'11');await page.locator('[data-q="0"]').fill('4');assert.equal(await width.inputValue(),language==='ru'?'27.94':'11');assert.match(await page.locator('.gs-price-s').textContent(),language==='ru'?/см/:/in/);const price=await page.locator('.gs-price-n').textContent();if(priorPrice)assert.equal(price,priorPrice);priorPrice=price
  await page.locator('#gs-name').fill('Synthetic embed test');await page.locator('#gs-email').fill('embed-'+language+'@example.test');const sent=page.waitForRequest(r=>r.method()==='POST'&&r.url().includes('/api/embed/gangsheet/order')),reply=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/embed/gangsheet/order'));await page.locator('#gs-checkout').click();const payload=(await sent).postDataJSON(),result=await (await reply).json();assert.equal(result.mode,'quote');assert.equal(payload.items[0].w,11);assert.equal(payload.items[0].qty,4);if(priorCanonical)assert.deepEqual(payload.items,priorCanonical);priorCanonical=payload.items;await page.locator('.gs-done').waitFor();
  const slug=readdirSync(join(dest,'data','tenants'))[0],db=new DatabaseSync(join(dest,'data','tenants',slug,'eskiz.db'),{readOnly:true});try{const row=db.prepare('SELECT items,total FROM estimates WHERE estimate_number=?').get(result.estimate);assert(row);const line=JSON.parse(row.items)[0];assert.match(line.description,language==='ru'?/см/:/DTF gang sheet/);if(priorTotal!==undefined)assert.equal(row.total,priorTotal);priorTotal=row.total}finally{db.close()}

  await page.goto(server.base+'/embed/chatdemo'+q);const widget=page.locator('#psc-chat-widget');await widget.locator('button#b').waitFor();assert.equal(await widget.locator('button#b').getAttribute('aria-label'),language==='ru'?'Открыть чат':'Open chat');await widget.locator('button#b').click();await widget.locator('.msg').waitFor();assert.equal(await widget.locator('#send').textContent(),language==='ru'?'Отправить':'Send');assert((await widget.locator('.msg').textContent()).includes(language==='ru'?'Чат сейчас недоступен':'Chat is currently offline'));assert.deepEqual(errors,[]);await context.close()
 }
 console.log('PASS RU/EN API prose/code, gang sheet price and real embedded chat offline UI, no external payment or AI requests')
}finally{await browser?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
