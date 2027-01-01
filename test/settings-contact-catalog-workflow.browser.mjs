/** Real workspace and form journeys using a disposable synthetic demo. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools','node_modules','playwright','index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-settings-workflow-')),dest=join(tmp,'demo'),server=await createHttpTestServer()
let browser
const secrets=[],shotDir=process.env.PSC_SETTINGS_WORKFLOW_SCREENSHOTS
if(shotDir)mkdirSync(shotDir,{recursive:true})
const shot=async(p,name)=>{if(shotDir){await p.waitForTimeout(250);await p.screenshot({path:join(shotDir,name+'.png'),animations:'disabled'})}}
try{
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:120000});assert.equal(built.status,0,built.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET)
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();secrets.push(password)
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password})});assert.equal(login.status,200)
 const cookie=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0].slice('psc_session='.length);secrets.push(cookie)
 const read=async path=>{const r=await fetch(server.base+path,{headers:{Cookie:'psc_session='+cookie}});assert(r.ok,path+' '+r.status);return r.json()}
 browser=await chromium.launch(process.env.PSC_CHROMIUM_PATH?{headless:true,executablePath:process.env.PSC_CHROMIUM_PATH,chromiumSandbox:false}:{channel:'chrome',headless:true,chromiumSandbox:true})
 for(const {lang,width,theme} of [{lang:'ru',width:1440,theme:'light'},{lang:'en',width:360,theme:'dark'}]){
  const context=await browser.newContext({viewport:{width,height:width<500?844:1000},serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},guard=await isolateBrowser(context,server.base,evidence)
  await context.addCookies([{name:'psc_session',value:cookie,url:server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  const p=await context.newPage(),errors=[],writes=[]
  p.on('pageerror',e=>errors.push(String(e.message||e)))
  p.on('request',r=>{if(['POST','PUT','PATCH','DELETE'].includes(r.method())&&new URL(r.url()).pathname.startsWith('/api/'))writes.push(new URL(r.url()).pathname)})
  const modalFits=async()=>assert(await p.locator('.modal-bg .modal-f').evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1}), 'save footer inside viewport')
  const noClipped=async(sel)=>assert(await p.locator(sel).evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+2}), sel+' is not clipped')
  const jump=key=>p.locator('[data-settings-jump="'+key+'"]').click()
  const original=(await read('/api/settings')).settings
  await p.goto(server.base+'/#/settings');await p.locator('#fs-shop_name').waitFor()
  assert.equal(await p.locator('#fs-brand_name,#logo-pick').count(),0,'branding has one editor');assert.equal(await p.locator('#fs-timezone').isVisible(),false);assert.equal(await p.locator('#fs-default_turnaround_days').isVisible(),false)
  assert.equal(await p.locator('[data-settings-jump=shop]').getAttribute('aria-pressed'),'true')
  await shot(p,'settings-organization-'+lang)
  const tagline='Synthetic workflow '+lang
  await p.locator('#fs-shop_tagline').fill(tagline)
  await jump('regional');assert.equal(await p.locator('#fs-shop_name').isVisible(),false);assert.equal(await p.locator('#fs-timezone').isVisible(),true)
  const priorFormat=await p.locator('#settings-format-preview').innerText();await p.locator('#fs-locale').selectOption(original.locale==='ru-RU'?'en-US':'ru-RU');assert.notEqual(await p.locator('#settings-format-preview').innerText(),priorFormat);await p.locator('#fs-locale').selectOption(original.locale)
  await p.locator('#fs-tax_rate').fill('0')
  await shot(p,'settings-regional-'+lang)
  await jump('costing');assert.equal(await p.locator('#fs-dtf_sheet_width').isVisible(),true);assert.equal(await p.locator('#fs-dtf_price_per_inch').isVisible(),true);await p.locator('#fs-default_turnaround_days').fill('0')
  await jump('shop');assert.equal(await p.locator('#fs-shop_tagline').inputValue(),tagline);assert.equal(await p.locator('[data-settings-jump=regional]').getAttribute('data-dirty'),'true')
  await p.locator('#settings-savebar #save').click()
  await p.waitForFunction(()=>document.activeElement?.id==='fs-default_turnaround_days')
  assert.equal(await p.locator('[data-settings-jump=costing]').getAttribute('aria-pressed'),'true')
  assert.equal(writes.filter(x=>x==='/api/settings').length,0,'invalid hidden field cannot be saved')
  await p.locator('#fs-default_turnaround_days').fill('11')
  await jump('shop')
  const saved=p.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/api/settings'))
  await p.locator('#settings-savebar #save').click();assert.equal((await saved).status(),200)
  await p.locator('#settings-savebar').waitFor({state:'detached'})
  const edited=(await read('/api/settings')).settings
  assert.equal(edited.shop_tagline,tagline);assert.equal(Number(edited.tax_rate),0);assert.equal(Number(edited.default_turnaround_days),11);assert.equal(edited.currency,original.currency);assert.equal(edited.brand_name,original.brand_name)
  await jump('regional');assert.equal(await p.locator('#fs-tax_rate').inputValue(),'0','zero remains visible after save')
  if(width<500){await p.locator('.settings-back-sections').click();await p.locator('.settings-related summary').click()}
  assert.equal(await p.locator('.settings-jumps a[href="#/modules"]').isVisible(),true)
  await jump('delivery');assert.equal(await p.locator('#delivery').isVisible(),true);assert.equal(await p.locator('#fs-shop_name').isVisible(),false)
  await jump('wording');assert.equal(await p.locator('#settings-pane-wording').isVisible(),true)
  await jump('data');assert.equal(await p.locator('#settings-pane-data').isVisible(),true)
  await p.goto(server.base+'/#/contacts');await p.locator('#new-c').click();await p.locator('#contact-edit-form').waitFor()
  await p.locator('#save').click();assert.equal(await p.locator('#customer-name').evaluate(e=>e===document.activeElement),true)
  const beforeWrites=writes.length
  await p.locator('#customer-name').fill('Workflow customer '+lang)
  await p.locator('#customer-email').fill('bad-address');await p.locator('#save').click();assert.equal(await p.locator('#customer-email').evaluate(e=>e===document.activeElement),true);assert.equal(writes.length,beforeWrites)
  await p.locator('#customer-email').fill('workflow-'+lang+'@example.test')
  await p.locator('#customer-phone').fill('+7 900 000 0011')
  await p.locator('#customer-addresses summary').click();await p.locator('#customer-billing-address').fill('Test address')
  await p.locator('#customer-more summary').click();await p.locator('#customer-payment-term').selectOption('net_30')
  await p.locator('#billing-mode').selectOption('custom');await p.locator('#billing-name').fill('Accounts test');await p.locator('#billing-email').fill('accounts-'+lang+'@example.test')
  await modalFits();await shot(p,'customer-payment-'+lang)
  await p.locator('#customer-more summary').click()
  const customerResponse=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/contacts'))
  await p.locator('#save').click();const customerReq=await customerResponse;assert.equal(customerReq.status(),200)
  const customer=await customerReq.json()
  const actual=(await read('/api/contacts/'+customer.id)).contact
  assert.equal(actual.name,'Workflow customer '+lang);assert.equal(actual.payment_term,'net_30');assert.equal(actual.billing_email,'accounts-'+lang+'@example.test');assert.equal(actual.billing_address,'Test address')
  await p.goto(server.base+'/#/contacts/'+customer.id);await p.locator('#edit').waitFor();await noClipped('.contact-workspace');await shot(p,'customer-card-'+lang)
  await p.locator('#edit').click();await p.locator('#customer-notes').fill('New note kept with all defaults');assert.equal(await p.locator('#customer-more').evaluate(el=>el.open),false)
  const customerEdit=p.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/api/contacts/'+customer.id))
  await p.locator('#save').click();assert.equal((await customerEdit).status(),200)
  const retained=(await read('/api/contacts/'+customer.id)).contact
  assert.equal(retained.billing_email,actual.billing_email);assert.equal(retained.payment_term,actual.payment_term)
  await p.goto(server.base+'/#/catalog');await p.locator('[data-cat-action=add]').first().click();const cat=p.locator('#cat-dialog-form')
  await cat.locator('[name=name]').fill('Workflow material '+lang);await cat.locator('[name=article]').fill('SYN-WF-'+lang)
  await cat.locator('[name=unit]').selectOption('kg');await cat.locator('[name=precision]').selectOption('2');assert.equal(await cat.locator('[name=precision]').isEnabled(),true)
  await cat.locator('[name=sale_minor]').fill('1.234');const catWrites=writes.length
  await p.locator('button[form=cat-dialog-form]').click();await cat.locator('[name=sale_minor][aria-invalid=true]').waitFor();assert.equal(writes.length,catWrites)
  await cat.locator('[name=sale_minor]').fill('0')
  await cat.locator('[name=minimum_minor]').fill('12,50')
  await modalFits();await shot(p,'catalog-editor-'+lang)
  const catResponse=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/catalog/items'))
  await p.locator('button[form=cat-dialog-form]').click();const cr=await catResponse;assert.equal(cr.status(),201);const item=(await cr.json()).item
  const persisted=(await read('/api/catalog/items/'+item.id)).item
  assert.equal(persisted.precision,2);assert.equal(persisted.unit,'kg');assert.equal(persisted.prices.sale_minor,0);assert.equal(persisted.prices.minimum_minor,1250);assert.equal(persisted.prices.purchase_minor,null)
  await p.goto(server.base+'/#/profile');await p.locator('#profile-info-form').waitFor();assert.equal(await p.locator('#profile-info-form [readonly]').count(),0);assert.equal(await p.locator('.profile-assignment [readonly]').count(),5)
  await noClipped('.profile-page');await shot(p,'profile-'+lang)
  if(width<500){await p.locator('[data-profile-jump=profile-password-title]').click();assert.equal(await p.locator('#profile-password-title').evaluate(e=>e===document.activeElement),true)}
  await p.goto(server.base+'/#/team');await p.locator('#team-search').waitFor();await noClipped('.team-page');await noClipped('#team-search');await noClipped('#team-filter');await shot(p,'team-'+lang)
  await p.locator('#team-add').click();await p.locator('#team-member-name').waitFor();assert.equal(await p.locator('.team-dialog-group').count(),2);await p.locator('.modal-bg [data-close]').first().click()
  await p.goto(server.base+'/#/team/roles');await p.locator('[data-ca-role-new]').click()
  const jumpButton=p.locator('[data-permission-jump=groupFinance]');if(await jumpButton.count()){await jumpButton.click();assert.equal(await p.locator('[data-permission-group=groupFinance] summary').evaluate(e=>e===document.activeElement),true);assert.equal(await p.locator('#ca-role-form [data-capability]').evaluateAll(x=>x.some(s=>s.value)),false)}
  await guard.waitForIdle();await guard.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[]);await context.close()
  console.log('PASS',lang,width,theme,'one-click settings, preserved drafts, invalid hidden value, zero, contact save/edit, catalog exact precision/prices, profile, team fit, permission jump')
 }
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
