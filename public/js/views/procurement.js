import {api,$,esc,fmtDate,fmtTime,setPage,shopLocale,routeToken,routeIsCurrent,modal,closeModal,toast} from '../core.js'
import {t} from '../i18n.js'
import {receiptPlacementDialog,placementButtonLabel} from './receipt-placement.js'
import {minorText,parseMinor} from '../shared/inventory-quantity.js'
import {evidenceCurrencyPrecision,evidenceCurrencies} from '../shared/procurement-evidence-amount.js'
import {canCreateContact,inlineContactMarkup,mountInlineContact} from '../shared/inline-contact.js'

const en={
 title:'Demand-based purchasing',intro:'Internal purchase records for exact catalog variants. Drafts and confirmed purchases do not change stock. Only a verified receipt adds stock.',legacy:'Previous purchase records',legacyHint:'Previous purchase orders use separate counts. They are not imported, connected to a SKU or counted again here.',search:'Search by SKU, item or order number',find:'Find',refresh:'Refresh',back:'All purchase needs',loading:'Loading…',failed:'Could not load purchasing records.',unavailable:'Purchasing records are available to managers only.',empty:'No purchased demands found.',job:'Order',stock:'Stock replenishment',required:'Required',planned:'Covered by purchase records',received:'Received into stock (net)',unplanned:'Not yet in purchase records',draftQuantity:'In drafts',awaiting:'Awaiting delivery',draft:'Draft',confirmed:'Confirmed by supplier',partial:'Partially received',cancelled:'Cancelled',open:'Open',inactive:'Job not active',archived:'Variant archived',done:'Fully received',create:'New purchase draft',supplier:'Supplier (manual reference)',supplierHint:'Enter the supplier name or a reference to the supplier. Nothing is sent to the supplier.',warehouse:'Destination warehouse',warehouseHint:'Receipt adds stock to this warehouse without assigning a bin or reserving it for production.',noWarehouses:'Create an active warehouse in Inventory first.',quantity:'Quantity',ordered:'Purchase quantity',remaining:'Outstanding delivery',balance:'Recorded warehouse balance',unknown:'Balance not counted',opening:'Record a verified opening balance before delivery. Do not count the received goods again as an opening balance.',inventory:'Open inventory',confirm:'Record external confirmation',confirmHint:'Use this only after you have independently agreed the order with the supplier. No message, invoice or payment is created.',confirmCheck:'I confirm that the supplier has agreed to this purchase and the quantity is correct.',externalRef:'Supplier order / confirmation reference',receive:'Record receipt',receiptHint:'This records actual goods received into the selected warehouse and creates an immutable inventory receipt. It does not pay an invoice, assign stock to a bin, or reserve it.',receiptCheck:'I verified the actual received quantity and it has not already been entered in Inventory.',receiptRef:'Delivery note / receipt reference',cancel:'Cancel remaining purchase',cancelHint:'This cancels only the outstanding internal quantity. Received stock stays in Inventory. This does not cancel an external supplier order; agree any cancellation separately.',cancelCheck:'I understand that already received goods and supplier commitments are not reversed.',reason:'Cancellation reason',history:'History',created:'Draft created',receipt:'Stock receipt',confirmedEvent:'External confirmation recorded',cancelledEvent:'Remaining quantity cancelled',reversed:'Inventory receipt reversed',document:'Inventory document',historyLimit:'Showing the latest 100 events. Older inventory documents remain in the journal.',none:'No purchase records yet.',paused:'This demand is no longer active. New confirmations and receipts are blocked. Review the external commitment; you may cancel the outstanding internal quantity.',save:'Save',close:'Close',retry:'Retry identical request',saved:'Saved.',uncertain:'Result uncertain. Retry the identical request below; do not make a second record.',conflict:'The demand, warehouse or receipt quantity changed. Close this form, refresh and review.',invalid:'Check the required fields, reference and quantity.',select:'Select…',previous:'Previous',next:'Next',page:'Page {page} of {total}',completion:'Completion here means goods received; it is not completion of the customer order or production demand.',financial:'No accounting posting, invoice, payment, supplier message or cost calculation is performed.',overview:'Purchase need',purchaseDraft:'Draft receipt records are independent of old purchase orders.',known:'Verified baseline',historyRef:'Reference',stockReceipt:'Inventory receipt',emptyRef:'No reference',linkDemand:'Open procurement',sourceOrder:'Original order',receipts:'Purchase records'
}
Object.assign(en,{purchaseContext:'Purchase requirement',supplierSection:'Supplier',deliverySection:'Quantity and destination',reviewSection:'Review',quantityUnit:'Purchase quantity ({unit})',receiptQuantityUnit:'Actually received ({unit})',qtyPreview:'After this draft still unplanned: {quantity}',receiptPreview:'After this receipt outstanding: {quantity}',qtyInvalid:'Enter a positive quantity within the remaining amount.',changeSupplier:'Change selection',supplierModeHelp:'Use an existing counterparty or enter a manual reference.',selectedReview:'Review and confirm the exact supplier.',supplierSearchFirst:'Search for a counterparty by name, company or identifier.'})
const T=(k,p)=>t('procurement.'+k,en[k]??k,p),H=(k,p)=>esc(T(k,p)),E=x=>esc(x??'')
const P='/api/procurement',U='#/procurement',link=uid=>U+'/demand/'+encodeURIComponent(uid)
const qstr=x=>new URLSearchParams(x).toString()
const Q=(v,d)=>[minorText(v,d.precision,shopLocale().startsWith('ru')?',':'.')??'—',t('inventory.'+d.unit,d.unit)].join(' ')
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const error=e=>e?.data?.code==='procurement_supplier_stale'?T('supplierStale'):!e?.status||e.status>=500?T('uncertain'):e.status===409?T('conflict'):T('invalid')
const A=x=>Array.isArray(x)?x:[]
const badge=(status)=>`<span class="pc-badge" data-status="${E(status)}">${H(status==='received'?'done':status)}</span>`
const button=(k,action,attrs='',main=false)=>`<button class="btn ${main?'':'ghost'}" type="button" data-procurement-action="${action}" ${attrs}>${H(k)}</button>`
const option=(v,s,selected)=>`<option value="${E(v)}"${String(v)===String(selected)?' selected':''}>${E(s)}</option>`
function styles(){if(!$('#procurement-css')){const el=document.createElement('link');el.id='procurement-css';el.rel='stylesheet';el.href='/css/procurement.css';document.head.append(el)}}
const stat=(k,v,d)=>`<div><small>${H(k)}</small><strong>${E(Q(v,d))}</strong></div>`
const demandName=d=>d.job_number?H('job')+' '+E(d.job_number):H('stock')
const pag=(page,total)=>`<div class="pc-pagination">${button('previous','page','data-page="'+(page-1)+'" '+(page<=1?'disabled':''))}<small>${H('page',{page,total})}</small>${button('next','page','data-page="'+(page+1)+'" '+(page>=total?'disabled':''))}</div>`
let visit=0,listPage=1,search=''
export async function procurementView(uid=''){
 styles();const token=routeToken(),ticket=++visit,current=()=>routeIsCurrent(token)&&ticket===visit
 setPage(T('title'),`${uid?`<a class="btn ghost" href="${U}">${H('back')}</a>`:''}${button('refresh','refresh','id="pc-refresh"')}`)
 $('#pc-refresh').onclick=()=>procurementView(uid)
 if(window.__me?.can_manage===false){$('#view').innerHTML=`<section class="pc-page"><p role="alert">${H('unavailable')}</p></section>`;return}
 $('#view').innerHTML=`<section class="pc-page"><p role="status">${H('loading')}</p></section>`
 try{
  const result=await api.get(P+'/demands'+(uid?'/'+encodeURIComponent(uid):'?'+qstr({page:listPage,page_size:25,q:search})))
  if(!current())return
  const head=`<header class="pc-head"><div><h1>${H('title')}</h1><p>${H('intro')}</p></div><a href="#/purchasing" class="btn ghost">${H('legacy')}</a></header>`
  if(uid){
   const d=result.demand,orders=A(result.orders),active=d.demand_status==='open'
   $('#view').innerHTML=`<main class="pc-page">${head}<section class="pc-card"><div class="pc-card-head"><div><small>${demandName(d)} · ${E(d.number)}</small><h2>${E(d.item_name)}</h2><p>${E(d.sku)} · ${E(d.purpose)}</p>${badge(d.demand_status)}</div><div class="pc-actions">${d.job_id?`<a href="#/production-demands/job/${E(d.job_id)}" class="btn ghost">${H('sourceOrder')}</a>`:`<a href="#/production-demands/stock" class="btn ghost">${H('stock')}</a>`}${d.can_create?button('create','create','',true):''}</div></div><div class="pc-stats">${stat('required',d.quantity_minor,d)}${stat('draftQuantity',d.draft_minor,d)}${stat('awaiting',d.awaiting_minor,d)}${stat('received',d.received_minor,d)}${stat('unplanned',d.unplanned_minor,d)}</div><p class="pc-note">${H('completion')}</p>${!active?`<p class="pc-note warning">${H('paused')}</p>`:''}</section><section class="pc-list"><h2>${H('receipts')}</h2>${orders.map(p=>orderCard(p,active)).join('')||`<p class="pc-empty">${H('none')}</p>`}</section><p class="pc-note">${H('financial')} ${H('legacyHint')}</p></main>`
   const root=$('.pc-page')
   root.addEventListener('click',e=>{const b=e.target.closest('[data-procurement-action]');if(!b||b.disabled)return
    if(b.dataset.procurementAction==='create'&&d.can_create)return draftDialog(d,current,()=>procurementView(uid))
    const p=orders.find(o=>o.uid===b.dataset.uid);if(!p)return
    const action=b.dataset.procurementAction
    if(action==='receipt-placement'){const event=p.history.find(x=>String(x.inventory_document_id)===b.dataset.document&&x.kind==='receipt'&&!x.reversed_by);if(event)receiptPlacementDialog(event.inventory_document_id);return}
    if(action==='evidence'){const e=p.history.find(x=>x.id===Number(b.dataset.receiptId)&&x.kind==='receipt');if(e)return receiptEvidenceDialog(p,e,current,()=>procurementView(uid));return}
    if(action==='confirm'&&active&&p.status==='draft'&&!p.counterparty?.changed&&!p.counterparty?.deleted||action==='receive'&&active&&['confirmed','partial'].includes(p.status)&&p.position.known||action==='cancel'&&!['received','cancelled'].includes(p.status))commandDialog(action,p,current,()=>procurementView(uid))
   })
   return
  }
  if(listPage>result.pages){listPage=result.pages;return procurementView()}
  $('#view').innerHTML=`<main class="pc-page">${head}<section class="pc-card"><form id="pc-search" class="pc-search"><label>${H('search')}<input type="search" name="query" maxlength="120" value="${E(search)}"></label><button class="btn ghost" type="submit">${H('find')}</button></form><div class="pc-list">${A(result.rows).map(d=>`<article class="pc-demand"><div><small>${demandName(d)} · ${E(d.number)}</small><h3><a href="${link(d.uid)}">${E(d.item_name)}</a></h3><p>${E(d.sku)}</p>${badge(d.demand_status)}</div><div class="pc-stats">${stat('required',d.quantity_minor,d)}${stat('draftQuantity',d.draft_minor,d)}${stat('awaiting',d.awaiting_minor,d)}${stat('received',d.received_minor,d)}${stat('unplanned',d.unplanned_minor,d)}</div><a class="btn ghost" href="${link(d.uid)}">${H('overview')} →</a></article>`).join('')||`<p class="pc-empty">${H('empty')}</p>`}</div>${pag(result.page,result.pages)}</section><p class="pc-note">${H('legacyHint')} ${H('financial')}</p></main>`
  $('#pc-search').onsubmit=e=>{e.preventDefault();search=e.currentTarget.elements.query.value.trim();listPage=1;procurementView()}
  $('.pc-page').addEventListener('click',e=>{const b=e.target.closest('[data-procurement-action=page]');if(b&&!b.disabled){listPage=Number(b.dataset.page);procurementView()}})
 }catch(e){if(current())$('#view').innerHTML=`<section class="pc-page"><p role="alert">${H(e.status===403?'unavailable':'failed')}</p><a class="btn ghost" href="${U}">${H('back')}</a></section>`}
}
function supplierCard(p){
 const c=p.counterparty;if(!c)return '<small>'+H('supplierManualLabel')+'</small>'
 const link=c.contact_id?'<a class="btn ghost" href="#/contacts/'+E(c.contact_id)+'">'+H('supplierOpen')+'</a>':''
 return '<div class="pc-supplier-snapshot"><small>'+H('supplierSnapshot')+' #'+E(c.source_contact_id)+(c.company?' · '+E(c.company):'')+'</small>'+link+(c.deleted||c.changed?'<p class="pc-note warning">'+H(c.deleted?'supplierDeleted':'supplierChanged')+' '+H(p.status==='draft'?'supplierDraftBlocked':'supplierHistory')+'</p>':'')+'</div>'
}
function orderCard(p,active){
 const id='data-uid="'+E(p.uid)+'"',canConfirm=active&&!p.warehouse_archived&&p.status==='draft'&&!p.counterparty?.changed&&!p.counterparty?.deleted,canReceive=active&&!p.warehouse_archived&&p.position.known&&['confirmed','partial'].includes(p.status)
 return `<article class="pc-card"><div class="pc-card-head"><div><h3>${E(p.counterparty?.name??p.supplier_reference)}</h3>${supplierCard(p)}<p>${H('warehouse')}: ${E(p.warehouse_name)} · ${E(p.warehouse_code)}</p>${p.confirmation_reference?`<small>${H('externalRef')}: ${E(p.confirmation_reference)}</small>`:''}${badge(p.status)}</div><div class="pc-actions">${canConfirm?button('confirm','confirm',id,true):''}${canReceive?button('receive','receive',id,true):''}${!['received','cancelled'].includes(p.status)?button('cancel','cancel',id):''}</div></div>
 <div class="pc-stats">${stat('ordered',p.quantity_minor,p)}${stat('received',p.received_minor,p)}${stat('remaining',p.remaining_minor,p)}<div><small>${H('balance')}</small><strong>${p.position.known?E(Q(p.position.quantity_minor,p)):H('unknown')}</strong></div></div>
 ${!p.position.known&&active&&!['received','cancelled'].includes(p.status)?`<p class="pc-note warning">${H('opening')} <a href="#/inventory">${H('inventory')}</a></p>`:''}
 <details class="pc-history"><summary>${H('history')} · ${p.history_total}</summary><div class="pc-list">${A(p.history).map(e=>`<div class="pc-event"><div><b>${H(e.kind==='confirmed'?'confirmedEvent':e.kind==='cancelled'?'cancelledEvent':e.kind)}</b><small>${E(e.actor)} · ${E(fmtDate(e.created_at))} ${E(fmtTime(e.created_at))}</small>${e.reference?`<p>${E(e.reference)}</p>`:''}</div>${e.inventory_document_id?`<div><strong>${E(Q(e.quantity_minor,p))}</strong><small>${H('document')}: INV-${String(e.inventory_document_id).padStart(6,'0')}</small>${e.reversed_by?`<small class="pc-reversed">${H('reversed')}: INV-${String(e.reversed_by).padStart(6,'0')}</small>`:''}${e.kind==='receipt'&&!e.reversed_by?`<button type="button" class="btn ghost" data-procurement-action="receipt-placement" data-uid="${E(p.uid)}" data-document="${E(e.inventory_document_id)}">${E(placementButtonLabel())}</button>`:''}<div class="pc-evidence-summary"><small>${EH('title')}: ${e.evidence?.action==='void'?EH('voided'):e.evidence?E(evidenceAmount(e.evidence)):EH('notEntered')}</small>${e.reversed_by?('<small class="pc-reversed">'+EH('reversed')+'</small>'):''}<button class="btn ghost" type="button" data-procurement-action="evidence" ${id} data-receipt-id="${E(e.id)}">${EH('open')}</button></div></div>`:''}</div>`).join('')}</div>${p.history_total>100?`<p>${H('historyLimit')}</p>`:''}</details></article>`
}
const footer=()=>`<button type="button" class="btn ghost" data-close>${H('close')}</button><button type="submit" form="pc-form" class="btn">${H('save')}</button>`
function submitRequest(bg,endpoint,current,make,done){
 const f=bg.querySelector('form'),submit=bg.querySelector('[type=submit]'),fields=f.querySelector('fieldset'),err=f.querySelector('[role=alert]')
 let pending=null;const originalLabel=submit.textContent
 f.addEventListener('submit',async e=>{e.preventDefault();if(!current()||submit.disabled)return;err.hidden=true
  if(!pending)try{pending={...make(),request_id:requestId()}}catch(e){err.textContent=e.message||T('invalid');err.hidden=false;return}
  submit.disabled=true;fields.disabled=true
  try{const result=await api.post(endpoint,pending);if(current()&&f.isConnected){closeModal();toast(T('saved'));done(result)}}
  catch(e){if(!f.isConnected)return;err.textContent=error(e);err.hidden=false
   if(!e.status||e.status>=500){submit.textContent=T('retry')}else{pending=null;fields.disabled=false;submit.textContent=originalLabel;}submit.disabled=false;if(e?.data?.code==='procurement_supplier_stale')f.dispatchEvent(new Event('pc-supplier-stale'))}
 })
 return {f,submit}
}
function draftDialog(d,current,done){
 modal({title:T('create'),wide:true,body:`<form id="pc-form" class="pc-form"><fieldset><div class="pc-form-context"><small>${H('purchaseContext')}</small><strong>${E(d.item_name)} · ${E(d.sku)}</strong><span>${H('unplanned')}: <b>${E(Q(d.unplanned_minor,d))}</b></span></div><section class="pc-form-group"><h3>${H('supplierSection')}</h3>
 <label>${H('supplierMode')}<select name="supplier_mode" aria-describedby="pc-mode-help"><option value="contact">${H('supplierSelect')}</option><option value="manual">${H('supplierManual')}</option></select></label><small id="pc-mode-help">${H('supplierModeHelp')}</small>
 <div id="pc-supplier-manual" hidden><label>${H('supplier')}<input name="supplier" maxlength="160" disabled aria-describedby="pc-supplier-manual-help"></label><small id="pc-supplier-manual-help">${H('supplierHint')}</small></div>
 <div id="pc-supplier-contact" class="pc-supplier"><div id="pc-supplier-unselected"><p>${H('supplierExactHint')}</p><div class="pc-supplier-search"><label>${H('supplierSearch')}<input name="supplier_query" maxlength="120" type="search" autocomplete="off"></label><button class="btn ghost" id="pc-supplier-find" type="button">${H('find')}</button></div><div id="pc-supplier-results" aria-live="polite"></div></div><div id="pc-supplier-selected" hidden></div><label class="pc-check" id="pc-supplier-confirm" hidden><input name="supplier_confirmed" type="checkbox" disabled> ${H('supplierCheck')}</label></div></section>
 <section class="pc-form-group"><h3>${H('deliverySection')}</h3><div class="pc-form-columns"><div><label>${H('warehouse')}<select name="warehouse" required aria-describedby="pc-warehouse-help pc-draft-note"></select></label><div id="pc-warehouse-page"></div><small id="pc-warehouse-help">${H('warehouseHint')}</small><small id="pc-draft-note" role="status"></small></div><div><label>${H('quantityUnit',{unit:t('inventory.'+d.unit,d.unit)})}<input name="quantity" required inputmode="decimal" maxlength="18" aria-describedby="pc-quantity-preview"></label><small class="pc-quantity-preview" id="pc-quantity-preview" role="status">${H('qtyInvalid')}</small></div></div></section><p class="pc-note">${H('intro')}</p></fieldset><p role="alert" hidden></p></form>`,footer:footer(),onMount:bg=>{
  let warehouses=[],loading=false,seq=0,supplierSeq=0,supplierLoading=false,choice=null,query='',contactBusy=false,quick=null,syncQuick=()=>{}
  const {f,submit}=submitRequest(bg,P+'/demands/'+encodeURIComponent(d.uid),current,()=>{
   const warehouse=warehouses.find(w=>String(w.id)===f.elements.warehouse.value),q=parseMinor(f.elements.quantity.value,d.precision)
   if(loading||contactBusy||quick?.isOpen()||!warehouse||!q||q>d.unplanned_minor)throw Error(T('invalid'))
   if(f.elements.supplier_mode.value==='manual'){const supplier=f.elements.supplier.value.trim();if(!supplier)throw Error(T('invalid'));return {warehouse_id:warehouse.id,quantity_minor:q,supplier_reference:supplier}}
   if(supplierLoading||!choice||!f.elements.supplier_confirmed.checked)throw Error(T('supplierChoose'))
   return {warehouse_id:warehouse.id,quantity_minor:q,supplier:{contact_id:choice.contact_id,selection_sha256:choice.selection_sha256,confirmed:true}}
  },done)
  const note=f.querySelector('#pc-draft-note'),select=f.elements.warehouse,mode=f.elements.supplier_mode,manual=f.querySelector('#pc-supplier-manual'),picker=f.querySelector('#pc-supplier-contact'),results=f.querySelector('#pc-supplier-results'),selected=f.querySelector('#pc-supplier-selected'),confirm=f.elements.supplier_confirmed,searchBox=f.elements.supplier_query
  const alive=()=>current()&&f.isConnected
  const quantity=f.elements.quantity,preview=f.querySelector('#pc-quantity-preview'),unselected=f.querySelector('#pc-supplier-unselected'),confirmWrap=f.querySelector('#pc-supplier-confirm');const refresh=()=>{const q=parseMinor(quantity.value,d.precision);preview.textContent=q&&q<=d.unplanned_minor?T('qtyPreview',{quantity:Q(d.unplanned_minor-q,d)}):T('qtyInvalid');submit.disabled=loading||contactBusy||quick?.isOpen()||!warehouses.some(w=>String(w.id)===select.value)||!q||q>d.unplanned_minor||(mode.value==='contact'&&(supplierLoading||!choice||!confirm.checked))||(mode.value==='manual'&&!f.elements.supplier.value.trim())};f.addEventListener('input',refresh);f.addEventListener('change',refresh)
  const clear=()=>{choice=null;confirm.checked=false;confirm.disabled=true;selected.replaceChildren();selected.hidden=true;confirmWrap.hidden=true;unselected.hidden=false;refresh()}
  const detail=c=>[c.company,c.legal_name,c.inn?T('supplierInn')+' '+c.inn:'',c.kpp?T('supplierKpp')+' '+c.kpp:''].filter(Boolean).map(E).join(' · ')
  function choose(c){if(!c)return;choice=c;confirm.disabled=false;confirm.checked=false;selected.hidden=false;confirmWrap.hidden=false;unselected.hidden=true;selected.innerHTML='<div class="pc-selected-supplier"><div><strong>'+H('supplierChosen')+': '+E(c.name)+' #'+E(c.contact_id)+'</strong><small>'+detail(c)+'</small></div><button type="button" class="btn ghost" data-pc-change-supplier>'+H('changeSupplier')+'</button></div>';selected.querySelector('button').onclick=()=>{clear();searchBox.focus()};confirm.focus();refresh()}
  async function loadSuppliers(page=1,exactId=null){
   const ticket=++supplierSeq;clear();supplierLoading=true;refresh();results.innerHTML='<p role="status">'+H('loading')+'</p>'
   try{const currentQuery=query
    let r=await api.get(P+'/suppliers?'+qstr({q:currentQuery,page,page_size:10}));if(!alive()||ticket!==supplierSeq||mode.value!=='contact')return
    // New contacts must still obtain a current supplier-selection proof through the normal
    // endpoint. A numeric search may also match names/INNs; choose only the returned exact id.
    if(exactId!==null){
     let exact=A(r.rows).find(c=>c.contact_id===exactId)
     for(let next=2;!exact&&next<=Math.min(r.pages,6);next++){
      const data=await api.get(P+'/suppliers?'+qstr({q:currentQuery,page:next,page_size:10}))
      if(!alive()||ticket!==supplierSeq||mode.value!=='contact')return
      exact=A(data.rows).find(c=>c.contact_id===exactId)
     }
     if(exact){choose(exact);return}
    }
    results.innerHTML=(exactId!==null?'<p role="status">'+H('newSupplierSelect')+'</p>':'')+(A(r.rows).map(c=>'<div class="pc-supplier-row"><div><strong>'+E(c.name)+' #'+E(c.contact_id)+'</strong><small>'+detail(c)+'</small></div><button type="button" class="btn ghost" data-supplier-id="'+E(c.contact_id)+'">'+H('supplierUse')+'</button></div>') .join('')||'<p>'+H('supplierNone')+'</p>')
    results.querySelectorAll('[data-supplier-id]').forEach(b=>b.onclick=()=>{if(!f.querySelector('fieldset').disabled&&!quick?.isOpen()&&!contactBusy)choose(r.rows.find(c=>String(c.contact_id)===b.dataset.supplierId))})
    if(r.pages>1){const nav=document.createElement('div');nav.className='pc-pagination';nav.innerHTML='<button type="button" class="btn ghost" '+(r.page<=1?'disabled':'')+' data-supplier-page="'+(r.page-1)+'">'+H('previous')+'</button><small>'+H('page',{page:r.page,total:r.pages})+'</small><button type="button" class="btn ghost" '+(r.page>=r.pages?'disabled':'')+' data-supplier-page="'+(r.page+1)+'">'+H('next')+'</button>';results.append(nav);nav.querySelectorAll('button').forEach(b=>b.onclick=()=>{if(!quick?.isOpen()&&!contactBusy)loadSuppliers(Number(b.dataset.supplierPage))})}
    syncQuick()
   }catch{if(alive()&&ticket===supplierSeq)results.innerHTML='<p role="alert">'+H(exactId!==null?'newSupplierProofFailed':'failed')+'</p>'}
   finally{if(alive()&&ticket===supplierSeq){supplierLoading=false;refresh()}}
  }
  function changeMode(){supplierSeq++;supplierLoading=false;clear();const m=mode.value==='manual';manual.hidden=!m;picker.hidden=m;f.elements.supplier.disabled=!m;f.elements.supplier.required=m;searchBox.disabled=m;if(!m){query=searchBox.value.trim();loadSuppliers(1)}refresh()}
  mode.onchange=changeMode;confirm.onchange=refresh
  searchBox.oninput=()=>{supplierSeq++;supplierLoading=false;clear();results.replaceChildren()}
  f.querySelector('#pc-supplier-find').onclick=()=>{query=searchBox.value.trim();loadSuppliers(1)}
  searchBox.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();f.querySelector('#pc-supplier-find').click()}}
  f.addEventListener('pc-supplier-stale',()=>{clear();results.replaceChildren();if(mode.value==='contact'){query=searchBox.value.trim();loadSuppliers(1)}})
  // Standard manager/owner counterparty creation only; the custom buyer workplace has
  // a separate API restricted to previously reviewed suppliers and is not changed here.
  if(window.__me?.can_manage!==false&&canCreateContact(window.__me)){
   unselected.insertAdjacentHTML('beforeend',inlineContactMarkup('pc-new-supplier'))
   const quickRoot=f.querySelector('#pc-new-supplier'),find=f.querySelector('#pc-supplier-find')
   const updateLock=()=>{
    const locked=contactBusy||!!quick?.isOpen()
    mode.disabled=locked;searchBox.disabled=locked||mode.value==='manual';find.disabled=locked
    results.querySelectorAll('button').forEach(b=>{if(locked){if(!b.disabled){b.disabled=true;b.dataset.quickDisabled='true'}}else if(b.dataset.quickDisabled==='true'){b.disabled=false;delete b.dataset.quickDisabled}})
    refresh()
   }
   syncQuick=updateLock
   quick=mountInlineContact(quickRoot,{
    active:alive,canStart:()=>!f.querySelector('fieldset').disabled&&mode.value==='contact'&&!supplierLoading,
    onBusy:v=>{contactBusy=v;updateLock()},
    onToggle:()=>updateLock(),
    onCreated:c=>{query=String(c.id);searchBox.value=query;loadSuppliers(1,c.id)},
    onRefresh:()=>{query=quickRoot.querySelector('[data-contact-field=name]').value.trim().slice(0,120);searchBox.value=query;loadSuppliers(1)}
   })
  }
  const load=async(page=1)=>{const ticket=++seq;loading=true;refresh();warehouses=[];select.innerHTML=option('',T('select'));note.textContent=T('loading')
   try{const r=await api.get('/api/inventory/warehouses?'+qstr({page,page_size:25}));if(!alive()||ticket!==seq)return
    warehouses=A(r.rows).filter(x=>!x.archived);select.innerHTML=option('',T('select'))+warehouses.map(w=>option(w.id,w.name+' · '+w.code)).join('');f.querySelector('#pc-warehouse-page').innerHTML=r.pages>1?pag(r.page,r.pages):'';note.textContent=warehouses.length?'':T('noWarehouses')
   }catch{if(alive()&&ticket===seq)note.textContent=T('failed')}
   finally{if(alive()&&ticket===seq){loading=false;refresh()}}
  }
  f.addEventListener('click',e=>{const b=e.target.closest('[data-procurement-action=page]');if(b&&!b.disabled)load(Number(b.dataset.page))})
  changeMode();load()
 }})
}

