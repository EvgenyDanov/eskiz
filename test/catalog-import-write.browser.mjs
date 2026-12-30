/** Synthetic real-browser catalog smoke. No external traffic or actual catalog records. */
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
import {xlsxFixture} from './helpers/catalog-xlsx-fixture.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-catalog-write-ui-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser,control,db
const secrets=[]
const shotDir=process.env.PSC_CATALOG_SCREENSHOTS
if(shotDir)mkdirSync(shotDir,{recursive:true})
const shot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET)
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const token=(role,name)=>{
  const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid)
  const key='catalog-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));secrets.push(key);return key
 }
 const manager=token('manager','catalog-import-manager'),staff=token('staff','catalog-import-staff')
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1];secrets.push(password)
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');secrets.push(owner)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,lang,mobile){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  return {p,c,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }

 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 const header=['UUID','Тип','Код','Наименование','Группы','Единица измерения','UUID товара модификации','Код товара модификации','Характеристика:Цвет','Архивный','Изображение','Прочее']
 const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0')
 const file=xlsxFixture([header,
  [id(1),'Товар','BROWSER-001','Товар для проверки','Импорт/Проверка','шт','','','','нет','https://invalid.example/private-reference.png','Synthetic private source'],
  [id(2),'Модификация','BROWSER-V01','','','',id(99),'BROWSER-001','Blue','нет'],
  [id(3),'Модификация','BROWSER-V02','','','',id(99),'BROWSER-001','Red','нет'],
  [id(4),'Услуга','BROWSER-SVC','Сервис для проверки','','','','','','нет'],
  [id(5),'Модификация','BROWSER-001','','','',id(1),'BROWSER-001','Archived','да'],
  [id(6),'Товар','BROWSER-BAD','Unknown unit','','unknown','','','','нет']
 ])
 const ru=await context(manager,'ru',false),p=ru.p
 await p.goto(server.base+'/#/catalog')
 await p.locator('[data-cat-action=xlsx]').click()
 const form=p.locator('#cat-xlsx-form')
 await form.locator('input[name=file]').setInputFiles({name:'fixture.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:file})
 await p.locator('button[form=cat-xlsx-form]').click()
 await p.locator('.cat-preview-counts').waitFor()
 const commit=p.locator('#cat-write-confirm')
 assert(await commit.isDisabled())
 assert.equal(db.prepare('SELECT count(*) n FROM catalog_import_source').get().n,0)
 assert.equal(await form.locator('[data-map]').count(),1)
 assert.equal(await form.locator('input[data-row]:checked').count(),4)
 assert.equal(await form.locator('[data-state=blocked]').count(),2)
 await form.locator('#cat-write-filter').selectOption('blocked')
 assert.equal(await form.locator('[data-state=ready]:visible').count(),0)
 await form.locator('#cat-write-filter').selectOption('all')
 await form.locator('input[data-row="2"]').uncheck()
 assert.match(await form.locator('#cat-write-missing').textContent(),/2 модификаций/)
 await form.locator('#cat-write-all').click()
 await form.locator('#cat-write-warnings').check()
 await form.locator('#cat-write-approve').check()
 assert(await commit.isDisabled(),'mapping must be acknowledged independently')
 await form.locator('#cat-write-map-all').click()
 assert.equal(await form.locator('[data-map]:checked').count(),1)
 await shot(p,'catalog-import-review')
 await commit.click()
 await form.waitFor({state:'detached'})
 assert.equal(db.prepare('SELECT count(*) n FROM catalog_import_source').get().n,4)
 const product=db.prepare("SELECT id FROM inventory_items WHERE article='BROWSER-001'").get();assert(product)
 await p.goto(server.base+'/#/catalog/items/'+product.id)
 await p.locator('.catalog-card').waitFor()
 await p.locator('.cat-source[data-kind=item] summary').click()
 await p.locator('.cat-source-body').getByText('Synthetic private source',{exact:true}).waitFor()
 assert.equal(await p.locator('.cat-source-body img,.cat-source-body a').count(),0)
 assert.equal(await p.locator('.cat-source[data-kind=variant]').count(),2)
 await p.locator('.cat-source[data-kind=variant] summary').first().click()
 await p.locator('.cat-source[data-kind=variant] .cat-source-body').getByText('UUID товара модификации',{exact:true}).first().waitFor()
 await ru.end()
 const mob=await context(manager,'en',true)
 await mob.p.goto(server.base+'/#/catalog')
 await mob.p.locator('[data-cat-action=xlsx]').click()
 await mob.p.locator('#cat-xlsx-form input[name=file]').setInputFiles({name:'fixture.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:file})
 await mob.p.locator('button[form=cat-xlsx-form]').click()
 await mob.p.locator('.cat-preview-counts').waitFor()
 assert.equal(await mob.p.locator('input[data-row]:checked').count(),0)
 assert.match(await mob.p.locator('.cat-preview-results').innerText(),/Already imported/)
 assert(await mob.p.locator('.modal').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Mobile review overflow')
 await shot(mob.p,'catalog-import-mobile')
 await mob.end()
 const worker=await context(staff,'ru',true)
 await worker.p.goto(server.base+'/#/catalog/items/'+product.id)
 await worker.p.locator('.catalog-card').waitFor()
 assert.equal(await worker.p.locator('.cat-source').count(),0)
 assert.ok(!(await worker.p.locator('.catalog-card').innerText()).includes('Synthetic private source'))
 await worker.p.goto(server.base+'/#/catalog');await worker.p.locator('.catalog-page').waitFor();assert.equal(await worker.p.locator('[data-cat-action=xlsx]').count(),0)
 await worker.end()
 console.log('Catalog XLSX browser: selection, blocked filter, grouped mapping confirmation, real preview+commit, private source details, repeat file in English mobile and staff permissions; no external traffic.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(tmp,{recursive:true,force:true})}
