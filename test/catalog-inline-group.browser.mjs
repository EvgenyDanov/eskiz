/** Real server + Chromium: inline reference creation, not optimistic free text. */
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-inline-group-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser,control
const secrets=[]
const output=process.env.PSC_INLINE_GROUP_OUTPUT
if(output)mkdirSync(output,{recursive:true})
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET)
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const session=(role,name)=>{
  const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid)
  const key='inline-group-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));secrets.push(key);return key
 }
 const manager=session('manager','inline-manager'),staff=session('staff','inline-staff')
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();secrets.push(password)
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const read=async path=>{const r=await fetch(server.base+'/api/catalog'+path,{headers:{Cookie:'psc_session='+owner}});assert(r.ok,path+' '+r.status);return r.json()}
 const groups=async()=> (await read('/groups')).groups
 async function context(token,lang,width,theme){
  const c=await browser.newContext({viewport:{width,height:width<500?844:920},isMobile:width<500,hasTouch:width<500,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},guard=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  return {p,c,async end(){await guard.waitForIdle();await guard.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }
 const ru=await context(manager,'ru',1440,'dark'),p=ru.p
 await p.goto(server.base+'/#/catalog');await p.locator('.catalog-page').waitFor()
 const act=(a,page=p)=>page.locator('[data-cat-action="'+a+'"]').first(),form=(page=p)=>page.locator('#cat-dialog-form'),picker=(page=p)=>form(page).locator('.cat-group-picker')
 const f=form(),g=picker(),chooser=g.locator('[name=group_id]'),opener=g.locator('[data-inline-group-open]'),panel=g.locator('[data-inline-group-panel]'),nameInput=panel.locator('[data-inline-group-name]'),create=panel.locator('[data-inline-group-save]'),parent=panel.locator('[data-inline-group-parent]'),cancel=panel.locator('[data-inline-group-cancel]'),status=panel.locator('.cat-inline-group-status'),outer=p.locator('button[form=cat-dialog-form]')
 await act('add').click();await f.waitFor()
 assert.deepEqual(await chooser.locator('option').allTextContents(),['Без группы'])
 await f.locator('[name=name]').fill('Изделие с черновиком');await f.locator('[name=article]').fill('INLINE-CAT-001')
 await f.locator('[name=catalog_article]').fill('Сохранить артикул');await f.locator('[name=unit]').selectOption('m');await f.locator('[name=precision]').selectOption('2')
 await f.locator('[name=sale_minor]').fill('123,45')
 await f.locator('.cat-form-more summary').click();await f.locator('[name=description]').fill('Черновик не должен потеряться')
 await f.locator('[data-entry-type=attribute] [data-cat-action=add-entry]').click()
 await f.locator('[name=attribute-key]').fill('Материал');await f.locator('[name=attribute-value]').fill('Хлопок')
 const draft=async()=>f.evaluate(form=>[...form.elements].filter(el=>el.name&&el.name!=='group_id').map(el=>[el.name,el.value,el.disabled]))
 const before=await draft(),original=await chooser.inputValue(),hash=p.url(),beforeCount=(await groups()).length
 assert.equal(await opener.innerText().then(s=>s.trim()),'Создать группу')
 await opener.click();assert.equal(await panel.isVisible(),true);assert.equal(await outer.isDisabled(),true)
 assert(await nameInput.evaluate(el=>document.activeElement===el))
 await nameInput.fill('Отмена без записи');await p.keyboard.press('Escape');assert.equal(await panel.isVisible(),false);assert(await opener.evaluate(el=>document.activeElement===el));assert.deepEqual(await draft(),before);assert.equal(await chooser.inputValue(),original);assert.equal((await groups()).length,beforeCount)
 await opener.click();await nameInput.fill('не/валидно');await create.click();assert.equal(await nameInput.getAttribute('aria-invalid'),'true');assert.equal((await groups()).length,beforeCount)
 // A delayed real POST: double clicks and Escape cannot modify/lose the pending draft.
 await nameInput.fill('Новая группа < тест');let entered,release,calls=0
 const arrived=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve)
 const routePattern=server.base+'/api/catalog/groups'
 const delay=async route=>{if(route.request().method()!=='POST')return route.fallback();calls++;entered();await gate;await route.fulfill({response:await route.fetch({maxRedirects:0})})}
 await p.route(routePattern,delay)
 try{
  await create.click();await arrived
  assert(await f.evaluate(el=>el.inert&&el.getAttribute('aria-busy')==='true'));assert(await outer.isDisabled())
  await p.keyboard.press('Escape');await p.keyboard.press('Tab');await create.evaluate(el=>el.click())
  assert.equal(await f.count(),1);assert.equal(calls,1);assert.equal(await chooser.inputValue(),original);assert.deepEqual(await draft(),before)
 }finally{release()}
 await panel.waitFor({state:'hidden'});await p.unroute(routePattern,delay)
 const group=(await groups()).find(x=>x.name==='Новая группа < тест')
 assert(group);assert.equal(await chooser.inputValue(),String(group.id));assert.equal(group.parent_id,null);assert(await chooser.evaluate(el=>document.activeElement===el));assert.deepEqual(await draft(),before)
 assert.equal(p.url(),hash);assert.equal(await outer.isEnabled(),true);assert.equal((await groups()).length,beforeCount+1)
 assert.equal(await g.locator('.cat-inline-group-result').innerText(),'Группа создана и выбрана.')
 // Real duplicate, no extra row, no implicit selection.
 await opener.click();await parent.selectOption('0');await nameInput.fill(group.name);await create.click()
 await status.getByText(/уже есть/i).waitFor();assert.equal(await chooser.inputValue(),String(group.id));assert.deepEqual(await draft(),before);assert.equal(await nameInput.inputValue(),group.name)
 assert.equal((await groups()).length,beforeCount+1);await cancel.click()
 // Simulate network loss after a committed real write: show uncertainty, preserve form,
 // reconcile via explicit refresh (never auto-select a merely matching name).
 await opener.click();await parent.selectOption(String(group.id));await nameInput.fill('Дочерняя после обрыва')
 const lost=async route=>{if(route.request().method()!=='POST')return route.fallback();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),201);await route.abort('connectionreset')}
 await p.route(routePattern,lost);await create.click();await status.getByText(/не удалось подтвердить/i).waitFor();await p.unroute(routePattern,lost)
 assert.equal(await chooser.inputValue(),String(group.id));assert.equal(await nameInput.inputValue(),'Дочерняя после обрыва');assert.deepEqual(await draft(),before)
 const child=(await groups()).find(x=>x.name==='Дочерняя после обрыва');assert(child);assert.equal(child.parent_id,group.id)
 await panel.locator('[data-inline-group-refresh]').click();await status.getByText(/список обновлён/i).waitFor();assert.equal(await chooser.inputValue(),String(group.id))
 await cancel.click();await chooser.selectOption(String(child.id));assert.deepEqual(await draft(),before)
 if(output)await p.screenshot({path:join(output,'ru-item.png'),animations:'disabled'})
 const itemSaved=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/catalog/items'));await outer.click();const saved=await itemSaved;assert.equal(saved.status(),201)
 const item=(await saved.json()).item;assert.equal(item.group_id,child.id);const stored=(await read('/items/'+item.id)).item;assert.equal(stored.name,'Изделие с черновиком');assert.equal(stored.catalog_article,'Сохранить артикул');assert.equal(stored.description,'Черновик не должен потеряться');assert.equal(stored.prices.sale_minor,12345);assert.deepEqual(stored.attributes,{'Материал':'Хлопок'});assert.equal(stored.precision,2)
 await p.locator('.catalog-card').waitFor()
 // Same pattern on editing: auto-select exact newly created group and keep changed item fields.
 await act('edit-item').click();await f.locator('[name=name]').fill('Изменённый черновик');await opener.click();await parent.selectOption(String(child.id));await nameInput.fill('Вложенная');await create.click();await panel.waitFor({state:'hidden'})
 const nested=(await groups()).find(x=>x.name==='Вложенная');assert.equal(nested.parent_id,child.id);assert.equal(await chooser.inputValue(),String(nested.id));assert.equal(await f.locator('[name=name]').inputValue(),'Изменённый черновик')
 await outer.click();await f.waitFor({state:'detached'});assert.equal((await read('/items/'+item.id)).item.group_id,nested.id)
 await ru.end()
 // English mobile: same group picker also creates an inline parent of a draft group.
 const mob=await context(manager,'en',360,'light');const m=mob.p,mf=form(m),mg=picker(m),mp=mg.locator('[data-inline-group-panel]'),ms=m.locator('button[form=cat-dialog-form]')
 await m.goto(server.base+'/#/catalog');await m.locator('.catalog-page').waitFor();await act('add-group',m).click();await mf.locator('[name=name]').fill('Draft child')
 await mg.locator('[data-inline-group-open]').click();await mp.locator('[data-inline-group-name]').fill('Mobile inline parent')
 const overflow=await mg.evaluate(el=>el.scrollWidth>el.clientWidth+2);assert.equal(overflow,false)
 assert(await ms.isDisabled());if(output)await m.screenshot({path:join(output,'en-mobile-parent.png'),animations:'disabled'})
 await mp.locator('[data-inline-group-save]').click();await mp.waitFor({state:'hidden'})
 const mobParent=(await groups()).find(x=>x.name==='Mobile inline parent');assert(mobParent);assert.equal(await mg.locator('[name=parent_id]').inputValue(),String(mobParent.id));assert.equal(await mf.locator('[name=name]').inputValue(),'Draft child')
 await ms.click();await mf.waitFor({state:'detached'});assert.equal((await groups()).find(x=>x.name==='Draft child').parent_id,mobParent.id)
 // A confirmed group stays in the catalog even if the outer item is canceled.
 await act('add',m).click();await mg.locator('[data-inline-group-open]').click();await mp.locator('[data-inline-group-name]').fill('Persistent independent group');await mp.locator('[data-inline-group-save]').click();await mp.waitFor({state:'hidden'})
 await m.keyboard.press('Escape');await mf.waitFor({state:'detached'})
 assert(await m.locator('#cat-group-select option').getByText('Persistent independent group',{exact:true}).count()>0)
 await mob.end()
 const worker=await context(staff,'ru',360,'dark');await worker.p.goto(server.base+'/#/catalog');await worker.p.locator('.catalog-page').waitFor()
 assert.equal(await act('add',worker.p).count(),0);assert.equal(await act('add-group',worker.p).count(),0)
 const denied=await fetch(server.base+'/api/catalog/groups',{method:'POST',headers:{Cookie:'psc_session='+staff,'Content-Type':'application/json'},body:JSON.stringify({name:'Unauthorized'})});assert.equal(denied.status,403);assert(!(await groups()).some(x=>x.name==='Unauthorized'))
 await worker.end()
 console.log('PASS inline group: RU desktop / EN 360px, create/edit item and nested parent, double-click, Escape, duplicate, lost response + refresh, exact IDs, draft retention and permission gate.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();control?.close();await server.close();rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
