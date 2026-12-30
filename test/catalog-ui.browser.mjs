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
import {xlsxFixture,sampleRows} from './helpers/catalog-xlsx-fixture.mjs'
import {readXlsxRows} from '../lib/catalog-xlsx-package.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-catalog-ui-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser,control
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
 const manager=token('manager','catalog-manager'),staff=token('staff','catalog-staff')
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
 const ru=await context(manager,'ru',false),p=ru.p
 await p.goto(server.base+'/#/inventory');await p.locator('.inventory a[href="#/catalog"]').click();await p.locator('.catalog-page').waitFor()
 const act=(a,scope=p)=>scope.locator('[data-cat-action="'+a+'"]').first()
 const f=()=>p.locator('#cat-dialog-form'),save=()=>p.locator('button[type=submit][form=cat-dialog-form]').click()
 await act('add-group').click();await f().locator('[name=name]').fill('Материалы тест');await save();await p.getByRole('button',{name:'Материалы тест',exact:true}).waitFor();await p.getByRole('button',{name:'Материалы тест',exact:true}).click()
 await p.locator('.cat-panel-head h3').filter({hasText:'Материалы тест'}).waitFor()
 await act('add-group').click();await f().locator('[name=name]').fill('Подгруппа тест');await save();await p.getByRole('button',{name:'Подгруппа тест',exact:true}).waitFor()
 await p.getByRole('button',{name:'Подгруппа тест',exact:true}).click();await p.locator('.cat-panel-head h3').filter({hasText:'Материалы тест/Подгруппа тест'}).waitFor()
 await act('add').click();await f().locator('[name=name]').fill('Тестовое изделие < безопасно');await f().locator('[name=article]').fill('CAT-UI-001')
 await f().locator('.cat-form-more summary').click();await f().locator('[name=catalog_article]').fill('A-001');await f().locator('[name=supplier]').fill('Private synthetic supplier')
 await f().locator('[name=sale_minor]').fill('123,45');await act('add-entry',f().locator('[data-entry-type=attribute]')).click();await f().locator('[name=attribute-key]').fill('Состав');await f().locator('[name=attribute-value]').fill('Тест')
 await save();await p.locator('.catalog-card').waitFor();const href=p.url().split('#')[1]
 assert.match(await p.locator('.cat-header h2').innerText(),/Тестовое изделие < безопасно/)
 await p.locator('.cat-card-details summary').click();assert.match(await p.locator('.cat-card-details').innerText(),/123[,.]45/);assert.match(await p.locator('.cat-card-details').innerText(),/Private synthetic supplier/)
 await act('add-variant').click();await f().locator('[name=sku]').fill('CAT-UI-SKU-001');await act('add-entry',f().locator('[data-entry-type=parameter]')).click();await f().locator('[name=parameter-key]').fill('Размер');await f().locator('[name=parameter-value]').fill('Тестовый')
 await f().locator('.cat-form-more summary').click();await act('add-entry',f().locator('[data-entry-type=barcode]')).click();await f().locator('[name=barcode-value]').fill('0000000012348');await save();await p.locator('.cat-variant').waitFor();assert.match(await p.locator('.cat-variant').innerText(),/CAT-UI-SKU-001/)
 await act('edit-variant').click();assert.equal(await f().locator('[name=sku]').getAttribute('readonly'),'');await f().locator('.cat-form-more summary').click();await f().locator('[name=description]').fill('Updated synthetic');await save();await p.locator('.cat-variant').waitFor()
 await p.locator('.cat-variant summary').click();await p.getByText('Updated synthetic',{exact:true}).waitFor()
 await p.goto(server.base+'/#/catalog');await p.locator('#cat-q').fill('0000000012348');await p.locator('#cat-filter button[type=submit]').click();await p.locator('.cat-table .cat-name a').first().waitFor();assert.equal(await p.locator('.cat-table tbody tr').count(),1)
 await p.locator('.cat-table .cat-name a').first().click();await p.locator('.catalog-card').waitFor();await act('edit-item').click();assert.equal(await f().locator('[name=article]').getAttribute('readonly'),'');await f().locator('[name=name]').fill('Переименованный тест');await save();await p.locator('.cat-header h2').filter({hasText:'Переименованный тест'}).waitFor()
 await shot(p,'catalog-card-desktop')
 // Add plain synthetic records to demonstrate a realistic list in optional screenshots.
 if(shotDir){
  const api=async(path,body)=>{const r=await fetch(server.base+'/api/catalog'+path,{method:body?'POST':'GET',headers:{Cookie:owner,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});if(!r.ok)throw Error(await r.text());return r.json()}
  const groups=(await api('/groups')).groups,group_id=groups.find(g=>g.name==='Подгруппа тест').id
  for(const [article,name,kind,unit,precision] of [['SYN-002','Тестовый материал, рулон','raw_material','roll',0],['SYN-003','Тестовый аксессуар','product','piece',0],['SYN-004','Тестовая упаковка','consumable','pack',0]]){
   const item=(await api('/items',{article,name,kind,unit,precision,supply_mode:'purchased',product_type:'stock',group_id})).item
   await api('/items/'+item.id+'/variants',{sku:article+'-S',parameters:{Тест:'А'}})
  }
  await p.goto(server.base+'/#/catalog');await p.locator('.cat-table .cat-name a').first().waitFor();await shot(p,'catalog-list-desktop')
 }
 // Confirm that both real Excel actions are wired through the manager's actual screen.
 await p.goto(server.base+'/#/catalog');await p.locator('.cat-table .cat-name a').first().waitFor()
 const bookDownloaded=p.waitForEvent('download')
 await act('export').click()
 const book=await bookDownloaded;assert.equal(book.suggestedFilename(),'eskiz-catalog.xlsx')
 const sheet=readXlsxRows(readFileSync(await book.path()))
 assert(sheet.rows[0].values.includes('ID ЭСКИЗ'));assert(sheet.rows.some(r=>r.values.includes('Переименованный тест')))
 await act('xlsx').click()
 await p.locator('#cat-xlsx-form input[name=file]').setInputFiles({name:'synthetic-moysklad.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:xlsxFixture(sampleRows)})
 await p.locator('button[form=cat-xlsx-form]').click()
 await p.locator('.cat-preview-counts').waitFor()
 assert.match(await p.locator('.cat-preview-results').innerText(),/UUID/i)
 assert.match(await p.locator('.cat-preview-results').innerText(),/не.*(записыва|доступ)/i)
 await p.locator('.modal-bg [data-close]').first().click()
 await p.locator('.cat-table').waitFor()
 await ru.end()
 const mob=await context(manager,'en',true)
 await mob.p.goto(server.base+'/#/catalog');await mob.p.locator('.catalog-page').waitFor()
 assert(await mob.p.locator('.catalog-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Catalog overflows mobile')
 assert.equal(await mob.p.locator('#cat-group-select').isVisible(),true)
 await shot(mob.p,'catalog-list-mobile');await act('add',mob.p).click();await mob.p.locator('#cat-dialog-form [name=name]').fill('Synthetic service');await mob.p.locator('#cat-dialog-form [name=article]').fill('CAT-UI-SVC');await mob.p.locator('#cat-dialog-form [name=product_type]').selectOption('service')
 assert.equal(await mob.p.locator('.cat-stock-fields').isVisible(),false)
 await mob.p.locator('button[form=cat-dialog-form][type=submit]').click();await mob.p.locator('.catalog-card').waitFor();assert.equal(await act('add-variant',mob.p).count(),0)
 assert.match(await mob.p.locator('.catalog-card').innerText(),/Services do not use physical stock/);await mob.p.goto(server.base+'/#'+href);await mob.p.locator('.catalog-card').waitFor();assert(await mob.p.locator('.catalog-card').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Catalog card overflows mobile');await shot(mob.p,'catalog-card-mobile')
 await mob.end()
 const worker=await context(staff,'en',true)
 await worker.p.goto(server.base+'/#'+href);await worker.p.locator('.catalog-card').waitFor()
 await worker.p.locator('.cat-card-details summary').click();assert.equal(await worker.p.locator('.cat-price').count(),0);assert.doesNotMatch(await worker.p.locator('.catalog-card').innerText(),/Private synthetic supplier|Reference prices/)
 assert.equal(await act('edit-item',worker.p).count(),0);assert.equal(await act('edit-variant',worker.p).count(),0)
 await worker.p.goto(server.base+'/#/catalog');await worker.p.locator('.catalog-page').waitFor();assert.equal(await act('xlsx',worker.p).count(),0);assert.equal(await act('export',worker.p).count(),0);assert.equal(await act('add',worker.p).count(),0)
 await worker.end()
 console.log('Catalog browser: RU create product/group/subgroup/variant, edit and barcode search; EN mobile service and staff privacy, no JS/network errors.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();control?.close();await server.close();rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
