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
import {PNG} from 'pngjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-catalog-photo-ui-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser,control
const secrets=[]
const shotDir=process.env.PSC_CATALOG_PHOTO_SCREENSHOTS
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
 async function context(token,lang,mobile,theme='light'){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  return {p,c,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const png=color=>{const out=new PNG({width:20,height:30});for(let i=0;i<out.data.length;i+=4){out.data[i]=color;out.data[i+1]=24;out.data[i+2]=180;out.data[i+3]=255}return PNG.sync.write(out)}
 const red=png(250),blue=png(20)
 const ru=await context(manager,'ru',false),p=ru.p
 await p.goto(server.base+'/#/catalog');await p.locator('.catalog-page').waitFor()
 const act=(a,scope=p)=>scope.locator('[data-cat-action="'+a+'"]').first()
 const f=(scope=p)=>scope.locator('#cat-dialog-form'),save=(scope=p)=>scope.locator('button[type=submit][form=cat-dialog-form]').click()
 const choose=async(bytes,scope=p)=>{await f(scope).locator('.cat-photo-editor input').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:bytes});await f(scope).locator('.cat-photo-editor img[src^="data:"]').waitFor();await f(scope).locator('.cat-photo-status').filter({hasText:/сохранится|saved with/}).waitFor()}
 const image=async(loc)=>{await loc.waitFor();await loc.scrollIntoViewIfNeeded();assert(await loc.evaluate(el=>el.complete&&el.naturalWidth>0)||await loc.evaluate(el=>new Promise(resolve=>{el.addEventListener('load',()=>resolve(true),{once:true});setTimeout(()=>resolve(el.complete&&el.naturalWidth>0),3000)})))}
 const req=async(path)=>{const r=await fetch(server.base+'/api/catalog'+path,{headers:{Cookie:owner}});assert.equal(r.status,200);return r.json()}
 let writes=0;p.on('request',r=>{if(['POST','PUT'].includes(r.method())&&r.url().includes('/api/catalog/items'))writes++})
 await act('add').click();await f().locator('[name=name]').fill('Фото товара');await f().locator('[name=article]').fill('PHOTO-UI-001')
 await f().getByRole('button',{name:'Добавить фото',exact:true}).waitFor()
 await f().locator('.cat-photo-editor input').setInputFiles({name:'bad.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')})
 await f().locator('.cat-photo-error').filter({hasText:'корректное'}).waitFor()
 await save();assert.equal(writes,0,'invalid file must not create a partial item');assert.equal(await f().locator('[name=name]').inputValue(),'Фото товара')
 await f().getByRole('button',{name:'Отменить выбор',exact:true}).click()
 await choose(red);assert.equal(writes,0,'selecting photo alone should not write')
 await shot(p,'photo-form-russian-desktop')
 await save();await p.locator('.catalog-card').waitFor();assert.equal(writes,1)
 const path=p.url().split('#')[1],id=Number(path.split('/').at(-1))
 const stored=(await req('/items/'+id)).item;assert.equal(stored.photo.width,20);assert.equal(stored.photo.height,30)
 await image(p.locator('.cat-item-photo img'));assert.match(await p.locator('.cat-item-photo img').getAttribute('src'),/\/items\/\d+\/photo/)
 await shot(p,'photo-card-russian-desktop')
 await act('add-variant').click();await f().locator('[name=sku]').fill('PHOTO-SKU1')
 await f().locator('.cat-photo-status').filter({hasText:'Используется фото товара'}).waitFor()
 await save();await p.locator('.cat-variant').waitFor();await image(p.locator('.cat-variant img'));assert.match(await p.locator('.cat-variant img').getAttribute('src'),/\/items\/\d+\/photo/)
 await act('edit-variant').click();await choose(blue);await save();await p.locator('.cat-variant img[src*="/variants/"]').waitFor();await image(p.locator('.cat-variant img'))
 const variant=(await req('/items/'+id)).variants[0];assert(variant.photo.sha256);assert.notEqual(variant.photo.sha256,stored.photo.sha256)
 await act('edit-variant').click();await f().getByRole('button',{name:'Убрать фото',exact:true}).click();await save();await p.locator('.cat-variant img[src*="/items/"]').waitFor()
 assert.equal((await req('/items/'+id)).variants[0].photo,undefined)
 await ru.end()
 const mob=await context(manager,'ru',true,'dark'),mp=mob.p
 await mp.goto(server.base+'/#'+path);await mp.locator('.catalog-card').waitFor()
 await act('edit-item-photo',mp).click();await f(mp).locator('[data-photo-select]').waitFor()
 assert(await f(mp).locator('[data-photo-select]').evaluate(el=>el===document.activeElement))
 assert(await f(mp).locator('.cat-photo-editor').evaluate(el=>el.scrollWidth<=el.clientWidth+2))
 await choose(blue,mp);await shot(mp,'photo-form-russian-mobile');await save(mp)
 await mp.locator('.catalog-card').waitFor();assert.notEqual((await req('/items/'+id)).item.photo.sha256,stored.photo.sha256)
 await mp.goto(server.base+'/#/catalog');await mp.locator('.cat-table .cat-photo-thumb').waitFor();await image(mp.locator('.cat-table .cat-photo-thumb').first())
 assert(await mp.locator('.catalog-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2))
 await mob.end()
 const worker=await context(staff,'en',true),wp=worker.p
 await wp.goto(server.base+'/#'+path);await wp.locator('.catalog-card').waitFor()
 assert.equal(await act('edit-item-photo',wp).count(),0);assert.equal(await act('edit-variant',wp).count(),0)
 await image(wp.locator('.cat-item-photo img'))
 await worker.end()
 console.log('Catalog photo browser: Russian desktop create/invalid selection, variant inherit/replace/remove, Russian touch replacement/list, read-only staff photo.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();control?.close();await server.close();rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
