/** Synthetic browser smoke, no external traffic.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/usr/bin/chromium node test/production-demand.browser.mjs
 */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {xlsxFixture} from './helpers/catalog-xlsx-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const tools=process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')
const {chromium}=await import(pathToFileURL(tools).href)
const temp=mkdtempSync(join(tmpdir(),'eskiz-counterparty-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer()
let browser,db,control;const secrets=[]
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(built.status,0,'Isolated demo preparation failed')
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)?.[1]?.trim()
 secrets.push(env.PSC_SECRET,password)
 env.PSC_TICK_MS='3600000'
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Staff','counterparty-browser@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='fixture-counterparty-browser-staff-session';secrets.push(staffToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(staffToken,member.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,lang='ru'){
  const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)));await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}
 }

 const manager=await context(owner,false),page=manager.p
 const fixture=xlsxFixture([['UUID','Наименование','Тип контрагента','ИНН','КПП','Юридический адрес'],['00000000-0000-4000-8000-000000000001','Counterparty Browser A','Юридическое лицо. Россия','0123456789','001001001','Private Browser Address']])
 await page.goto(server.base+'/#/contacts')
 await page.locator('#import-cp-xlsx').click()
 await page.locator('#cp-file').setInputFiles({name:'fixture.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:fixture})
 await page.locator('#cp-preview').click()
 await page.locator('#cp-confirm').waitFor()
 assert.equal(await page.locator('#cp-import').isDisabled(),true)
 assert.equal(db.prepare("SELECT COUNT(*) n FROM contacts WHERE name='Counterparty Browser A'").get().n,0)
 await page.locator('#cp-confirm').check()
 let lost=true;await page.route(server.base+'/api/import/counterparties',async route=>{if(!lost)return route.fallback();lost=false;const real=await route.fetch();assert.equal(real.status(),200);await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic lost result'})})})
 await page.locator('#cp-import').click();await page.locator('#cp-output').getByText(/Результат не подтверждён/).waitFor()
 assert(await page.locator('#cp-file').isDisabled());assert(await page.locator('#cp-none').isDisabled());assert.equal(db.prepare("SELECT count(*) n FROM contacts WHERE name='Counterparty Browser A'").get().n,1)
 await page.locator('#cp-import').click();await page.locator('#cp-confirm').waitFor({state:'detached'})
 const saved=db.prepare("SELECT id FROM contacts WHERE name='Counterparty Browser A'").get();assert(saved)
 await page.goto(server.base+'/#/contacts/'+saved.id)
 await page.getByText('Реквизиты из импорта',{exact:true}).click()
 await page.getByText('Private Browser Address',{exact:true}).waitFor()
 await manager.end()
 const mob=await context(owner,true,'en'),p=mob.p
 await p.goto(server.base+'/#/contacts');await p.locator('#import-cp-xlsx').click()
 await p.locator('#cp-file').setInputFiles({name:'fixture.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:fixture})
 await p.locator('#cp-preview').click();await p.locator('[data-review-row]').waitFor()
 assert.equal(await p.locator('[data-state=existing]').count(),1);assert(await p.locator('#cp-import').isDisabled())
 const head=['UUID','Наименование','Тип контрагента','ИНН','КПП','Архивный'],id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),large=xlsxFixture([head,...Array.from({length:500},(_,i)=>[id(1000+i),'Scale CP '+i,'Юридическое лицо. Россия',String(1000000000+i),'001001001',i%3===0?'да':'нет'])])
 await p.locator('#cp-file').setInputFiles({name:'large.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:large});await p.locator('#cp-preview').click();await p.locator('[data-review-row]').first().waitFor()
 assert.equal(await p.locator('[data-review-row]').count(),500);await p.locator('#cp-filter').selectOption('blocked');assert.equal(await p.locator('[data-state=ready]:visible').count(),0)
 assert.match(await p.locator('#cp-visibility').innerText(),/selected outside filter:/)
 await p.locator('#cp-none').click();await p.locator('#cp-filter').selectOption('ready');await p.locator('#cp-search').fill(id(1001));await p.locator('#cp-visible').click()
 assert.equal(await p.locator('input[data-row]:checked').count(),1);await p.locator('#cp-confirm').check();await p.locator('#cp-clear-visible').click();assert(await p.locator('#cp-import').isDisabled());assert.equal(await p.locator('#cp-confirm').isChecked(),false)
 await p.locator('#cp-visible').click();await p.locator('#cp-confirm').check();await p.locator('#cp-import').click();await p.locator('#cp-confirm').waitFor({state:'detached'})
 assert.equal(db.prepare("SELECT count(*) n FROM contacts WHERE name LIKE 'Scale CP %'").get().n,1)
 await p.locator('#import-cp-xlsx').click();const over=xlsxFixture([head,...Array.from({length:501},(_,i)=>[id(5000+i),'Over CP '+i,'Юридическое лицо. Россия',String(2000000000+i),'001001001','нет'])])
 await p.locator('#cp-file').setInputFiles({name:'over.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:over});await p.locator('#cp-preview').click();await p.locator('#cp-output').getByText(/500 nonempty data rows/).waitFor()
 assert(await p.locator('#cp-import').isDisabled());assert(await p.locator('.modal').evaluate(x=>x.scrollWidth<=x.clientWidth+2))
 assert.equal(db.prepare("SELECT count(*) n FROM contacts WHERE name LIKE 'Over CP %'").get().n,0)
 await mob.end()
 const staff=await context(staffToken,true)
 await staff.p.goto(server.base+'/#/contacts')
 await staff.p.waitForTimeout(500)
 assert.equal(await staff.p.locator('#import-cp-xlsx').count(),0)
 await staff.end()
 console.log('Counterparty browser: preview, explicit confirmation, detail, no external traffic, staff 390px role gate.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();control?.close();rmSync(temp,{recursive:true,force:true})}
