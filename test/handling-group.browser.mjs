/** Actual Chromium logical group workflow, synthetic data only. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-group-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer();let browser,db,control;const secrets=[]
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000});assert.equal(prepared.status,0)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();secrets.push(env.PSC_SECRET,password);env.PSC_TICK_MS='3600000'
 control=new DatabaseSync(join(dest,'data/control.db'));const member=control.prepare('SELECT * FROM members LIMIT 1').get(),slug=readdirSync(join(dest,'data/tenants'))[0]
 db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
 const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Synthetic staff','group-browser-staff@example.test',member.password_hash,'staff','active').lastInsertRowid),staffToken='fixture-browser-group-staff';secrets.push(staffToken)
 control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(staffToken,member.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const call=async(path,body)=>{const r=await fetch(server.base+'/api/'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+owner},...(body===undefined?{}:{body:JSON.stringify(body)})});assert([200,201].includes(r.status));return r.json()}
 const contact=await call('contacts',{name:'Synthetic group client'}),job=await call('jobs',{title:'Fictional group browser',contact_id:contact.id})
 const item=(await call('inventory/items',{article:'GROUP-BROWSER-A',name:'Тестовый бланк',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const v1=(await call('inventory/items/'+item.id+'/variants',{sku:'GROUP-M',parameters:{size:'M'}})).variant,v2=(await call('inventory/items/'+item.id+'/variants',{sku:'GROUP-L',parameters:{size:'L'}})).variant
 const w=(await call('inventory/warehouses',{code:'GROUP-BROWSER-WH',name:'Учебный склад'})).warehouse
 await call('inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Fictional stock',lines:[v1,v2].map(v=>({warehouse_id:w.id,variant_id:v.id,revision:0,quantity_minor:30}))})
 const demand=async(v)=>(await call('production-demands/job/'+job.id,{request_id:randomUUID(),variant_id:v.id,quantity_minor:15,source:'from_stock',purpose:'Fictional order'})).demand,d1=await demand(v1),d2=await demand(v2)
 const location=async(code)=>(await call('handling-custody/locations',{request_id:randomUUID(),warehouse_id:w.id,code,name:code})).location,a=await location('Адрес-A'.replace('Адрес','ADDR')),b=await location('ADDR-B')
 const createUnit=async(d,q,loc)=>{const u=(await call('handling-commands',{kind:'create',request_id:randomUUID(),reason:'Fixture HU',demand_uid:d.uid,warehouse_id:w.id})).units[0];await call('handling-commands',{kind:'pack',request_id:randomUUID(),reason:'Observed',unit_id:u.id,revision:1,quantity_minor:q});await call('handling-custody/commands',{kind:'place',request_id:randomUUID(),reason:'Observed address',unit_id:u.id,stock_revision:2,custody_revision:0,to_location_id:loc.id});return (await call('handling-units/'+u.id)).unit}
 const u1=await createUnit(d1,3,a),u2=await createUnit(d2,4,a),u3=await createUnit(d1,2,a),u4=await createUnit(d1,1,b)
 const snapshot=()=>JSON.stringify(['handling_current','handling_events','handling_custody_events','inventory_documents','inventory_positions'].map(t=>db.prepare('SELECT * FROM '+t).all().map(row=>JSON.stringify(row)).sort()))
 const before=snapshot()
 browser=await chromium.launch({headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false})
 async function context(token,mobile,language){const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)));await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}]);await p.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),language);return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}}}
 const manager=await context(owner,false,'ru'),page=manager.p
 await page.goto(server.base+'/#/work-order/job/'+job.id)
 const hu=page.locator('[data-order-handling]');await hu.waitFor({state:'attached'})
 const ancestor=hu.locator('xpath=ancestor::details').first();if(await ancestor.count()&&!await ancestor.evaluate(e=>e.open))await ancestor.locator('summary').first().click()
 const summary=hu.locator('.ow-group-preview');await summary.waitFor();assert(!await summary.evaluate(e=>e.open));await summary.locator('summary').click();await summary.getByText('Комплекты: 0',{exact:true}).waitFor();await summary.getByRole('link',{name:'Управлять комплектами'}).click()
 await page.getByRole('button',{name:'Создать комплект',exact:true}).click();await page.locator('[data-hg-unit="'+u1.id+'"]').waitFor();assert.equal(db.prepare('SELECT count(*) n FROM handling_groups').get().n,0)
 await page.locator('[data-hg-unit="'+u1.id+'"]').check();assert(await page.locator('[data-hg-unit="'+u4.id+'"]').isDisabled());await page.locator('[data-hg-unit="'+u2.id+'"]').check()
 await page.locator('#hg-reason').fill('Учебное объединение');await page.locator('[data-hg-action="submit"]').click();await page.locator('.modal-bg [data-close]').first().click();assert.equal(db.prepare('SELECT count(*) n FROM handling_groups').get().n,0)
 await page.locator('[data-hg-action="submit"]').click();await page.locator('.modal-bg #yes').click();await page.getByText('GRP-000001',{exact:true}).waitFor();assert.match(page.url(),/handling-groups\/[a-f0-9-]{36}\?shop=/)
 assert.equal(snapshot(),before);assert.equal(await page.locator('.hg').getByRole('link',{name:'QR-этикетка'}).count(),1)
 const groupUrl=page.url(),g=(await call('handling-groups?job_id='+job.id)).rows[0];assert.equal(g.member_count,2)
 await page.goto(server.base+'/#/lookup');await page.locator('#il-code').fill(g.display_code);await page.locator('#il-form button[type=submit]').click();await page.getByText('GRP-000001',{exact:true}).waitFor();assert.equal(db.prepare('SELECT count(*) n FROM handling_group_events').get().n,3)
 await page.locator('#il-result a[href*="handling-groups"]').click();await page.getByText('Учётный состав без изменений',{exact:true}).waitFor()
 await manager.end()
 const mobile=await context(owner,true,'en'),p=mobile.p;await p.goto(groupUrl);await p.getByText('Recorded membership unchanged',{exact:true}).waitFor();assert(await p.locator('.hg').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Group overflows mobile')
 await p.getByRole('button',{name:'Add a container',exact:true}).click();await p.locator('[data-hg-unit="'+u3.id+'"]').check();assert.equal(await p.locator('[data-hg-unit="'+u4.id+'"]').count(),0)
 await p.locator('#hg-reason').fill('Reviewed extra member');await p.locator('[data-hg-action="submit"]').click();await p.locator('.modal-bg #yes').click();await p.getByText('Current members (3)',{exact:true}).waitFor();assert.equal(snapshot(),before)
 // The individual physical adjustment cannot be hidden behind the group.
 await call('handling-commands',{kind:'unpack',request_id:randomUUID(),reason:'Observed physical change',unit_id:u3.id,revision:u3.revision,custody_revision:u3.custody_revision,quantity_minor:1})
 const after=snapshot();await p.locator('#hg-refresh').click();await p.getByText('Review required',{exact:true}).waitFor();assert.match(await p.locator('.hg').innerText(),/Contents or custody changed since joining/)
 await p.locator('[data-hg-action="form:remove:'+u3.id+'"]').click();await p.locator('#hg-reason').fill('Remove member after physical change');await p.locator('[data-hg-action="submit"]').click();await p.locator('.modal-bg #yes').click();await p.getByText('Current members (2)',{exact:true}).waitFor();assert.equal(snapshot(),after)
 await p.getByRole('button',{name:'Disband group',exact:true}).click();await p.locator('#hg-reason').fill('Close logical grouping');await p.locator('[data-hg-action="submit"]').click();await p.locator('.modal-bg #yes').click();await p.getByText('Disbanded',{exact:true}).waitFor();assert.equal(snapshot(),after);assert.equal((await call('handling-groups/'+g.uid)).group.member_count,0)
 await p.goto(server.base+'/#/handling-groups/'+g.uid+'?shop=other');await p.locator('#il-result').getByRole('alert').waitFor();assert.match(await p.locator('#il-result').innerText(),/another organization/)
 await mobile.end()
 const staff=await context(staffToken,true,'ru');await staff.p.goto(groupUrl);await staff.p.getByText('Комплекты могут создавать и просматривать только руководители.',{exact:true}).waitFor();assert.equal(await staff.p.locator('[data-hg-action]').count(),0);await staff.end()
 console.log('Logical group browser: RU order-context collapsed section, explicit group creation/scan, EN mobile add/stale/remove/disband, tenant and staff guards, no physical ledger writes.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
