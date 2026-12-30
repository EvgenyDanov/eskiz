/** Synthetic exact-source prefill workflow with real saved rules and approved spec versions.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/path/chromium node test/route-fact-autofill.browser.mjs
 */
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
import {variantFactKey} from '../public/js/shared/route-facts.js'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-prefill-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer(),secrets=[]
let browser,db
const shotDir=process.env.PSC_PREFILL_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
const shot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 secrets.push(env.PSC_SECRET,password);env.PSC_TICK_MS='3600000'
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 const first={description:'Футболка',sku:'PREFILL-A',decoration:'DTF',sizes:{M:5}},second={...first,description:'Другой принт',decoration:'Screen Print'}
 const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage,line_sizes,sizes) VALUES('J-PREFILL','Проверка автоподстановки','active','production',?,?)").run(JSON.stringify([first,second]),JSON.stringify({M:10})).lastInsertRowid)
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const call=async(path,body,status=body===undefined?200:201,method=body===undefined?'GET':'POST')=>{const r=await fetch(server.base+'/api/'+path,{method,headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},...(body===undefined?{}:{body:JSON.stringify(body)})});assert.equal(r.status,status);return r.json()}
 const item=(await call('inventory/items',{article:'PREFILL-01',name:'Футболка тест',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const variant=(await call('inventory/items/'+item.id+'/variants',{sku:'PREFILL-A',parameters:{'Материал':'Хлопок',size:'5'}})).variant
 const demand=(await call('production-demands/job/'+job,{request_id:randomUUID(),variant_id:variant.id,quantity_minor:5,source:'manufactured',purpose:'Synthetic route'})).demand
 const sp='order-workspace/job/'+job+'/spec-revisions'
 async function approve(){
  const state=await call(sp),rev=(await call(sp,{base_id:state.latest_id,source_hash:state.source_hash,request_id:randomUUID()},200)).revision
  await call(sp+'/'+rev.id+'/events',{action:'submit',expected_status:'draft',hash:rev.hash,request_id:randomUUID()},200)
  await call(sp+'/'+rev.id+'/events',{action:'approve',expected_status:'submitted',hash:rev.hash,request_id:randomUUID(),source:'email',client_name:'Synthetic customer',client_at:new Date().toISOString(),evidence:'Synthetic approval'},200)
  return rev
 }
 const old=await approve()
 const endpoint='production-demands/'+demand.uid+'/execution',inputs=await call(endpoint+'/inputs')
 assert.deepEqual(inputs.specification.matching_position_indices,[0,1]);assert.equal(inputs.variant_parameters.Материал,'Хлопок');assert.equal(inputs.specification.positions[0].decoration,'DTF');assert.equal(inputs.specification.positions[0].sku,'PREFILL-A')
 const key=variantFactKey('Материал')
 const cond=(fact,...values)=>({fact,values})
 const task=(id,title,when=[],requires=[])=>({id,title,department_id:'production',quantity:'line',when,requires})
 const rules={operations:[
  task('cut','Раскрой',[cond('supply_source','manufactured')]),
  task('prepare','Подготовка ткани',[cond(key,'Хлопок')]),
  task('dtf','DTF',[cond('spec.decoration','DTF'),cond('spec.qty',5)],[{operation_id:'cut',mode:'quantity'}]),
  task('screen','Шелкография',[cond('spec.decoration','Screen Print')],[{operation_id:'cut',mode:'full'}]),
  task('finish','Упаковка',[cond('method','reviewed'),cond('variant.size',5)])
 ]}
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const ctx=await browser.newContext({viewport:{width:1440,height:960},serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(ctx,server.base,evidence)
 await ctx.addCookies([{name:'psc_session',value:owner,url:server.base,httpOnly:true,sameSite:'Lax'}])
 const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e.message||e)))
 await page.goto(server.base+'/#/production-demands/job/'+job)
 await page.locator('.pd-row a[href^="#/production-rules?demand="]').click()
 await page.locator('.rr-sources summary').click()
 await page.locator('#rr-characteristic').fill('Материал')
 assert.equal(await page.locator('#rr-characteristic-key').inputValue(),key)
 await page.locator('[data-rr-action=to-advanced]').click()
 await page.locator('#rr-json').fill(JSON.stringify(rules))
 await page.locator('#rr-reason').fill('Настроенный маршрут для проверки')
 const save=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/production/route-rules')
 await page.locator('[data-rr-action=save]').click();assert.equal((await save).status(),201)
 await page.goto(server.base+'/#/production-demands/job/'+job)
 await page.locator('.pd-row a[href^="#/production-execution/"]').click()
 const keys=['method','spec.decoration','spec.qty','variant.size',key].sort(),field=k=>page.locator('#ex-fact-'+keys.indexOf(k)),note=k=>page.locator('#ex-source-'+keys.indexOf(k)),reason=k=>page.locator('#ex-override-'+keys.indexOf(k))
 await page.locator('#ex-position').waitFor()
 assert.equal(await page.locator('#ex-position').inputValue(),'','Ambiguous positions not selected automatically')
 assert.equal(await field(key).inputValue(),JSON.stringify('Хлопок'))
 assert.equal(await field('spec.decoration').inputValue(),'')
 assert.equal(await field('variant.size').inputValue(),'','String must not coerce to integer')
 assert.match(await note('variant.size').innerText(),/не совпало по типу/)
 await page.locator('#ex-position').selectOption('0')
 assert.equal(await field('spec.decoration').inputValue(),JSON.stringify('DTF'))
 assert.equal(await field('spec.qty').inputValue(),'5')
 await field('method').selectOption('"reviewed"')
 await field('variant.size').selectOption('5')
 assert(await reason('variant.size').isVisible());assert(await reason('method').isHidden());assert(await reason('spec.decoration').isHidden())
 await reason('variant.size').fill('Первичная проверка типа')
 await page.locator('#ex-position').selectOption('1')
 assert.equal(await reason('variant.size').inputValue(),'','New position invalidates previous justification')
 assert.equal(await field('spec.decoration').inputValue(),JSON.stringify('Screen Print'))
 assert.equal(await field('method').inputValue(),'"reviewed"');assert.equal(await field('variant.size').inputValue(),'5')
 assert.match(await note('method').innerText(),/сохранён после смены позиции/)
 await page.locator('#ex-position').selectOption('0')
 assert.equal(await field('spec.decoration').inputValue(),JSON.stringify('DTF'))
 await reason('variant.size').fill('Явная проверка числового значения')
 const readBusiness=()=>JSON.stringify(['invoices','payments','inventory_documents','inventory_positions'].map(name=>db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()))
 const before=readBusiness()
 const preview=async()=>{
  const waiting=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/execution/preview'))
  await page.locator('#ex-preview button[type=submit]').click();const res=await waiting;assert.equal(res.status(),200)
  const data=await res.json();await page.locator('#ex-release').waitFor();return data
 }
 let proposed=await preview()
 const proof=proposed.binding.fact_provenance.find(x=>x.key==='variant.size');assert.equal(proof.source_value,'5');assert.equal(proof.selected_value,5);assert.equal(proof.reason,'Явная проверка числового значения')
 assert.match(await page.locator('.ex-fact-proof').innerText(),/Явная проверка числового значения/)
 const previousHash=proposed.review_sha256;await reason('variant.size').fill('Уточнённая проверка типа');assert.equal(await page.locator('#ex-release').count(),0);proposed=await preview();assert.notEqual(proposed.review_sha256,previousHash)
 assert.equal(proposed.plan.nodes.length,4)
 assert.equal(proposed.plan.nodes.find(n=>n.operation_id==='prepare').requires.length,0)
 assert.equal(proposed.plan.nodes.find(n=>n.operation_id==='dtf').requires[0].mode,'quantity')
 assert.equal(proposed.ready.find(r=>r.node_id.endsWith('/dtf')).status,'blocked')
 assert.equal(db.prepare('SELECT COUNT(*) n FROM production_execution_plans').get().n,0)
 assert.equal(readBusiness(),before)
 await page.locator('.ex-auto-review:not(.ex-fact-proof) summary').click()
 await shot(page,'prefill-review-desktop')
 await page.locator('#ex-position').selectOption('1');assert.equal(await page.locator('#ex-release').count(),0);assert.equal(await reason('variant.size').inputValue(),'');await reason('variant.size').fill('Проверено для второй позиции')
 proposed=await preview();assert.equal(proposed.plan.nodes.find(n=>n.operation_id==='screen').requires[0].mode,'full')
 // A later order edit invalidates the previously reviewed exact source. No launch or money changes.
 await call('jobs/'+job,{line_sizes:[first,{...second,sku:'OTHER'}]},200,'PUT')
 const stalePayload={ruleset_revision:1,facts:proposed.line.facts,spec_revision_id:old.id,position_index:1,review_sha256:proposed.review_sha256,verified_release:true,release_note:'Synthetic stale attempt',request_id:randomUUID()}
 delete stalePayload.facts.supply_source;delete stalePayload.facts.demand_kind;delete stalePayload.facts.variant_id
 const stale=await call(endpoint,stalePayload,409);assert.equal(stale.code,'execution_spec_stale')
 assert.equal(db.prepare('SELECT COUNT(*) n FROM production_execution_plans').get().n,0)
 await approve()
 // Explicit metadata survives the canonical order edit. The proposal must use the new exact version.
 const renewed=await call(endpoint+'/inputs')
 assert.deepEqual(renewed.specification.positions.map(p=>[p.sku,p.decoration]),[['PREFILL-A','DTF'],['OTHER','Screen Print']])
 await page.locator('#ex-refresh').click()
 await page.locator('#ex-position').waitFor();assert.equal(await page.locator('#ex-position').inputValue(),'0','Unique exact SKU is suggested')
 assert.equal(await field('spec.decoration').inputValue(),JSON.stringify('DTF'),'Current explicit technique survives')
 assert.equal(await field('spec.qty').inputValue(),'5')
 assert.equal(await field(key).inputValue(),JSON.stringify('Хлопок'))
 assert.equal(await field('method').inputValue(),'','Manual choices do not carry across a new source reload')
 await field('method').selectOption('"reviewed"');await field('variant.size').selectOption('5');await reason('variant.size').fill('Подтверждена проверка типа для текущей версии')
 await field('spec.decoration').selectOption(JSON.stringify('Screen Print'));assert(await reason('spec.decoration').isVisible());await reason('spec.decoration').fill('Проверка отдельного отклонения метода')
 const overridePreview=await preview();assert.equal(overridePreview.binding.fact_provenance.find(x=>x.key==='spec.decoration').reason,'Проверка отдельного отклонения метода')
 await field('spec.decoration').selectOption(JSON.stringify('DTF'));assert(await reason('spec.decoration').isHidden());assert.equal(await reason('spec.decoration').inputValue(),'');assert.equal(await page.locator('#ex-release').count(),0)
 await page.setViewportSize({width:390,height:844});assert(await page.locator('.ex-page').evaluate(e=>e.scrollWidth<=e.clientWidth+2))
 await preview();await shot(page,'prefill-review-mobile')
 await page.locator('#ex-release-note').fill('Менеджер проверил исходные данные');await page.locator('#ex-verify').check()
 await page.locator('#ex-release button').click();await page.locator('.modal-bg [data-close]').first().click()
 assert.equal(db.prepare('SELECT COUNT(*) n FROM production_execution_plans').get().n,0)
 await page.locator('#ex-release button').click();await page.locator('.modal-bg #yes').click();await page.locator('[data-ex-assign]').first().waitFor()
 assert.equal(db.prepare('SELECT COUNT(*) n FROM production_execution_plans').get().n,1)
 assert.equal(db.prepare('SELECT COUNT(*) n FROM production_execution_tasks').get().n,4)
 assert.equal(readBusiness(),before)
 assert.match(await page.locator('.ex-fact-proof').innerText(),/Подтверждена проверка типа для текущей версии/)
 await page.evaluate(()=>localStorage.setItem('eskiz-interface-language','en'));await page.reload();await page.locator('.ex-fact-proof').waitFor();assert.match(await page.locator('.ex-fact-proof').innerText(),/Explicit override/);assert.match(await page.locator('.ex-fact-proof').innerText(),/Recorded value/)
 assert.deepEqual(errors,[]);await isolation.waitForIdle();await isolation.close();assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('Exact route facts browser: rule key converter, saved rules, approved position ambiguity, typed matching, manual preservation, parallel/full/partial dependencies, stale source denial, verified launch only, no money or stock side effects.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
