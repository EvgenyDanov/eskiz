/** Synthetic real-browser exact procurement through ordinary order/demand/warehouse entry points. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-supplier-browser-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser,db,control;const guards=[],secrets=[]
const shots=process.env.PSC_PROCUREMENT_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
const shot=async(p,name)=>{if(shots)await p.screenshot({path:join(shots,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000});assert.equal(built.status,0,built.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();env.PSC_TICK_MS='3600000';secrets.push(password,env.PSC_SECRET)
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('J-PROC-BROWSER','Заказ закупки тест','active','new')").run().lastInsertRowid)
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const token=(role)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Synthetic '+role,role+'-proc-browser@example.test',member.password_hash,role,'active').lastInsertRowid);const key='proc-browser-'+role;secrets.push(key);control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return key}
 const manager=token('manager'),staff=token('staff')
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const write=async(path,payload)=>{const r=await fetch(server.base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(payload)});assert.equal(r.status,201);return r.json()}
 const item=(await write('inventory/items',{article:'UI-PROC-01',name:'Тестовая ткань',kind:'raw_material',supply_mode:'purchased',unit:'kg',precision:3})).item
 const variant=(await write('inventory/items/'+item.id+'/variants',{sku:'PROC-UI-BLUE',parameters:{Цвет:'Синий'}})).variant
 const warehouse=(await write('inventory/warehouses',{code:'PROC-UI-WH',name:'Склад проверки'})).warehouse
 await write('inventory/documents',{kind:'opening',request_id:'fixture-proc-ui-opening',reason:'Fixture baseline',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:1000,revision:0}]})
 const bin=(await write('storage/locations',{kind:'bin',name:'Ячейка проверки',code:'PROC-BIN',parent_uid:null,warehouse_id:warehouse.id})).location
 const demand=(await write('production-demands/job/'+job,{request_id:'fixture-proc-ui-demand',variant_id:variant.id,quantity_minor:3000,source:'purchased',purpose:'Synthetic purchase demand'})).demand
 await write('production-demands/stock',{request_id:'fixture-proc-ui-stock',variant_id:variant.id,quantity_minor:500,source:'purchased',purpose:'Synthetic stock replenishment'})
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,lang='ru'){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',colorScheme:mobile?'dark':'light'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]};const guard=await isolateBrowser(c,server.base,evidence);guards.push(guard)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,c,async end(){await guard.waitForIdle();await guard.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const add=(name,company)=>Number(db.prepare("INSERT INTO contacts(name,company,created_at,updated_at) VALUES(?,?,?,?)").run(name,company,'2026-01-01','2026-01-01').lastInsertRowid)
 const a=add('Поставщик Тест','Фирма А'),b=add('Поставщик Тест','Фирма Б')
 const before=db.prepare('SELECT count(*) n FROM contacts').get().n
 const url=server.base+'/#/procurement/demand/'+demand.uid
 const button=(p,action)=>p.locator('[data-procurement-action='+action+']').first()
 const f=p=>p.locator('#pc-form')
 const save=p=>p.locator('button[form=pc-form]')
 const choose=async(p,id)=>{
  await f(p).locator('input[name=supplier_query]').fill('поставщик тест')
  await p.locator('#pc-supplier-find').click()
  await f(p).locator('[data-supplier-id="'+id+'"]').waitFor()
  assert.equal(await f(p).locator('.pc-supplier-row').count(),2)
  await f(p).locator('[data-supplier-id="'+id+'"]').click()
  assert(await save(p).isDisabled(),'explicit confirmation required')
  await f(p).locator('input[name=supplier_confirmed]').check()
  await f(p).locator('select[name=warehouse] option[value="'+warehouse.id+'"]').waitFor({state:'attached'})
  await f(p).locator('select[name=warehouse]').selectOption(String(warehouse.id))
  await f(p).locator('input[name=quantity]').fill('0.5')
 }
 const pc=await context(manager,false),p=pc.p
 await p.goto(url);await button(p,'create').click()
 assert.equal(await f(p).locator('select[name=supplier_mode]').inputValue(),'contact')
 await choose(p,b)
 assert((await f(p).locator('#pc-supplier-selected').innerText()).includes('Фирма Б'))
 await save(p).click();await p.locator('.pc-supplier-snapshot a[href="#/contacts/'+b+'"]').waitFor()
 assert.equal(db.prepare('SELECT contact_id FROM procurement_counterparties').get().contact_id,b)
 assert.equal(db.prepare('SELECT count(*) n FROM contacts').get().n,before)
 assert.equal(db.prepare("SELECT count(*) n FROM inventory_documents WHERE kind='receipt'").get().n,0)
 db.prepare('UPDATE contacts SET company=? WHERE id=?').run('Новая фирма',b)
 await p.locator('#pc-refresh').click();await p.locator('.pc-supplier-snapshot .warning').waitFor()
 assert((await p.locator('.pc-supplier-snapshot').innerText()).includes('Фирма Б'))
 assert.equal(await p.locator('[data-procurement-action=confirm]').count(),0)
 await button(p,'cancel').click();await f(p).locator('input[name=reference]').fill('Новая карточка');await f(p).locator('input[name=confirmed]').check();await save(p).click();await p.locator('.pc-badge[data-status=cancelled]').waitFor()
 await pc.end()
 const phone=await context(manager,true,'en'),m=phone.p
 await m.goto(url);await button(m,'create').click();await choose(m,a)
 assert((await f(m).locator('#pc-supplier-selected').innerText()).includes('Selected counterparty'))
 assert(await m.locator('.modal').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Supplier selection overflows on mobile')
 await save(m).click();await m.locator('.pc-supplier-snapshot a[href="#/contacts/'+a+'"]').waitFor()
 await button(m,'create').click();await f(m).locator('[name=supplier_mode]').selectOption('manual');await f(m).locator('[name=supplier]').fill('Manual fixture');await f(m).locator('select[name=warehouse] option[value="'+warehouse.id+'"]').waitFor({state:'attached'});await f(m).locator('[name=warehouse]').selectOption(String(warehouse.id));await f(m).locator('[name=quantity]').fill('0.5');await save(m).click()
 await m.locator('.pc-card h3').getByText('Manual fixture',{exact:true}).waitFor()
 assert.equal(db.prepare('SELECT count(*) n FROM procurement_counterparties').get().n,2)
 assert.equal(db.prepare('SELECT count(*) n FROM contacts').get().n,before)
 await phone.end()
 const sf=await context(staff,true,'ru'),s=sf.p;await s.goto(url);await s.locator('.pc-page [role=alert]').waitFor();assert.match(await s.locator('.pc-page [role=alert]').innerText(),/Закупки доступны|Purchasing records are available/)
 assert.equal(await s.locator('[data-procurement-action=create]').count(),0);await sf.end()
 console.log('Procurement supplier browser: RU exact duplicate-name selection + confirmation + snapshot + stale card; EN mobile structured and manual; manager-only; no external traffic.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{for(const guard of guards)await guard.close();await browser?.close();db?.close();control?.close();await server.close();rmSync(tmp,{recursive:true,force:true})}