function commandDialog(action,p,current,done){
 const isReceipt=action==='receive',isCancel=action==='cancel'
 const hint=isReceipt?'receiptHint':isCancel?'cancelHint':'confirmHint',check=isReceipt?'receiptCheck':isCancel?'cancelCheck':'confirmCheck',ref=isReceipt?'receiptRef':isCancel?'reason':'externalRef'
 modal({title:T(action),wide:true,body:`<form id="pc-form" class="pc-form"><fieldset><p class="pc-note">${H(hint)}</p><b>${E(p.item_name)} · ${E(p.sku)}</b><p>${E(p.counterparty?.name??p.supplier_reference)}${p.counterparty?' · #'+E(p.counterparty.source_contact_id)+(p.counterparty.company?' · '+E(p.counterparty.company):''):''} · ${E(p.warehouse_name)}</p>${p.counterparty&&(p.counterparty.changed||p.counterparty.deleted)?'<p class="pc-note warning">'+H(p.counterparty.deleted?'supplierDeleted':'supplierChanged')+' '+H('supplierHistory')+'</p>':''}<div class="pc-stats">${stat('ordered',p.quantity_minor,p)}${stat('received',p.received_minor,p)}${stat('remaining',p.remaining_minor,p)}${isReceipt?stat('balance',p.position.quantity_minor,p):''}</div>
 ${isReceipt?`<section class="pc-form-group"><label>${H('receiptQuantityUnit',{unit:t('inventory.'+p.unit,p.unit)})}<input name="quantity" required inputmode="decimal" maxlength="18" aria-describedby="pc-receipt-preview"></label><small class="pc-quantity-preview" id="pc-receipt-preview" role="status">${H('qtyInvalid')}</small></section>`:''}
 <label>${H(ref)}<input name="reference" maxlength="240" required></label><label class="pc-check"><input name="confirmed" type="checkbox" required>${H(check)}</label></fieldset><p role="alert" hidden></p></form>`,footer:footer.replace(H('save'),H(action)),onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('[type=submit]');const update=()=>{const q=isReceipt?parseMinor(f.elements.quantity.value,p.precision):null;save.disabled=!f.elements.reference.value.trim()||!f.elements.confirmed.checked||isReceipt&&(!q||q>p.remaining_minor||!p.position.known);if(isReceipt)f.querySelector('#pc-receipt-preview').textContent=q&&q<=p.remaining_minor?T('receiptPreview',{quantity:Q(p.remaining_minor-q,p)}):T('qtyInvalid')};f.addEventListener('input',update);f.addEventListener('change',update);update()
  submitRequest(bg,P+'/orders/'+encodeURIComponent(p.uid)+'/'+action,current,()=>{
   const reference=f.elements.reference.value.trim();if(!reference||!f.elements.confirmed.checked)throw Error(T('invalid'))
   const payload={revision:p.revision,reference,confirmed:true}
   if(isReceipt){const q=parseMinor(f.elements.quantity.value,p.precision);if(!q||q>p.remaining_minor||!p.position.known)throw Error(T('invalid'));Object.assign(payload,{quantity_minor:q,position_revision:p.position.revision})}
   if(isCancel)payload.received_minor=p.received_minor
   return payload
  },result=>{done();if(isReceipt&&Number.isSafeInteger(result?.inventory_document_id)){receiptPlacementDialog(result.inventory_document_id,{justReceived:true,remaining:{quantity_minor:result.order?.remaining_minor??0,precision:p.precision,unit:p.unit}})}})
 }})
}

