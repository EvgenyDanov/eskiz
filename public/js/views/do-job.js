import { icon,api,$,esc,setPage,toast,go,formData,guardLeave,confirmModal,routeToken,routeIsCurrent,shopNumber,shopLocale,fmtDate } from '../core.js'
import { t as T,th as H,localizeErrorMessage } from '../i18n.js'
import { lineIssues,addressIssue,mountOrderFeedback,orderFeedbackT,orderLineCount } from './order-form-feedback.js'
import { jobLineT } from './job-line-editor.js'

const e=esc, n=(k,f,v)=>T('board.createPage.'+k,f,v), h=(k,f,v)=>e(n(k,f,v))
const L=(k,v)=>e(jobLineT(k,v))
const F=(k,f,v)=>orderFeedbackT(k,f,v)
const techniques=[['Screen Print','press'],['DTF Transfer','dtf'],['Embroidery','embroidery'],['UV DTF','uvdtf'],['Vinyl','vinyl'],['Patch','patch'],['Laser','laser'],['Promo','promo'],['Sublimation','sublimation']]
const options=(selected='',blank=true)=>`${blank?`<option value="">${h('chooseTechnique','Not specified')}</option>`:''}${techniques.map(([v,k])=>`<option value="${v}"${v===selected?' selected':''}>${H('board.'+k,v)}</option>`).join('')}`
const textInput=(id,name,label,extra='')=>`<label class="oc-field" for="${id}"><span>${label}</span><input class="input" id="${id}" name="${name}" ${extra}></label>`
const textArea=(id,name,label,max=0)=>`<label class="oc-field" for="${id}"><span>${label}</span><textarea class="input" id="${id}" name="${name}" rows="3" ${max?'maxlength="'+max+'"':''}></textarea></label>`
// Search across identity fields by words; a pasted/formatted phone number
// may contain different separators than the saved contact.
export const matchesOrderCustomer=(c,query)=>{
 const needle=String(query||'').trim().toLocaleLowerCase()
 if(!needle)return true
 const fields=[c.name,c.company,c.email,c.phone].map(x=>String(x||'').toLocaleLowerCase())
 const digits=needle.replace(/\D/g,'')
 if(digits.length>=3&&/^[+\d\s().-]+$/.test(needle)&&fields[3].replace(/\D/g,'').includes(digits))return true
 return needle.split(/\s+/).every(word=>fields.some(field=>field.includes(word)))
}
const blank=()=>({description:'',garment:'',sku:'',style:'',color:'',garment_color:'',decoration:'',detail:'',catalog_variant_id:null,variantLabel:'',counts:[{size:'',quantity:''}]})
const meaningful=r=>r.catalog_variant_id!==null||['description','garment','sku','style','color','garment_color','decoration','detail'].some(k=>r[k].trim())||r.counts.some(c=>c.size.trim()||c.quantity.trim())
const makeRequestId=()=>{
 const a=new Uint8Array(16);crypto.getRandomValues(a);a[6]=(a[6]&15)|64;a[8]=(a[8]&63)|128
 const hex=Array.from(a,x=>x.toString(16).padStart(2,'0')).join('')
 return hex.replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5')
}
let activePage=null
if(typeof window!=='undefined')window.addEventListener('beforeunload',event=>{
 if(activePage?.alive()&&activePage.hasWork()){event.preventDefault();event.returnValue=''}
})

