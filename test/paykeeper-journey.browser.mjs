// End-to-end Chromium + actual ESKIZ routes + strictly synthetic PayKeeper
// transport. Unlike the UI projection test, no browser API response is mocked.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {randomUUID,createHash,generateKeyPairSync,sign} from 'node:crypto'
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const tmp=mkdtempSync(join(tmpdir(),'pk-provider-ui-')),file=join(tmp,'mock.json'),webhookSecret='synthetic-provider-ui-key-123456789'
writeFileSync(file,JSON.stringify({calls:[],invoices:{},payments:{}}))
const catalog=join(tmp,'catalog.json'),{publicKey,privateKey}=generateKeyPairSync('ed25519'),catalogKey=publicKey.export({format:'der',type:'spki'}).toString('base64')
const j=x=>Buffer.from(JSON.stringify(x)),hash=x=>createHash('sha256').update(x).digest('hex'),url='https://catalog.example.test/project/catalog.json'
const a=j({schema:1,id:'paykeeper',version:'1.0.0',core_api:1,adapter:{protocol:'paykeeper-json-v1',freshness_ms:60000,max_invoice_minor:50000,service_name:'Оплата ЭСКИЗ'}})
const payload=j({schema:1,sequence:1,issued_at:new Date(Date.now()-10000).toISOString(),expires_at:new Date(Date.now()+86400000).toISOString(),targets:[{id:'paykeeper',version:'1.0.0',core_api:1,sha256:hash(a),size:a.length}],revoked:[]}),signed=j({payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')})
writeFileSync(catalog,JSON.stringify({'/project/catalog.json':signed.toString('base64'),'/project/modules/paykeeper/1.0.0.json':a.toString('base64')}))
let f,browser
const contexts=[],evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]}
const shot=async(p,name)=>{if(process.env.PSC_PAYKEEPER_SCREEN_DIR){mkdirSync(process.env.PSC_PAYKEEPER_SCREEN_DIR,{recursive:true});await p.screenshot({path:join(process.env.PSC_PAYKEEPER_SCREEN_DIR,name+'.png'),fullPage:true,animations:'disabled'})}}
try{
 const previous=process.env.PSC_PAYKEEPER_CONFIG_PREVIOUS_RUNTIME||null
 f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1',PSC_CATALOG_FIXTURE:catalog,PSC_PAYKEEPER_FIXTURE_FILE:file,PSC_TRUST_PROXY:'false'},previous,[new URL('./helpers/module-catalog-mock.mjs',import.meta.url).href,new URL('./helpers/paykeeper-mock-preload.mjs',import.meta.url).href]);if(previous)await f.restart()
 browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 const make=async(cookie,mobile=false)=>{
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:'ru-RU',serviceWorkers:'block',colorScheme:mobile?'dark':'light'}),iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({iso,errors});page.on('pageerror',err=>errors.push(err.message))
  await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(mobile=>{try{localStorage.setItem('eskiz-interface-language','ru');localStorage.setItem('psc-theme',mobile?'dark':'light')}catch{};Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{window.syntheticClipboard=v}},configurable:true})},mobile)
  return page
 }
 const api=async(status,method,path,body,cookie=f.owner)=>{const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)}),raw=await r.text();assert.equal(r.status,status,method+' '+path+' '+raw.slice(0,200));return {data:JSON.parse(raw),headers:r.headers}}
 const mock=()=>JSON.parse(readFileSync(file,'utf8'))
 const owner=await make(f.owner);await owner.goto(f.server.base+'/#/settings');{const moduleLink=owner.locator('.settings-jumps a[href="#/modules"]');await moduleLink.waitFor({state:'attached'});if(!await moduleLink.isVisible())await owner.locator('.settings-related summary').click();await moduleLink.click()}
 const modal=owner.locator('#modal-root'),state=async()=> (await api(200,'GET','/api/modules/catalog')).data
 await owner.locator('[data-cat-source=official]').click();await modal.locator('#yes').click();await owner.locator('[data-cat=refresh]').waitFor();assert.equal((await state()).trust.source,'official')
 await owner.locator('[data-cat-custom] summary').click();const sourceForm=owner.locator('[data-cat-source-form]');await sourceForm.locator('[name=url]').fill(url);await sourceForm.locator('[name=public_key]').fill(catalogKey);await sourceForm.locator('[type=submit]').click();await modal.locator('#yes').waitFor();assert.ok((await modal.innerText()).includes(hash(publicKey.export({format:'der',type:'spki'}))));await modal.locator('#yes').click();await owner.getByText(url,{exact:false}).waitFor();assert.equal((await state()).trust.source,'custom')
 await owner.locator('[data-cat=refresh]').click();await owner.locator('[data-cat=install][data-ver="1.0.0"]').waitFor();await owner.waitForTimeout(400);await owner.locator('[data-cat=install][data-ver="1.0.0"]').click();await modal.locator('#yes').click();await owner.getByText('Проверенная версия активна',{exact:true}).waitFor()
 await owner.locator('[data-mod-action=install]').click();await modal.locator('#yes').click()
 const form=owner.locator('[data-paykeeper-config-form]');await form.waitFor()
 const fill=async(password)=>{await form.locator('[name=merchant_origin]').fill('https://fixture.server.paykeeper.ru');await form.locator('[name=merchant_login]').fill('test-user');await form.locator('[name=merchant_password]').fill('test-password');await form.locator('[name=notification_secret]').fill(webhookSecret);await form.locator('[name=fiscal]').check();await form.locator('[name=current_password]').fill(password)}
 const credentials={origin:'https://fixture.server.paykeeper.ru',user:'test-user',password:'test-password',secret:webhookSecret,fiscal_confirmed:true}
 const denied=await fetch(f.server.base+'/api/modules/paykeeper/config',{method:'POST',headers:{Cookie:f.owner,'Content-Type':'application/json','X-Forwarded-Proto':'https'},body:JSON.stringify({action:'save',revision:0,confirmed:true,current_password:f.secrets[1],credentials})});assert.equal(denied.status,403)
 await fill('incorrect-password');await form.locator('[data-paykeeper-config-save]').click();await owner.waitForTimeout(600)
 assert.equal((await api(200,'GET','/api/modules/paykeeper/config')).data.configured,false)
 await fill(f.secrets[1]);await form.locator('[data-paykeeper-config-save]').click();await owner.getByText('Реквизиты сохранены. Логин, пароль и секрет не показываются; при изменении введите их заново.',{exact:true}).waitFor()
 assert.equal(mock().calls.length,0);assert.equal(await form.locator('[name=merchant_login]').inputValue(),'');assert.equal(await form.locator('[name=merchant_password]').inputValue(),'');assert.equal(await form.locator('[name=notification_secret]').inputValue(),'')
 await owner.locator('[data-mod-action=test]').click();await owner.getByText('Подключение подтверждено.',{exact:true}).waitFor();await owner.locator('[data-mod-action=enable]').click();await modal.locator('#yes').click();await owner.locator('[data-mod-action=disable]').waitFor();await shot(owner,'provider-modules-connected')
 if(previous){
  // Let both nested module panels finish their async reads before deliberately
  // stopping the server. Navigate away while the rollback probe runs.
  await contexts[0].iso.waitForIdle();await owner.goto('about:blank');await contexts[0].iso.waitForIdle()
  await f.restart(true);const old=(await api(200,'GET','/api/modules')).data.modules[0];assert.equal(old.enabled,false);assert.equal(old.configured,false);await f.restart();assert.equal((await api(200,'GET','/api/modules')).data.modules[0].enabled,true)
  await owner.goto(f.server.base+'/#/modules');await owner.locator('[data-mod-action=disable]').waitFor();await contexts[0].iso.waitForIdle()
 }
 assert.equal(await owner.getByText('test-password',{exact:true}).count(),0)
 const grants=[{id:'finance.paykeeper.links',scope:'own'},{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'all'},{id:'finance.invoices.issue',scope:'own'},{id:'sales.orders.create',scope:'own'}]
 const role=(await api(201,'POST','/api/custom-access/roles',{name:'Менеджер ссылок',grants})).data.role,email='provider-ui@example.test',password='Synthetic-Paykeeper-Browser-73'
 await api(201,'POST','/api/custom-access/accounts',{name:'Менеджер теста',email,password,role_id:role.id,department_codes:[]})
 const login=await api(200,'POST','/api/auth/login',{email,password},''),cookie=login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const c=(await api(200,'POST','/api/contacts',{name:'PRIVATE-BUYER',email:'private@example.test'})).data,contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
 const o=(await api(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'Тестовый заказ',due_date:f.today,line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'Тестовая позиция'}]},cookie)).data.order,base='/api/custom-workspace/orders/'+o.order_uid
 const source=(await api(200,'GET',base+'/invoice-issue',undefined,cookie)).data,terms={action:'preview',source:source.source_proof,currency:'RUB',prices_minor:[12500],due_date:f.today,tax_mode:'none',tax_rate_minor:0,basis:'Тест'},review=(await api(200,'POST',base+'/invoice-issue',terms,cookie)).data
 await api(201,'POST',base+'/invoice-issue',{...terms,action:'issue',request_id:randomUUID(),review:review.review,confirmed:true},cookie)
 const frozen=()=>['invoices','payments','jobs','inventory_documents','production_demands','messages'].map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]),before=frozen(),initialCalls=mock().calls.length
 const manager=await make(cookie,true);await manager.clock.install();await manager.goto(f.server.base+'/custom-workspace');await manager.locator('[data-tab=orders]').click();await manager.locator('[data-order-open="'+o.order_uid+'"]').click();const panel=manager.locator('[data-order-paykeeper]')
 await panel.locator('[data-pk-create]').waitFor();await panel.locator('[name=confirmed]').check();await panel.locator('[type=submit]').click();await panel.locator('[data-pk-state="awaiting_payment"]').waitFor()
 const remote=Object.values(mock().invoices)[0],providerLink='https://fixture.server.paykeeper.ru/bill/'+remote.id+'/'
 assert.equal(Object.keys(mock().invoices).length,1);assert.equal(mock().calls.length,initialCalls+3)
 await shot(manager,'provider-mobile-awaiting');await panel.locator('[data-pk-copy]').click();await panel.getByText('Ссылка скопирована',{exact:true}).waitFor();assert.equal(await manager.evaluate(()=>window.syntheticClipboard),providerLink);assert.equal(mock().calls.length,initialCalls+3)
 // Simulate a verified payment at PayKeeper. A process restart clears only
 // short in-memory throttles, not local durable intent/history. Signed
 // callback corroborates invoice and payment via the mocked provider.
 const fixture=mock();fixture.invoices[remote.id].status='paid';fixture.invoices[remote.id].paymentid='7788';fixture.payments['7788']={id:'7788',pay_amount:'375.00',refund_amount:'0.00',clientid:remote.clientid,orderid:remote.orderid,status:'success'};writeFileSync(file,JSON.stringify(fixture))
 // Keep the manager's actual order open across restart, but drain all
 // outstanding browser requests first. Never suppress socket errors.
 for(const {iso} of contexts)await iso.waitForIdle()
 await f.restart()
 const n={id:'7788',sum:'375.00',clientid:remote.clientid,orderid:remote.orderid},key=createHash('md5').update(n.id+n.sum+n.clientid+n.orderid+webhookSecret).digest('hex')
 const callback=await fetch(f.server.base+'/paykeeper/notify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...n,key})});assert.equal(callback.status,200)
 // Leave the actual order open; trigger its scheduled local status refresh
 // without manually changing the UI or intercepting its API.
 await manager.clock.fastForward(31000);await panel.locator('[data-pk-state="paid"]').waitFor();assert.equal(await panel.locator('[data-pk-copy]').count(),0);await shot(manager,'provider-mobile-paid')
 assert.deepEqual(frozen(),before);assert.equal(Object.keys(mock().invoices).length,1)
 assert.equal(JSON.stringify(mock()).includes('PRIVATE-BUYER'),false);assert.equal(JSON.stringify(mock()).includes('private@example.test'),false)
 await owner.locator('[data-mod-action=disable]').click();await modal.locator('#yes').click();await form.waitFor({state:'attached'});if(!await form.isVisible())await owner.locator('[data-mod-config] summary').click();await form.waitFor();assert.equal((await api(200,'GET','/api/modules')).data.modules[0].enabled,false)
 await manager.locator('[data-order-refresh]').click();await panel.locator('[data-pk-state="paid"]').waitFor();await panel.locator('[data-pk-refresh]').waitFor({state:'detached'})
 assert.equal((await api(200,'GET',base+'/paykeeper',undefined,cookie)).data.enabled,false)
 await form.locator('[name=current_password]').fill(f.secrets[1]);await form.locator('[data-paykeeper-config-clear]').click();await modal.locator('#yes').click();await owner.getByText('Реквизиты ещё не сохранены.',{exact:true}).waitFor()
 await manager.locator('[data-order-refresh]').click();await panel.locator('[data-pk-state="unknown"]').waitFor()
 assert(await manager.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual zero-env UI-only catalog and PayKeeper configuration, previous runtime fails closed, owner reauthentication and transport rejection, owner module disable, scoped order payment link/copy, signed notification with independently verified provider invoice/payment and automatic visible paid state; no accounting or external payment')
}finally{for(const {iso} of contexts)await iso.close();await browser?.close();await f?.close();rmSync(tmp,{recursive:true,force:true})}
