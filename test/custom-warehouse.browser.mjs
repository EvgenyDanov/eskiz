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
 const owner=await make(f.owner,false,'ru','light');await owner.goto(f.server.base+'/#/team/roles');await owner.locator('[data-ca-role-new]').click()
 const editor=owner.locator('#ca-role-form');await editor.locator('[name=name]').fill('Адресные операции UI')
 const grant=editor.locator('[data-capability="warehouse.address.work"]');assert.deepEqual(await grant.locator('option').evaluateAll(x=>x.map(e=>e.value)),['','all']);await grant.selectOption('all')
 assert.equal(await owner.locator('[data-preview-cap="warehouse.address.work"]').count(),1);await shot(owner,'warehouse-role-owner')
 await editor.locator('[type=submit]').click();await owner.locator('[data-ca-role]').filter({hasText:'Адресные операции UI'}).waitFor()
 const role=(await f.expect(200,'/custom-access')).roles.find(r=>r.name==='Адресные операции UI'),password='Synthetic-Address-Password-58',email='warehouse-worker-ui@example.test'
 const worker=(await f.expect(201,'/custom-access/accounts',{name:'Кладовщик UI',email,password,role_id:role.id,department_codes:[]})).account
 const account=async(name,grants)=>{const role=(await f.expect(201,'/custom-access/roles',{name:'Role '+name,grants})).role;const email=name+'@example.test';return {...(await f.expect(201,'/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]})).account,role,email}}
 const reader=await account('warehouse-reader-ui',[{id:'warehouse.cells.read',scope:'all'}])
 const dual=await account('warehouse-dual-ui',[{id:'warehouse.address.work',scope:'all'},{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'all'},{id:'sales.orders.create',scope:'own'}])
 const item=(await f.expect(201,'/catalog/items',{article:'UI-WH',name:'Ткань UI',kind:'product',unit:'kg',precision:3})).item
 const v=(await f.expect(201,'/catalog/items/'+item.id+'/variants',{sku:'UI-WH-BLUE',parameters:{color:'Blue'},barcodes:[{type:'EAN13',code:'0000000012348'}]})).variant
 const w=(await f.expect(201,'/inventory/warehouses',{code:'UI-W',name:'Первый склад UI'})).warehouse,w2=(await f.expect(201,'/inventory/warehouses',{code:'UI-Z',name:'Второй склад UI'})).warehouse
 const cell=async(name,warehouse_id=w.id)=>(await f.expect(201,'/storage/locations',{kind:'bin',name,code:name,warehouse_id,parent_uid:null})).location
 const a=await cell('A'),b=await cell('B'),c=await cell('C',w2.id)
 await f.expect(201,'/inventory/documents',{kind:'opening',reason:'Synthetic',request_id:randomUUID(),lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:20000,revision:0},{warehouse_id:w2.id,variant_id:v.id,quantity_minor:5000,revision:0}]})
 const snapshot=()=>Object.fromEntries(['inventory_movements','inventory_documents','inventory_positions','invoices','payments','production_demands'].map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),before=snapshot()
 const position=(l)=>f.db.prepare('SELECT quantity_minor,revision FROM storage_current WHERE location_uid=? AND variant_id=?').get(l.uid,v.id)||{quantity_minor:0,revision:0}
 const login=async(email,theme='dark',mobile=true)=>{const p=await make(null,mobile,'ru',theme);await p.context().route(f.server.base+'/',async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),302);assert.equal(response.headers().location,'/custom-workspace');await route.fulfill({response})});await p.goto(f.server.base+'/login');await p.locator('#f-email').fill(email);await p.locator('#f-password').fill(password);await p.locator('button[type=submit]').click();await p.locator('#custom-desk .desk-nav').waitFor();return p}
 const custom=await login(email);assert.deepEqual(await custom.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['address','profile'])
 const form=custom.locator('#desk-address-form');await form.waitFor();await form.getByText('Сначала выберите позицию номенклатуры.',{exact:true}).waitFor()
 const chooseVariant=async(q='UI-WH-BLUE')=>{await form.locator('[name=variant_q]').fill(q);await form.locator('[data-address-search]').click();await form.locator('[data-address-variant="'+v.id+'"]').click()}
 const chooseRef=async(key,ref)=>{const slot=form.locator('[data-address-slot="'+key+'"]');await slot.locator('[name=cell_ref]').fill(ref);await slot.locator('[data-find-cell]').click();await slot.locator('[data-clear-slot]').waitFor()}
 const fill=async(amount,reason)=>{await form.locator('[name=amount]').fill(amount);await form.locator('[name=reason]').fill(reason)}
 await chooseVariant('0000000012348');await form.getByText('Проверьте выбранные ячейки, чтобы увидеть доступное количество.',{exact:true}).waitFor();await form.getByRole('button',{name:'Проверить ячейку',exact:true}).waitFor()
 // Paste a QR link without following it. It only selects an existing active cell.
 await chooseRef('to','https://synthetic.example/#/storage/'+a.uid+'?shop=shop')
 assert.equal(position(a).quantity_minor,0);assert.match(await form.innerText(),/20 кг/)
 await fill('10','Фактически размещено');await form.locator('[type=submit]').click();await form.locator('[data-address-error]:visible').waitFor();assert.equal(position(a).quantity_minor,0)
 await form.locator('[name=confirmed]').check();await shot(custom,'warehouse-place-mobile-dark')
 const endpoint=f.server.base+'/api/custom-workspace/warehouse/commands';let frozen=null
 await custom.context().route(endpoint,async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));frozen=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),201);await route.fulfill({status:504,contentType:'application/json',body:'{}'})},{times:1})
 await form.locator('[type=submit]').click();await custom.locator('[data-address-retry]').waitFor();assert.equal(position(a).quantity_minor,10000)
 const stored=await custom.evaluate(()=>JSON.parse(sessionStorage.getItem('eskiz-custom-address-pending-v1')));assert.deepEqual(stored.body,frozen);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-order-pending-v1')),null)
 custom.once('dialog',dialog=>dialog.accept());await custom.reload();await custom.locator('[data-address-retry]').waitFor();assert.equal(position(a).quantity_minor,10000)
 let replay=null;await custom.context().route(endpoint,async route=>{assert(appRequestAllowed(route.request().url(),f.server.base));replay=route.request().postDataJSON();const response=await route.fetch({maxRedirects:0});assert.equal(response.status(),200);await route.fulfill({response})},{times:1})
 await custom.locator('[data-address-retry]').click();await custom.locator('[data-address-new]').waitFor();assert.deepEqual(replay,frozen);assert.equal(position(a).quantity_minor,10000);assert.equal(await custom.evaluate(()=>sessionStorage.getItem('eskiz-custom-address-pending-v1')),null)
 await custom.locator('[data-address-new]').click();await form.locator('[name=kind]').selectOption('move');await chooseVariant();await chooseRef('from',a.uid)
 // List destination cells filtered by exact source warehouse.
 const to=form.locator('[data-address-slot=to]');await to.locator('[data-list-cells]').click();await to.locator('[data-cell-choice="'+b.uid+'"]').waitFor();assert.equal(await to.locator('[data-cell-choice="'+c.uid+'"]').count(),0)
 await to.locator('[data-cell-choice="'+b.uid+'"]').click();await to.locator('[data-clear-slot]').waitFor();await fill('4','Фактически перенесено');await form.locator('[name=confirmed]').check();await shot(custom,'warehouse-move-mobile')
 await form.locator('[type=submit]').click();await custom.locator('[data-address-new]').waitFor();assert.equal(position(a).quantity_minor,6000);assert.equal(position(b).quantity_minor,4000)
 await custom.locator('[data-address-new]').click();await form.locator('[name=kind]').selectOption('remove');await chooseVariant();await chooseRef('from',b.uid)
 await f.expect(201,'/storage/commands',{kind:'remove',request_id:randomUUID(),variant_id:v.id,quantity_minor:1000,from_uid:b.uid,from_revision:1,reason:'Synthetic concurrent change'})
 await fill('4','Фактическое снятие');await form.locator('[name=confirmed]').check();await form.locator('[type=submit]').click();await form.locator('[data-address-error]:visible').waitFor();assert.match(await form.locator('[data-address-error]').innerText(),/Остатки изменились.*Проверить ячейку/);await form.getByText('Проверьте выбранные ячейки, чтобы увидеть доступное количество.',{exact:true}).waitFor();assert.equal(position(b).quantity_minor,3000);assert.equal(await form.locator('[name=confirmed]').isChecked(),false)
 await chooseRef('from',b.uid);await fill('3','Фактически снято с адреса');await form.locator('[name=confirmed]').check();await form.locator('[type=submit]').click();await custom.locator('[data-address-new]').waitFor();assert.equal(position(b).quantity_minor,0);assert.deepEqual(snapshot(),before)
 const commandCount=f.db.prepare('SELECT count(*) n FROM storage_commands').get().n
 await custom.goto(f.server.base+'/custom-workspace#/storage/'+a.uid+'?shop=shop')
 await custom.getByText('Содержимое выбранной ячейки',{exact:true}).waitFor()
 await custom.locator('[data-scan-variant="'+v.id+'"]').waitFor();await shot(custom,'warehouse-qr-contents-mobile')
 await custom.locator('[data-scan-variant="'+v.id+'"]').click();assert.equal(f.db.prepare('SELECT count(*) n FROM storage_commands').get().n,commandCount)
 assert.equal(await custom.locator('#desk-address-form [name=confirmed]').isChecked(),false)
 const read=await login(reader.email,'light',false);assert.deepEqual(await read.locator('[data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab)),['cells','profile']);assert.equal(await read.locator('#desk-address-form').count(),0);assert.equal(await read.evaluate(async()=> (await fetch('/api/custom-workspace/warehouse/variants?q=UI-WH')).status),403)
 // Direct storage QR hash can select a cell in a read-only workspace; never writes.
 await read.goto(f.server.base+'/custom-workspace#/storage/'+a.uid+'?shop=shop');await read.getByText('UI-WH-BLUE',{exact:true}).waitFor();await shot(read,'warehouse-read-desktop-light')
 const mixed=await login(dual.email,'light',false),scope=await mixed.evaluate(async()=> (await (await fetch('/api/auth/me')).json()).draft_scope)
 assert.match(scope,/^[A-Za-z0-9_-]{43}$/)
 // Seed synthetic pending entries for independent feature namespaces; revoke warehouse only.
 await mixed.evaluate(({scope,body,uid})=>{sessionStorage.setItem('eskiz-custom-address-pending-v1',JSON.stringify({scope,body}));sessionStorage.setItem('eskiz-custom-order-pending-v1',JSON.stringify({scope,body:{request_id:'synthetic-order-0001',contact_uid:uid,line_sizes:[]}}))},{scope,body:stored.body,uid:'a'.repeat(32)})
 const r=await fetch(f.server.base+'/api/custom-access/roles/'+dual.role.id,{method:'PATCH',headers:{Cookie:f.owner,'Content-Type':'application/json'},body:JSON.stringify({revision:dual.role.revision,name:dual.role.name,grants:dual.role.grants.filter(g=>g.id!=='warehouse.address.work')})});assert.equal(r.status,200)
 await mixed.context().clearCookies();await mixed.goto(f.server.base+'/login');await mixed.locator('#f-email').fill(dual.email);await mixed.locator('#f-password').fill(password);await mixed.locator('button[type=submit]').click();await mixed.locator('#custom-desk .desk-nav').waitFor()
 const after=await mixed.evaluate(async()=>({me:await (await fetch('/api/auth/me')).json(),address:sessionStorage.getItem('eskiz-custom-address-pending-v1'),order:sessionStorage.getItem('eskiz-custom-order-pending-v1')}))
 assert.equal(after.me.draft_scope,scope);assert.equal(after.address,null);assert(after.order);assert.equal(await mixed.locator('[data-tab=address]').count(),0);assert.equal(await mixed.locator('[data-tab=new-order]').count(),1)
 assert(await custom.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2))
 for(const {iso,errors} of contexts){await iso.waitForIdle();assert.deepEqual(errors,[])}assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS warehouse owner grants, QR reference no write, decimal place lost ack reload replay, move same warehouse, stale removal check, remove without physical effects, read-only and dual grant pending isolation')
}finally{for(const {context,iso} of contexts){await iso.close();await context.close()}await browser.close();await f.close()}
