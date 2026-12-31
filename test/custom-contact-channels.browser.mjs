import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,appRequestAllowed} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'}),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},contexts=[],shots=process.env.PSC_COMPANY_ACCESS_SCREENSHOTS
if(shots)mkdirSync(shots,{recursive:true})
const make=async(cookie,mobile,lang,theme)=>{const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block',colorScheme:theme});const iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[];contexts.push({context,iso,errors});page.on('pageerror',err=>errors.push(err.message));if(cookie)await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme});return page}
const shot=async(p,n)=>{if(shots)await p.screenshot({path:join(shots,n+'.png'),animations:'disabled'})}
try{
 for(const code of ['SALES','OTHER'])await f.expect(201,'/production/departments',{code,name:code})
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Каналы связи UI')
 await editor.locator('[data-capability="sales.contacts.channels.edit"]').selectOption('department')
 await editor.locator('[data-channel-prerequisite]:visible').waitFor()
 await editor.locator('[data-capability="sales.contacts.read"]').selectOption('own')
 await editor.locator('[data-capability="sales.contacts.channels.read"]').selectOption('all')
 assert.equal(await editor.locator('[data-channel-prerequisite]:visible').count(),0)
 await shot(owner,'channel-role-owner');await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Каналы связи UI'}).waitFor()
 const password='Synthetic-Contact-Channels-58'
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Каналы связи UI')
 const grants=(read,channels,edit)=>[{id:'sales.contacts.read',scope:read},{id:'sales.contacts.channels.read',scope:channels},...(edit?[{id:'sales.contacts.channels.edit',scope:edit}]:[])]
 const mkRole=async (name,g)=>(await f.expect(201,'/custom-access/roles',{name,grants:g})).role
 const account=async(name,r,department_codes=[])=>{const email=name+'@example.test';return {...(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:r.id,department_codes})).account,email}}
 const a=await account('channel-own-ui',role,['SALES']),viewer=await account('channel-viewer-ui',await mkRole('Viewer UI',grants('all','all',null))),dept=await account('channel-dept-ui',await mkRole('Department UI',grants('all','department','all')),['SALES'])
 const req=async(method,path,body,cookie=f.owner,status=200)=>{const r=await fetch(f.server.base+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});assert.equal(r.status,status,method+' '+path);return await r.json()}
 const create=async(name,member_id,department_code)=>{const c=await req('POST','/api/contacts',{name,email:'synthetic@example.test',phone:'+12345678',notes:'private note',billing_address:'private legal'});const uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid;await req('PATCH','/api/custom-access/contacts/'+uid+'/responsibility',{revision:0,member_id,department_code});return {id:c.id,uid}}
 const c=await create('Synthetic editable',a.id,'SALES'),noDept=await create('Synthetic read only',a.id,null),other=await create('Synthetic other',null,'OTHER')
 const legacy='/api/contacts/'+c.id+'/channels',initial=await req('GET',legacy)
 await req('PUT',legacy,{revision:initial.revision,profiles:[{type:'telegram',label:'',identifier:'@synthetic',url:'https://t.me/synthetic',primary:true}]})
 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const open=async(p,row)=>{await p.locator('[data-tab=contacts]').click();await p.locator('[data-contact-open="'+row.uid+'"]').click();await p.locator('[data-contact-channels]').waitFor()}
 const custom=await login(a.email);await open(custom,c);await custom.locator('[data-channel-edit]').waitFor()
 assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['contacts','profile'])
 await custom.getByText('synthetic@example.test',{exact:true}).waitFor();await custom.getByText('@synthetic',{exact:true}).waitFor();assert.equal(await custom.locator('[data-contact-channels] a').count(),0)
 await shot(custom,'channel-view-mobile-dark');await custom.locator('[data-channel-edit]').click()
 const form=custom.locator('[data-channel-form]');await form.locator('[name=email]').fill('updated@example.test');await form.locator('[name=phone]').fill('+7 (999) 555-1234')
 await form.locator('[data-channel-add]').click();const row=form.locator('[data-channel-row]').last();await row.locator('[name=type]').selectOption('vk');await row.locator('[name=identifier]').fill('@example');await row.locator('[name=url]').fill('https://vk.com/example');await row.locator('[name=primary]').check()
 assert.equal(await form.locator('[name=primary]:checked').count(),1)
 await shot(custom,'channel-edit-mobile-dark')
 const initialContact=f.db.prepare('SELECT * FROM contacts WHERE id=?').get(c.id)
 await form.locator('[type=submit]').click();await custom.getByText('Контактные данные сохранены.',{exact:true}).waitFor()
 const saved=f.db.prepare('SELECT * FROM contacts WHERE id=?').get(c.id);assert.equal(saved.email,'updated@example.test');for(const k of Object.keys(initialContact))if(!['email','phone','updated_at'].includes(k))assert.equal(saved[k],initialContact[k])
 const updated=await req('GET',legacy);assert.equal(updated.profiles.length,2);assert.equal(updated.profiles[1].primary,true)
 await custom.locator('[data-channel-edit]').click();await form.locator('[name=email]').fill('stale@example.test');await req('PUT','/api/contacts/'+c.id,{email:'legacy@example.test'});await form.locator('[type=submit]').click();await form.locator('[data-channel-reload]:visible').waitFor();assert.equal(await form.locator('[name=email]').inputValue(),'stale@example.test');assert(await form.locator('[type=submit]').isDisabled());assert.equal(f.db.prepare('SELECT email FROM contacts WHERE id=?').get(c.id).email,'legacy@example.test')
 await shot(custom,'channel-stale');custom.once('dialog',d=>d.accept());await form.locator('[data-channel-reload]').click();await custom.getByText('legacy@example.test',{exact:true}).waitFor()
 await open(custom,noDept);await custom.getByText('synthetic@example.test',{exact:true}).waitFor();assert.equal(await custom.locator('[data-channel-edit]').count(),0)
 const desktop=await login(viewer.email,'light',false);await open(desktop,c);await desktop.getByText('legacy@example.test',{exact:true}).waitFor();assert.equal(await desktop.locator('[data-channel-edit]').count(),0);await shot(desktop,'channel-readonly-desktop-light')
 const departmental=await login(dept.email,'light',false);await open(departmental,other);await departmental.getByText('Каналы связи недоступны для этого контрагента.',{exact:true}).waitFor();assert.equal(await departmental.locator('[data-channel-edit]').count(),0);await open(departmental,c);await departmental.locator('[data-channel-edit]').waitFor()
 await req('PATCH','/api/custom-access/roles/'+role.id,{revision:role.revision,name:role.name,grants:[{id:'sales.contacts.read',scope:'own'}]})
 await open(custom,c).catch(()=>{});await custom.getByText('Доступ изменился. Войдите заново или обратитесь к администратору.',{exact:true}).waitFor();assert.equal(await custom.locator('[data-contact-channels]').count(),0)
 for(const p of [desktop,departmental])assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS channels: role prerequisites, actual read and edit, readonly intersection, current revision, stale legacy change and refresh, revoked session, no external traffic')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
