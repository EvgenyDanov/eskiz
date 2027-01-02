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

const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-pricing-profiles-ui-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser,control
const secrets=[]
const shotDir=process.env.PSC_PRICING_PROFILE_SCREENSHOTS
if(shotDir)mkdirSync(shotDir,{recursive:true})
const shot=async(p,name)=>{if(shotDir){await p.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0)});await p.screenshot({path:join(shotDir,name+'.png'),fullPage:true,animations:'disabled'})}}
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
  const c=await browser.newContext({viewport:{width:mobile?360:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e.message||e)))
  await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await p.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  return {p,c,async end(){await isolation.waitForIdle();await isolation.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await c.close()}}
 }
 const list=async()=>{const r=await fetch(server.base+'/api/pricing/profiles',{headers:{Cookie:owner}});assert.equal(r.status,200);return r.json()}
 const ru=await context(manager,'ru',false),p=ru.p
 await p.goto(server.base+'/#/pricing')
 await p.locator('#pm-tabs [data-c=profiles]').waitFor()
 assert.equal(await p.locator('#pm-tabs button').first().getAttribute('data-c'),'profiles')
 await p.locator('#pm-tabs [data-c=profiles]').click();await p.locator('.pr-empty').waitFor()
 assert.match(await p.locator('.pr-empty').innerText(),/Правила расчёта пока не настроены/)
 assert.deepEqual((await list()).profiles,[])
 // Real catalog navigation should land on setup rather than the old non-saving calculator.
 const get=async path=>{const r=await fetch(server.base+path,{headers:{Cookie:owner}});assert.equal(r.status,200);return r.json()}
 let oldBook=await get('/api/pricebook');const oldMatrix=await get('/api/pricebook/matrix?service=Screen+Print&colors=8')
 await p.goto(server.base+'/#/catalog')
 await p.locator('#section-links a[href="#/pricing/profiles"]').click()
 await p.locator('.pr-method-card').first().waitFor()
 assert.equal(await p.locator('.pr-method-card').count(),4);await shot(p,'pricing-setup-overview-ru')
 assert.equal(await p.locator('.pr-method-card').nth(0).locator('h3').innerText(),'Шелкография')
 assert.match(await p.locator('.pr-method-card').nth(1).locator('h3').innerText(),/ДТФ/)
 await p.locator('.pr-method-card a[href="#/pricing?chart=book&service=Embroidery"]').click()
 await p.locator('.pb-svc[data-svc="Embroidery"]').first().waitFor()
 assert.equal(await p.locator('.pb-svc').first().getAttribute('data-svc'),'Embroidery');assert.equal(await p.locator('.pb-svc').count(),1);await p.locator('.pm-editable').waitFor();assert.equal(await p.locator('#mx-svc').count(),0)
 assert.deepEqual(await get('/api/pricebook'),oldBook,'opening rates cannot alter prices')
 const embroidery=p.locator('.pb-svc[data-svc="Embroidery"]')
 await embroidery.locator('[data-f=perUnit]').fill('17.25')
 const embroiderySave=p.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/api/pricebook'))
 await embroidery.locator('.pb-save').click();assert.equal((await embroiderySave).status(),200)
 await p.waitForFunction(()=>document.querySelector('.pb-svc[data-svc="Embroidery"] [data-f=perUnit]')?.value==='17.25')
 const changedBook=await get('/api/pricebook')
 assert.equal(changedBook.services.find(s=>s.name==='Embroidery').perUnit,17.25)
 assert.deepEqual(changedBook.services.filter(s=>s.name!=='Embroidery'),oldBook.services.filter(s=>s.name!=='Embroidery'))
 oldBook=changedBook

 await p.locator('#section-links a[href="#/pricing/profiles"]').click()
 await p.locator('.pr-method-card').first().waitFor()
 for(const [kind,chart] of [['screenprint','screen'],['dtf','dtf']]){
  await p.goto(server.base+'/#/pricing?chart='+chart)
  await p.locator('.pm-setup-guide a').waitFor()
  await p.locator('.pm-setup-guide a').click()
  await p.locator('.pr-method-preferred').waitFor()
  assert.equal(await p.locator('.pr-method-preferred button[data-pr-target="'+kind+'"]').count(),1)
 }
  const act=(action,page=p)=>page.locator('[data-pr-action="'+action+'"]').first()
 const field=(path,page=p)=>page.locator('[data-pr-path="'+path+'"]')
 const fill=(path,v,page=p)=>field(path,page).fill(v)
 const save=(page=p)=>page.locator('#pr-save').click()
 const calc=async(page=p)=>{
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/quote'))
  await page.locator('#pr-calculate').click();const res=await response;assert.equal(res.status(),200,await res.text());return res.json()
 }
 const newProfile=async(name,kind,page=p)=>{await page.locator('[data-pr-action=new-technique][data-pr-target='+kind+']').click();await page.locator('#pr-editor').waitFor();assert.equal(await page.locator('.pr-guidebar,#pr-new').count(),0);await field('name',page).fill(name)}
 const savebar=async(page=p)=>{
  await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(100)
  const state=()=>page.locator('.pr-savebar').evaluate(el=>{const r=el.getBoundingClientRect(),save=el.querySelector('#pr-save').getBoundingClientRect();return {position:getComputedStyle(el).position,top:r.top,bottom:r.bottom,viewport:innerHeight,saveWidth:save.width}})
  let r=await state();assert.equal(r.position,'sticky');assert(r.top>=0&&r.bottom<=r.viewport+1&&r.saveWidth>=44,JSON.stringify(r))
  if(shotDir)await page.screenshot({path:join(shotDir,'pricing-profile-sticky-'+page.viewportSize().width+'.png'),animations:'disabled'})
  await page.locator('#pr-editor').evaluate(el=>{const fields=[...el.querySelectorAll('input:not(:disabled), select:not(:disabled)')].filter(f=>f.getClientRects().length&&!f.closest('details:not([open]),[hidden]'));fields.at(-1).blur();fields.at(-1).focus()})
  await page.waitForTimeout(100)
  const visible=await page.evaluate(()=>{const e=document.activeElement,r=e.getBoundingClientRect(),footer=document.querySelector('.pr-savebar').getBoundingClientRect();return r.top>=0&&r.bottom<=footer.top-2&&e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})
  assert(visible,'focused last field must remain visible above save bar: '+JSON.stringify(await page.evaluate(()=>({field:document.activeElement?.outerHTML,r:document.activeElement?.getBoundingClientRect(),scroll:scrollY,footer:document.querySelector('.pr-savebar').getBoundingClientRect()}))))
  await page.keyboard.press('Tab');assert(await page.evaluate(()=>document.activeElement.closest('#pr-editor')!==null))
  await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));await page.waitForTimeout(100)
  r=await state();assert(r.top>=0&&r.bottom<=r.viewport+1,JSON.stringify(r))
  await page.evaluate(()=>window.scrollTo(0,0));
 }
 const edit=async(page=p)=>{await act('edit',page).click();await page.locator('#pr-editor').waitFor()}
 await newProfile('ДТФ контроль','dtf');assert.equal(await field('limits.max_width_mm').isVisible(),true);assert.equal(await field('setup_minor').isVisible(),true);await savebar()
 assert.equal(await field('limits.max_width_mm').inputValue(),'')
 assert.equal(await field('limits.max_height_mm').inputValue(),'')
 assert.equal(await field('setup_minor').inputValue(),'')
 assert.equal(await field('minimum_total_minor').count(),0);assert.equal(await field('material_factor_bps').inputValue(),'')
 assert.equal(await p.locator('[data-pr-action=add-band]').isDisabled(),true)
 await shot(p,'pricing-profile-empty-ru')
 await save();await p.locator('#pr-save-status').filter({hasText:'Редакция 1 сохранена'}).waitFor()
 let stored=(await list()).profiles[0]
 assert.equal(stored.revision,1);assert.equal(stored.config.setup_minor,null);assert.deepEqual(stored.config.tariffs,[])
 await act('preview-saved').click();await p.locator('#pr-preview').waitFor();await p.getByRole('heading',{name:'Параметры расчёта'}).waitFor()
 await fill('quantity','50');await fill('placements.0.width_mm','100');await fill('placements.0.height_mm','100')
 const unknown=await calc();assert.equal(unknown.status,'unconfigured');assert.equal(unknown.total_minor,null)
 await p.locator('.pr-unconfigured').waitFor();assert.doesNotMatch(await p.locator('#pr-preview-result').innerText(),/0[,.]00/)
 await act('edit').click();await p.locator('#pr-editor').waitFor()
 await act('add-format').click();await fill('formats.0.name','Формат A4');await fill('formats.0.width_mm','210');await fill('formats.0.height_mm','297')
 await act('add-band').click();await p.locator('#pr-band-from').fill('50');await p.locator('#pr-band-open').check();await p.locator('#pr-band-save').click();await p.locator('.pr-matrix-rate').first().fill('12,34')
 await act('add-format').click();await fill('formats.1.name','Формат XXL');await fill('formats.1.width_mm','380');await fill('formats.1.height_mm','480');assert.equal(await p.locator('.pr-matrix-rate').count(),2);assert.equal(await p.locator('.pr-matrix-rate').nth(1).inputValue(),'');await p.locator('.pr-matrix-rate').nth(1).fill('99');await p.locator('.pr-matrix-rate').nth(1).fill('');await fill('limits.max_width_mm','380');await fill('limits.max_height_mm','480');await p.locator('.pr-format-special summary').first().click();await fill('formats.0.setup_minor','0');await p.locator('.pr-format-special summary').nth(1).click();await fill('formats.1.setup_minor','0')
 await field('grouping').selectOption('same_plane')
 assert.equal(await p.locator('[data-pr-details=effects]').evaluate(el=>el.open),false);await p.locator('[data-pr-details=effects] summary').click();await act('add-effect').click();await fill('effects.0.name','Тестовый эффект');await fill('effects.0.unit_minor','2');await fill('effects.0.percent_bps','0')
 await savebar();await shot(p,'pricing-profile-config-ru')
 // Response is deliberately lost after the real server commits. Retrying exact revision/request ID
 // must not create another version or lose the values.
 let attempted=[]
 await p.route(server.base+'/api/pricing/profiles',async route=>{
  if(route.request().method()!=='POST')return route.fallback()
  const body=route.request().postDataJSON();attempted.push(body)
  if(attempted.length===1){const real=await route.fetch();assert.equal(real.status(),200,await real.text());await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic lost response'})});return}
  return route.fallback()
 })
 await save();await p.getByRole('alert').filter({hasText:'Результат сохранения не подтверждён'}).waitFor()
 assert(await field('tariffs.0.unit_minor').isDisabled());assert.equal(await field('tariffs.0.unit_minor').inputValue(),'12,34')
 await save();await p.locator('#pr-save-status').filter({hasText:'Редакция 2 сохранена'}).waitFor()
 await p.unroute(server.base+'/api/pricing/profiles')
 assert.deepEqual(attempted[0],attempted[1])
 stored=(await list()).profiles[0];assert.equal(stored.revision,2);assert.equal(stored.config.tariffs[0].unit_minor,1234);assert.equal(stored.config.tariffs.length,1);assert.equal(stored.config.formats.length,2)
 await act('preview-saved').click();await p.locator('#pr-preview').waitFor()
 await fill('quantity','50');await fill('placements.0.width_mm','100');await fill('placements.0.height_mm','100');await p.locator('[data-pr-effect]').first().check()
 const priced=await calc();assert.equal(priced.status,'priced');assert.equal(priced.total_minor,71700);assert.equal(priced.lines[0].run_minor,71700)
 await p.locator('.pr-total').waitFor();assert.match(await p.locator('#pr-preview-result').innerText(),/Стоимость изделия и налоги здесь не рассчитываются/)
 await shot(p,'pricing-profile-result-ru')
 await fill('quantity','49');assert.equal(await p.locator('.pr-total').count(),0)
 const gap=await calc();assert.equal(gap.status,'unconfigured');assert.equal(gap.total_minor,null);await p.locator('.pr-unconfigured').waitFor()
 await fill('quantity','50');await p.locator('[data-pr-effect]').first().uncheck()
 await p.locator('.pr-placement details summary').first().click()
 await fill('placements.0.plane_id','Перед');await fill('placements.0.x_mm','0');await fill('placements.0.y_mm','0')
 await act('add-placement').click()
 await fill('placements.1.width_mm','100');await fill('placements.1.height_mm','100')
 await p.locator('.pr-placement details summary').nth(1).click()
 await fill('placements.1.plane_id','Перед');await fill('placements.1.x_mm','100');await fill('placements.1.y_mm','0')
 const grouped=await calc();assert.equal(grouped.status,'priced');assert.equal(grouped.total_minor,61700);assert.equal(grouped.lines[0].placement_ids.length,2)
 await p.locator('.pr-total').waitFor();assert.match(await p.locator('#pr-preview-result').innerText(),/указанные вами координаты/)
 assert.equal((await list()).profiles[0].revision,2,'preview does not save rules')
 await ru.end()
 const mob=await context(manager,'ru',true,'dark'),mp=mob.p
 await mp.goto(server.base+'/#/pricing/profiles');await mp.locator('.pr-profile-card').waitFor()
 assert(await mp.locator('.pricing-profiles').evaluate(el=>el.scrollWidth<=el.clientWidth+2))
 await newProfile('Шелкография контроль','screenprint',mp);await savebar(mp)
 assert.equal(await field('limits.max_forms',mp).inputValue(),'')
 assert.equal(await field('setup_minor',mp).inputValue(),'')
 await act('add-format',mp).click();await fill('formats.0.name','F1',mp);await fill('formats.0.width_mm','200',mp);await fill('formats.0.height_mm','200',mp)
 await act('bulk-tariff',mp).click();await mp.locator('#pr-bulk-input').fill('10\t*\t1\t3,25\n11\t*\t1\t4,10');await mp.locator('#pr-bulk-add').click();await mp.locator('#pr-bulk-error').waitFor();assert.equal(await mp.locator('.pr-matrix-rate').count(),0)
 await mp.locator('#pr-bulk-input').fill('10\t*\t1\t3,25\n10\t*\t2\t4,10');await mp.locator('#pr-bulk-add').click();await mp.locator('.pr-matrix-rate').first().waitFor();assert.equal(await mp.locator('.pr-matrix-rate').count(),2);await mp.locator('#pr-matrix-forms').fill('4');await act('matrix-forms',mp).click();assert.equal(await mp.locator('.pr-matrix-rate').count(),4);await mp.locator('.pr-matrix-rate').nth(2).fill('0');await mp.locator('.pr-matrix-rate').nth(2).fill('');
 await fill('limits.max_width_mm','380',mp);await fill('limits.max_height_mm','480',mp);await fill('limits.max_forms','6',mp);await fill('setup_minor','10',mp);await mp.locator('[data-pr-details=floor] summary').click();await fill('material_factor_bps','1,2',mp);await field('minimum_scope',mp).selectOption('application');await fill('minimum_quantity_threshold','20',mp);await fill('minimum_total_minor','60',mp)
 assert(await mp.locator('.pricing-profiles').evaluate(el=>el.scrollWidth<=el.clientWidth+2))
 await savebar(mp);await shot(mp,'pricing-profile-config-mobile')
 await save(mp);await mp.locator('#pr-save-status').filter({hasText:'Редакция 1 сохранена'}).waitFor()
 await act('preview-saved',mp).click();await mp.locator('#pr-preview').waitFor()
 await fill('quantity','10',mp);await fill('placements.0.width_mm','100',mp);await fill('placements.0.height_mm','100',mp);await fill('placements.0.colors','0',mp)
 await field('placements.0.underbase',mp).selectOption('true')
 const screen=await calc(mp);assert.equal(screen.status,'priced');assert.equal(screen.total_minor,6000);assert.equal(screen.lines[0].forms,1);assert.equal(screen.lines[0].material_run_adjustment_minor,650);assert.equal(screen.lines[0].material_setup_adjustment_minor,200);assert.equal(screen.lines[0].minimum_adjustment_minor,900)
 await mp.locator('.pr-total').waitFor();await shot(mp,'pricing-profile-result-mobile')
 assert(await mp.locator('.pricing-profiles').evaluate(el=>el.scrollWidth<=el.clientWidth+2))
 await mob.end()
 const en=await context(manager,'en',false,'dark'),ep=en.p
 await ep.goto(server.base+'/#/pricing/profiles');await ep.locator('.pr-profile-card').first().waitFor()
 await newProfile('Cancelled profile','custom',ep);await fill('name','Never saved',ep);await act('add-format',ep).click();await save(ep);await field('formats.0.name',ep).waitFor();assert.equal(await field('formats.0.name',ep).getAttribute('aria-invalid'),'true')
 await ep.locator('.pr-head [data-pr-action=back]').click();await ep.getByRole('button',{name:'Discard changes'}).click();await ep.locator('.pr-profile-card').first().waitFor()
 assert.equal((await list()).profiles.length,2)
 await newProfile('Custom transfer control','custom',ep)
 await fill('limits.max_width_mm','1000',ep);await fill('limits.max_height_mm','1000',ep)
 await act('add-format',ep).click();await fill('formats.0.name','F custom',ep);await fill('formats.0.width_mm','100',ep);await fill('formats.0.height_mm','100',ep)
 await field('quantity_mode',ep).selectOption('nearest')
 await act('bulk-tariff',ep).click();await ep.locator('#pr-bulk-input').fill('10\t3.00\n20\t2.00');await ep.locator('#pr-bulk-add').click();await ep.locator('.pr-matrix-rate').first().waitFor()
 await fill('setup_minor','0',ep);await save(ep);await ep.locator('#pr-save-status').filter({hasText:'Version 1 saved'}).waitFor()
 await act('preview-saved',ep).click();await ep.locator('#pr-preview').waitFor()
 await fill('quantity','15',ep);await fill('placements.0.width_mm','90',ep);await fill('placements.0.height_mm','90',ep)
 const custom=await calc(ep);assert.equal(custom.status,'priced');assert.equal(custom.total_minor,4500)
 await act('back',ep).click();await ep.locator('.pr-profile-card').first().waitFor();assert.equal((await list()).profiles.length,3)
 await newProfile('Second machine','custom',ep);await save(ep);await ep.locator('#pr-save-status').filter({hasText:'Version 1 saved'}).waitFor();await act('back',ep).click();await ep.locator('#pr-profile-choice-custom').waitFor()
 const firstCustom=(await list()).profiles.find(p=>p.name==='Custom transfer control')
 await ep.locator('#pr-profile-choice-custom').selectOption(firstCustom.id);await ep.locator('.pr-method-card:has(#pr-profile-choice-custom) [data-pr-action=edit-choice]').click();assert.equal(await field('name',ep).inputValue(),'Custom transfer control')
 await act('back',ep).click();await ep.locator('.pr-profile-card').first().waitFor();assert.equal((await list()).profiles.length,4)

 assert.deepEqual(await get('/api/pricebook'),oldBook,'creating profiles must not change the existing pricebook')
 assert.deepEqual(await get('/api/pricebook/matrix?service=Screen+Print&colors=8'),oldMatrix,'creating profiles must not change the existing matrix')
 await act('archive',ep).click();await ep.locator('#yes').click();await ep.locator('.pr-archived').waitFor()
 assert.equal((await list()).profiles.filter(p=>p.archived).length,1)
 await shot(ep,'pricing-profile-list-en')
 await en.end()
 const staffctx=await context(staff,'en',true),sp=staffctx.p
 let staffCalls=0;sp.on('request',r=>{if(r.url().includes('/api/pricing/profiles'))staffCalls++})
 await sp.goto(server.base+'/#/pricing/profiles');await sp.getByRole('alert').filter({hasText:'managers only'}).waitFor()
 assert.equal(staffCalls,0);assert.equal(await act('new',sp).count(),0)
 await sp.goto(server.base+'/#/pricing');await sp.locator('#pm-tabs').waitFor();assert.equal(await sp.locator('#pm-tabs [data-c=profiles]').count(),0)
 await staffctx.end()
 console.log('Pricing profiles browser: direct settings, matrix cells and blank-vs-zero, manager RU/EN light/dark, cancel/archive, draft empty/no default, real save/retry, exact preview, gaps, grouping, screen underbase, staff deny, legacy entry.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();control?.close();await server.close();rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
