/** Synthetic browser smoke, no external traffic.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/usr/bin/chromium node test/storage-ui.browser.mjs
 */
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
const tools=process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')
const {chromium}=await import(pathToFileURL(tools).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-storage-batch-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
const shotDir=process.env.PSC_STORAGE_BATCH_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
const screenshot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(built.status,0,'Isolated demo preparation failed')
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
 secrets.push(env.PSC_SECRET,password)
 env.PSC_TICK_MS='3600000'
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Staff','storage-batch-browser@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='fixture-storage-batch-browser-staff-session';secrets.push(staffToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(staffToken,member.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const write=async(path,payload)=>{const r=await fetch(server.base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},body:JSON.stringify(payload)});assert.equal(r.status,201);return r.json()}
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,lang='ru'){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }

 const warehouse=(await write('inventory/warehouses',{code:'WH-BATCH-UI',name:'Склад проверки'})).warehouse
 const make=async(kind,code,parent=null,name=code)=>(await write('storage/locations',{kind,code,name,parent_uid:parent,warehouse_id:warehouse.id})).location
 const zone=await make('zone','A'),rack=await make('rack','R-01',zone.uid),existing=await make('bin','B-02',rack.uid)
 const manager=await context(owner,false),page=manager.p
 await page.goto(server.base+'/#/storage/'+rack.uid)
 await page.locator('.sl-main [data-storage-action=batch-child]').click()
 const form=page.locator('#sl-batch-form')
 await form.locator('[name=to]').fill('3')
 await page.locator('button[form=sl-batch-form]').click()
 await form.locator('.sl-batch-counts').waitFor()
 const commit=page.locator('#sl-batch-create')
 assert(await commit.isDisabled())
 assert.equal(await form.locator('.sl-batch-row.conflict').count(),1)
 assert.equal(db.prepare("SELECT count(*) n FROM storage_locations WHERE parent_uid=?").get(rack.uid).n,1)
 await form.locator('[name=prefix]').fill('C-')
 await form.locator('[name=name_prefix]').fill('Ячейка <img src=x>')
 await page.locator('button[form=sl-batch-form]').click()
 await form.locator('.sl-batch-row').filter({hasText:'C-01'}).waitFor()
 assert.equal(await form.locator('.sl-batch-row img').count(),0,'malicious name rendered inert')
 assert(await commit.isDisabled(),'explicit confirmation required')
 await form.locator('#sl-batch-approve').check()
 await screenshot(page,'storage-batch-review')
 await commit.click()
 await page.locator('#sl-batch-print-new').waitFor()
 assert.equal(db.prepare("SELECT count(*) n FROM storage_locations WHERE parent_uid=?").get(rack.uid).n,4)
 const created=db.prepare("SELECT uid,code FROM storage_locations WHERE parent_uid=? AND code LIKE 'C-%' ORDER BY code").all(rack.uid)
 assert.deepEqual(created.map(l=>l.code),['C-01','C-02','C-03'])
 await page.locator('#sl-batch-print-new').click()
 assert.equal(await page.locator('#sl-label-choices input:checked').count(),3)
 await page.locator('#sl-label-preview').click()
 await page.locator('#sl-label-print:not([disabled])').waitFor()
 assert.equal(await page.locator('.sl-print-label').count(),3)
 const labels=await page.locator('.sl-print-label img').evaluateAll(imgs=>imgs.map(im=>({src:im.src,loaded:im.complete&&im.naturalWidth>0})))
 assert(labels.every(l=>l.src.startsWith('data:image/svg+xml;base64,')&&l.loaded))
 assert.equal(await page.locator('.sl-print-label img[src="x"]').count(),0)
 await screenshot(page,'storage-batch-labels')
 // The printable surface excludes the rest of the app and actually renders a local PDF in Chromium.
 await page.emulateMedia({media:'print'})
 await page.evaluate(()=>document.body.classList.add('sl-print-labels'))
 assert.equal(await page.locator('.storage').isVisible(),false)
 assert.equal(await page.locator('.sl-print-label:visible').count(),3)
 const pdf=await page.pdf({printBackground:true})
 assert(pdf.length>5000)
 if(shotDir){const {writeFileSync}=await import('node:fs');writeFileSync(join(shotDir,'storage-batch-print.pdf'),pdf)}
 await page.evaluate(()=>document.body.classList.remove('sl-print-labels'))
 await page.emulateMedia({media:'screen'})
 await page.evaluate(()=>window.print=()=>{window.__printedWithSheet=document.body.classList.contains('sl-print-labels')})
 await page.locator('#sl-label-print').click()
 assert(await page.evaluate(()=>window.__printedWithSheet&&!document.body.classList.contains('sl-print-labels')))
 await page.locator('.modal-f [data-close]').click()
 await page.locator('.sl-main [data-storage-action=labels-child]').click()
 await page.locator('#sl-label-search').fill('C-02')
 assert.equal(await page.locator('#sl-label-choices input').count(),1)
 await page.locator('#sl-label-all').click();await page.locator('#sl-label-preview').click();await page.locator('#sl-label-print:not([disabled])').waitFor()
 assert.equal(await page.locator('.sl-print-label').count(),1)
 assert.match(await page.locator('.sl-print-label').innerText(),/C-02/)
 await page.locator('.modal-f [data-close]').click();await manager.end()
 const mobile=await context(owner,true,'en')
 await mobile.p.goto(server.base+'/#/storage/'+zone.uid)
 await mobile.p.locator('.sl-main [data-storage-action=batch-child]').click()
 await mobile.p.locator('#sl-batch-form [name=prefix]').fill('M-')
 await mobile.p.locator('#sl-batch-form [name=to]').fill('2')
 await mobile.p.locator('button[form=sl-batch-form]').click();await mobile.p.locator('.sl-batch-row').filter({hasText:'M-01'}).waitFor()
 assert(await mobile.p.locator('.modal').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'mobile series modal overflows')
 // The exact reviewed code was created by another operator after preview.
 await make('bin','M-02',zone.uid)
 await mobile.p.locator('#sl-batch-approve').check();await mobile.p.locator('#sl-batch-create').click()
 await mobile.p.locator('#sl-batch-form [role=alert]').filter({hasText:'Address data changed'}).waitFor()
 assert.equal(db.prepare("SELECT count(*) n FROM storage_locations WHERE parent_uid=? AND code='M-01'").get(zone.uid).n,0)
 await screenshot(mobile.p,'storage-batch-mobile')
 await mobile.p.locator('.modal-f [data-close]').click();await mobile.end()
 const staff=await context(staffToken,true)
 await staff.p.goto(server.base+'/#/storage/'+rack.uid)
 await staff.p.locator('.sl-main [data-storage-action=labels-child]').waitFor()
 assert.equal(await staff.p.locator('[data-storage-action^=batch-]').count(),0)
 await staff.p.locator('.sl-main [data-storage-action=labels-child]').click()
 await staff.p.locator('#sl-label-search').fill('C-01');await staff.p.locator('#sl-label-all').click();await staff.p.locator('#sl-label-preview').click();await staff.p.locator('#sl-label-print:not([disabled])').waitFor()
 assert.equal(await staff.p.locator('.sl-print-label').count(),1)
 await staff.p.locator('.modal-f [data-close]').click();await staff.p.goto(server.base+'/#/storage/'+created[0].uid)
 await staff.p.locator('.sl-qr img').waitFor();await staff.p.waitForFunction(()=>document.querySelector('.sl-qr img')?.complete&&document.querySelector('.sl-qr img')?.naturalWidth>0)
 await staff.end()
 assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_documents').get().n,0)
 assert.equal(db.prepare('SELECT COUNT(*) n FROM storage_commands').get().n,0)
 console.log('Storage batch Chromium: collision, reviewed creation, actual local QR sheet/PDF and print CSS, selected existing label, concurrent collision, EN mobile and staff read-only. No external traffic or stock mutation.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();control?.close();rmSync(temp,{recursive:true,force:true})}
