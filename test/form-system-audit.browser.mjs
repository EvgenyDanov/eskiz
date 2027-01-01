/** Inventory real UI controls and modal layouts on isolated synthetic data. */
import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {addWorkloadFixture} from './helpers/production-workload-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const report=[],output=process.env.PSC_FORM_AUDIT_OUTPUT
if(output)mkdirSync(output,{recursive:true})
const saveReport=()=>{if(output)writeFileSync(join(output,'report.json'),JSON.stringify(report,null,2))}
const fixture=await makeStatsFixture();let browser
function audit(){
 const show=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).opacity!=='0'&&!e.closest('[hidden]')&&!(e.closest('details:not([open])')&&!e.closest('summary'))
 const sub=(e)=>{for(let p=e.parentElement;p&&p!==document.body;p=p.parentElement){const s=getComputedStyle(p);if(/auto|scroll/.test(s.overflowX)&&p.scrollWidth>p.clientWidth+3&&p.getBoundingClientRect().right<=innerWidth+3)return true}return false}
 const scope=document.querySelector('.modal')||document.getElementById('view')||document.body
 const d=(e)=>({id:e.id,tag:e.tagName.toLowerCase(),name:e.name||'',type:e.type||'',class:String(e.className).slice(0,90)})
 const nodes=[...scope.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(show)
 const controls=nodes.map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);const aria=(e.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent?.trim()).filter(Boolean).join(' ');const label=[...(e.labels||[])].map(l=>l.innerText.trim()).filter(Boolean).join(' ')||e.getAttribute('aria-label')||aria||e.title||'';return {...d(e),label:label.slice(0,100),placeholder:!!e.placeholder,readonly:e.readOnly,disabled:e.disabled,w:Math.round(r.width),h:Math.round(r.height),font:parseFloat(s.fontSize),outside:!sub(e)&&(r.left < -3||r.right>innerWidth+3),visibleField:e.matches('.input'),hiddenByAncestor:!show(e)}})
 const bad=[...scope.querySelectorAll('button,a.btn,label,.lbl,h2,h3,fieldset')].filter(show).filter(e=>!e.closest('thead')).filter(e=>{const r=e.getBoundingClientRect();return !sub(e)&&r.width>1&&(r.left<-3||r.right>innerWidth+3)}).slice(0,30).map(d)
 const m=document.querySelector('.modal'),h=m?.querySelector('.modal-h'),b=m?.querySelector('.modal-b'),f=m?.querySelector('.modal-f')
 const box=e=>{if(!e)return null;const r=e.getBoundingClientRect();return{top:Math.round(r.top),bottom:Math.round(r.bottom),height:Math.round(r.height),width:Math.round(r.width),scroll:e.scrollHeight,client:e.clientHeight}}
 return {title:document.querySelector('#page-title')?.textContent,error:!!document.querySelector('#route-retry'),width:innerWidth,doc:document.documentElement.scrollWidth,controls,overflow:bad,modal:m?{name:m.className,header:box(h),body:box(b),footer:box(f),focus:d(document.activeElement),box:box(m)}:null}
}
try{
 const {current}=await addWorkloadFixture(fixture)
 fixture.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 fixture.db.prepare("INSERT INTO settings(key,value) VALUES('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const wh=(await fixture.expect(201,'/inventory/warehouses',{code:'FORM-WH',name:'Склад проверки форм'})).warehouse
 await fixture.expect(201,'/inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Синтетический остаток',lines:[{warehouse_id:wh.id,variant_id:fixture.variant.id,quantity_minor:31,revision:0}]})
 const bin=(await fixture.expect(201,'/storage/locations',{kind:'bin',code:'FORM-01',name:'Ячейка проверки форм',parent_uid:null,warehouse_id:wh.id})).location
 const getId=table=>fixture.db.prepare(`SELECT id FROM ${table} ORDER BY id LIMIT 1`).get()?.id
 const job=getId('jobs'),invoice=getId('invoices'),contact=getId('contacts'),estimate=getId('estimates')
 browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,chromiumSandbox:false})
 const configurations=[[360,'ru','light','owner'],[390,'en','dark','owner'],[1440,'ru','dark','owner'],[1440,'en','light','manager']]
 for(const [width,lang,theme,role] of configurations.filter(([w,l])=>!process.env.PSC_FORM_AUDIT_MATRIX||process.env.PSC_FORM_AUDIT_MATRIX.includes(w+'-'+l))){
  const context=await browser.newContext({viewport:{width,height:width<500?844:920},isMobile:width<500,hasTouch:width<500,colorScheme:theme,locale:lang==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,fixture.server.base,evidence),p=await context.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(redact(e.message,fixture.secrets)))
  const cookie=role==='owner'?fixture.owner:fixture.manager.cookie
  await context.addCookies([{name:'psc_session',value:cookie.match(/psc_session=([^;]+)/)[1],url:fixture.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
  try{
   await p.goto(fixture.server.base+'/#/');await p.locator('#view .daily-workspace').waitFor();await iso.waitForIdle({quietMs:300,timeoutMs:10000})
   const destinations=await p.evaluate(async()=>{const {destinationsFor}=await import('/js/shared/workspace-navigation.js');return destinationsFor(window.__me,false).map(x=>x.href)})
   const extra=['/do/job','/do/estimate','/do/mockup','/do/invoice','/invoices/new','/document-forms','/modules','/profile','/branding','/matrices','/production-demands/detached','/costing/settings','/invoices/upd-register',...(job?['/work-order/job/'+job,'/jobs/'+job,'/production/jobs/'+job,'/production-demands/job/'+job,'/costing/jobs/'+job,`/jobs/${job}/mockup`]:[]),...(invoice?['/invoices/'+invoice,'/invoices/'+invoice+'/print-forms']:[]),...(contact?['/contacts/'+contact]:[]),...(estimate?['/work-order/estimate/'+estimate,'/estimates/'+estimate,'/estimates/'+estimate+'/edit']:[]),'/storage/'+bin.uid,'/catalog/items/'+fixture.variant.item_id,'/production-execution/'+current.d.uid]
   const routes=[...new Set([...destinations,...extra])].filter(x=>!x.endsWith('/undefined'))
   const menus={'/':'#new-trigger','/contacts':'#new-c','/catalog':'[data-cat-action=add]','/team':'#team-add','/team/departments':'[data-ca-add]',['/storage/'+bin.uid]:'[data-storage-action=rename]','/inventory':'[data-action=opening-import]','/quarantine':'#q-new','/warehouse-transfers':'#wt-new','/pricing':'#rate-wizard','/products':'#g-add','/matrices':'#mx-new-blank'} // safe opens only; no form submits
   for(const path of routes){
    if(process.env.PSC_FORM_AUDIT_LIMIT&&!process.env.PSC_FORM_AUDIT_LIMIT.split(',').includes(path))continue
    await p.goto(fixture.server.base+'/#'+path);await p.locator('#view').waitFor({state:'attached'});await iso.waitForIdle({quietMs:310,timeoutMs:12000})
    const e=await p.evaluate(audit);report.push({width,lang,theme,role,path,...e})
    if(output&&(e.overflow.length||e.controls.some(x=>x.outside)))await p.screenshot({path:join(output,`${width}-${lang}-${path.replace(/[^\w]+/g,'_')}.png`),animations:'disabled'})
    if(path==='/inventory'&&await p.locator('.inv-tools>summary').isVisible())await p.locator('.inv-tools>summary').click()
    const menu=menus[path]
    if(menu){const trigger=p.locator(menu).first();if(await trigger.isVisible().catch(()=>false)){
      await trigger.click();await iso.waitForIdle({quietMs:280,timeoutMs:10000})
      if(await p.locator('.modal').isVisible()){const q=await p.evaluate(audit);report.push({width,lang,theme,role,path,dialog:menu,...q});if(output)await p.screenshot({path:join(output,`${width}-${lang}-${path.replace(/[^\w]+/g,'_')}-dialog.png`),animations:'disabled'});if(process.env.PSC_FORM_AUDIT_ASSERT==='1'&&path==='/pricing'){assert(q.controls.every(c=>!!c.label),'rate fields must be named');assert(q.modal.footer.bottom<= (width<500?844:920)+2,'rate save outside viewport');assert(await p.locator('#apply-rate').isDisabled(),'example values must not be silently applied');for(const [id,value] of Object.entries({rent:1000,wages:1000,other:0,owner:0,staff:2,hours:40}))await p.locator('#rate-'+id).fill(String(value));assert(await p.locator('#apply-rate').isEnabled());assert.equal(await p.locator('.rate-big').evaluate(async n=>{const {money}=await import('/js/core.js');return n.firstChild.textContent===money(6)}),true,'preview must display the exact rounded amount that would be applied')}await p.keyboard.press('Escape');await p.locator('.modal').waitFor({state:'detached'})}
    }}
    if(path==='/pricing'){
      await p.locator('#rate-wizard').waitFor()
      if(process.env.PSC_FORM_AUDIT_ASSERT==='1'){
        assert.equal(await p.locator('.pm-group').count(),2)
        assert((await p.locator('.pm-controls label[for=pm-garment]').textContent()).includes('₽'))
        assert(await p.locator('.pm-controls :is(input,select)').evaluateAll(nodes=>nodes.every(n=>n.labels.length>0&&n.getAttribute('aria-describedby'))))
        assert(e.overflow.length===0,'pricing toolbar overflow')
        const slow='**/api/pricing/matrix?*'
        const delay=async route=>{if(new URL(route.request().url()).searchParams.get('garment')==='123')await new Promise(r=>setTimeout(r,500));await route.fallback()}
        await p.route(slow,delay)
        try{
          const before=await p.locator('.pm-price').first().textContent()
          await p.locator('#pm-garment').fill('123');await p.locator('#pm-markup').focus();await p.locator('#pm-markup').fill('2.5');await p.locator('#pm-rate').focus()
          await iso.waitForIdle({quietMs:700,timeoutMs:10000})
          assert(await p.locator('#pm-rate').evaluate(n=>n===document.activeElement),'recalculation replaced a focused field')
          assert.equal(await p.locator('#pm-markup').inputValue(),'2.5');assert.equal(await p.locator('#pm-garment').inputValue(),'123')
          assert.notEqual(await p.locator('.pm-price').first().textContent(),before)
          const expected=await p.evaluate(async()=>{const {money}=await import('/js/core.js');const q=new URLSearchParams([...document.querySelectorAll('.pm-controls [name]')].map(n=>[n.name,n.value]));const r=await fetch('/api/pricing/matrix?'+q);return money((await r.json()).matrix.rows[0].cells[0].perPiece)})
          assert.equal(await p.locator('.pm-price').first().textContent(),expected,'stale preview replaced latest price')
        }finally{await p.unroute(slow,delay)}
      }
      if(output)await p.screenshot({path:join(output,`${width}-${lang}-pricing-screen.png`),animations:'disabled'})
      for(const chart of ['embroidery','dtf','book']){
        await p.locator(`#pm-tabs [data-c=${chart}]`).click();await iso.waitForIdle({quietMs:400,timeoutMs:10000})
        const a=await p.evaluate(audit);report.push({width,lang,theme,role,path:'/pricing',chart,...a})
        if(process.env.PSC_FORM_AUDIT_ASSERT==='1'&&chart!=='book')assert(await p.locator('.pm-controls :is(input,select)').evaluateAll(nodes=>nodes.length>0&&nodes.every(n=>n.labels.length>0&&n.getAttribute('aria-describedby'))))
        if(process.env.PSC_FORM_AUDIT_ASSERT==='1'&&chart==='book')assert(await p.locator('.pb-svc :is(input,select)').evaluateAll(nodes=>nodes.length>0&&nodes.every(n=>n.labels.length>0)))
      }
      await p.locator('#pm-tabs [data-c=screen]').click();await iso.waitForIdle({quietMs:300,timeoutMs:10000})
    }
   }
   // The exact production modal helper used by every ordinary dialog. No real orders mutated.
   await p.goto(fixture.server.base+'/#/');await p.locator('.daily-workspace').waitFor();await iso.waitForIdle({quietMs:300,timeoutMs:10000})
   await p.evaluate(async()=>{const {modal}=await import('/js/core.js');modal({title:'Контроль длинной формы / Long form',body:`<input type="hidden" name="technical" value="1"><button disabled type="button">Недоступно</button><details><summary>Дополнительные данные</summary><input class="input" id="hidden-field"></details><div class="field"><label for="audit-first">Первое поле / First field</label><input id="audit-first" class="input"></div>${Array.from({length:16},(_,i)=>`<div class="field"><label for="test-${i}">Данные документа и реквизиты ${i+1}</label><input class="input" id="test-${i}"></div>`).join('')}<div class="grid3"><div class="field"><label for="audit-sel">Вариант / Choice</label><select class="input" id="audit-sel"><option>${'Длинное описание '.repeat(15)}</option></select></div><div class="field"><label for="audit-qty">Количество</label><input class="input" id="audit-qty" inputmode="numeric"></div><div class="field"><label for="audit-ro">Только чтение</label><input class="input" id="audit-ro" readonly value="ABC"></div></div>`,footer:'<button data-close class="btn ghost">Отмена</button><button class="btn" type="button">Сохранить документ и закрыть окно</button>'})})
   const e=await p.evaluate(audit);report.push({width,lang,theme,role,path:'synthetic-modal-contract',...e});if(output)await p.screenshot({path:join(output,`${width}-${lang}-synthetic-modal.png`),animations:'disabled'})
   if(process.env.PSC_FORM_AUDIT_ASSERT==='1'){
     assert.equal(e.modal.focus.id,'audit-first','hidden or disabled first control captured focus')
     assert(e.modal.footer.bottom<= (width<500?844:920)+2,'save not visible in long dialog')
     assert.equal(e.overflow.length,0);assert(e.controls.every(c=>!c.outside));assert(e.modal.body.scroll>e.modal.body.client)
     const first=p.locator('#audit-first');await first.focus();await p.keyboard.press('Shift+Tab');assert.equal(await p.evaluate(()=>document.activeElement.tagName),'SUMMARY','native summary should participate in tab order')
     await p.keyboard.press('Shift+Tab');assert(await p.locator('.modal-h .x').evaluate(e=>e===document.activeElement));await p.keyboard.press('Shift+Tab');assert.equal(await p.evaluate(()=>document.activeElement.textContent),'Сохранить документ и закрыть окно')
     await p.keyboard.press('Tab');assert(await p.locator('.modal-h .x').evaluate(e=>e===document.activeElement))
     await p.locator('#test-15').focus();await p.locator('#audit-qty').focus();assert(await p.locator('#audit-qty').evaluate(e=>{const r=e.getBoundingClientRect(),b=e.closest('.modal-b').getBoundingClientRect();return r.top>=b.top-2&&r.bottom<=b.bottom+2}),'focused field hidden behind action bar')
   }
   await p.keyboard.press('Escape');await p.locator('.modal').waitFor({state:'detached'});
   if(process.env.PSC_FORM_AUDIT_ASSERT==='1'){
     await p.locator('#new-trigger').focus()
     await p.evaluate(async()=>{const {modal}=await import('/js/core.js');modal({title:'No typed fields',body:'<p>Confirmation only</p>',footer:'<button data-close class="btn">Cancel</button>'})})
     assert(await p.locator('.modal-h .x').evaluate(n=>n===document.activeElement));await p.keyboard.press('Escape');assert(await p.locator('#new-trigger').evaluate(n=>n===document.activeElement))
     await p.evaluate(async()=>{const {modal}=await import('/js/core.js');modal({title:'Explicit selection',body:'<input class="input" id="audit-a"><input class="input" id="audit-b">',onMount:bg=>bg.querySelector('#audit-b').focus()})})
     assert(await p.locator('#audit-b').evaluate(n=>n===document.activeElement));await p.keyboard.press('Escape')
   }
   console.log('Audited',width,lang,theme,role,routes.length,'routes');saveReport()
  }finally{await iso.waitForIdle();await iso.close();assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])}
 }
}finally{saveReport();await browser?.close();await fixture.close()}
console.log(report.length,'states measured')
