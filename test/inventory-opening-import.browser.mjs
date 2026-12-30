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
import {readXlsxRows} from '../lib/catalog-xlsx-package.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-opening-ui-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser,control,db
const secrets=[]
const shotDir=process.env.PSC_OPENING_SCREENSHOTS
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
 const manager=token('manager','opening-manager'),staff=token('staff','opening-staff')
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
 const api=async(path,body)=>{const r=await fetch(server.base+'/api/inventory'+path,{method:'POST',headers:{Cookie:owner,'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,201,await r.clone().text());return await r.json()}
 const warehouse=(await api('/warehouses',{code:'001-FIXTURE',name:'Synthetic warehouse'})).warehouse
 const item=(await api('/items',{article:'OPENING-ITEM',name:'Synthetic stock item',kind:'product',unit:'piece',precision:0})).item
 const variants={}
 for(const sku of ['OPENING-ZERO','OPENING-COUNT','OPENING-UNKNOWN','OPENING-KNOWN','OPENING-BAD','OPENING-RACE'])variants[sku]=(await api('/items/'+item.id+'/variants',{sku,parameters:{Fixture:sku}})).variant
 const open=(sku,quantity,request)=>api('/documents',{kind:'opening',reason:'Synthetic count',request_id:request,lines:[{warehouse_id:warehouse.id,variant_id:variants[sku].id,quantity_minor:quantity,revision:0}]})
 await open('OPENING-KNOWN',9,'opening-browser-fixture-1')
 const header='warehouse_code;sku;unit;quantity;state'
 const file=Buffer.from(header+'\n001-FIXTURE;OPENING-ZERO;piece;0;counted\n001-FIXTURE;OPENING-COUNT;piece;5;counted\n001-FIXTURE;OPENING-UNKNOWN;piece;;unknown\n001-FIXTURE;OPENING-KNOWN;piece;42;counted\n001-FIXTURE;OPENING-BAD;piece;-3;counted\n')
 const pos=sku=>db.prepare('SELECT quantity_minor FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(warehouse.id,variants[sku].id)
 const ru=await context(manager,'ru',false),p=ru.p
 await p.goto(server.base+'/#/inventory');await p.locator('.inv-tools>summary').click();await p.locator('[data-action=opening-import]').click()
 const form=p.locator('#inv-opening-form')
 const dl=p.waitForEvent('download');await form.locator('a[href$="template.xlsx"]').click();const template=await dl
 assert.equal(template.suggestedFilename(),'eskiz-opening-counts.xlsx');assert.deepEqual(readXlsxRows(readFileSync(await template.path())).rows[0].values,header.split(';'))
 await form.locator('input[name=file]').setInputFiles({name:'fixture.csv',mimeType:'text/csv',buffer:file})
 await p.locator('button[form=inv-opening-form]').click()
 await p.locator('.inv-opening-counts').waitFor()
 assert.equal(await form.locator('input[data-row]:checked').count(),0)
 assert.equal(await form.locator('[data-state=ready]').count(),2)
 assert.equal(await form.locator('[data-state=unknown]').count(),1)
 assert.equal(await form.locator('[data-state=blocked]').count(),2)
 assert.equal(pos('OPENING-ZERO'),undefined)
 const post=p.locator('#inv-opening-post');assert(await post.isDisabled())
 await form.locator('#inv-opening-all').click();await form.locator('#inv-opening-approve').check()
 assert(await post.isDisabled(),'physical count reference required')
 await form.locator('#inv-opening-reason').fill('Проверенная учебная ведомость')
 await form.locator('#inv-opening-filter').selectOption('blocked')
 assert.equal(await form.locator('[data-state=ready]:visible').count(),0)
 await form.locator('#inv-opening-filter').selectOption('all')
 assert.equal(await form.locator('input[data-row]:checked').count(),2)
 await shot(p,'opening-review-desktop');await post.click()
 await p.locator('#inv-opening-journal').waitFor()
 assert.equal(pos('OPENING-ZERO').quantity_minor,0);assert.equal(pos('OPENING-COUNT').quantity_minor,5);assert.equal(pos('OPENING-KNOWN').quantity_minor,9);assert.equal(pos('OPENING-UNKNOWN'),undefined)
 const receipt=db.prepare('SELECT * FROM inventory_opening_imports').get();assert(receipt);const doc=JSON.parse(receipt.result).documents[0]
 await p.locator('#inv-opening-journal').click()
 await p.locator('[data-document-id="'+doc.id+'"]').waitFor()
 assert.equal(await p.locator('[data-document-id="'+doc.id+'"] [data-action=reverse]').count(),0)
 // A second operator opening the target after preview invalidates the displayed review.
 await p.locator('.inv-tools>summary').click();await p.locator('[data-action=opening-import]').click()
 const race=Buffer.from(header+'\n001-FIXTURE;OPENING-RACE;piece;10;counted\n')
 await p.locator('#inv-opening-form input[name=file]').setInputFiles({name:'race.csv',mimeType:'text/csv',buffer:race})
 await p.locator('button[form=inv-opening-form]').click();await p.locator('.inv-opening-counts').waitFor()
 await p.locator('#inv-opening-all').click();await p.locator('#inv-opening-reason').fill('Synthetic race count');await p.locator('#inv-opening-approve').check()
 await open('OPENING-RACE',2,'opening-browser-race-2')
 await p.locator('#inv-opening-post').click();await p.locator('.inv-error').filter({hasText:'Складские данные изменились'}).waitFor()
 assert.equal(pos('OPENING-RACE').quantity_minor,2)
 await p.locator('.modal-bg [data-close]').first().click();await ru.end()
 const mob=await context(manager,'en',true)
 await mob.p.goto(server.base+'/#/inventory');await mob.p.locator('.inv-tools>summary').click();await mob.p.locator('[data-action=opening-import]').click()
 await mob.p.locator('#inv-opening-form input[name=file]').setInputFiles({name:'fixture.csv',mimeType:'text/csv',buffer:file});await mob.p.locator('button[form=inv-opening-form]').click();await mob.p.locator('.inv-opening-counts').waitFor()
 assert.equal(await mob.p.locator('[data-state=ready]').count(),0)
 assert.equal(await mob.p.locator('[data-state=unknown]').count(),1)
 assert(await mob.p.locator('.modal').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Mobile opening review horizontal overflow')
 assert(await mob.p.locator('.modal-f').isVisible())
 await shot(mob.p,'opening-review-mobile');await mob.end()
 const worker=await context(staff,'ru',true)
 await worker.p.goto(server.base+'/#/inventory');await worker.p.locator('.inventory .inv-tabs').waitFor();assert.equal(await worker.p.locator('[data-action=opening-import]').count(),0)
 await worker.end()
 console.log('Opening import Chromium: template download, known zero vs unknown, explicit selection and count reason, immutable journal receipt, stale review, English mobile and staff permission; no external traffic.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(tmp,{recursive:true,force:true})}
