/** Actual inventory UI on an isolated synthetic demo; never contacts an external service. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,basename} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from '../helpers/http-test-server.mjs'
import {isolateBrowser,redact} from './isolation.mjs'
const root=new URL('../..',import.meta.url),temp=mkdtempSync(join(tmpdir(),'eskiz-inventory-browser-')),dest=join(temp,'demo')
const pw=await import(process.env.ESKIZ_PLAYWRIGHT_PATH?pathToFileURL(process.env.ESKIZ_PLAYWRIGHT_PATH).href:'playwright'), chromium=pw.chromium??pw.default?.chromium
let server,browser,guard,staffGuard
const secrets=[],evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},jsErrors=[]
try{
 server=await createHttpTestServer()
 const p=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
 assert.equal(p.status,0,'demo preparation failed')
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),txt=readFileSync(join(dest,'LOGIN.txt'),'utf8'),ownerEmail=txt.match(/^Email: (.+)$/m)?.[1]?.trim(),ownerPassword=txt.match(/^Password: (.+)$/m)?.[1]?.trim()
 assert(ownerEmail&&ownerPassword);secrets.push(ownerPassword,env.PSC_SECRET)
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const request=(path,{method='GET',cookie,body}={})=>fetch(server.base+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
 const signIn=async(email,password)=>{const r=await request('/api/auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);const c=r.headers.getSetCookie().find(c=>c.startsWith('psc_session='))?.split(';')[0];assert(c);secrets.push(c,c.slice('psc_session='.length));return c}
 const ownerCookie=await signIn(ownerEmail,ownerPassword)
 const staff={role:'staff',name:'Сотрудник склада',email:'inventory-staff@example.test',password:'Synthetic-inventory-staff-88'},manager={role:'manager',name:'Руководитель склада',email:'inventory-manager@example.test',password:'Synthetic-inventory-manager-88'}
 for(const m of [manager,staff]){secrets.push(m.password);assert.equal((await request('/api/members',{method:'POST',cookie:ownerCookie,body:m})).status,200);m.cookie=await signIn(m.email,m.password)}
 browser=await chromium.launch(process.env.ESKIZ_CHROMIUM_PATH?{executablePath:process.env.ESKIZ_CHROMIUM_PATH,headless:true}:{channel:'chrome',headless:true,chromiumSandbox:true})
 const ctx=await browser.newContext({viewport:{width:1440,height:960},locale:'ru-RU',serviceWorkers:'block'});guard=await isolateBrowser(ctx,server.base,evidence)
 await ctx.addCookies([{name:'psc_session',value:manager.cookie.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}]);await ctx.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'));const page=await ctx.newPage();page.on('pageerror',e=>jsErrors.push(e.message))
 await page.goto(server.base+'/#/production');await page.locator('#nav [data-nav-section=warehouse]').click();await page.locator('.inv-tabs').waitFor();
 const action=a=>page.locator(`[data-action="${a}"]`), tab=async k=>{await page.locator(`[data-tab="${k}"]`).click();await page.locator(`[data-tab="${k}"][aria-selected=true]`).waitFor()}
 const form=page.locator('#inv-dialog-form'), fill=async v=>{for(const [key,val] of Object.entries(v))await form.locator(`[name="${key}"]`).fill(val)}, select=async(k,v)=>form.locator(`[name="${k}"]`).selectOption(v)
 const submit=async(status=201)=>{const res=page.waitForResponse(r=>r.request().method()!=='GET'&&new URL(r.url()).pathname.startsWith('/api/inventory/'));await page.locator('button[form="inv-dialog-form"]').click();assert.equal((await res).status(),status);await form.waitFor({state:'detached'});await page.locator('.inv-tabs').waitFor()}
 await tab('catalog');await action('add-item').click();await fill({article:'TEST-YARN',name:'Тестовая пряжа <a>'});await select('kind','raw_material');await select('unit','kg');await select('precision','3');await select('supply_mode','mixed');await submit();assert.equal(await page.locator('.inv-row a').count(),0,'item name must be escaped');await action('choose-item').click();await action('add-variant').click();await fill({sku:'TEST-YARN-BLUE'});await form.locator('#inv-param-add').click();await fill({paramKey:'Состав',paramValue:'Хлопок'});await submit();await page.getByText('Состав: Хлопок',{exact:true}).waitFor();
 for(const [code,name] of [['A','Основной'],['B','Резервный']]){await action('add-warehouse').click();await fill({code,name});await submit()}
 const read=async path=>{const r=await request(path,{cookie:manager.cookie});assert.equal(r.status,200);return r.json()},cat=await read('/api/inventory/catalog'),item=cat.items.find(x=>x.article==='TEST-YARN'),variant=item.variants[0],whA=cat.warehouses.find(x=>x.code==='A'),whB=cat.warehouses.find(x=>x.code==='B');
 const choose=async(k,val)=>{await page.locator(`.inventory select[name="${k}"]`).selectOption(String(val));await page.locator('.inv-tabs').waitFor();await page.waitForFunction(([k,val])=>document.querySelector('.inventory select[name="'+k+'"]')?.value===String(val),[k,val])}
 const balance=async(w)=>{await tab('balances');await choose('item',item.id);await choose('variant',variant.id);await choose('warehouse',w.id);await page.locator('#inv-selected').waitFor()}
 const doc=async(kind,q,reason,dest)=>{await action('movement').click();await select('kind',kind);if(dest){await select('destination',String(dest.id));await page.locator('#inv-dest-balance').filter({hasText:'Учтённый остаток'}).waitFor()}await fill({quantity:q,reason});await submit();await page.locator('.inv-row').filter({hasText:reason}).waitFor();if(kind==='receipt'){
 // Receipt is already recorded; the separate guided placement is an optional physical action.
 await page.locator('.rp').waitFor();assert.match(await page.locator('.rp').innerText(),/Складской остаток уже увеличен/)
 await page.locator('.modal-f [data-close]').click();await page.locator('.rp').waitFor({state:'detached'})
 }}
 const getPosition=async(w)=>read(`/api/inventory/position?warehouse_id=${w.id}&variant_id=${variant.id}`)
 await balance(whA);await page.locator('#inv-selected .inv-unknown').waitFor();assert.equal((await getPosition(whA)).quantity_minor,null);await doc('opening','2,125','opening-A');assert.equal((await getPosition(whA)).quantity_minor,2125)
 await balance(whA);await action('movement').click();await select('kind','transfer');await select('destination',String(whB.id));await page.locator('#inv-dest-balance').filter({hasText:'требуется начальный остаток'}).waitFor();await fill({quantity:'1',reason:'unknown destination'});await page.locator('button[form="inv-dialog-form"]').click();await form.locator('.inv-error').filter({hasText:'требуется начальный остаток'}).waitFor();assert.equal((await getPosition(whA)).quantity_minor,2125);assert.equal((await getPosition(whB)).quantity_minor,null);await page.locator('.modal-f [data-close]').click();await form.waitFor({state:'detached'});
 await balance(whB);await page.locator('#inv-selected .inv-unknown').waitFor();await doc('opening','0','opening-B');assert.equal((await getPosition(whB)).quantity_minor,0);await balance(whB);assert.equal(await page.locator('#inv-selected .inv-unknown').count(),0);assert.match(await page.locator('#inv-selected .inv-amount').innerText(),/^0\s/)
 await balance(whA);await action('movement').click();await select('kind','receipt');await fill({quantity:'0,0001',reason:'invalid precision'});await page.locator('button[form="inv-dialog-form"]').click();await form.locator('.inv-error').filter({hasText:'допустимой точностью'}).waitFor();assert.equal((await getPosition(whA)).quantity_minor,2125);await fill({quantity:'0,875',reason:'receipt-A'});await submit();assert.equal((await getPosition(whA)).quantity_minor,3000)
 await page.locator('.rp').waitFor();await page.locator('.modal-f [data-close]').click();await page.locator('.rp').waitFor({state:'detached'})
 await balance(whA);await doc('issue','0,5','issue-A');assert.equal((await getPosition(whA)).quantity_minor,2500)
 await balance(whA);await doc('transfer','1,25','transfer-A-B',whB);assert.equal((await getPosition(whA)).quantity_minor,1250);assert.equal((await getPosition(whB)).quantity_minor,1250)
 await page.locator('article').filter({hasText:'transfer-A-B'}).locator('[data-action="reverse"]').click();await fill({reason:'reverse-transfer'});await submit();assert.equal((await getPosition(whA)).quantity_minor,2500);assert.equal((await getPosition(whB)).quantity_minor,0)
 await balance(whA);await doc('stocktake','0','count-A');assert.equal((await getPosition(whA)).quantity_minor,0)
 await page.locator('article').filter({hasText:'count-A'}).waitFor();console.log('manager: catalogue and variant fields, two warehouses, unknown and factual zero, decimal validation, all five movements and reversal OK')
 await page.setViewportSize({width:390,height:844});await page.reload();await page.locator('.inv-tabs').waitFor();assert.ok(await page.locator('.inventory').evaluate(e=>e.scrollWidth<=e.clientWidth+2));await tab('catalog');assert.ok(await page.locator('.inventory').evaluate(e=>e.scrollWidth<=e.clientWidth+2));await guard.waitForIdle({quietMs:500,timeoutMs:10000});await guard.close();guard=null;console.log('manager: mobile 390px no inventory overflow')
 const sc=await browser.newContext({viewport:{width:390,height:844},locale:'ru-RU',serviceWorkers:'block'});staffGuard=await isolateBrowser(sc,server.base,evidence);await sc.addCookies([{name:'psc_session',value:staff.cookie.slice('psc_session='.length),url:server.base,httpOnly:true,sameSite:'Lax'}]);await sc.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'));const sp=await sc.newPage();sp.on('pageerror',e=>jsErrors.push(e.message));await sp.goto(server.base+'/#/inventory');await sp.locator('.inv-readonly').waitFor();assert.equal(await sp.locator('[data-action="movement"]').count(),0);await sp.locator('[data-tab="catalog"]').click();await sp.getByText('Тестовая пряжа <a>',{exact:true}).waitFor();assert.equal(await sp.locator('[data-action^="add-"],[data-action^="edit-"]').count(),0);await sp.locator('[data-tab="journal"]').click();await sp.locator('article').filter({hasText:'count-A'}).waitFor();assert.equal(await sp.locator('[data-action="reverse"]').count(),0);assert.ok(await sp.locator('.inventory').evaluate(e=>e.scrollWidth<=e.clientWidth+2));await staffGuard.waitForIdle({quietMs:500,timeoutMs:10000});await staffGuard.close();staffGuard=null;console.log('staff: real stock/journal readable, writes hidden; mobile accessible')
 assert.deepEqual(jsErrors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await guard?.close();await staffGuard?.close();await browser?.close();await server?.close();const absolute=realpathSync(temp);assert.equal(dirname(absolute),realpathSync(tmpdir()));assert(basename(absolute).startsWith('eskiz-inventory-browser-'));rmSync(absolute,{recursive:true,force:true})}
