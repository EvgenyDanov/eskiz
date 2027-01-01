import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from '../helpers/http-test-server.mjs'
import {readDemoEmail} from '../helpers/demo-credentials.mjs'
import {isolateBrowser} from './isolation.mjs'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')))
const temp=mkdtempSync(join(tmpdir(),'eskiz-settings-localization-')),server=await createHttpTestServer();let browser
try{
 const dest=join(temp,'instance');const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000});assert.equal(prepared.status,0,prepared.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()})});assert.equal(login.status,200)
 const session=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 for(const language of ['ru','en']){
  const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};await isolateBrowser(context,server.base,evidence);await context.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}]);const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e.message)));await page.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
  await page.goto(server.base+'/#/settings');await page.locator('#fs-shop_name').waitFor();const fragments=[];for(const button of await page.locator('.settings-nav-group [data-settings-jump]').all()){await button.click();await page.locator('.settings-pane:not([hidden]) details').evaluateAll(nodes=>nodes.forEach(n=>n.open=true));fragments.push(await page.locator('.settings-pane:not([hidden])').innerText())}const settings=fragments.join('\n');assert.equal(await page.locator('html').getAttribute('lang'),language)
  if(language==='ru'){
   for(const phrase of ['Расширенный расчёт','загрузка 30%','брак 2%','целевая маржа 45%','Настройки почты','Настройки SMS','Ключи Stripe','Сотрудники и доступ','Без обращения в поддержку','на вашем сайте','вашего платёжного провайдера','вашем рабочем пространстве Slack','Клиенты (CSV)'])assert(settings.includes(phrase),phrase)
   for(const phrase of ['Advanced costing —','Needs sending','no fee, no waiting','Stripe keys','Email settings','Text-message settings','is the one shops get wrong','на вашей сайте','на вашей приложении Slack'])assert(!settings.includes(phrase),phrase)
  }else for(const phrase of ['Advanced costing','Email settings','Text-message settings','Stripe keys','Employees and access','No support ticket','Contacts (CSV)'])assert(settings.includes(phrase),phrase)
  await page.goto(server.base+'/#/outbox');await page.locator('#ob-needs').waitFor();const out=await page.locator('#ob-needs').innerText();assert(out.includes(language==='ru'?'Ожидают отправки':'Needs sending'));const tags=await page.locator('#outbox-list .tag').allTextContents();if(language==='ru')assert(!tags.some(x=>['estimate','art','invoice','payment','nudge'].includes(x)))
  // Render the same stock/garment UI helpers on the live, language-initialized browser. No supplier requests.
  const probe=await page.evaluate(async()=>{
    const stock=await import('/js/shared/stock.js'),gp=await import('/js/shared/garment-picker.js');const h=document.createElement('div');document.body.appendChild(h);gp.garmentSearch(h,{catalog:{search:async()=>({items:[],errors:[],note:''})}});const types=[...h.querySelectorAll('option')].map(n=>n.textContent);h.remove();return {types,cell:stock.stockCell({qty:2},5),line:stock.stockLineHtml({state:'not_connected'}),color:stock.stockLineHtml({state:'pick_color',colors:['<b>x</b>','Navy']})}
  });assert(probe.color.includes('&lt;b&gt;x&lt;/b&gt;'));assert(probe.color.includes('Navy'));assert.equal(probe.cell.text,language==='ru'?'только 2':'only 2');assert(probe.line.includes(language==='ru'?'Подключить поставщика':'Connect a supplier'));assert.equal(probe.types[0],language==='ru'?'Футболка':'T-shirt');assert.deepEqual(errors,[]);await context.close()
 }
 console.log('PASS real RU/EN expanded settings, outbox, stock and garment labels, unchanged supplier text')
}finally{await browser?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
