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
 const job=(await call('jobs',{contact_id:contact.id,title:'Тест предложения'},200)).id
 const item=(await call('inventory/items',{article:'DRAFT-ITEM',name:'Футболка проверка',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const v=(await call('inventory/items/'+item.id+'/variants',{sku:'DRAFT-M',parameters:{Размер:'M'}})).variant
 const v2=(await call('inventory/items/'+item.id+'/variants',{sku:'DRAFT-L',parameters:{Размер:'L'}})).variant
 const editor=await call('jobs/'+job+'/line-editor')
 const lines=[{source_index:null,description:'Футболка М',garment:'Тест',sizes:{M:5},sku:v.sku,catalog_variant_id:v.id,detail:'PRIVATE TECH'},{source_index:null,description:'Футболка L',garment:'Тест',sizes:{L:7},sku:v2.sku,catalog_variant_id:v2.id}]
 await call('jobs/'+job,{line_sizes_base:editor.base,line_sizes:lines},200,'PUT')
 const path='jobs/'+job+'/estimate-draft',specPath='order-workspace/job/'+job+'/spec-revisions'
 const old=await call(path)
 assert.equal(old.rows.length,2)
 const list=await call(specPath)
 let rev=(await call(specPath,{base_id:list.latest_id,source_hash:list.source_hash,request_id:randomUUID()},200)).revision
 await call(specPath+'/'+rev.id+'/events',{action:'submit',expected_status:'draft',hash:rev.hash,request_id:randomUUID()},200)
 rev=(await call(specPath+'/'+rev.id+'/events',{action:'approve',expected_status:'submitted',hash:rev.hash,request_id:randomUUID(),source:'email',client_name:'Synthetic client',client_at:new Date().toISOString(),evidence:'Fixture approval'},200)).revision
 const candidates=await call(specPath+'/'+rev.id+'/material-demands'),candidate=candidates.positions[0]
 assert.equal(candidate.eligible,true)
 const demand=(await call(specPath+'/'+rev.id+'/material-demands',{request_id:randomUUID(),spec_sha256:rev.hash,position_index:0,review_sha256:candidate.review_sha256,source:'from_stock',reason:'Synthetic exact source',verified:true},200)).demand
 const demandPath='production-demands/job/'+job
 assert.equal((await call(demandPath)).rows.find(r=>r.uid===demand.uid).spec_material_source_open,true)
 const reviewed=await call(path),payload={request_id:randomUUID(),base:reviewed.base,prices:[100,200],discount:100,discount_label:'Discount',tax_rate:10,verified:true,review_spec:true}
 await call(path,{...payload,base:old.base},409)
 await call(path,{...payload,review_spec:false},400)
 await call(path,undefined,403,'GET',staff.cookie)
 await call(path,payload,403,'POST',staff.cookie)
 const before=JSON.stringify(db.prepare('SELECT * FROM jobs WHERE id=?').get(job))
 const effects=()=>JSON.stringify(['invoices','payments','estimates','inventory_documents','production_demands','production_execution_plans','spec_revision_events'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
 const oldEffects=effects()
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,language){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}])
  await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language)
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const url=server.base+'/#/work-order/job/'+job+'?tab=finance'
 const m=await context(manager.cookie,false,'ru'),p=m.p
 await p.goto(url);await p.locator('[data-ow-estimate-draft]').click()
 await p.getByRole('dialog',{name:'Подготовить предложение'}).waitFor()
 assert.equal(await p.locator('#od-save').isDisabled(),true)
 await p.locator('[data-draft-price]').nth(0).fill('100')
 await p.locator('[data-draft-price]').nth(1).fill('200')
 await p.locator('#od-discount').fill('100')
 await p.locator('#od-tax').fill('10')
 assert.equal(await p.locator('#od-save').isDisabled(),true)
 await p.locator('#od-spec').check()
 assert.equal(await p.locator('#od-save').isDisabled(),false)
 await p.getByRole('button',{name:'Отмена',exact:true}).click()
 assert.equal(effects(),oldEffects);assert.equal(JSON.stringify(db.prepare('SELECT * FROM jobs WHERE id=?').get(job)),before)
 const en=await context(manager.cookie,true,'en');await en.p.goto(url)
 await en.p.locator('[data-ow-estimate-draft]').click();await en.p.getByRole('dialog',{name:'Prepare draft estimate'}).waitFor()
 assert(await en.p.locator('.modal').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 await en.p.getByRole('button',{name:'Cancel',exact:true}).click();await en.end()
 const w=await context(staff.cookie,true,'ru');await w.p.goto(url);await w.p.locator('.ow').waitFor();assert.equal(await w.p.locator('[data-ow-estimate-draft]').count(),0);await w.end()
 await p.locator('[data-ow-estimate-draft]').click()
 await p.locator('[data-draft-price]').nth(0).fill('100')
 await p.locator('[data-draft-price]').nth(1).fill('200')
 await p.locator('#od-discount').fill('100')
 await p.locator('#od-tax').fill('10');await p.locator('#od-spec').check()
 const saveRequest=p.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith(path))
 await p.locator('#od-save').click()
 const actualPayload=(await saveRequest).postDataJSON()
 await p.locator('.modal-bg').waitFor({state:'detached'})
 await p.locator('#ow-panel-finance').getByRole('link',{name:'Открыть предложение',exact:false}).waitFor()
 const current=db.prepare('SELECT * FROM jobs WHERE id=?').get(job),estimate=db.prepare('SELECT * FROM estimates WHERE id=?').get(current.estimate_id)
 assert.equal(estimate.status,'draft');assert.equal(estimate.total,1980);assert.equal(JSON.parse(before).line_sizes,current.line_sizes)
 assert(!estimate.items.includes('PRIVATE TECH'))
 assert.deepEqual(JSON.parse(estimate.items).slice(0,2).map(i=>[i.sku,i.sizes,i.unit_price,i.size_upcharges]),[[v.sku,{M:5},100,{}],[v2.sku,{L:7},200,{}]])
 assert.equal(db.prepare('SELECT count(*) n FROM invoices WHERE estimate_id=?').get(estimate.id).n,0)
 const replay=await call(path,actualPayload,200);assert.equal(replay.id,estimate.id)
 await call(path,{...actualPayload,request_id:randomUUID()},409)
 const latest=await call(specPath);assert.equal(latest.latest_id,rev.id);assert.notEqual(latest.source_hash,rev.hash)
 assert.equal((await call(demandPath)).rows.find(r=>r.uid===demand.uid).spec_material_source_open,false)
 await call(path,undefined,409)
 const beforeConvert=db.prepare('SELECT count(*) n FROM jobs').get().n
 await call('estimates/'+estimate.id+'/approve',{},200)
 const converted=await call('estimates/'+estimate.id+'/convert',{},200)
 assert.equal(converted.job_id,job);assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,beforeConvert)
 assert.equal(db.prepare('SELECT line_sizes FROM jobs WHERE id=?').get(job).line_sizes,current.line_sizes)
 await m.end()
 console.log('Exact reviewed draft linked to existing order, RU/EN staff boundary, cancelled/no writes, tax and discount, idempotency, stale approval, conversion reuses job.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
