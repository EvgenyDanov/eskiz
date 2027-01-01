import { api, $, esc, fmtDate, fmtTime, setPage, shopLocale, routeToken, routeIsCurrent, modal, closeModal, toast } from '../core.js'
import { t } from '../i18n.js'
import { minorText, parseMinor } from '../shared/inventory-quantity.js'

import { pickingPreviewDialog } from './storage-locations.js'

const fallback={
 title:'Production demands',stock:'Stock replenishment',job:'Job demands',detached:'Detached job history',intro:'These records describe what is needed and the intended supply source. They do not reserve or move stock, create purchase orders, approve a specification or start production.',
 add:'Add demand',cancel:'Cancel demand',save:'Save demand',confirmCancel:'Cancel this demand? This records a reason without reversing any stock or production operations.',
 noRows:'No demands recorded.',select:'Choose…',search:'Search name, article or SKU',find:'Find',item:'Catalog item',variant:'Variant',chooseVariant:'Choose an active catalog item and variant.',quantity:'Required quantity',precision:'Decimal places',source:'Supply source',purpose:'Purpose / reference',reason:'Cancellation reason',unit:'Unit',
 from_stock:'From available stock (intended)',manufactured:'Manufacture',purchased:'Purchase',open:'Open',cancelled:'Cancelled',detachedStatus:'Original job deleted',createdBy:'Created by',cancelledBy:'Cancelled by',backJob:'Back to job workspace',backInventory:'Back to inventory',inventory:'Open inventory catalog',history:'Detached job history',returnStock:'Stock replenishment',
 loading:'Loading…',failed:'Could not load production demands.',validation:'Check required fields and quantity precision.',unavailable:'This demand, job or variant is unavailable.',conflict:'The data changed. Refresh and review before creating a new demand.',uncertain:'Result uncertain. Retry the identical request below; do not enter a second demand.',saved:'Demand saved.',cancelSaved:'Demand cancelled.',readOnly:'Only managers may add or cancel demands.',
 inactive:'This job is no longer active; new demands cannot be added.',page:'Page {page} of {total}',previous:'Previous',next:'Next',refresh:'Refresh',noVariants:'No active variants on this page.',noItems:'No active items on this page.',close:'Close',identity:'Demand ID',jobNumber:'Original job',retry:'Retry identical request',preview:'Preview route',rules:'Route rules',execution:'Route execution',specLinked:'From approved specification · item {n}',specInactive:'The approved specification changed. Review the current specification before continuing.',reviewSpec:'Review specification',
}
Object.assign(fallback,{itemSection:'What is needed?',quantitySection:'Quantity and intended supply',purposeSection:'Why is it needed?',quantityUnit:'Required quantity ({unit})',quantityHelp:'Enter a positive quantity in the unit shown above.',sourceStockHelp:'Locate stock and reserve it separately later.',sourceMakeHelp:'Create and review a production route later.',sourcePurchaseHelp:'Plan and confirm a purchase separately later.',sourceSelectHelp:'Choose how you intend to cover this demand.',purposeHelp:'Describe which order, restock, or technical operation needs this item.',demandReview:'Demand summary',quantityPreview:'{item} · {sku} · {quantity}',selectExact:'Select the exact variant before entering the quantity.'})
const T=(k,vars)=>t('production-demands.'+k,fallback[k]??k,vars)
const H=(k,vars)=>esc(T(k,vars)), E=x=>esc(x??'')
const unit=x=>t('inventory.'+x,String(x??''))
const num=x=>Number.isSafeInteger(Number(x))&&Number(x)>0?Number(x):0
const quantity=(v,p,u)=>[minorText(v,p,shopLocale().startsWith('ru')?',':'.'),unit(u)].join(' ')
const option=(v,label)=>`<option value="${E(v)}">${E(label)}</option>`
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const query=o=>new URLSearchParams(o).toString()
const errorText=e=>!e?.status||e.status>=500?T('uncertain'):e.status===409?T('conflict'):[403,404].includes(e.status)?T('unavailable'):T('validation')
const path=(scope,id)=>'/api/production-demands/'+(scope==='job'?'job/'+id:scope)
const looksLikeUid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s)
const pagination=(key,page,pages)=>pages<=1?'':`<div class="pd-pagination"><button type="button" class="btn ghost" data-page-key="${key}" data-page="${page-1}" ${page<=1?'disabled':''}>${H('previous')}</button><span>${H('page',{page,total:pages})}</span><button type="button" class="btn ghost" data-page-key="${key}" data-page="${page+1}" ${page>=pages?'disabled':''}>${H('next')}</button></div>`
function styles(){if(!$('#production-demand-style')){const el=document.createElement('link');el.id='production-demand-style';el.rel='stylesheet';el.href='/css/production-demand.css';document.head.append(el)}}
function listRow(d,manage) {
 const canWork=d.status==='open'&&d.replacement_source_open!==false&&d.spec_material_source_open!==false
 return `<article class="pd-row"><div><strong>${E(d.number)} · ${E(d.item_name)}</strong><p>${E(d.sku)} · ${H(d.source)}</p><p>${E(d.purpose)}</p>${looksLikeUid(d.replacement_report_uid)?`<small>${manage?`<a href="#/quarantine/${E(d.replacement_report_uid)}">${E(t('quarantine.replacementTitle','Replacement requirements'))}</a>`:E(t('quarantine.replacementTitle','Replacement requirements'))}</small>`:''}${d.replacement_source_open===false?`<small>${E(t('quarantine.replacementReason_original_inactive','Original job or requirement is inactive'))}</small>`:''}${num(d.spec_material_revision_id)&&Number.isSafeInteger(d.spec_material_position_index)?`<small>${H('specLinked',{n:d.spec_material_position_index+1})}</small>`:''}${d.spec_material_source_open===false?`<p class="pd-error" role="status">${H('specInactive')}</p>${num(d.job_id)?`<a href="#/work-order/job/${num(d.job_id)}?tab=revisions">${H('reviewSpec')}</a>`:''}`:''}${d.job_number?`<small>${H('jobNumber')}: ${E(d.job_number)}</small>`:''}<small>${H('createdBy')}: ${E(d.created_by)} · ${E(fmtDate(d.created_at))} ${E(fmtTime(d.created_at))}</small>${d.cancelled_at?`<small>${H('cancelledBy')}: ${E(d.cancelled_by)} · ${E(fmtDate(d.cancelled_at))} · ${E(d.cancelled_reason)}</small>`:''}<details><summary>${H('identity')}</summary><code>${E(d.uid)}</code></details></div><div class="pd-result"><strong>${E(quantity(d.quantity_minor,d.precision,d.unit))}</strong>${d.replacement_linked_minor>0?`<small>${E(t('quarantine.replacementOriginalLinked','All replacements for original requirement'))}: ${E(quantity(d.replacement_linked_minor,d.precision,d.unit))}</small><small>${E(t('quarantine.replacementEffective','Original quantity without linked replacements'))}: ${E(quantity(d.effective_quantity_minor,d.precision,d.unit))}</small>`:''}<span class="pd-status">${H(d.status==='detached'?'detachedStatus':d.status)}${d.detached&&d.status!=='detached'?' · '+H('detachedStatus'):''}</span>${canWork&&d.source==='from_stock'&&looksLikeUid(d.uid)?`<button class="btn" type="button" data-pick="${E(d.uid)}">${E(t('storage.pick','Find stock locations'))}</button>${manage&&d.kind==='job'?`<a class="btn ghost" href="#/warehouse-picks?demand=${E(d.uid)}">${E(t('warehouse-picks.reserveTitle','Reserve and assign'))}</a>`:''}`:''}${manage&&d.source==='purchased'&&looksLikeUid(d.uid)?`<a class="btn" href="#/procurement/demand/${E(d.uid)}">${E(t('procurement.linkDemand','Open procurement'))}</a>`:''}${manage&&canWork&&looksLikeUid(d.uid)?`<a class="btn ghost" href="#/production-rules?demand=${E(d.uid)}">${H('preview')}</a><a class="btn ghost" href="#/handling-units?demand=${E(d.uid)}">${E(t('handling.title','Handling units'))}</a>`:''}${looksLikeUid(d.uid)?`<a class="btn ghost" href="#/production-execution/${E(d.uid)}">${H('execution')}</a>`:''}${d.kind==='job'&&looksLikeUid(d.uid)&&num(d.variant_id)?`<a class="btn ghost" href="#/quarantine?new=1&variant=${E(d.variant_id)}&demand=${E(d.uid)}">${E(t('quarantine.report','Report a defect'))}</a>`:''}${manage&&d.status!=='cancelled'&&looksLikeUid(d.uid)?`<button class="btn ghost" type="button" data-cancel="${E(d.uid)}">${H('cancel')}</button>`:''}</div></article>`
}
let visit=0
export async function productionDemandsView(scope='stock',rawId) {
 const id=num(rawId),ticket=++visit,token=routeToken(),current=()=>ticket===visit&&routeIsCurrent(token)
 if(!['job','stock','detached'].includes(scope)||scope==='job'&&!id)return
 styles()
 const endpoint=path(scope,id);let page=1,loadSeq=0,openNew=scope==='stock'&&new URLSearchParams(location.hash.split('?')[1]||'').get('new')==='1'
 const title=scope==='job'?T('job'):scope==='detached'?T('detached'):T('stock')
 const back=scope==='job'?`<a class="btn ghost" href="#/work-order/job/${id}">${H('backJob')}</a>`:`<a class="btn ghost" href="#/inventory">${H('backInventory')}</a>`
 setPage(title,`${back}<button class="btn ghost" id="pd-refresh" type="button">${H('refresh')}</button>`)
 const render=async()=>{
  const seq=++loadSeq
  $('#view').innerHTML=`<section class="pd"><p role="status">${H('loading')}</p></section>`
  try{
   const d=await api.get(endpoint+'?'+query({page,page_size:25}))
   if(!current()||seq!==loadSeq)return
   if(page>d.pages){page=d.pages;return render()}
   const canCreate=d.can_manage&&scope!=='detached'&&(scope==='stock'||d.job?.status==='active'&&d.job?.job_number)
   $('#view').innerHTML=`<section class="pd"><div class="pd-head"><div><h2>${E(title)}${d.job?.job_number?' · '+E(d.job.job_number):''}</h2><p>${H('intro')}</p>${!d.can_manage?`<p>${H('readOnly')}</p>`:d.job&&d.job.status!=='active'?`<p>${H('inactive')}</p>`:''}</div><div class="pd-buttons">${scope==='stock'?`<a class="btn ghost" href="#/production-demands/detached">${H('history')}</a>`:scope==='detached'?`<a class="btn ghost" href="#/production-demands/stock">${H('returnStock')}</a>`:''}${d.can_manage?`<a class="btn ghost" href="#/production-rules">${H('rules')}</a>`:''}${canCreate?`<button class="btn" type="button" id="pd-add">${H('add')}</button>`:''}</div></div><div class="pd-list">${d.rows.length?d.rows.map(x=>listRow(x,d.can_manage)).join(''):`<p>${H('noRows')}</p>`}</div>${pagination('demand',page,d.pages)}</section>`
   const root=$('.pd')
   root.querySelector('#pd-add')?.addEventListener('click',()=>newDemand(endpoint,scope,current,()=>{page=1;render()}))
   root.addEventListener('click',event=>{const b=event.target.closest('button');if(!b||b.disabled)return
    if(b.dataset.pageKey==='demand'){page=num(b.dataset.page)||1;render()}
    if(b.dataset.pick){const drow=d.rows.find(x=>x.uid===b.dataset.pick);if(drow&&drow.source==='from_stock'&&drow.status==='open'&&drow.replacement_source_open!==false&&drow.spec_material_source_open!==false)pickingPreviewDialog(drow,current)}
    if(b.dataset.cancel){const drow=d.rows.find(x=>x.uid===b.dataset.cancel);if(drow&&d.can_manage)cancelDemand(drow,current,render)}})
   if(openNew){openNew=false;history.replaceState(null,'','#/production-demands/stock');if(canCreate)newDemand(endpoint,scope,current,()=>{page=1;render()})}
  }catch(e){if(current()&&seq===loadSeq)$('#view').innerHTML=`<section class="pd"><p role="alert">${H([403,404].includes(e.status)?'unavailable':'failed')}</p></section>`}
 }
 $('#pd-refresh').onclick=render
 await render()
}
function submitRequest(f,button,err,current,make,path,done){
 let pending=null
 const send=async e=>{
  e.preventDefault();if(!current()||button.disabled||!f.isConnected)return
  err.hidden=true
  if(!pending){
   try{pending={...make(),request_id:requestId()}}catch(error){err.textContent=error?.message||T('validation');err.hidden=false;return}
  }
  button.disabled=true;f.querySelector('fieldset').disabled=true
  try{
   await api.post(path,pending)
   if(current()&&f.isConnected){closeModal();done()}
  }catch(e){
   if(!f.isConnected)return
   err.textContent=errorText(e);err.hidden=false
   if(e?.status&&e.status<500){
    pending=null;f.querySelector('fieldset').disabled=false
   }else button.textContent=T('retry')
   button.disabled=false
  }
 }
 f.addEventListener('submit',send)
}
function newDemand(endpoint,scope,current,done){
 const sources=scope==='job'?['from_stock','manufactured','purchased']:['manufactured','purchased']
 modal({title:T('add'),body:`<form id="pd-form" class="pd-form"><fieldset><section class="pd-form-step"><h3>${H('itemSection')}</h3><div class="pd-search-row"><label for="pd-search">${H('search')}<input id="pd-search" type="search" maxlength="120" autocomplete="off"></label><button type="button" class="btn ghost" id="pd-find">${H('find')}</button></div><div class="pd-form-columns"><div><label for="pd-item">${H('item')}</label><select id="pd-item" required></select><div id="pd-item-page"></div></div><div><label for="pd-variant">${H('variant')}</label><select id="pd-variant" required disabled></select><div id="pd-variant-page"></div></div></div><p id="pd-pick-note" role="status"></p><a href="#/inventory" class="pd-context-link" data-close>${H('inventory')}</a></section><section class="pd-form-step"><h3>${H('quantitySection')}</h3><div class="pd-form-columns"><div><label for="pd-quantity" id="pd-quantity-label">${H('quantity')}</label><input id="pd-quantity" inputmode="decimal" maxlength="18" required disabled aria-describedby="pd-unit"><p id="pd-unit">${H('selectExact')}</p></div><div><label for="pd-source">${H('source')}</label><select id="pd-source" required aria-describedby="pd-source-help">${option('',T('select'))}${sources.map(k=>option(k,T(k))).join('')}</select><p id="pd-source-help">${H('sourceSelectHelp')}</p></div></div></section><section class="pd-form-step"><h3>${H('purposeSection')}</h3><label for="pd-purpose">${H('purpose')}</label><textarea id="pd-purpose" maxlength="500" required rows="3" aria-describedby="pd-purpose-help"></textarea><small id="pd-purpose-help">${H('purposeHelp')}</small></section><div class="pd-form-review"><strong>${H('demandReview')}</strong><p id="pd-review" role="status">${H('selectExact')}</p></div><p class="pd-form-note">${H('intro')}</p></fieldset><p class="pd-error" role="alert" hidden></p></form>`,footer:`<button type="button" class="btn ghost" data-close>${H('close')}</button><button type="submit" class="btn" form="pd-form" disabled>${H('save')}</button>`,wide:true,onMount:bg=>{
  const f=bg.querySelector('form'),submit=bg.querySelector('[type=submit]'),err=f.querySelector('.pd-error'),
    search=f.querySelector('#pd-search'),item=f.querySelector('#pd-item'),variant=f.querySelector('#pd-variant'),
    note=f.querySelector('#pd-pick-note'),unitNote=f.querySelector('#pd-unit')
  let items=[],variants=[],selected=null,seq=0,searchText='',loading=false
  const alive=()=>current()&&f.isConnected
  const selectDefault=()=>option('',T('select'))
  const qtyInput=f.querySelector('#pd-quantity'),sourceSelect=f.querySelector('#pd-source'),purposeInput=f.querySelector('#pd-purpose');const update=()=>{const v=variants.find(r=>r.id===num(variant.value)),q=parseMinor(qtyInput.value,selected?.precision);variant.disabled=loading||!selected;qtyInput.disabled=loading||!selected||!v;submit.disabled=loading||!selected||!v||!q||!sources.includes(sourceSelect.value)||!purposeInput.value.trim();unitNote.textContent=selected&&v?T('quantityHelp')+' '+T('precision')+': '+selected.precision:T('selectExact');f.querySelector('#pd-quantity-label').textContent=selected&&v?T('quantityUnit',{unit:unit(selected.unit)}):T('quantity');f.querySelector('#pd-source-help').textContent=T(({from_stock:'sourceStockHelp',manufactured:'sourceMakeHelp',purchased:'sourcePurchaseHelp'})[sourceSelect.value]||'sourceSelectHelp');f.querySelector('#pd-review').textContent=selected&&v&&q?T('quantityPreview',{item:selected.name,sku:v.sku,quantity:quantity(q,selected.precision,selected.unit)})+(sourceSelect.value?' · '+T(sourceSelect.value):''):T('selectExact')};f.addEventListener('input',update);f.addEventListener('change',update)
  const loadVariants=async(page=1)=>{
   const n=++seq;selected=items.find(r=>r.id===num(item.value))||null;variants=[];variant.innerHTML=selectDefault();f.querySelector('#pd-variant-page').innerHTML='';loading=true;note.textContent=selected?T('loading'):T('chooseVariant');update()
   if(!selected){loading=false;update();return}
   try{const data=await api.get('/api/inventory/items/'+selected.id+'/variants?'+query({page,page_size:25,q:searchText}));if(!alive()||n!==seq)return
    variants=data.rows.filter(v=>!v.archived);variant.innerHTML=selectDefault()+variants.map(v=>option(v.id,v.sku+' · '+Object.entries(v.parameters||{}).map(([k,val])=>k+': '+val).join(', '))).join('')
    f.querySelector('#pd-variant-page').innerHTML=pagination('variant',data.page,data.pages);note.textContent=variants.length?'':T('noVariants')
   }catch(e){if(alive()&&n===seq)note.textContent=T('failed')}
   finally{if(alive()&&n===seq){loading=false;update()}}
  }
  const loadItems=async(page=1)=>{
   const n=++seq;items=[];selected=null;variants=[];item.innerHTML=variant.innerHTML=selectDefault();f.querySelector('#pd-item-page').innerHTML=f.querySelector('#pd-variant-page').innerHTML='';loading=true;note.textContent=T('loading');update()
   try{const data=await api.get('/api/inventory/catalog?'+query({q:searchText,page,page_size:25}));if(!alive()||n!==seq)return
    items=data.items.filter(i=>!i.archived);item.innerHTML=selectDefault()+items.map(i=>option(i.id,i.article+' · '+i.name)).join('');f.querySelector('#pd-item-page').innerHTML=pagination('item',data.page,data.pages);note.textContent=items.length?T('chooseVariant'):T('noItems')
   }catch(e){if(alive()&&n===seq)note.textContent=T('failed')}
   finally{if(alive()&&n===seq){loading=false;update()}}
  }
  f.querySelector('#pd-find').onclick=()=>{searchText=search.value.trim();loadItems()}
  search.oninput=()=>{seq++;items=[];variants=[];selected=null;loading=false;item.innerHTML=variant.innerHTML=selectDefault();f.querySelector('#pd-item-page').innerHTML=f.querySelector('#pd-variant-page').innerHTML='';qtyInput.value='';note.textContent=T('chooseVariant');update()};search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();f.querySelector('#pd-find').click()}}
  item.onchange=()=>{qtyInput.value='';loadVariants()};variant.onchange=()=>{qtyInput.value='';update()}
  f.addEventListener('click',e=>{const b=e.target.closest('button[data-page-key]');if(!b||b.disabled)return;const page=num(b.dataset.page)||1;if(b.dataset.pageKey==='item')loadItems(page);else if(b.dataset.pageKey==='variant')loadVariants(page)})
  submitRequest(f,submit,err,current,()=>{
   const v=variants.find(x=>x.id===num(variant.value)),q=parseMinor(f.querySelector('#pd-quantity').value,selected?.precision),source=f.querySelector('#pd-source').value,purpose=f.querySelector('#pd-purpose').value.trim()
   if(loading||!v||!selected||!q||!sources.includes(source)||!purpose)throw Error(T('validation'))
   return {variant_id:v.id,quantity_minor:q,source,purpose}
  },endpoint,()=>{toast(T('saved'));done()})
  loadItems()
 }})
}
function cancelDemand(d,current,done){
 modal({title:T('cancel'),body:`<form id="pd-cancel" class="pd-form"><fieldset><p>${H('confirmCancel')}</p><strong>${E(d.number)} · ${E(d.sku)} · ${E(quantity(d.quantity_minor,d.precision,d.unit))}</strong><label for="pd-reason">${H('reason')}</label><textarea class="input" id="pd-reason" maxlength="500" rows="3" required></textarea></fieldset><p class="pd-error" role="alert" hidden></p></form>`,footer:`<button class="btn ghost" data-close type="button">${H('close')}</button><button class="btn" form="pd-cancel" type="submit">${H('cancel')}</button>`,onMount:bg=>{
  const f=bg.querySelector('form'),button=bg.querySelector('[type=submit]')
  submitRequest(f,button,f.querySelector('.pd-error'),current,()=>{const reason=f.querySelector('#pd-reason').value.trim();if(!reason)throw Error(T('validation'));return {revision:d.revision,reason}},'/api/production-demands/'+d.uid+'/cancel',()=>{toast(T('cancelSaved'));done()})
 }})
}