const EVIDENCE_EN={
 title:'Declared supplier document amount',open:'Document evidence',notEntered:'Not entered',voided:'Voided',reversed:'Receipt reversed: historical evidence only',intro:'Record the amount attributable to this exact receipt, not the entire purchase or an invoice covering other deliveries. This is manually declared evidence, not invoice verification, stock valuation, cost calculation, a payable or payment.',reference:'Supplier document number / reference',date:'Document date',currency:'Document currency',amount:'Declared amount for this receipt',reason:'Reason / source of review',check:'I reviewed the source document and confirm this amount belongs only to this receipt; I have not counted it again for another receipt.',voidCheck:'I understand this removes the current declaration without deleting its history or changing stock and finances.',record:'Record declared amount',correct:'Correct declaration',void:'Void declaration',history:'Previous declarations',action:'Action',saved:'Declaration saved',failed:'Could not load receipt evidence.',loading:'Loading evidence…',zero:'Zero is allowed only if explicitly declared by the document.'
}
const ET=k=>t('procurement.evidence.'+k,EVIDENCE_EN[k]),EH=k=>esc(ET(k))
const evidenceAmount=e=>e&&e.amount_minor!==null?(minorText(e.amount_minor,e.precision,shopLocale().startsWith('ru')?',':'.')+' '+e.currency):'—'
function receiptEvidenceDialog(p,e,current,done){
 const path=P+'/orders/'+encodeURIComponent(p.uid)+'/receipts/'+e.id+'/evidence'
 const evidenceFooter=`<button type="button" class="btn ghost" data-close>${H('close')}</button><button type="submit" form="pc-evidence-form" class="btn" disabled>${H('save')}</button>`
 modal({title:ET('title'),wide:true,body:`<div id="pc-evidence-root" role="status">${EH('loading')}</div>`,footer:evidenceFooter,onMount:async bg=>{
  const root=bg.querySelector('#pc-evidence-root'),submit=bg.querySelector('[type=submit]')
  try{
   const d=await api.get(path);if(!root.isConnected||!current())return
   if(d.receipt.id!==e.id||d.receipt.order_uid!==p.uid)throw Error('wrong receipt')
   const v=d.evidence,editable=d.can_record||d.can_void
   const sorted=[...new Set(['RUB','USD','EUR','CNY','CHF','KZT','GBP','JPY',...evidenceCurrencies()])].filter(c=>evidenceCurrencyPrecision(c)!==null)
   root.innerHTML=`<p class="pc-note">${EH('intro')}</p><p><strong>INV-${E(String(d.receipt.inventory_document_id).padStart(6,'0'))} · ${E(Q(d.receipt.quantity_minor,p))}</strong> · ${E(p.supplier_reference)} · ${E(d.receipt.reference)}</p>${d.receipt.reversed_by?`<p class="pc-note warning">${EH('reversed')}</p>`:''}<p><b>${EH('title')}: ${v?.action==='void'?EH('voided'):v?E(evidenceAmount(v)):EH('notEntered')}</b></p>
   ${editable?`<form id="pc-evidence-form" class="pc-form"><fieldset><label>${EH('action')}<select name="action">${d.can_record?option(v?'correct':'record',ET(v?'correct':'record')):''}${d.can_void?option('void',ET('void')):''}</select></label><div id="pc-evidence-fields"><label>${EH('reference')}<input name="document_reference" required maxlength="240" value="${E(v?.document_reference||'')}"></label><label>${EH('date')}<input type="date" name="document_date" required value="${E(v?.document_date||'')}"></label><label>${EH('currency')}<select name="currency" required><option value="">${H('select')}</option>${sorted.map(c=>option(c,c,v?.currency)).join('')}</select></label><label>${EH('amount')}<input name="amount" required inputmode="decimal" maxlength="20" value="${E(v?.amount_minor!==null&&v?.amount_minor!==undefined?minorText(v.amount_minor,v.precision,shopLocale().startsWith('ru')?',':'.'):'')}"></label><small>${EH('zero')}</small></div><label>${EH('reason')}<input name="reason" required maxlength="500"></label><label class="pc-check"><input name="verified" type="checkbox" required><span data-evidence-check></span></label></fieldset><p role="alert" hidden></p></form>`:''}
   <details><summary>${EH('history')} · ${d.history.length}</summary>${d.history.map(h=>`<div class="pc-event"><div><b>${EH(h.action)} · #${E(h.revision)}</b><small>${E(h.actor)} · ${E(fmtDate(h.created_at))} ${E(fmtTime(h.created_at))}</small><p>${E(h.reason)}</p></div>${h.action==='void'?'':`<div><strong>${E(evidenceAmount(h))}</strong><small>${E(h.document_reference)} · ${E(h.document_date)}</small></div>`}</div>`).join('')}</details>`
   if(!editable){submit.hidden=true;return}
   const form=root.querySelector('form'),fields=root.querySelector('#pc-evidence-fields'),check=root.querySelector('[data-evidence-check]')
   const update=()=>{const voiding=form.elements.action.value==='void';fields.hidden=voiding;fields.querySelectorAll('input,select').forEach(x=>x.disabled=voiding);form.elements.verified.checked=false;check.textContent=ET(voiding?'voidCheck':'check')}
   update();form.elements.action.addEventListener('change',update);submit.disabled=false
   submitRequest(bg,path,current,()=>{
    const action=form.elements.action.value,reason=form.elements.reason.value.trim(),verified=form.elements.verified.checked
    if(!verified||!reason)throw Error(T('invalid'))
    const body={action,reason,verified,expected_revision:v?.revision??0}
    if(action!=='void'){
     const currency=form.elements.currency.value,precision=evidenceCurrencyPrecision(currency),amount_minor=parseMinor(form.elements.amount.value,precision)
     if(precision===null||amount_minor===null||!form.elements.document_reference.value.trim()||!form.elements.document_date.value)throw Error(T('invalid'))
     Object.assign(body,{document_reference:form.elements.document_reference.value.trim(),document_date:form.elements.document_date.value,currency,amount_minor})
    }
    return body
   },done)
  }catch{if(root.isConnected&&current())root.textContent=ET('failed')}
 }})
}
