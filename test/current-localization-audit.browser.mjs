/** Synthetic regional/locale audit. Uses actual routes and API, never touches live data. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,mkdirSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-current-locale-')),dest=join(temp,'instance'),server=await createHttpTestServer(),secrets=[]
let browser
const matchRuble=s=>s.includes('₽')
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
  const r=await request('members',{cookie:owner,method:'POST',body:{role,name:role==='manager'?'Менеджер тест':'Сотрудник тест',email,password}});assert.equal(r.status,200);members.push({role,id:(await r.json()).id,cookie:await signin(email,password)})
 }
 let settings=await request('settings',{cookie:owner});assert.equal(settings.status,200)
 assert.equal((await request('settings',{cookie:owner,method:'PUT',body:{currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow',confirm_currency_change:true,smtp_pass:'SYNTHETIC-DEMO-NOT-A-REAL-SECRET'}})).status,200)
 const jobs=await request('board',{cookie:owner});assert.equal(jobs.status,200);const jobData=await jobs.json(),job=jobData.columns.flatMap(c=>c.jobs)[0]
 assert(job?.id)
 const write=async(path,body,status=201,method='POST')=>{const r=await request(path,{cookie:owner,method,body});assert.equal(r.status,status,path);return r.json()}
 await write('costing/machines',{name:'Тестовая машина',method:'Screen printing',active:true,hourly_cost:1234.5,output_hour:1234.5,setup_minutes:12.5,hours_week:35.5},200)
 const customMachine=await write('costing/machines',{name:'Fixture custom machine',method:'Custom fixture method',hourly_cost:12.5,output_hour:7.125,setup_minutes:2.5,hours_week:20},200)
 // Actual stock records and a real assigned replenishment operation: no guessed role or quantity.
 const fabric=(await write('inventory/items',{article:'LOCALE-FABRIC',name:'Тестовая ткань',kind:'raw_material',supply_mode:'purchased',unit:'kg',precision:3})).item
 const vf=(await write('inventory/items/'+fabric.id+'/variants',{sku:'FABRIC-TEST',parameters:{Цвет:'Синий'}})).variant
 const shirt=(await write('inventory/items',{article:'LOCALE-TEE',name:'Футболка тестовая',kind:'product',supply_mode:'mixed',unit:'piece',precision:0})).item
 const vs=(await write('inventory/items/'+shirt.id+'/variants',{sku:'TEE-TEST',parameters:{Размер:'M'}})).variant
 const warehouse=(await write('inventory/warehouses',{code:'WH-DEMO',name:'Тестовый склад'})).warehouse
 await write('inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Синтетический начальный остаток',lines:[{warehouse_id:warehouse.id,variant_id:vf.id,quantity_minor:1234125,revision:0},{warehouse_id:warehouse.id,variant_id:vs.id,quantity_minor:24,revision:0}]})
 const bin=(await write('storage/locations',{kind:'bin',code:'DEMO-01',name:'Ячейка тестовая',parent_uid:null,warehouse_id:warehouse.id})).location
 const stock=(await write('production-demands/stock',{request_id:randomUUID(),variant_id:vs.id,quantity_minor:12,source:'manufactured',purpose:'Тестовое пополнение'})).demand
 await write('production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Тестовая локализация',operations:[{id:'sew',title:'Пошив тестовых изделий',department_id:'fixture-sewing',quantity:'line',requires:[]}]})
 const input={ruleset_revision:1,facts:{}},exec='production-demands/'+stock.uid+'/execution',plan=await write(exec+'/preview',input,200)
 const released=await write(exec,{...input,review_sha256:plan.review_sha256,verified_release:true,release_note:'Тестовый внутренний заказ',request_id:randomUUID()})
 await write(exec+'/tasks/'+released.execution.tasks[0].task_id,{action:'assign',assigned_id:members.find(m=>m.role==='staff').id,revision:0,request_id:randomUUID()})
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const reports=[]
 for(const m of members)for(const language of ['ru','en']){
  const mobile=m.role==='staff',c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,timezoneId:'America/New_York',locale:language==='ru'?'ru-RU':'en-US',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:m.cookie.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}])
  await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
  const routes=m.role==='manager'?[['home','/','.tdy-pulse'],['board','/board','#new-job'],['settings','/settings','#fs-shop_name'],['inventory','/inventory','.inventory'],['catalog','/catalog','.catalog-page'],['storage','/storage/'+bin.uid,'.sl-bin'],['costing','/costing/jobs/'+job.id,'#cost-job'],['cost-settings','/costing/settings','#cost-settings'],['cost-compare','/costing','.production-page']]:[['home','/','.tdy-pulse'],['tasks','/production-execution/mine','.ex-queue-task'],['task-detail','/production-execution/'+stock.uid,'.ex-task'],['warehouse','/warehouse-picks','#pk-refresh'],['production','/production','#prod-filter']]
  try{
   for(const [name,path,selector] of routes){
    await p.goto(server.base+'/#'+path);await p.locator(selector).first().waitFor({state:'attached',timeout:10000})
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
    assert(result.docWidth<=result.viewport+1,name+' document overflow')
    const body=result.texts.join('\n')
    if(name==='settings'){
      const label=async key=>p.locator('label[for="fs-'+key+'"]').innerText()
      assert.equal((await label('shop_hourly_rate')).toLocaleLowerCase(language),language==='ru'?'ставка производства (₽/ч)':'shop rate (₽/hr)')
      // Settings now use local task-oriented panes. Review every available pane,
      // not the unrelated hidden DOM, while keeping the original language checks.
      const paneText=[]
      for(const button of await p.locator('.settings-nav-group [data-settings-jump][aria-controls]').all()){
       await button.click()
       await p.locator('#view [data-settings-pane]:not([hidden]) details').evaluateAll(nodes=>nodes.forEach(n=>n.open=true))
       paneText.push(await p.locator('#view [data-settings-pane]:not([hidden])').first().innerText())
      }
      const allSettings=paneText.join('\n').toLocaleUpperCase(language)
      await p.locator('[data-settings-jump=shop]').click()
      assert.match(await label('screen_fee'),/₽/);assert.match(await label('dtf_min_charge'),/₽/);assert(! (await label('dtf_min_charge')).includes('$'))
      assert.match(await p.locator('#fs-smtp_pass').getAttribute('placeholder'),language==='ru'?/сохранено/:/saved/);assert.equal(await p.locator('#fs-smtp_pass').inputValue(),'')
      if(language==='ru'){assert(!allSettings.includes('SHOP RATE'));assert(!allSettings.includes('SCREEN FEE CHARGED'));assert(!allSettings.includes('EXTENDED-SIZE UPCHARGES'));assert(!paneText.some(x=>x.split('\n').includes('off')));if(await p.evaluate(()=>window.__ESKIZ_CORE_ONLY===true))assert.equal(await p.locator('#ai-key').count(),0,'retired AI provider controls must stay absent from core');else assert(allSettings.includes('КЛЮЧ API'))}
      assert.equal(await p.locator('#fs-currency').inputValue(),'RUB');assert.equal(await p.locator('#fs-locale').inputValue(),'ru-RU');assert.equal(await p.locator('#fs-timezone').inputValue(),'Europe/Moscow')
    }
    if(name==='cost-settings'){
      const machine=body.match(/Тестовая машина[^\n]*\n([^\n]+)/)?.[1];assert(machine)
      assert.match(machine,language==='ru'?/1[\s\u00a0]234,5 шт\.\/ч · наладка 12,5 мин · 35,5 ч\/нед\./:/1[\s\u00a0]234,5 units\/hour · 12,5 min setup · 35,5 hours\/week/)
      assert(matchRuble(machine));assert(body.includes('Custom fixture method'))
      if(language==='ru')assert(!machine.includes('units/hour'))
    }
    if(name==='inventory')assert(body.includes('1234,125 '+(language==='ru'?'кг':'kg')))
    if(name==='tasks'){assert(body.includes('Пошив тестовых изделий'));assert(body.includes('12 '+(language==='ru'?'шт.':'pcs.'))||body.includes('12 pc'))}
    if(name==='task-detail')assert(body.includes('fixture-sewing'),'Technical department ID stays exact')

    if(out&&language==='ru'){await p.evaluate(()=>window.scrollTo(0,0));await p.screenshot({path:join(out,m.role+'-'+name+'.png'),fullPage:false,animations:'disabled'})}
   }
   assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  }finally{await iso.close()}
 }
 if(out)writeFileSync(join(out,'audit.json'),JSON.stringify(reports,null,2))
 const after=(await(await request('settings',{cookie:owner})).json()).settings
 assert.equal(after.currency,'RUB');assert.equal(after.locale,'ru-RU');assert.equal(after.timezone,'Europe/Moscow')
 const machineData=(await(await request('costing/config',{cookie:owner})).json()).machines.find(m=>m.name==='Тестовая машина');assert.equal(machineData.method,'Screen printing');assert.equal(machineData.output_hour,1234.5);assert.equal(machineData.hourly_cost,1234.5)
 const balance=await (await request('inventory/position?warehouse_id='+warehouse.id+'&variant_id='+vf.id,{cookie:owner})).json();assert.equal(balance.quantity_minor,1234125)
 console.log('Current localization audit: '+reports.length+' actual RU/EN route visits, synthetic organization RUB/ru-RU/Moscow, no settings overwritten by language; output '+!!out)
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
