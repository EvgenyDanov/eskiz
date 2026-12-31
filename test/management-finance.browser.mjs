/** Synthetic management report browser integration. No production data/files or external traffic.
 * PSC_PLAYWRIGHT_MODULE=/absolute/path/index.mjs PSC_CHROMIUM_PATH=/path/chromium node test/management-finance.browser.mjs
 */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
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
const temp=mkdtempSync(join(tmpdir(),'eskiz-finance-browser-')),dest=join(temp,'instance'),server=await createHttpTestServer(),secrets=[]
let browser,db,control
const shotDir=process.env.PSC_MANAGEMENT_SCREENSHOTS;if(shotDir)mkdirSync(shotDir,{recursive:true})
const shot=async(p,name)=>{if(shotDir)await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}
try{
 const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:resolve(new URL('..',import.meta.url).pathname),encoding:'utf8',timeout:120000})
 assert.equal(prepared.status,0,'Synthetic preparation failed')
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
 secrets.push(env.PSC_SECRET,password);env.PSC_TICK_MS='3600000'
 db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
 control=new DatabaseSync(join(dest,'data/control.db'));db.exec('PRAGMA busy_timeout=5000');control.exec('PRAGMA busy_timeout=5000')
 db.exec("UPDATE automations SET enabled=0; UPDATE invoices SET status='void'")
 for(const [key,value] of [['locale','ru-RU'],['currency','RUB'],['timezone','Europe/Moscow']])db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run(key,value)
 const member=control.prepare("SELECT * FROM members WHERE role='owner' LIMIT 1").get()
 const worker=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Сотрудник проверки','management-worker@example.test',member.password_hash,'staff','active').lastInsertRowid)
 const staffToken='synthetic-management-staff';secrets.push(staffToken)
 control.prepare("INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,datetime('now','+1 hour'))").run(staffToken,member.tenant_id,worker)
 const buyer=Number(db.prepare('INSERT INTO contacts(name) VALUES(?)').run('Клиент проверки').lastInsertRowid)
 const lines=JSON.stringify([{description:'Футболка',garment:'Blank',decoration:'Screen Print',sizes:{M:5},qty:5,unit_price:200}])
 const estimate=Number(db.prepare("INSERT INTO estimates(contact_id,estimate_number,status,items,subtotal,tax,total,created_at,approved_at) VALUES(?,?,'approved',?,1000,0,1000,?,?)").run(buyer,'MGMT-E1',lines,'2025-03-03 12:00:00','2025-03-04 12:00:00').lastInsertRowid)
 const invoice=Number(db.prepare("INSERT INTO invoices(contact_id,estimate_id,invoice_number,status,amount_due,amount_paid,due_date,created_at) VALUES(?,?,?,'partial',1000,150,?,?)").run(buyer,estimate,'MGMT-I1','2025-04-04','2025-03-05 12:00:00').lastInsertRowid)
 db.prepare('INSERT INTO payments(invoice_id,amount,method,created_at) VALUES(?,?,?,?)').run(invoice,200,'cash','2025-02-20 12:00:00')
 db.prepare('INSERT INTO payments(invoice_id,amount,method,created_at) VALUES(?,?,?,?)').run(invoice,-50,'refund','2025-03-07 12:00:00')
 const job=Number(db.prepare("INSERT INTO jobs(contact_id,estimate_id,invoice_id,job_number,title,status,stage,sizes,line_sizes) VALUES(?,?,?,?,?,'active','production',?,?)").run(buyer,estimate,invoice,'MGMT-J1','Синтетический заказ',JSON.stringify({M:5}),lines).lastInsertRowid)
 const machine=Number(db.prepare("INSERT INTO costing_machines(name,method,hourly_cost,output_hour) VALUES(?,?,?,?)").run('Тестовый станок','Screen Print',100,10).lastInsertRowid)
 db.prepare('INSERT INTO costing_jobs(job_id,material_cost,consumable_cost,other_cost) VALUES(?,?,?,?)').run(job,100,20,5)
 const op=db.prepare('INSERT INTO costing_operations(job_id,machine_id,member_id,machine_name,employee_name,method,units,planned_minutes,actual_minutes,good_units,machine_rate,labor_rate,overhead_rate,note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
 op.run(job,machine,worker,'Тестовый станок','Сотрудник проверки','Screen Print',5,60,30,4,100,50,10,'Учтённое время')
 op.run(job,machine,worker,'Тестовый станок','Сотрудник проверки','Screen Print',5,60,null,null,100,50,10,'Только план')
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const owner=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(owner)
 const call=async(path,body,status=body===undefined?200:201,token=owner)=>{const r=await fetch(server.base+'/api/'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Cookie:'psc_session='+token},...(body===undefined?{}:{body:JSON.stringify(body)})});assert.equal(r.status,status);return r.json()}
 const reportPath='reports?from=2025-03-01&to=2025-03-31'
 const before=await call(reportPath),costBefore=await call('costing/comparison')
 assert.equal(before.summary.invoiced,1000);assert.equal(before.summary.collected,-50);assert.equal(before.summary.open_ar,850)
 assert.equal(costBefore.machines.find(m=>m.id===machine).recorded_minutes,30)
 assert.equal(costBefore.machines.find(m=>m.id===machine).planned_operations,1)
 // Post physical opening stock and complete a real separate route task. Neither creates payments or cost records.
 const item=(await call('inventory/items',{article:'MGMT-STOCK',name:'Материал проверки',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const variant=(await call('inventory/items/'+item.id+'/variants',{sku:'MGMT-A',parameters:{size:'M'}})).variant
 const warehouse=(await call('inventory/warehouses',{code:'MGMT-WH',name:'Склад проверки'})).warehouse
 await call('inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Synthetic counted stock',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:5,revision:0}]})
 const demand=(await call('production-demands/stock',{request_id:randomUUID(),variant_id:variant.id,quantity_minor:5,source:'manufactured',purpose:'Synthetic stock route'})).demand
 await call('production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Fixture',operations:[{id:'sew',title:'Пошив',department_id:'sewing',quantity:'line',requires:[]}]})
 const endpoint='production-demands/'+demand.uid+'/execution',inputs={ruleset_revision:1,facts:{}}
 const preview=await call(endpoint+'/preview',inputs,200)
 const plan=(await call(endpoint,{...inputs,review_sha256:preview.review_sha256,verified_release:true,release_note:'Synthetic manager release',request_id:randomUUID()})).execution
 const task=plan.tasks[0],change=(body,token)=>call(endpoint+'/tasks/'+task.task_id,{request_id:randomUUID(),...body},201,token)
 const assigned=(await change({action:'assign',assigned_id:worker,revision:task.revision},owner)).execution.tasks[0]
 const started=(await change({action:'start',revision:assigned.revision},staffToken)).execution.tasks[0]
 const finished=(await change({action:'finish',quantity_minor:5,revision:started.revision},staffToken)).execution.tasks[0]
 assert.equal(finished.readiness.remaining_minor,0)
 assert.deepEqual((await call(reportPath)).summary,before.summary)
 assert.deepEqual(await call('costing/comparison'),costBefore)
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 async function context(token,mobile,lang){
   const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
   const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence),p=await c.newPage(),errors=[]
   p.on('pageerror',e=>errors.push(String(e.message||e)))
   await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
   await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
   return {p,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const desktop=await context(owner,false,'ru'),p=desktop.p
 await p.goto(server.base+'/#/')
 await p.locator('[data-nav-section=finance]').click()
 await p.locator('#section-links a[href="#/reports"]').click()
 await p.locator('#rpt-page').waitFor()
 await p.locator('a[href*="range=custom"]').click()
 await p.locator('#rpt-from').fill('2025-03-01');await p.locator('#rpt-to').fill('2025-03-31')
 await p.locator('#rpt-custom button').click()
 await p.waitForURL(/from=2025-03-01&to=2025-03-31/)
 const moneyText=(n)=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n)
 const period=p.locator('section[aria-labelledby=rpt-period-title]'),debt=p.locator('section[aria-labelledby=rpt-debt-title]')
 await period.getByText(moneyText(-50),{exact:true}).waitFor()
 assert.equal(await period.getByText(moneyText(1000),{exact:true}).count(),2)
 assert.equal(await debt.getByText(moneyText(850),{exact:true}).count(),2)
 const neg=p.locator('.rpt-chart rect[data-series=collected][data-value="-50"]')
 assert(Number(await neg.getAttribute('height'))>0,'Refund amount must be drawn as a signed bar')
 await shot(p,'management-desktop')
 await p.locator('.rpt-cost-links a[href="#/costing"]').click()
 await p.getByText('Учёт затрат, не бухгалтерская отчётность',{exact:true}).waitFor()
 assert.match(await p.locator('#view').innerText(),/0,5/)
 assert.match(await p.locator('#view').innerText(),/8/)
 assert(!await p.getByText('Распределённая прибыль',{exact:true}).count())
 await p.locator('a[href="#/costing/jobs/'+job+'"]').click()
 await p.getByText('Учтённое время операций',{exact:false}).first().waitFor()
 await p.getByText('30 мин',{exact:true}).waitFor()
 assert.match(await p.locator('#view').innerText(),/не фактическая прибыль/)
 await p.goto(server.base+'/#/roi')
 await p.getByText('Расчётная модель, не фактическая прибыль',{exact:true}).waitFor()
 await desktop.end()
 const mob=await context(owner,true,'en')
 await mob.p.goto(server.base+'/#/reports?range=custom&from=2025-03-01&to=2025-03-31')
 await mob.p.getByText('Outstanding today',{exact:true}).waitFor()
 assert(await mob.p.locator('.rpt').evaluate(e=>e.scrollWidth<=e.clientWidth+2),'Mobile report overflows')
 assert(await mob.p.locator('.rpt-cols .tbl td[data-label="Collected"]').first().isVisible(),'Mobile customer row retains collected amount')
 assert(await mob.p.locator('.rpt table.tbl.stack').evaluateAll(tables=>tables.every(t=>[...t.querySelectorAll('tbody td')].every(td=>td.dataset.label&&td.scrollWidth<=td.clientWidth+2))))
 await mob.p.getByText('Exact monthly amounts',{exact:true}).click()
 assert(await mob.p.locator('.rpt-trend-data td[data-label="Payments received, net"]').last().isVisible())
 await mob.p.getByText('Exact monthly amounts',{exact:true}).click()
 await shot(mob.p,'management-mobile')
 await mob.p.goto(server.base+'/#/reports?range=custom&from=2001-01-01&to=2001-01-31')
 await mob.p.getByText('No invoiced or net payment amounts in this trend period.',{exact:true}).waitFor()
 await mob.end()
 const staff=await context(staffToken,true,'ru')
 for(const route of ['/reports','/roi','/costing','/costing/jobs/'+job]){
   await staff.p.goto(server.base+'/#'+route)
   await staff.p.getByText('Финансовые отчёты доступны руководителям.',{exact:true}).waitFor()
   assert(!await staff.p.locator('#view').getByText('Синтетический заказ',{exact:false}).count())
 }
 await staff.end()
 console.log('Management UI: period vs today, RUB, negative net refunds, actual operation time vs plan, stock and production sessions leave finance/cost records unchanged, staff denied, RU desktop and EN mobile pass.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
