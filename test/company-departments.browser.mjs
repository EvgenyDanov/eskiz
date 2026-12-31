import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {makeIdentityFixture} from './helpers/order-identity-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeIdentityFixture(),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[],shots=process.env.PSC_COMPANY_ACCESS_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
const make=async(cookie,mobile,lang,theme)=>{const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'});const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({context,iso,errors});page.on('pageerror',err=>errors.push(err.message));await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme});return page}
try{
 const before=f.db.prepare('SELECT count(*) n FROM production_tasks').get().n
 const p=await make(f.owner,false,'ru','light')
 await p.goto(f.server.base+'/#/team/departments');await p.locator('[data-ca-add]').waitFor();assert.equal(await p.locator('#nav [aria-current=true]').getAttribute('data-nav-section'),'company')
 assert.equal(await p.locator('#section-links a[href="#/team/roles"]').count(),0,'pilot flag off must not advertise unsupported rights')
 const add=async(name,production)=>{await p.locator('[data-ca-add]').click();const form=p.locator('#ca-dept-form');await form.locator('[name=name]').fill(name);if(production){await form.locator('summary').click();await form.locator('[name=route_mode]').selectOption('new')}await p.locator('button[form=ca-dept-form]').click();await p.locator('[data-ca-detail] h2').getByText(name,{exact:true}).waitFor()}
 await add('Отдел логистики',false)
 let d=f.db.prepare("SELECT * FROM department_registry WHERE name='Отдел логистики'").get();assert.match(d.code,/^dept-/);assert.equal(d.route_department_id,null)
 await p.locator('[data-ca-rename]').click();await p.locator('#ca-dept-form [name=name]').fill('Склад и логистика');await p.locator('button[form=ca-dept-form]').click();await p.locator('[data-ca-detail] h2').getByText('Склад и логистика',{exact:true}).waitFor()
 await add('Швейный отдел',true);d=f.db.prepare("SELECT * FROM department_registry WHERE name='Швейный отдел'").get();assert.equal(d.route_department_id,d.code)
 await p.locator('[data-ca-roster-open]').click();await p.locator('#department-roster-form').waitFor()
 const staffRow=p.locator('.rr-roster-member').filter({hasText:'Synthetic staff'});await staffRow.locator('input').check()
 await p.locator('#department-roster-form [name=reason]').fill('Synthetic department membership planning')
 await p.locator('#department-roster-form [type=submit]').click();await p.locator('[data-roster-status]').getByText('Состав сохранён',{exact:false}).waitFor().catch(async()=>{await p.waitForFunction(()=>document.querySelector('[data-roster-status]')?.textContent.length>0)})
 await p.keyboard.press('Escape');await p.locator('[data-ca-detail] .ca-team-list').getByText('Synthetic staff',{exact:true}).waitFor()
 assert.match(await p.locator('[data-ca-detail]').innerText(),/не выдаёт права доступа/)
 assert.equal(f.db.prepare('SELECT count(*) n FROM production_tasks').get().n,before)
 if(shots)await p.screenshot({path:join(shots,'departments-owner-light.png'),animations:'disabled'})
 await p.locator('[data-ca-code]').filter({hasText:'Склад и логистика'}).click();await p.locator('[data-ca-archive]').click();await p.locator('#yes').click();await p.locator('[data-ca-filter]').selectOption('archived');await p.locator('[data-ca-code]').filter({hasText:'Склад и логистика'}).waitFor()
 assert.equal(f.db.prepare("SELECT archived FROM department_registry WHERE name='Склад и логистика'").get().archived,1)
 const m=await make(f.manager,true,'en','dark');await m.goto(f.server.base+'/#/team/departments');await m.locator('[data-ca-add]').waitFor();await m.locator('[data-ca-code]').filter({hasText:'Швейный отдел'}).click();await m.locator('.ca-team-list').getByText('Synthetic staff').waitFor();assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));if(shots)await m.screenshot({path:join(shots,'departments-manager-dark-mobile.png'),fullPage:true})
 const s=await make(f.staff,true,'ru','light');await s.goto(f.server.base+'/#/team/departments');await s.getByRole('alert').waitFor();assert.equal(await s.locator('[data-ca-add]').count(),0)
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS existing department registry owner CRUD, actual planning roster, no production mutations, manager mobile, staff denied, pilot rights hidden off')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
