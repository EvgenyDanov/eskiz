/** Manager's suggested next action follows recorded evidence, not stage/payment guesses. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-next-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer(),secrets=[]
let browser,db
const shots=process.env.PSC_NEXT_SCREENSHOTS;if(shots)mkdirSync(shots,{recursive:true})
const shot=async(p,name)=>{if(shots){await p.evaluate(()=>window.scrollTo(0,0));await p.screenshot({path:join(shots,name+'.png'),fullPage:false,animations:'disabled'})}}
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 secrets.push(env.PSC_SECRET,password);env.PSC_TICK_MS='3600000'
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=async(path,{cookie,method='GET',body}={})=>fetch(server.base+'/api/'+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
 const signin=async(email,password)=>{const r=await request('auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);const token=r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0];secrets.push(token);return token}
 const owner=await signin(readDemoEmail(dest),password)
 const members=[]
 for(const role of ['manager','staff']){
  const email=role+'-next@example.test',password='Synthetic-next-password-89';secrets.push(password)
  const r=await request('members',{cookie:owner,method:'POST',body:{role,name:role==='manager'?'Менеджер тест':'Сотрудник тест',email,password}});assert.equal(r.status,200);members.push({role,id:(await r.json()).id,cookie:await signin(email,password)})
 }
 const manager=members[0],staff=members[1]
 const call=async(path,body,status=body===undefined?200:201,method=body===undefined?'GET':'POST',cookie=manager.cookie)=>{const r=await request(path,{method,cookie,body});assert.equal(r.status,status,path+' '+await r.clone().text());return r.json()}
 await call('settings',{currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow',confirm_currency_change:true},200,'PUT',owner)
 const contact=await call('contacts',{name:'Клиент проверки'},200)
 const job=(await call('jobs',{contact_id:contact.id,title:'Индивидуальный заказ с печатью и выдачей'},200)).id
 const item=(await call('inventory/items',{article:'AUDIT-ITEM',name:'Футболка проверка',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const v=(await call('inventory/items/'+item.id+'/variants',{sku:'AUDIT-M',parameters:{Размер:'M'}})).variant
 const warehouse=(await call('inventory/warehouses',{code:'AUDIT-WH',name:'Склад проверки'})).warehouse
 await call('inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Synthetic',lines:[{warehouse_id:warehouse.id,variant_id:v.id,quantity_minor:9,revision:0}]})
 const editor=await call('jobs/'+job+'/line-editor')
 await call('jobs/'+job,{line_sizes_base:editor.base,line_sizes:[{source_index:null,description:'Футболка с печатью',garment:'Футболка',sizes:{M:5},sku:v.sku,catalog_variant_id:v.id}]},200,'PUT')
 const contact2=await call('contacts',{name:'Клиент финансов'},200)
 const quote=await call('estimates',{contact_id:contact2.id,items:[{description:'Тестовый заказ',sizes:{M:5},unit_price:240}]},200)
 await call('estimates/'+quote.id+'/approve',{},200)
 const converted=await call('estimates/'+quote.id+'/convert',{},200)
 const effects=()=>JSON.stringify(['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','order_tracking_links','spec_revisions','production_demands','production_execution_plans'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
 const before=effects()
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,language){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}])
  await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const pages=[['overview','#/work-order/job/'+job,'[data-ow-fold=tracking]'],['finance','#/work-order/job/'+converted.job_id+'?tab=finance','#ow-panel-finance'],['board','#/board','#board'],['catalog','#/catalog','#cat-q'],['inventory','#/inventory','#inv-search']]
 for(const [role,mobile,lang] of [[manager,false,'ru'],[manager,true,'en'],[staff,true,'ru']]){
  const m=await context(role.cookie,mobile,lang),p=m.p
  const routes=role===staff?[['mine','#/production-execution/mine','.ex-queue'],['staff-order','#/work-order/job/'+job,'[data-ow-next]']]:pages
  for(const [label,hash,selector] of routes){
   await p.goto(server.base+'/'+hash);await p.locator(selector).waitFor()
   if(label==='overview'){
    await p.locator('[data-ow-fold=handling] [data-ow-fold-state]').filter({hasText:lang==='ru'?'Учтено тар: 0':'Recorded containers: 0'}).waitFor()
    assert.equal(await p.locator('[data-ow-fold=handling]').evaluate(n=>n.open),false)
    assert.equal(await p.locator('[data-ow-fold=details]').evaluate(n=>n.open),false)
    assert.match(await p.locator('[data-ow-fold=pickup]').innerText(),lang==='ru'?/Код выдачи пока недоступен/:/Pickup code not available at this stage/)
   }
   if(label==='finance'){
    const selected=p.locator('.ow-tab[aria-selected=true]')
    assert.equal(await selected.getAttribute('data-ow-tab'),'finance')
    assert(await selected.evaluate(b=>{const a=b.getBoundingClientRect(),c=b.parentElement.getBoundingClientRect();return a.left>=c.left-1&&a.right<=c.right+1}))
   }
   if(label==='inventory'){
    assert.equal(await p.locator('.inv-tools').evaluate(n=>n.open),false)
    assert.equal(await p.locator('.inv-head .inv-primary a.btn').count(),2)
    assert(await p.locator('#inv-search input').evaluate(n=>n.classList.contains('input')))
   }
   await p.waitForTimeout(300)
   const result=await p.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,view:document.querySelector('#view').clientWidth,viewScroll:document.querySelector('#view').scrollWidth,theme:document.documentElement.dataset.theme}))
   assert(result.scroll<=result.width+1&&result.viewScroll<=result.view+1,JSON.stringify(result));console.log(role.role,mobile?'mobile':'desktop',label,JSON.stringify(result))
   await shot(p,role.role+'-'+(mobile?'mobile':'desktop')+'-'+label+'-light')
   if(label==='overview'&&shots)await p.screenshot({path:join(shots,role.role+'-'+(mobile?'mobile':'desktop')+'-'+label+'-full.png'),fullPage:true})
   await p.evaluate(()=>document.documentElement.dataset.theme='dark');await shot(p,role.role+'-'+(mobile?'mobile':'desktop')+'-'+label+'-dark');await p.evaluate(()=>document.documentElement.dataset.theme='light')
   if(label==='finance'){const tab=p.locator('#ow-tab-finance');await tab.focus();await tab.press('ArrowLeft');await p.locator('#ow-tab-purchasing[aria-selected=true]').waitFor();await p.locator('#ow-tab-purchasing').press('ArrowRight');await p.locator('#ow-tab-finance[aria-selected=true]').waitFor()}
   if(label==='inventory'){const tab=p.locator('#inv-tab-balances');await tab.focus();await tab.press('ArrowRight');await p.locator('#inv-tab-catalog[aria-selected=true]').waitFor();await p.waitForFunction(()=>document.activeElement?.id==='inv-tab-catalog');await p.locator('#inv-tab-catalog').press('ArrowLeft');await p.locator('#inv-tab-balances[aria-selected=true]').waitFor()}
  }
  if(role===manager&&!mobile){
   await p.goto(server.base+'/#/board');await p.locator('#board').waitFor()
   const rush=await call('board?filter=rush&assignee=all&status='),late=await call('board?filter=late&assignee=all&status=')
   const ids=x=>x.columns.flatMap(c=>c.jobs.map(j=>String(j.id))).sort()
   assert.notDeepEqual(ids(rush),ids(late))
   let release,received
   const blocked=new Promise(r=>release=r),arrived=new Promise(r=>received=r)
   await p.route('**/api/board?filter=rush&*',async r=>{received();await blocked;await r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(rush)})})
   await p.locator('[data-f=rush]').click();await arrived
   await p.locator('[data-f=late]').click();await p.locator('[data-f=late][aria-pressed=true]').waitFor()
   release();await p.waitForTimeout(300)
   assert.deepEqual((await p.locator('.jcard').evaluateAll(nodes=>nodes.map(n=>n.dataset.id))).sort(),ids(late))
   await p.unroute('**/api/board?filter=rush&*')
   // On failure, visible retry instead of stale results presented as current.
   await p.route('**/api/board?filter=all&*',r=>r.fulfill({status:503,contentType:'application/json',body:'{"error":"unavailable"}'}))
   await p.locator('[data-f=all]').click();await p.locator('#board-retry').waitFor()
   await p.unroute('**/api/board?filter=all&*');await p.locator('#board-retry').click();await p.locator('#board').waitFor()
  }
  await m.end()
 }
 assert.equal(effects(),before)
 console.log('Synthetic UI audit complete; recorded operational data unchanged.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
