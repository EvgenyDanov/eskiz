/** Real work-area browser regression on a disposable shop; no real records or external requests. */
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
import {readXlsxRows} from '../lib/catalog-xlsx-package.mjs'
import {parseCsv} from '../lib/csv.mjs'

const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-contact-catalog-night-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser,control,db
const secrets=[]
const shotDir=process.env.PSC_CONTACT_CATALOG_SCREENSHOTS
if(shotDir)mkdirSync(shotDir,{recursive:true})
const shot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),animations:'disabled'})}
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET)
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const token=(role,name)=>{
  const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid)
  const key='catalog-contact-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));secrets.push(key);return key
 }
 const manager=token('manager','manager'),staff=token('staff','staff')
 const contact=db.prepare('INSERT INTO contacts(name,company,email,phone,tags) VALUES(?,?,?,?,?)')
 for(let i=1;i<=63;i++)contact.run('Синтетика '+String(i).padStart(2,'0'),'ООО ТЕСТ','fixture'+i+'@example.test','+7 (900) 123-45-'+String(i).padStart(2,'0'),i===1?'Тестовый,Важный':'Тестовый')
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const req=async(path,body,session=manager)=>{
   const r=await fetch(server.base+path,{method:body?'POST':'GET',headers:{Cookie:'psc_session='+session,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})})
   assert(r.ok,path+' '+r.status);return r.json()
 }
 const group=(await req('/api/catalog/groups',{name:'Ночной тест'})).group
 const item=(await req('/api/catalog/items',{name:'Ночная проверка товар',article:'NIGHT-CAT-001',kind:'product',unit:'piece',precision:0,supply_mode:'purchased',product_type:'stock',group_id:group.id})).item
 const service=(await req('/api/catalog/items',{name:'Ночная проверка услуга',article:'NIGHT-SVC-001',product_type:'service',group_id:group.id})).item
 const archived=(await req('/api/catalog/items',{name:'Ночная проверка архив',article:'NIGHT-ARCH-001',kind:'product',unit:'piece',precision:0,supply_mode:'purchased',product_type:'stock',group_id:group.id})).item
 const ar=await fetch(server.base+'/api/catalog/items/'+archived.id,{method:'PUT',headers:{Cookie:'psc_session='+manager,'Content-Type':'application/json'},body:JSON.stringify({revision:archived.revision,metadata_revision:archived.metadata_revision,archived:true})});assert.equal(ar.status,200)
 const snapshot=()=>JSON.stringify(['contacts','inventory_items','inventory_variants','jobs','estimates','invoices','payments'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY id').all()))
 const before=snapshot()
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(session,lang,mobile,theme){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[],writes=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  p.on('request',r=>{if(['POST','PUT','PATCH','DELETE'].includes(r.method())&&new URL(r.url()).pathname.startsWith('/api/'))writes.push(new URL(r.url()).pathname)})
  await c.addCookies([{name:'psc_session',value:session,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  return {p,c,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);assert.deepEqual(writes,[]);await c.close()}}
 }
 const checkRows=async(p,count)=>p.waitForFunction(count=>document.querySelector('#list')?.getAttribute('aria-busy')==='false'&&document.querySelectorAll('#list tbody tr').length===count,count)
 const catRows=async(p,count)=>p.waitForFunction(count=>document.querySelector('.catalog-page')&&document.querySelectorAll('.cat-table tbody tr').length===count,count)
 const assertWidth=async(p,sel)=>assert(await p.locator(sel).evaluate(el=>el.scrollWidth<=el.clientWidth+2),sel+' overflows')
 for(const [lang,mobile,theme] of [['ru',false,'dark'],['en',false,'light'],['ru',true,'light'],['en',true,'dark']]){
  const setup=await context(manager,lang,mobile,theme),p=setup.p
  await p.goto(server.base+'/#/contacts');await checkRows(p,50)
  assert.equal(await p.locator('html').getAttribute('lang'),lang);assert.equal(await p.locator('html').getAttribute('data-theme'),theme)
  await p.locator('#q').fill('синтетика');await checkRows(p,50);assert.match(await p.locator('#customer-filter-status').innerText(),/63/)
  await p.locator('#contact-more').click();await checkRows(p,63);assert.match(await p.locator('.contact-list-foot').innerText(),/63/)
  assert.equal(await p.locator('#list .contact-name').count(),63)
  if(mobile){await p.locator('#contact-sort-picker').selectOption('name:desc');await assertWidth(p,'.contact-list-page')}
  else{await p.locator('[data-contact-sort=name]').click();assert.equal(await p.locator('th[aria-sort]').getAttribute('aria-sort'),'descending')}
  assert.match(await p.locator('#list .contact-name').first().innerText(),/63/)
  await p.locator('#tag-filter summary').click();await p.locator('#contact-tag-search').fill('Важ')
  await p.locator('[data-tag="Важный"]').click();await checkRows(p,1)
  assert.match(await p.locator('#contact-active-tags').innerText(),/Важный/)
  const href=await p.locator('#export-customers').getAttribute('href')
  const csv=await fetch(server.base+href,{headers:{Cookie:'psc_session='+manager}})
  assert.equal(csv.status,200);assert.deepEqual(parseCsv(await csv.text()).map(c=>c.name),['Синтетика 01'])
  await p.locator('#list .contact-name').first().click();await p.locator('#edit').waitFor()
  await p.locator(mobile?'#contact-back':'#crumb a[href="#/contacts"]').click();await checkRows(p,1)
  assert.equal(await p.locator('#q').inputValue(),'синтетика');assert.match(await p.locator('#contact-active-tags').innerText(),/Важный/)
  await p.locator('#contact-reset').click();await checkRows(p,50)
  await p.locator('#q').fill('9001234563');await checkRows(p,1);assert.match(await p.locator('#list .contact-name').innerText(),/63/)
  await p.locator('#q').fill('no-such-contact-fixture');await checkRows(p,0);await p.locator('#contact-empty-reset').click();await checkRows(p,50)
  await shot(p,'contacts-'+lang+'-'+theme+'-'+(mobile?'mobile':'desktop'))
  await p.goto(server.base+'/#/catalog');await p.locator('.catalog-page').waitFor()
  if(mobile)await p.locator('#cat-group-select').selectOption(String(group.id))
  else await p.locator('[data-cat-action=group][data-group="'+group.id+'"]').click()
  await catRows(p,2)
  await p.locator('#cat-type').selectOption('service');await catRows(p,1)
  assert.match(await p.locator('.cat-table').innerText(),/NIGHT-SVC-001/)
  assert.equal(await p.locator('#cat-type').evaluate(el=>document.activeElement===el),true,'catalog filter focus restored')
  assert.match(await p.locator('.cat-list-heading').innerText(),lang==='ru'?/Применены фильтры/:/Filters applied/)
  const downloaded=p.waitForEvent('download');await p.locator('[data-cat-action=export]').click()
  const book=await downloaded,exportRows=readXlsxRows(readFileSync(await book.path())).rows
  assert(exportRows.some(row=>row.values.includes(service.name)));assert(!exportRows.some(row=>row.values.includes(item.name)))
  await p.locator('.cat-table a').click();await p.locator('.catalog-card').waitFor();await p.locator('#page-actions a[href="#/catalog"]').click();await catRows(p,1);assert.equal(await p.locator('#cat-type').inputValue(),'service')
  await p.locator('#cat-status').selectOption('archived');await catRows(p,0)
  assert.equal(await p.locator('.cat-empty [data-cat-action=add]').count(),0)
  assert.match(await p.locator('.cat-empty').innerText(),lang==='ru'?/Ничего не найдено/:/No matching items/)
  await p.locator('.cat-empty [data-cat-action=reset]').click();await p.locator('.cat-table').waitFor()
  assert.equal(await p.locator('#cat-type').inputValue(),'all');assert.equal(await p.locator('#cat-status').inputValue(),'active')
  await p.locator('#cat-q').fill('NIGHT-CAT-001');await p.locator('#cat-filter button[type=submit]').click();await catRows(p,1);assert.match(await p.locator('.cat-table').innerText(),/NIGHT-CAT-001/)
  await assertWidth(p,'.catalog-page')
  await shot(p,'catalog-'+lang+'-'+theme+'-'+(mobile?'mobile':'desktop'))
  await setup.end()
  console.log('PASS',lang,theme,mobile?'mobile':'desktop','directory filters, sorting, context, reset, matching CSV/XLSX')
 }
 // Race: a previous customer's slow portal-link response must never replace a new customer's link.
 const race=await context(manager,'ru',false,'dark'), rp=race.p
 const ids=db.prepare("SELECT id FROM contacts WHERE name IN ('Синтетика 01','Синтетика 02') ORDER BY id").all().map(row=>row.id)
 const firstPath='/api/contacts/'+ids[0]+'/portal-link',secondPath='/api/contacts/'+ids[1]+'/portal-link'
 const expected=await req(secondPath)
 let release,requestStarted
 const waitResponse=new Promise(resolve=>{release=resolve}),started=new Promise(resolve=>{requestStarted=resolve})
 await rp.route('**'+firstPath,async route=>{const response=await route.fetch();requestStarted();await waitResponse;await route.fulfill({response})})
 await rp.goto(server.base+'/#/contacts/'+ids[0]);await rp.locator('#edit').waitFor();await started
 const priorResponse=rp.waitForResponse(response=>new URL(response.url()).pathname===firstPath)
 try{
   await rp.goto(server.base+'/#/contacts/'+ids[1]);await rp.waitForFunction(expected=>document.querySelector('#portal-open')?.href===expected,expected.url)
 }finally{release()}
 await priorResponse;await rp.waitForTimeout(100);assert.equal(await rp.locator('#portal-open').getAttribute('href'),expected.url)
 await race.end()
 console.log('PASS delayed prior customer portal-link response cannot replace current customer link')
 const readOnly=await context(staff,'ru',true,'light'),p=readOnly.p
 await p.goto(server.base+'/#/contacts');await checkRows(p,50)
 for(const id of ['#import-cp-xlsx','#import-c','#import-o','#export-customers'])assert.equal(await p.locator(id).count(),0)
 assert.equal((await fetch(server.base+'/api/export/contacts.csv',{headers:{Cookie:'psc_session='+staff}})).status,403)
 await p.locator('#list .contact-name').first().click();await p.locator('#edit').waitFor();assert.equal(await p.locator('#del-contact').count(),0)
 await p.goto(server.base+'/#/catalog');await p.locator('.catalog-page').waitFor()
 for(const a of ['export','xlsx','add','add-group'])assert.equal(await p.locator('[data-cat-action="'+a+'"]').count(),0)
 await p.locator('#cat-type').selectOption('service');await p.locator('.cat-table').waitFor()
 await readOnly.end()
 assert.equal(snapshot(),before,'Browsing, exports and filters must not mutate business records')
 console.log('PASS staff read-only catalog, no restricted contact actions, database unchanged')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