export async function doJobView(){
 // A realtime repaint must not replace the live page or its leave guard.
 if(activePage?.alive())return
 const token=routeToken(),manager=window.__me?.can_manage===true
 setPage(T('board.newJob','New order'),'',`<a href="#/board">${H('board.jobBoard','Orders')}</a> /`)
 const [{contacts},{garments=[]}]=await Promise.all([api.get('/api/contacts'),api.get('/api/products').catch(()=>({garments:[]}))])
 if(!routeIsCurrent(token)||location.hash.split('?')[0]!=='#/do/job')return
 $('#view').innerHTML=`<section class="order-create" id="order-create" aria-label="${H('board.newJob','New order')}">
 <form id="order-create-form" novalidate>
  <div class="oc-lead"><div><h1>${H('board.newJob','New order')}</h1><p class="dim">${h('intro','Set the customer, production details and deadline. The order number is assigned when you save.')}</p></div><div class="oc-top-actions"><a class="btn ghost" href="#/board">${H('board.cancel','Cancel')}</a><button type="submit" class="btn primary" data-oc-submit>${H('board.save','Save')}</button></div></div>
  <section id="oc-error" class="order-form-feedback" role="alert" tabindex="-1" hidden></section>
  <fieldset class="oc-main" id="oc-fields"><legend class="sr-only">${h('orderDetails','Order details')}</legend>
   <div class="oc-two oc-header-card">
    <section class="oc-card oc-customer" aria-labelledby="oc-customer-title"><h2 id="oc-customer-title"><span class="oc-index">1</span> ${h('customer','Customer')}</h2><div class="oc-customer-picker">
      <label class="oc-field oc-customer-query" for="job-customer-search"><span>${h('findCustomer','Find customer')}</span><span class="oc-search-input">${icon('search')}<input class="input" type="search" id="job-customer-search" autocomplete="off" aria-describedby="oc-contact-hint"></span><small class="dim" id="oc-contact-hint">${h('searchCustomer','Find by name, company, phone or email')}</small></label>
      <label class="oc-field oc-customer-choice" for="job-customer"><span>${h('chosenCustomer','Selected customer *')}</span><select class="input" id="job-customer" name="contact_id" required></select></label>
      <div class="oc-customer-search-state" hidden><small class="dim" id="oc-contact-count" role="status"></small><button type="button" class="btn ghost sm" id="oc-contact-clear" hidden>${h('clearSearch','Clear search')}</button></div><div class="oc-contact-refresh"><button type="button" class="btn ghost sm" id="oc-contact-refresh">${h('refreshCustomers','Refresh customers')}</button><small class="dim" id="oc-contact-refresh-status" role="status"></small></div><p class="dim oc-contact-meta" id="oc-customer-details"></p></div>
      <details id="job-new-customer" class="oc-disclosure oc-new-customer" ${contacts.length?'':'open'}><summary>${icon('new-contact')} ${H('board.addNewCustomer','Add new customer')}</summary><p class="dim">${H('board.customerInlineHint','Add a customer without losing order details.')}</p>
      <div class="oc-inline-fields">
       ${['name','company','email','phone'].map(k=>`<label class="oc-field" for="job-customer-${k}"><span>${H('contacts.form.'+k,k==='name'?'Name *':k)}</span><input class="input" id="job-customer-${k}" autocomplete="off" maxlength="${{name:160,company:240,email:254,phone:80}[k]}" type="${k==='email'?'email':k==='phone'?'tel':'text'}"></label>`).join('')}
      </div><div class="oc-actions"><button type="button" class="btn" id="add-contact">${H('board.saveNewCustomer','Save and choose customer')}</button><button type="button" class="btn ghost" id="cancel-new-customer">${H('board.cancel','Cancel')}</button></div><p id="job-customer-message" role="status" aria-live="polite"></p></details>
    </section>
    <section class="oc-card oc-order-terms" aria-labelledby="oc-terms-title"><h2 id="oc-terms-title"><span class="oc-index">2</span> ${h('orderDetails','Order details')}</h2>
      ${textInput('job-title','title',H('board.jobTitleRequired','Order title *'),`required placeholder="${H('board.jobPlaceholder','200 tees — 2 color front')}"`)}
      <div class="oc-term-fields"><label class="oc-field" for="job-due-date"><span>${H('board.dueDate','Due date')}</span><input id="job-due-date" name="due_date" class="input" type="date" aria-describedby="oc-due-preview"><small class="dim" id="oc-due-preview" hidden></small></label>${textInput('job-assigned-to','assigned_to',H('board.assignedTo','Assigned to'))}</div>
      <label class="oc-rush"><input type="checkbox" name="rush"> ${H('board.rushJob','Rush order')}</label>
    </section>
   </div>
   <section class="oc-card oc-items" aria-labelledby="oc-items-title"><div class="oc-section-title"><h2 id="oc-items-title"><span class="oc-index">3</span> ${h('items','Items and quantities')}</h2>${manager?`<button class="btn ghost" type="button" id="oc-add-line">+ ${L('add')}</button>`:''}</div>
   ${manager?`<p class="dim oc-items-help">${h('itemsHint','Add one row per model or exact SKU, with sizes and production method. No price, reservation or purchase is created at this stage.')}</p><div id="oc-lines"></div><div class="oc-items-total"><strong id="oc-total" role="status"></strong><button class="btn ghost" type="button" id="oc-add-line-bottom">+ ${L('add')}</button></div>`:''}
   <${manager?'details':'div'} id="job-legacy-fields" class="oc-disclosure oc-legacy">${manager?`<summary>${h('legacy','General details for a draft without exact positions')}</summary><p class="dim">${h('legacyHint','Use only if you are not yet ready to specify individual items. The general model and quantity are not merged with structured positions.')}</p>`:''}
   <div class="oc-legacy-grid">
    ${textInput('job-garment','garment',H('board.garment','Garment'),`list="garment-styles" placeholder="${H('board.garmentExample','Gildan 5000 — black')}"`)}
    <datalist id="garment-styles">${garments.map(g=>`<option value="${e([g.brand,g.style,g.name].filter(Boolean).join(' '))}"></option>`).join('')}</datalist>
    ${textInput('job-quantities','quantities',H('board.quantityLong','Quantities'),`placeholder="${H('board.quantityExample','24 S / 60 M')}"`)}
    <label class="oc-field" for="job-decoration"><span>${H('board.decoration','Decoration')}</span><select id="job-decoration" name="decoration" class="input">${options(manager?'':'Screen Print',manager)}</select></label>
   </div><p class="dim">${manager?h('commonTech','A general technique is used only when an item has no explicit technique. Explicit item techniques determine the order summary.'):H('board.garmentHint','Keep the style number first.')}</p></${manager?'details':'div'}>
   </section>
   <section class="oc-card oc-delivery" aria-labelledby="oc-delivery-title"><h2 id="oc-delivery-title"><span class="oc-index">4</span> ${h('deliveryNotes','Delivery and notes')}</h2><div class="oc-inline-fields">
    <div>${textArea('job-shipping-address','shipping_address',H('board.shippingAddress','Shipping address'),600)}<small class="dim">${H('board.shippingHint','Up to 8 lines. Saved for this order.')}</small></div>
    ${textArea('job-notes','notes',H('board.notes','Notes'))}
   </div></section>
  </fieldset>
  <div class="oc-footer"><div><strong class="oc-review-label">${h('beforeSave','Order summary')}</strong><p id="oc-validation-status" class="oc-validation-status" hidden></p><p id="oc-summary" class="dim"></p></div><div class="oc-actions"><a class="btn ghost" href="#/board">${H('board.cancel','Cancel')}</a><button type="submit" class="btn primary" id="save" data-oc-submit>${H('board.save','Save')}</button></div></div>
 </form></section>`
 const page=$('#order-create'),form=$('#order-create-form'),fieldset=$('#oc-fields'),select=$('#job-customer'),search=$('#job-customer-search'),ship=$('#job-shipping-address'),error=$('#oc-error'),details=$('#job-new-customer'),contactFields=['name','company','email','phone'].map(k=>$('#job-customer-'+k)),contactMsg=$('#job-customer-message')
 const rows=[blank()]
 let dirty=false,busy=false,contactBusy=false,contactPending=null,contactConflict=false,refreshingContacts=false,pending=null,uncertainLegacy=false,saved=false,lastAddress='',validationActive=false
 const feedback=mountOrderFeedback(page,error),status=$('#oc-validation-status')
 function showIssues(issues,focus=false){feedback.show(issues,{focus,...(issues.length&&!issues.some(i=>i.field)?{headingText:F('saveProblem','Saving was not completed')}: {})});status.hidden=!issues.length;status.textContent=issues.length?n('errorsCount','Check the highlighted details above ({count})',{count:shopNumber(issues.length)}):''}
 // During a refused hash change, the hash may briefly point elsewhere although this page
 // is still mounted and owns the in-flight response. Trust the actual page lifetime.
 const alive=()=>page.isConnected
 const hasWork=()=>dirty||busy||contactBusy||contactPending!==null||pending!==null||uncertainLegacy
 activePage={alive,hasWork}
 function message(text='',field=null){validationActive=false;showIssues(text?[{message:text,field}]:[],!!text)}
 function updateControls(){
  fieldset.disabled=busy||pending!==null||uncertainLegacy||contactBusy
  const label=pending?n('retry','Retry the same save'):!manager||rows.some(meaningful)?T('board.createJob','Create order'):n('saveDraft','Create without exact items')
  page.querySelectorAll('[data-oc-submit]').forEach(b=>{b.disabled=busy||contactBusy||contactPending!==null||uncertainLegacy;b.textContent=busy?T('board.createBusy','Creating…'):label})
  contactFields.forEach(f=>f.disabled=contactPending!==null)
  const add=$('#add-contact')
  add.disabled=contactConflict||refreshingContacts;add.textContent=contactPending?n('retryContact','Retry the same customer save'):T('board.saveNewCustomer','Save and choose customer')
  $('#oc-contact-refresh').disabled=refreshingContacts||contactBusy
 }
 function mark(){dirty=true;if(validationActive)showIssues(validateDraft().issues);else message();paintTotals();updateControls()}
 // Keep the native accessible calendar. Chromium's native calendar display can follow
 // the device locale instead of the organization's; provide the organization's civil date.
 const dueInput=$('#job-due-date'),duePreview=$('#oc-due-preview')
 const paintDue=()=>{const show=/^ru(?:-|$)/i.test(shopLocale())&&!!dueInput.value;duePreview.hidden=!show;duePreview.textContent=show?fmtDate(dueInput.value):''}
 dueInput.addEventListener('input',paintDue);dueInput.addEventListener('change',paintDue);paintDue()
 function contactOptions(query=''){
  const selected=select.value,needle=query.trim().toLocaleLowerCase()
  const matches=contacts.filter(c=>matchesOrderCustomer(c,needle))
  const selectedOutside=!!selected&&!matches.some(c=>String(c.id)===selected),hits=selectedOutside?[contacts.find(c=>String(c.id)===selected),...matches].filter(Boolean):matches
  select.innerHTML=`<option value="">${H('board.customerChoose','Choose a customer…')}</option>${hits.map(c=>`<option value="${e(c.id)}">${e(c.name)}${c.company?' — '+e(c.company):''}</option>`).join('')}`
  select.value=selected
  $('#oc-contact-count').textContent=needle?(matches.length?n('contactMatches','Matches: {count}',{count:shopNumber(matches.length)}):n('contactNoMatch','No matching customers. Try another name, phone or email.'))+(selectedOutside?' · '+n('contactStillSelected','Current customer stays selected.'):''):''
  $('#oc-contact-clear').hidden=!needle
  $('#oc-contact-count').parentElement.hidden=!needle
 }
 contactOptions()
 search.addEventListener('input',()=>contactOptions(search.value))
 search.addEventListener('keydown',evt=>{if(evt.key==='Enter'){evt.preventDefault();const needle=search.value.trim().toLocaleLowerCase(),matches=contacts.filter(c=>matchesOrderCustomer(c,needle));if(needle&&matches.length===1){select.value=String(matches[0].id);select.dispatchEvent(new Event('change',{bubbles:true}));select.focus()}}})
 $('#oc-contact-clear').onclick=()=>{search.value='';contactOptions();search.focus()}
 $('#oc-contact-refresh').onclick=async()=>{
  if(refreshingContacts||busy||contactBusy||pending||uncertainLegacy)return
  refreshingContacts=true;updateControls();const status=$('#oc-contact-refresh-status')
  status.textContent=n('refreshCustomersPending','Refreshing…')
  try{
   const fresh=await api.get('/api/contacts');if(!alive())return
   if(!Array.isArray(fresh?.contacts))throw Error('Missing customer list')
   contacts.splice(0,contacts.length,...fresh.contacts);contactOptions(search.value)
   const c=contacts.find(c=>String(c.id)===select.value)
   $('#oc-customer-details').textContent=c?[c.phone,c.email].filter(Boolean).join(' · '):''
   status.textContent=n('refreshCustomersDone','Customer list refreshed.')
  }catch{if(alive())status.textContent=n('refreshCustomersFailed','Could not refresh the customer list. Try again.')}
  finally{refreshingContacts=false;if(alive())updateControls()}
 }

 select.addEventListener('change',()=>{
  const c=contacts.find(c=>String(c.id)===select.value),address=c?.shipping_address||c?.billing_address||''
  if(!ship.value||ship.value===lastAddress)ship.value=address
  lastAddress=address
  $('#oc-customer-details').textContent=c?[c.phone,c.email].filter(Boolean).join(' · '):''
  contactOptions(search.value)
 })
 details.querySelector('summary').addEventListener('click',e=>{if(contactPending&&details.open)e.preventDefault()})
 const cancelContact=()=>{
  contactPending=null;contactConflict=false;contactFields.forEach(f=>f.value='');contactMsg.textContent='';details.open=false;updateControls();select.focus();if(validationActive)showIssues(validateDraft().issues)
 }
 $('#cancel-new-customer').onclick=()=>{
  if(contactBusy)return
  if(contactPending){confirmModal(n('pendingContactTitle','Review the uncertain customer save'),n('pendingContactCancel','The previous creation may already have completed. Before creating another customer, refresh the list and choose the existing record if it is there. Cancel this attempt?'),cancelContact,n('cancelContactAttempt','Cancel this attempt'));return}
  cancelContact()
 }
 $('#add-contact').onclick=async()=>{
  if(contactBusy||busy||pending||uncertainLegacy||contactConflict||refreshingContacts)return
  let payload=contactPending
  if(!payload){
   payload=Object.fromEntries(contactFields.map(f=>[f.id.slice('job-customer-'.length),f.value.trim()]))
   if(!payload.name){contactMsg.textContent=T('contacts.form.name-required','Name is required');contactFields[0].focus();return}
   const email=$('#job-customer-email');if(email.value&&!email.validity.valid){contactMsg.textContent=F('email','Enter an email address like name@example.com.');email.focus();return}
   payload={...payload,request_id:makeRequestId()};contactPending=payload
  }
  contactBusy=true;dirty=true;updateControls();contactMsg.textContent=''
  try{
   const customer=await api.post('/api/contacts',payload)
   if(!alive())return
   if(!Number.isSafeInteger(customer?.id)||customer.id<=0)throw Error(n('contactUnknown','Customer creation was not confirmed. Review the customer book before repeating.'))
   const ix=contacts.findIndex(c=>c.id===customer.id);if(ix>=0)contacts[ix]=customer;else contacts.push(customer)
   contactPending=null;contactConflict=false;search.value='';contactOptions();select.value=String(customer.id);select.dispatchEvent(new Event('change',{bubbles:true}));contactFields.forEach(f=>f.value='');details.open=false;toast(T('contacts.form.created','Customer created'))
  }catch(err){
   if(!alive())return
   if(['idempotency_conflict','contact_replay_missing'].includes(err.data?.code)){
    contactConflict=true;contactMsg.textContent=n('contactConflict','Could not confirm the same customer record. Refresh customers and select the correct saved record before creating another.')
   }else if([400,403,404,422].includes(err.status)){
    contactPending=null;contactMsg.textContent=err.data?.code==='contact_request_forbidden'?n('contactPersonalSignIn','Quick customer creation requires signing in to your own member account. If necessary, sign in again before creating a customer.'):localizeErrorMessage(err.message)
   }else{
    contactMsg.textContent=n('contactUncertain','Customer creation was not confirmed. Retrying sends the same request, without creating another customer.')
   }
  }finally{contactBusy=false;if(alive()){updateControls();if(!details.open){select.focus();if(validationActive)showIssues(validateDraft().issues)}}}
 }

 const list=$('#oc-lines',page)
 function lineField(i,k,caption,v,attrs=''){
  return `<label class="oc-field" for="oc-${i}-${k}"><span>${caption}</span><input class="input" id="oc-${i}-${k}" data-oc-field="${k}" value="${e(v)}" ${attrs}></label>`
 }
 function paintTotals(){
  const real=manager?rows.filter(meaningful):[],sum=real.reduce((s,r)=>s+orderLineCount(r),0)
  const total=n('total','{lines} items · {count} pcs.',{lines:shopNumber(real.length),count:shopNumber(sum)})
  if(manager){$('#oc-total').textContent=total;$('#oc-add-line').disabled=rows.length>=50;$('#oc-add-line-bottom').disabled=rows.length>=50}
  $('#oc-summary').textContent=real.length?total:n('draft','An order number is created now; exact items can be entered later.')
  page.querySelectorAll('[data-oc-line]').forEach(card=>{const r=rows[Number(card.dataset.ocLine)],sum=r?orderLineCount(r):0;card.querySelector('[data-oc-line-total]').textContent=jobLineT('total',{count:shopNumber(sum)})})
 }
 function syncRows(){
  list?.querySelectorAll('[data-oc-line]').forEach(card=>{
   const r=rows[Number(card.dataset.ocLine)]
   card.querySelectorAll('[data-oc-field]').forEach(input=>{r[input.dataset.ocField]=input.value})
   r.counts=Array.from(card.querySelectorAll('[data-oc-size]'),pair=>({size:pair.querySelector('[data-size-name]').value,quantity:pair.querySelector('[data-size-count]').value}))
  })
 }
 function renderRows(){
  if(!list)return
  list.innerHTML=rows.map((r,i)=>`<article class="oc-line" data-oc-line="${i}"><div class="oc-line-head"><strong>${L('line',{n:i+1})}</strong><span data-oc-line-total class="oc-line-total"></span><button type="button" class="btn ghost sm" data-action="remove-line" aria-label="${L('remove')} ${i+1}"><span aria-hidden="true">×</span> ${L('remove')}</button></div>
   <div class="oc-line-grid">
    <section class="oc-line-main" aria-labelledby="oc-product-${i}">
     <h3 id="oc-product-${i}" class="oc-line-subtitle">${h('productGroup','Product identity')}</h3>
     <div class="oc-product-source">
       <div><strong>${r.catalog_variant_id?h('catalogBound','Linked catalog variant'):h('manualProduct','From catalog or manual entry')}</strong><small>${r.catalog_variant_id?e(r.variantLabel||r.sku):h('catalogHelp','Choose an exact catalog variant or enter a custom item below.')}</small></div>
       <button type="button" class="btn ghost" data-action="lookup" aria-expanded="false" aria-controls="oc-picker-${i}">${icon('search')} ${r.catalog_variant_id?h('replaceVariant','Change variant'):L('select')}</button>
       ${r.catalog_variant_id?`<button type="button" class="btn ghost sm" data-action="unlink">${L('unlink')}</button>`:''}
     </div>
     <div id="oc-picker-${i}" data-picker hidden><div class="oc-sku"><label class="oc-field" for="oc-picker-query-${i}"><span>${L('query')}</span><input class="input" id="oc-picker-query-${i}" type="search" maxlength="120" value="${e(r.sku)}"></label><button type="button" class="btn ghost" data-action="search">${L('find')}</button></div><div class="jle-results" aria-live="polite"></div></div>
     <div class="oc-product-fields">
       ${lineField(i,'description',L('description')+' *',r.description,'maxlength="300"')}
       ${lineField(i,'garment',L('garment'),r.garment,'maxlength="200" list="garment-styles"')}
       ${lineField(i,'sku',r.catalog_variant_id?h('exactSku','Catalog SKU (fixed)'):L('sku'),r.sku,'maxlength="100" '+(r.catalog_variant_id?'readonly':''))}
     </div>
    </section>
    <section class="oc-line-production" aria-labelledby="oc-production-${i}">
     <h3 id="oc-production-${i}" class="oc-line-subtitle">${h('productionGroup','Production and quantity')}</h3>
     <label class="oc-field" for="oc-${i}-decoration"><span>${L('decoration')}</span><select class="input" data-oc-field="decoration" id="oc-${i}-decoration">${options(r.decoration)}</select></label>
     <div class="oc-size-wrap"><span class="oc-size-label">${L('sizes')}</span><small class="dim" id="oc-size-help-${i}">${h('sizeHelp','Enter distinct Latin sizes, e.g. M, 2XL or OS (one size), and a whole number of pieces.')}</small><div class="oc-size-list">${r.counts.map((c,j)=>`<div class="oc-size-row" data-oc-size="${j}"><label class="oc-field" for="oc-size-${i}-${j}"><span>${L('size')} *</span><input class="input" id="oc-size-${i}-${j}" aria-describedby="oc-size-help-${i}" data-size-name value="${e(c.size)}" maxlength="16" placeholder="M"></label><label class="oc-field" for="oc-qty-${i}-${j}"><span>${L('quantity')} *</span><input class="input" id="oc-qty-${i}-${j}" aria-describedby="oc-size-help-${i}" type="number" min="1" max="1000000" step="1" inputmode="numeric" data-size-count value="${e(c.quantity)}"></label><button type="button" class="btn ghost sm" data-action="remove-size" aria-label="${L('removeSize')}" ${r.counts.length===1?'disabled':''}>×</button></div>`).join('')}</div>
     <button type="button" class="btn ghost sm" data-action="add-size" id="oc-${i}-add-size" ${r.counts.length>=50?'disabled':''}>+ ${L('addSize')}</button></div>
    </section>
   </div><details class="oc-technical" ${r.open?'open':''}><summary>${h('technicalDetails','Additional product details')}</summary><div class="oc-inline-fields">${lineField(i,'style',L('style'),r.style,'maxlength="200"')}${lineField(i,'color',L('color'),r.color,'maxlength="120"')}${lineField(i,'garment_color',L('garmentColor'),r.garment_color,'maxlength="120"')}<label class="oc-field" for="oc-${i}-detail"><span>${L('detail')}</span><textarea class="input" id="oc-${i}-detail" data-oc-field="detail" maxlength="2000" rows="2">${e(r.detail)}</textarea></label></div></details>
   </article>`).join('')
  paintTotals();updateControls();if(validationActive)showIssues(validateDraft().issues)
 }
 function rememberOpen(){list?.querySelectorAll('[data-oc-line]').forEach(card=>rows[Number(card.dataset.ocLine)].open=card.querySelector('.oc-technical').open)}
 function insertRow(){if(busy||pending||rows.length>=50)return;syncRows();rememberOpen();rows.push(blank());dirty=true;renderRows();list.lastElementChild.querySelector('[data-oc-field=description]').focus()}
 if(manager){renderRows();$('#oc-add-line').onclick=insertRow;$('#oc-add-line-bottom').onclick=insertRow
  list.addEventListener('input',evt=>{const picker=evt.target.closest('[data-picker]');if(picker&&evt.target.matches('input'))picker.querySelector('.jle-results').textContent=''})
  list.addEventListener('keydown',evt=>{if(evt.key==='Enter'&&evt.target.closest('[data-picker] input')){evt.preventDefault();evt.target.closest('[data-picker]').querySelector('[data-action=search]').click()}})
  list.addEventListener('click',async evt=>{
   const button=evt.target.closest('[data-action]'),card=button?.closest('[data-oc-line]')
   if(!card||busy||pending)return
   const i=Number(card.dataset.ocLine),r=rows[i],action=button.dataset.action
   syncRows();rememberOpen()
   if(action==='remove-line'){const remove=()=>{if(!alive()||busy||pending)return;if(rows.length===1)rows[0]=blank();else rows.splice(i,1);dirty=true;renderRows();list.querySelector('[data-oc-line="'+Math.min(i,rows.length-1)+'"] [data-oc-field=description]')?.focus()};if(meaningful(r)){confirmModal(n('removeLineTitle','Remove item {n}?',{n:i+1}),n('removeLineText','This item and its sizes will be removed from this unsaved draft.'),remove,jobLineT('remove'))}else remove();return}
   if(action==='add-size'&&r.counts.length<50){r.counts.push({size:'',quantity:''});dirty=true;renderRows();list.querySelector('[data-oc-line="'+i+'"] [data-oc-size]:last-child [data-size-name]')?.focus();return}
   if(action==='remove-size'&&r.counts.length>1){const j=Number(button.closest('[data-oc-size]').dataset.ocSize);r.counts.splice(j,1);dirty=true;renderRows();list.querySelector('#oc-size-'+i+'-'+Math.min(j,r.counts.length-1))?.focus();return}
   if(action==='unlink'){r.catalog_variant_id=null;r.sku='';r.variantLabel='';dirty=true;renderRows();list.querySelector('#oc-'+i+'-sku')?.focus();return}
   const picker=card.querySelector('[data-picker]'),query=picker.querySelector('input'),results=picker.querySelector('.jle-results')
   if(action==='lookup'){picker.hidden=!picker.hidden;button.setAttribute('aria-expanded',String(!picker.hidden));if(!picker.hidden)query.focus();return}
   if(action!=='search')return
   if(!query.value.trim()){results.textContent=n('catalogQueryNeeded','Enter an item name, SKU or code.');query.focus();return}
   const searchValue=query.value.trim()
   button.disabled=true;results.textContent=jobLineT('loading')
   try{
    const found=await api.get('/api/jobs/create/variants?q='+encodeURIComponent(query.value.trim()))
    if(!alive()||!card.isConnected||pending||query.value.trim()!==searchValue){if(card.isConnected&&!pending)results.textContent=n('catalogQueryChanged','Search again for the current text.');return}
    results.innerHTML=found.rows.length?found.rows.map((v,j)=>`<button type="button" class="oc-variant" data-pick="${j}"><strong>${e(v.sku)} · ${e(v.item_name)}</strong><small>${e(Object.entries(v.parameters||{}).map(([k,x])=>k+': '+x).join(' · ')||v.article)}</small></button>`).join(''):`<p>${L('noResults')}</p>`
    if(found.truncated)results.insertAdjacentHTML('beforeend',`<p class="dim">${L('many')}</p>`)
    results.querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>{if(!alive()||!card.isConnected||busy||pending||query.value.trim()!==searchValue)return;syncRows();rememberOpen();const v=found.rows[Number(b.dataset.pick)];r.catalog_variant_id=v.id;r.sku=v.sku;r.variantLabel=[v.sku,v.item_name,Object.entries(v.parameters||{}).map(([k,x])=>k+': '+x).join(' · ')].filter(Boolean).join(' · ');if(!r.description.trim())r.description=v.item_name;if(!r.garment.trim())r.garment=v.article||'';dirty=true;renderRows();list.querySelector('#oc-size-'+i+'-0')?.focus()})
   }catch(err){if(alive()&&card.isConnected&&query.value.trim()===searchValue)results.textContent=localizeErrorMessage(err.message)}
   finally{button.disabled=false}
  })
 }
 page.addEventListener('input',evt=>{if(evt.target===search||evt.target.closest('[data-picker]'))return;syncRows();mark()})
 page.addEventListener('change',evt=>{if(evt.target===search||evt.target.closest('[data-picker]'))return;syncRows();mark()})
 guardLeave(to=>{
  // Reopening Create on the same page must not disarm the dirty guard or discard a draft.
  if(String(to).split('?')[0]==='#/do/job')return false
  if(saved||!hasWork())return true
  if(busy||contactBusy){toast(n('wait','Wait for the current save to finish.'),true);return false}
  confirmModal(n('leave','Leave without saving?'),contactPending?n('pendingContactLeave','Customer creation was not confirmed. Check the customer list before creating the customer again.'):pending||uncertainLegacy?n('pendingLeave','The save was not confirmed. Before creating another order, check whether this one already exists.'):n('discard','The draft has not been saved. Leaving will discard your changes.'),()=>{dirty=false;pending=null;contactPending=null;uncertainLegacy=false;activePage=null;go(to)},n('discardButton','Leave page'))
  return false
 })
 function readLines(){
  return rows.filter(meaningful).map(r=>{
   const sizes=Object.fromEntries(r.counts.map(c=>[c.size.trim().toUpperCase(),Number(c.quantity)]))
   const line={description:r.description.trim(),garment:r.garment.trim(),sizes}
   for(const k of ['sku','style','color','garment_color','decoration','detail'])if(r[k].trim())line[k]=r[k].trim()
   if(r.catalog_variant_id)line.catalog_variant_id=r.catalog_variant_id
   return line
  })
 }
 function validateDraft(){
  syncRows()
  const data=formData(fieldset),issues=[]
  const add=(field,message)=>issues.push({field,message})
  if(contactFields.some(f=>f.value.trim()))add('add-contact',T('board.finishNewCustomer','Save the new customer or cancel customer creation first.'))
  if(!data.contact_id)add('job-customer',T('board.chooseCustomer','Choose a customer first'))
  if(!data.title.trim())add('job-title',T('board.titleNeeded','Enter an order title'))
  const exact=manager&&rows.some(meaningful)
  if(exact){
   if(data.title.trim()&&data.title.length>300)add('job-title',F('tooLong','Use no more than {count} characters.',{count:300}))
   if(data.assigned_to.length>200)add('job-assigned-to',F('tooLong','Use no more than {count} characters.',{count:200}))
   if(data.notes.length>10000)add('job-notes',F('tooLong','Use no more than {count} characters.',{count:10000}))
   issues.push(...lineIssues(rows,{prefix:'oc',include:meaningful}))
   if(data.garment.trim())add('job-garment',n('mixed','Clear the general model and quantity before saving exact positions. They cannot be combined.'))
   if(data.quantities.trim())add('job-quantities',n('mixed','Clear the general model and quantity before saving exact positions. They cannot be combined.'))
  }
  const addr=addressIssue(data.shipping_address);if(addr)add('job-shipping-address',addr)
  return {issues,data,exact}
 }
 form.onsubmit=async evt=>{
  evt.preventDefault()
  if(busy||contactBusy||contactPending||uncertainLegacy||!alive())return
  message()
  let payload,url
  if(pending){({payload,url}=pending)}
  else{
   const {issues,data,exact}=validateDraft()
   if(issues.length){validationActive=true;showIssues(issues,true);return}
   if(exact){
    const line_sizes=readLines(),{garment,quantities,decoration,...header}=data
    payload={...header,contact_id:Number(header.contact_id),request_id:makeRequestId(),line_sizes,...(decoration?{decoration}:{})}
    url='/api/jobs/create/structured';pending={payload,url}
   }
   if(!payload){payload={...data,decoration:data.decoration||(manager?'Технология требует проверки':'Screen Print')};url='/api/jobs'}
  }
  busy=true;updateControls()
  try{
   const job=await api.post(url,payload)
   if(!alive())return
   if(!Number.isSafeInteger(job?.id)||job.id<1)throw Error(n('unknown','Save was not confirmed.'))
   saved=true;dirty=false;pending=null;activePage=null
   toast(T('board.jobCreated','Order {v0} created',{v0:job.job_number}));go('/work-order/job/'+job.id+(manager?'?tab=items':''))
  }catch(err){
   if(!alive())return
   // Only explicit validation failures are safe to edit and submit afresh.
   if([400,403,404,409,422].includes(err.status)&&err.data?.code&&!['structured_job_request_conflict','structured_job_removed'].includes(err.data.code)){
    pending=null;message(localizeErrorMessage(err.message),({invalid_address:'job-shipping-address',invalid_date:'job-due-date',contact_not_found:'job-customer'})[err.data.code]||null)
   }else if(pending){
    if(['structured_job_request_conflict','structured_job_removed'].includes(err.data?.code)){uncertainLegacy=true;message(localizeErrorMessage(err.message))}else message(n('uncertain','Save was not confirmed. Retry sends exactly the same order, not a second order.'))
   }else{
    uncertainLegacy=true;message(n('legacyUncertain','Save was not confirmed. Check the order board before trying again; this form cannot safely repeat the request.'))
   }
  }finally{busy=false;if(alive()&&!saved)updateControls()}
 }
 paintTotals();updateControls()
}
