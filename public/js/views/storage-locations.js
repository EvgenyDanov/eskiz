import {icon, api,$,esc,shopLocale,setPage,routeToken,routeIsCurrent,modal,closeModal,toast,fmtDate,fmtTime} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'
import {countReportDialog} from './storage-count-report-ui.js'
import {cycleCountDialog,cycleCountHistory} from './storage-count-ui.js'
import {batchLocationDialog,labelsDialog,batchBinsInScope} from './storage-batch-ui.js'

const en={
 title:'Storage locations',intro:'Find what is stored where, label shelves and move quantities between storage locations in one warehouse.',back:'Warehouse balances',warehouse:'Warehouse',search:'Find a location by code or name',find:'Find',structure:'Storage structure',zone:'Zone',rack:'Rack',bin:'Bin',add:'Add location',addZone:'Add zone',addRack:'Add rack',addBin:'Add bin',code:'Location code',name:'Location name',parent:'Parent location',select:'Select…',chooseWarehouse:'Create a warehouse in Inventory first.',noLocations:'No storage locations yet. Start by adding a zone.',chooseLocation:'Select a location on the left or scan its QR label with your phone.',children:'Locations inside',noChildren:'No storage locations inside yet.',contents:'Contents of this bin',empty:'This bin is empty.',qr:'QR label',download:'Download QR label',scan:'Scan this label with your phone camera to open this bin. Sign-in is required; scanning never changes stock.',archived:'Archived',readOnly:'You can view storage locations. Only managers may edit them or redistribute stock.',place:'Place stock in bin',remove:'Take out of bin',move:'Move to another bin',edit:'Rename location',addRoot:'Add to warehouse',addChild:'Add inside',save:'Save',cancel:'Cancel',loading:'Loading…',failed:'Could not load. Refresh and retry.',conflict:'Stock or location has changed, is unavailable, or the quantity is insufficient. Refresh and review before retrying.',invalid:'Check the values, quantity and selection.',saved:'Saved',uncertain:'Result uncertain. Retry the identical request below; do not enter a second operation.',retry:'Retry identical request',notice:'This is a distribution of recorded stock inside the warehouse, not a receipt or issue. Taking stock out of a bin makes it unassigned in the warehouse; it is not shipped or consumed.',item:'Item',variant:'SKU / variant',quantity:'Quantity',destination:'Destination bin',findProduct:'Search name, SKU or barcode',noItems:'No matching items.',noVariants:'No active variants on this page.',unit:'Unit',previous:'Previous',next:'Next',page:'Page {page} of {total}',history:'Location history',noHistory:'No recorded location operations.',refresh:'Refresh',pick:'Find stock locations',pickHint:'Suggested picking quantities only. No goods are reserved, issued or transferred.',required:'Required',inHandling:'Already packed to this demand',atBins:'Assigned to locations',notAssigned:'Unassigned warehouse stock',remaining:'Still to locate',shortage:'Insufficient available stock',noPick:'No matching stock in bins.',available:'Available in bin',noMatches:'No locations match.',archive:'Archive',noDestination:'No other active bins in this warehouse.',selectProductFirst:'Choose an item and SKU first.',unassigned:'Unassigned in warehouse',unknown:'Warehouse balance has not been counted.',archiveHint:'Only empty locations without active children can be archived; the history remains.',kind:'Location type',reason:'Comment (optional)',after:'Bin balance after operation'
}
Object.assign(en,{lookup:'Find a product in stock',lookupHint:'Search all warehouses by name, code, article, SKU or barcode. Choose a variant to see its recorded locations.',lookupRecorded:'Recorded quantities, not a reservation or stock availability promise.',lookupChoose:'Show locations',lookupBins:'Stock in storage bins',lookupWarehouses:'Recorded warehouse balances',lookupNoBins:'No positive bin allocation is recorded for this variant.',lookupNoBalances:'No warehouse balance has been recorded. This is not a confirmed zero.',lookupPhysical:'Recorded total',lookupCell:'In storage bins',lookupHandling:'Packed / in handling',lookupExact:'Exact barcode match',lookupVariant:'Use this SKU',lookupBack:'Back to results',lookupQuery:'Product, article, SKU or barcode'})
Object.assign(en,{locationContext:'Storage location',stockActionGroup:'Stock operations',locationActionGroup:'Location setup',quantityUnit:'Quantity ({unit})',quantityLimit:'Available for this operation: {quantity}',quantityEnter:'Choose the exact product first.',quantityBad:'Enter a positive quantity no greater than the available amount.',quantityAfter:'Free stock remaining in source bin: {quantity}',quantityAfterPlace:'Remaining unassigned: {quantity}',quantityAfterRemove:'Free stock remaining in bin: {quantity}',selectionSection:'1. Choose the item',quantitySection:'2. Quantity',moveDestination:'Destination',codeExample:'Use a short code printed on the shelf, e.g. A-01.',nameExample:'A recognizable name for the location.'})
const T=(k,p)=>t('storage.'+k,en[k]??k,p),H=(k,p)=>esc(T(k,p)),E=x=>esc(x??'')
const P='/api/storage',U='#/storage'
const arr=x=>Array.isArray(x)?x:[]
const validUid=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x)
const link=x=>U+'/'+encodeURIComponent(x)
const path=x=>Array.isArray(x?.path)?x.path.map(p=>typeof p==='object'?p.code??p.name??'':p).join(' / '):x?.path||x?.code||''
const unit=x=>t('inventory.'+x,String(x??''))
const qty=(q,p,u)=>[minorText(q,p,shopLocale().startsWith('ru')?',':'.')??'—',unit(u)].join(' ')
const option=(v,s,selected)=>`<option value="${E(v)}"${String(v)===String(selected)?' selected':''}>${E(s)}</option>`
const batchButton=(action,key,fallback)=>`<button class="btn ghost" type="button" data-storage-action="${action}">${esc(t('storage.batch.'+key,fallback))}</button>`
const button=(k,action,attrs='',main=false)=>`<button class="btn ${main?'':'ghost'}" type="button" data-storage-action="${action}" ${attrs}>${H(k)}</button>`
const qstr=x=>new URLSearchParams(x).toString()
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const error=e=>!e?.status||e.status>=500?T('uncertain'):e.status===409?T('conflict'):T('invalid')
function styles(){if(!$('#storage-css')){const el=document.createElement('link');el.id='storage-css';el.rel='stylesheet';el.href='/css/storage-locations.css';document.head.append(el)}}
function locationRow(x,selected){return `<a class="sl-address ${x.uid===selected?'current':''}" href="${link(x.uid)}" ${x.uid===selected?'aria-current="page"':''}><span class="sl-kind" aria-hidden="true">${icon(x.kind==='bin'?'bin':x.kind==='rack'?'rack':'zone')}</span><span><b>${E(x.code)}</b> <span>${E(x.name)}</span><small>${H(x.kind)}${x.archived?' · '+H('archived'):''}</small></span></a>`}
function tree(rows,parent,selected,depth=0){if(depth>10)return '';return rows.filter(x=>String(x.parent_uid??'')===String(parent??'')).map(x=>`<li>${locationRow(x,selected)}${rows.some(p=>p.parent_uid===x.uid)?`<ul>${tree(rows,x.uid,selected,depth+1)}</ul>`:''}</li>`).join('')}
function children(rows,parent,selected){return rows.filter(x=>x.parent_uid===parent).map(x=>locationRow(x,selected)).join('')}
function navSearch(rows,value,selected){const needle=value.trim().toLocaleLowerCase();return needle?rows.filter(x=>[x.code,x.name,path(x),x.uid].some(s=>String(s??'').toLocaleLowerCase().includes(needle))).map(x=>locationRow(x,selected)).join('')||`<p>${H('noMatches')}</p>`:`<ul class="sl-tree">${tree(rows,null,selected)}</ul>`}
let visit=0,warehouseChoice='',searchText=''
export async function storageLocationsView(uid=''){
 styles();const ticket=++visit,token=routeToken(),current=()=>ticket===visit&&routeIsCurrent(token)
 setPage(T('title'),`<a class="btn ghost" href="#/inventory">${H('back')}</a>${button('refresh','refresh','id="sl-refresh"')}`)
 $('#sl-refresh').onclick=()=>storageLocationsView(uid)
 $('#view').innerHTML=`<section class="storage"><p role="status">${H('loading')}</p></section>`
 try{
  const result=await api.get(P+'/locations')
  let warehouses=arr(result.warehouses)
  if(!warehouses.length){let page=1;do{const d=await api.get('/api/inventory/warehouses?'+qstr({page,page_size:50}));warehouses.push(...arr(d.rows));if(!current())return;if(page>=d.pages)break;page++}while(page<=20)}
  if(!current())return
  const rows=arr(result.locations).filter(x=>validUid(x.uid)),selected=rows.find(x=>x.uid===uid)
  if(uid&&!selected)throw Error(T('failed'))
  warehouseChoice=String(selected?.warehouse_id??warehouses.find(w=>String(w.id)===warehouseChoice)?.id??warehouses[0]?.id??'')
  const warehouse=warehouses.find(w=>String(w.id)===warehouseChoice)
  const list=()=>rows.filter(x=>String(x.warehouse_id)===warehouseChoice)
  const manage=result.can_manage===true&&window.__me?.can_manage!==false
  let detail=selected?await api.get(P+'/locations/'+selected.uid):null
  if(!current())return
  const active=selected&&!selected.archived&&!warehouse?.archived
  const detailMarkup=selected?`<section class="sl-card"><div class="sl-card-head"><div><div class="sl-path">${E(path(selected))}</div><h2>${E(selected.name||selected.code)}</h2><p>${E(selected.code)} · ${H(selected.kind)}${selected.archived?' · '+H('archived'):''}</p></div><div class="sl-actions">${manage&&active&&selected.kind!=='bin'?button('addChild','create','data-kind="'+(selected.kind==='zone'?'rack':'bin')+'" data-parent="'+E(selected.uid)+'"',true):''}${manage&&active&&warehouse&&selected.kind!=='bin'?batchButton('batch-child','title','Create a series of storage bins'):''}${active&&warehouse&&selected.kind!=='bin'&&batchBinsInScope(list(),warehouse.id,selected.uid).length?batchButton('labels-child','labelsTitle','Batch QR labels'):''}${manage&&active&&selected.kind==='bin'?button('place','place','',true)+button('count.title','count'):''}</div></div>${manage&&(selected.kind==='bin'||active)?`<div class="sl-location-tools"><small>${H('locationActionGroup')}</small><div class="sl-actions">${selected.kind==='bin'?button('count.history','count-history'):''}${active?button('edit','rename')+button('archive','archive'):''}</div></div>`:''}
  ${selected.kind!=='bin'?`<h3>${H('children')}</h3><div class="sl-children">${children(list(),selected.uid,uid)||`<p class="sl-empty">${H('noChildren')}</p>`}</div>`:`<div class="sl-bin"><div><h3>${H('contents')}</h3><p class="sl-bin-help">${H('notice')}</p><div class="sl-contents">${arr(detail.stock).filter(x=>x.quantity_minor>0).map(x=>`<article class="sl-stock"><div><b>${E(x.name??x.item_name)}</b><small>${E(x.sku)}</small></div><div><strong>${E(qty(x.quantity_minor,x.precision,x.unit))}</strong>${x.reserved_minor>0?`<small>${H('reservedInBin')}: ${E(qty(x.reserved_minor,x.precision,x.unit))} · ${H('freeInBin')}: ${E(qty(x.available_minor,x.precision,x.unit))}</small>`:''}</div>${active?`<a class="btn ghost" href="#/quarantine?new=1&variant=${E(x.variant_id)}&warehouse=${E(selected.warehouse_id)}">${E(t('quarantine.report','Report a defect'))}</a>`:''}${manage&&active&&(x.available_minor??x.quantity_minor)>0?`<div class="sl-actions">${button('remove','remove','data-variant="'+E(x.variant_id)+'"')}${button('move','move','data-variant="'+E(x.variant_id)+'"')}</div>`:''}</article>`).join('')||`<p class="sl-empty">${H('empty')}</p>`}</div></div><aside class="sl-qr"><h3>${H('qr')}</h3><img alt="${H('qr')}" src="${P}/locations/${E(uid)}/qr" width="160" height="160"><a class="btn ghost" href="${P}/locations/${E(uid)}/qr" download>${H('download')}</a><small>${H('scan')}</small></aside></div>
  <h3>${H('history')}</h3><div class="sl-contents">${arr(detail.history).map(x=>`<article class="sl-stock"><div><b>${H(x.kind)}</b><small>${E(x.sku??'')} · ${E(x.actor??'')}</small>${x.reason&&x.reason!=='Address allocation'?'<small>'+E(x.reason)+'</small>':''}<small>${E(x.created_at?fmtDate(x.created_at)+' '+fmtTime(x.created_at):'')}</small></div><div><strong>${x.delta_minor>0?'+':''}${E(qty(x.delta_minor,x.precision,x.unit))}</strong><small>${H('after')}: ${E(qty(x.quantity_minor,x.precision,x.unit))}</small></div></article>`).join('')||`<p class="sl-empty">${H('noHistory')}</p>`}</div>`}</section>`:`<section class="sl-card sl-empty-card"><h2>${H('structure')}</h2><p>${H(warehouse?list().length?'chooseLocation':'noLocations':'chooseWarehouse')}</p>${!warehouse?`<a href="#/inventory" class="btn">${H('back')}</a>`:manage&&!warehouse.archived&&!list().length?button('addZone','create','data-kind="zone"',true):''}</section>`
  $('#view').innerHTML=`<main class="storage"><header class="sl-intro"><div><h1>${H('title')}</h1><p>${H('intro')}</p></div><div class="sl-actions">${button('lookup','lookup','id="sl-lookup"',true)}${manage&&warehouses.length?button('countReport.title','count-report'):''}</div>${!manage?`<p>${H('readOnly')}</p>`:''}</header><div class="sl-layout"><aside class="sl-card sl-nav"><div class="sl-card-head"><h2>${H('structure')}</h2>${manage&&warehouse&&!warehouse.archived?button('addRoot','create','data-kind="zone"'):''}</div><label>${H('warehouse')}<select id="sl-warehouse">${warehouses.map(w=>option(w.id,w.name+' · '+w.code,warehouseChoice)).join('')}</select></label>${warehouse&&!warehouse.archived?`<div class="sl-actions sl-batch-actions">${manage?batchButton('batch-root','title','Create a series of storage bins'):''}${batchBinsInScope(list(),warehouse.id).length?batchButton('labels-root','labelsTitle','Batch QR labels'):''}</div>`:''}<label>${H('search')}<input id="sl-search" value="${E(searchText)}" type="search" autocomplete="off"></label><nav id="sl-addresses" aria-label="${H('structure')}">${navSearch(list(),searchText,uid)}</nav></aside><div class="sl-main">${detailMarkup}</div></div></main>`
  const root=$('.storage')
  root.querySelector('#sl-lookup').onclick=()=>stockLookupDialog(current)
  root.querySelector('#sl-warehouse').onchange=e=>{warehouseChoice=e.target.value;searchText='';if(uid)location.hash=U;else storageLocationsView()}
  root.querySelector('#sl-search').oninput=e=>{searchText=e.target.value;root.querySelector('#sl-addresses').innerHTML=navSearch(list(),searchText,uid)}
  root.addEventListener('click',e=>{const b=e.target.closest('button[data-storage-action]');if(!b)return
   const action=b.dataset.storageAction
   if(['labels-root','labels-child'].includes(action)&&warehouse&&!warehouse.archived){labelsDialog(batchBinsInScope(list(),warehouse.id,action==='labels-child'?selected?.uid:null),current);return}
   if(!manage)return
   if(['batch-root','batch-child'].includes(action)&&warehouse&&!warehouse.archived){batchLocationDialog(warehouse,action==='batch-child'?selected:null,current,()=>{searchText='';storageLocationsView(uid)});return}
   if(action==='count-report')countReportDialog(warehouses,warehouseChoice)
   else if(action==='count'&&active&&selected.kind==='bin')cycleCountDialog(selected,arr(detail.stock),current,()=>storageLocationsView(uid))
   else if(action==='count-history'&&selected?.kind==='bin')cycleCountHistory(selected,current)
   else if(action==='create')locationDialog({kind:b.dataset.kind,parent_uid:b.dataset.parent||null,warehouse_id:Number(warehouseChoice)},current,loc=>{searchText='';if(validUid(loc?.uid))location.hash=link(loc.uid);else storageLocationsView(uid)})
   else if(action==='rename'&&active)renameDialog(selected,current,()=>storageLocationsView(uid))
   else if(action==='archive'&&selected)archiveDialog(selected,current,()=>storageLocationsView(uid))
   else if(['place','remove','move'].includes(action)&&active){const row=arr(detail.stock).find(s=>String(s.variant_id)===b.dataset.variant);if(action==='place'||row)operationDialog(action,selected,row,list(),current,()=>storageLocationsView(uid))}
  })
 }catch(e){if(current())$('#view').innerHTML=`<section class="storage"><p role="alert">${H('failed')}</p><a class="btn ghost" href="${U}">${H('title')}</a></section>`}
}
function submit(bg,endpoint,current,make,done,method='post',idempotent=false){
 const f=bg.querySelector('form'),submit=bg.querySelector('[type=submit]'),fields=f.querySelector('fieldset'),err=f.querySelector('[role=alert]')
 let pending=null
 f.addEventListener('submit',async e=>{e.preventDefault();if(!current()||submit.disabled)return;err.hidden=true
  if(!pending)try{pending=make();if(idempotent)pending.request_id=requestId()}catch(e){err.textContent=e.message||T('invalid');err.hidden=false;return}
  submit.disabled=true;fields.disabled=true
  try{const answer=await api[method](endpoint,pending);if(current()&&f.isConnected){closeModal();toast(T('saved'));done(answer)}}catch(e){if(!f.isConnected)return;err.textContent=error(e);err.hidden=false
   if(idempotent&&(!e?.status||e.status>=500)){submit.textContent=T('retry')}else{pending=null;fields.disabled=false;submit.textContent=T('save')}submit.disabled=false}
 })
}
const footer=()=>`<button class="btn ghost" type="button" data-close>${H('cancel')}</button><button type="submit" form="sl-form" class="btn">${H('save')}</button>`
function locationDialog(base,current,done){
 modal({title:T('add'),body:`<form id="sl-form" class="sl-form"><fieldset><label>${H('kind')}<select name="kind">${['zone','rack','bin'].map(k=>option(k,T(k),base.kind)).join('')}</select></label><label>${H('code')}<input name="code" maxlength="40" required aria-describedby="sl-code-help"></label><small id="sl-code-help">${H('codeExample')}</small><label>${H('name')}<input name="name" maxlength="160" required aria-describedby="sl-name-help"></label><small id="sl-name-help">${H('nameExample')}</small></fieldset><p role="alert" hidden></p></form>`,footer:footer(),onMount:bg=>{
  const f=bg.querySelector('form');submit(bg,P+'/locations',current,()=>({...base,kind:f.elements.kind.value,code:f.elements.code.value.trim(),name:f.elements.name.value.trim()}),r=>done(r.location))
 }})
}
function renameDialog(location,current,done){
 modal({title:T('edit'),body:`<form id="sl-form" class="sl-form"><fieldset><label>${H('name')}<input name="name" maxlength="160" value="${E(location.name)}" required></label></fieldset><p role="alert" hidden></p></form>`,footer:footer(),onMount:bg=>{const f=bg.querySelector('form');submit(bg,P+'/locations/'+location.uid,current,()=>({revision:location.revision,name:f.elements.name.value.trim()}),done,'put') }})
}
function archiveDialog(location,current,done){
 const k='archive'
 modal({title:T(k),body:`<form id="sl-form" class="sl-form"><fieldset><p>${H('archiveHint')}</p><b>${E(path(location))}</b></fieldset><p role="alert" hidden></p></form>`,footer:footer(),onMount:bg=>submit(bg,P+'/locations/'+location.uid,current,()=>({revision:location.revision,archived:true}),done,'put')})
}
function operationDialog(kind,location,row,all,current,done){
 const targets=all.filter(x=>x.kind==='bin'&&!x.archived&&x.uid!==location.uid)
 modal({title:T(kind),wide:true,body:`<form id="sl-form" class="sl-form"><fieldset><div class="sl-operation-context"><small>${H('locationContext')}</small><strong>${E(path(location))}</strong><span>${E(location.name)}</span>${row?`<b>${E(row.name??row.item_name)} · ${E(row.sku)}</b><span>${H('available')}: ${E(qty(row.available_minor??row.quantity_minor,row.precision,row.unit))}</span>`:''}</div>${!row?`<section class="sl-operation-group"><h3>${H('selectionSection')}</h3><div class="sl-lookup-search"><label>${H('findProduct')}<input id="sl-product-query" maxlength="120" type="search"></label><button class="btn ghost" id="sl-product-find" type="button">${H('find')}</button></div><div id="sl-unique"></div><label>${H('item')}<select id="sl-item" required></select></label><div id="sl-item-pages"></div><label>${H('variant')}<select id="sl-variant" required></select></label><div id="sl-variant-pages"></div></section>`:''}
 ${kind==='move'?`<section class="sl-operation-group"><label>${H('destination')}<select name="destination" required>${option('',T('select'))}${targets.map(x=>option(x.uid,path(x))).join('')}</select></label></section>`:''}
 <section class="sl-operation-group"><h3>${H('quantitySection').replace(/^2\. /,'')}</h3><p id="sl-operation-note" role="status"></p><label><span id="sl-quantity-label">${H('quantity')}</span><input name="quantity" required inputmode="decimal" maxlength="18" aria-describedby="sl-operation-note sl-quantity-preview"></label><p class="sl-quantity-preview" id="sl-quantity-preview" role="status">${H('quantityEnter')}</p><label>${H('reason')}<input name="reason" maxlength="500"></label></section><p class="sl-notice">${H('notice')}</p></fieldset><p role="alert" hidden></p></form>`,footer:footer(),onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('[type=submit]'),note=f.querySelector('#sl-operation-note')
  let items=[],variants=[],item=null,chosen=row??null,destination=null,busy=false,seq=0,search=''
  const alive=()=>current()&&f.isConnected
  const quantity=f.elements.quantity,preview=f.querySelector('#sl-quantity-preview'),quantityLabel=f.querySelector('#sl-quantity-label');const update=()=>{const max=kind==='place'?chosen?.unassigned_minor:row?.available_minor??row?.quantity_minor;const q=parseMinor(quantity.value,chosen?.precision);quantity.disabled=busy||!chosen;quantityLabel.textContent=chosen?T('quantityUnit',{unit:unit(chosen.unit)}):T('quantity');save.disabled=busy||!chosen||kind==='move'&&!destination||!q||!Number.isSafeInteger(max)||q>max;preview.textContent=!chosen?T('quantityEnter'):!q||q>max?T(quantity.value?'quantityBad':'quantityLimit',{quantity:qty(max,chosen.precision,chosen.unit)}):T(kind==='place'?'quantityAfterPlace':kind==='remove'?'quantityAfterRemove':'quantityAfter',{quantity:qty(max-q,chosen.precision,chosen.unit)})};quantity.addEventListener('input',update)
  const defaultOption=()=>option('',T('select'))
  const pages=(id,page,total)=>total<=1?'':`<div class="sl-actions"><button type="button" class="btn ghost" data-page-for="${id}" data-page="${page-1}" ${page<=1?'disabled':''}>${H('previous')}</button><small>${H('page',{page,total})}</small><button type="button" class="btn ghost" data-page-for="${id}" data-page="${page+1}" ${page>=total?'disabled':''}>${H('next')}</button></div>`
  const loadItems=async(page=1)=>{f.querySelector('#sl-unique').replaceChildren();for(const id of ['#sl-item','#sl-variant'])f.querySelector(id).required=true;const ticket=++seq;busy=true;chosen=null;item=null;variants=[];items=[];update();f.querySelector('#sl-item').innerHTML=f.querySelector('#sl-variant').innerHTML=defaultOption();note.textContent=T('loading')
   try{const [d,match]=await Promise.all([api.get('/api/catalog?'+qstr({q:search,product_type:'stock',page,page_size:25})),search?api.get(P+'/lookup?'+qstr({q:search,page_size:2})):null]);if(!alive()||ticket!==seq)return;items=d.rows;f.querySelector('#sl-item').innerHTML=defaultOption()+items.map(x=>option(x.id,x.name+' · '+x.article)).join('');f.querySelector('#sl-item-pages').innerHTML=pages('items',d.page,d.pages);f.querySelector('#sl-variant-pages').innerHTML='';note.textContent=items.length?T('selectProductFirst'):T('noItems');if(match?.total===1&&match.rows.length===1){const v=match.rows[0],slot=f.querySelector('#sl-unique');slot.innerHTML='<button class="btn ghost" type="button">'+H('lookupVariant')+': '+E(v.sku)+'</button>';slot.firstElementChild.onclick=()=>{slot.replaceChildren();item=items.find(x=>x.id===v.item_id)??{...v,id:v.item_id,name:v.item_name};if(!items.some(x=>x.id===v.item_id)){items.push(item);f.querySelector('#sl-item').insertAdjacentHTML('beforeend',option(item.id,item.name+' · '+item.article))}f.querySelector('#sl-item').value=String(v.item_id);variants=[{...v,id:v.variant_id}];f.querySelector('#sl-variant').innerHTML=defaultOption()+option(v.variant_id,v.sku,v.variant_id);selectVariant(variants[0],item)}}}catch{if(alive())note.textContent=T('failed')}finally{if(alive()&&ticket===seq){busy=false;update()}}
  }
  const loadVariants=async(page=1)=>{f.querySelector('#sl-unique').replaceChildren();for(const id of ['#sl-item','#sl-variant'])f.querySelector(id).required=true;const ticket=++seq;busy=true;chosen=null;variants=[];item=items.find(x=>String(x.id)===f.querySelector('#sl-item').value);f.querySelector('#sl-variant').innerHTML=defaultOption();update();if(!item){busy=false;update();return}
   try{const d=await api.get('/api/catalog/items/'+item.id+'?'+qstr({variant_page:page,variant_page_size:50}));if(!alive()||ticket!==seq)return;variants=d.variants.filter(x=>!x.archived);f.querySelector('#sl-variant').innerHTML=defaultOption()+variants.map(x=>option(x.id,x.sku+' '+Object.entries(x.parameters??{}).map(([k,v])=>k+': '+v).join(', ')+(x.barcodes?.length?' · '+x.barcodes.map(b=>b.code).join(', '):''))).join('');f.querySelector('#sl-variant-pages').innerHTML=pages('variants',d.variant_page,d.variant_pages);note.textContent=variants.length?'':T('noVariants')}catch{if(alive())note.textContent=T('failed')}finally{if(alive()&&ticket===seq){busy=false;update()}}
  }
  const selectVariant=async(v,source)=>{const ticket=++seq;chosen=null;busy=!!v;update();if(!v)return
   try{const [d,pos]=await Promise.all([api.get(P+'/locations/'+location.uid),api.get('/api/inventory/position?'+qstr({warehouse_id:location.warehouse_id,variant_id:v.id}))]);if(!alive()||ticket!==seq)return;chosen={...arr(d.stock).find(x=>x.variant_id===v.id),variant_id:v.id,precision:source.precision,unit:source.unit,unassigned_minor:pos.unassigned_minor};note.textContent=v.sku+' · '+(pos.known?T('unassigned')+': '+qty(pos.unassigned_minor,source.precision,source.unit):T('unknown'));if(!pos.known)chosen=null}catch{if(alive())note.textContent=T('failed')}finally{if(alive()&&ticket===seq){busy=false;update()}}
  }
  if(!row){
   f.querySelector('#sl-product-query').oninput=()=>{seq++;chosen=null;busy=false;f.querySelector('#sl-unique').replaceChildren();f.querySelector('#sl-item').innerHTML=f.querySelector('#sl-variant').innerHTML=defaultOption();note.textContent=T('selectProductFirst');update()}
   f.querySelector('#sl-product-find').onclick=()=>{search=f.querySelector('#sl-product-query').value.trim();loadItems()}
   f.querySelector('#sl-product-query').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();f.querySelector('#sl-product-find').click()}}
   f.querySelector('#sl-item').onchange=()=>loadVariants()
   f.querySelector('#sl-variant').onchange=e=>selectVariant(variants.find(x=>String(x.id)===e.target.value),item)
   f.addEventListener('click',e=>{const b=e.target.closest('[data-page-for]');if(b&&!b.disabled)(b.dataset.pageFor==='items'?loadItems:loadVariants)(Number(b.dataset.page))})
   loadItems()
  }
  if(kind==='move'){f.elements.destination.onchange=async e=>{const target=targets.find(x=>x.uid===e.target.value),ticket=++seq;destination=null;busy=!!target;update();if(!target)return
   try{const d=await api.get(P+'/locations/'+target.uid);if(!alive()||ticket!==seq)return;destination={uid:target.uid,revision:arr(d.stock).find(x=>x.variant_id===row.variant_id)?.revision??0}}catch{if(alive())note.textContent=T('failed')}finally{if(alive()&&ticket===seq){busy=false;update()}}
  };if(!targets.length)note.textContent=T('noDestination')}
  update()
  submit(bg,P+'/commands',current,()=>{const q=parseMinor(f.elements.quantity.value,chosen?.precision);if(!q||!chosen||busy||kind==='place'&&(!Number.isSafeInteger(chosen.unassigned_minor)||q>chosen.unassigned_minor)||kind!=='place'&&q>(row.available_minor??row.quantity_minor)||kind==='move'&&!destination)throw Error(T('invalid'))
   const command={kind,variant_id:chosen.variant_id,quantity_minor:q}
   if(kind==='place')Object.assign(command,{to_uid:location.uid,to_revision:chosen.revision??0})
   else Object.assign(command,{from_uid:location.uid,from_revision:row.revision})
   if(kind==='move')Object.assign(command,{to_uid:destination.uid,to_revision:destination.revision})
   if(f.elements.reason.value.trim())command.reason=f.elements.reason.value.trim()
   return command
  },done,'post',true)
 }})
}
export function pickingPreviewDialog(d,current){
 styles()
 modal({title:T('pick'),wide:true,body:`<div id="sl-picking" class="sl-form"><p role="status">${H('loading')}</p></div>`,footer:`<button class="btn ghost" data-close>${H('cancel')}</button>`,onMount:async bg=>{
  const root=bg.querySelector('#sl-picking');try{const p=await api.get(P+'/pick-preview?'+qstr({demand_uid:d.uid}));if(!current()||!root.isConnected)return
   const q=x=>E(qty(x,d.precision,d.unit))
   const stats=[['required',p.requested_minor],['inHandling',p.in_handling_minor],['reservedExisting',p.reserved_minor??0],['replacementLinked',p.replacement_linked_minor??0],['atBins',p.assigned_minor],['notAssigned',p.unassigned_stock_minor],['remaining',p.remaining_minor],['shortage',p.shortage_minor]]
   root.innerHTML=`<p class="sl-notice">${H('pickHint')}</p><div class="sl-stats">${stats.map(([k,v])=>`<div><small>${k==='reservedExisting'?E(t('warehouse-picks.reserved','Reserved remaining')):k==='replacementLinked'?E(t('quarantine.replacementOriginalLinked','All replacements for original requirement')):H(k)}</small><strong class="${k==='shortage'&&v>0?'sl-shortage':''}">${q(v)}</strong></div>`).join('')}</div><h3>${E(d.item_name)} · ${E(d.sku)}</h3><div class="sl-contents">${arr(p.lines).map(x=>`<article class="sl-stock"><a href="${link(x.location.uid)}" data-close>${E(path(x.location))}</a><strong>${q(x.quantity_minor)}</strong></article>`).join('')||`<p>${H('noPick')}</p>`}</div>`
   }catch{if(current()&&root.isConnected)root.innerHTML=`<p role="alert">${H('failed')}</p>`}
 }})
}

// A shared read-only dialog is reachable from both the address tree and catalog.
export function stockLookupDialog(current,variantId=null){
 styles()
 modal({title:T('lookup'),wide:true,body:`<div class="sl-form sl-lookup"><p>${H('lookupHint')}</p><form class="sl-lookup-search"><label>${H('lookupQuery')}<input type="search" maxlength="120" required></label><button class="btn" type="submit">${H('find')}</button></form><div class="sl-lookup-results" aria-live="polite"></div></div>`,footer:`<button class="btn ghost" data-close>${H('cancel')}</button>`,onMount:bg=>{
  const root=bg.querySelector('.sl-lookup'),form=root.querySelector('form'),panel=root.querySelector('.sl-lookup-results')
  let seq=0,search='',selected=variantId,listPage=1,binPage=1,warehousePage=1
  const alive=ticket=>current()&&root.isConnected&&ticket===seq
  const pager=(p,key)=>p.pages>1?`<div class="sl-actions"><button type="button" class="btn ghost" data-look-page="${key}" data-page="${p.page-1}" ${p.page<=1?'disabled':''}>${H('previous')}</button><small>${H('page',{page:p.page,total:p.pages})}</small><button type="button" class="btn ghost" data-look-page="${key}" data-page="${p.page+1}" ${p.page>=p.pages?'disabled':''}>${H('next')}</button></div>`:''
  const variantLabel=v=>`<b>${E(v.item_name)}</b><small>${E(v.article)} · ${E(v.sku)}</small><small>${E(Object.entries(v.parameters??{}).map(([k,val])=>k+': '+val).join(', '))}</small>`
  async function load(){
   const ticket=++seq;panel.innerHTML=`<p role="status">${H('loading')}</p>`
   try{
    if(selected){
     const d=await api.get(P+'/lookup/'+selected+'?'+qstr({page:binPage,warehouse_page:warehousePage}));if(!alive(ticket))return
     const v=d.variant,q=x=>E(qty(x,v.precision,v.unit))
     panel.innerHTML=`<p class="sl-notice">${H('lookupRecorded')}</p><div class="sl-stock"><div>${variantLabel(v)}</div>${search?'<button type="button" class="btn ghost" data-look-back>'+H('lookupBack')+'</button>':''}</div><h3>${H('lookupBins')}</h3><div class="sl-contents">${d.bins.rows.map(x=>`<article class="sl-stock"><div><a href="${link(x.uid)}" data-close>${E(x.path)}</a><small>${E(x.name)} · ${E(x.warehouse_name)}</small></div><div><strong>${q(x.quantity_minor)}</strong>${x.reserved_minor>0?`<small>${H('reservedInBin')}: ${q(x.reserved_minor)} · ${H('freeInBin')}: ${q(x.available_minor)}</small>`:''}</div></article>`).join('')||'<p>'+H('lookupNoBins')+'</p>'}</div>${pager(d.bins,'bins')}<h3>${H('lookupWarehouses')}</h3><div class="sl-contents">${d.warehouses.rows.map(x=>`<article class="sl-warehouse-balance"><b>${E(x.warehouse_name)} · ${E(x.warehouse_code)}</b><dl>${[['lookupPhysical',x.physical_minor],['lookupCell',x.cell_minor],['reservedInBin',x.reserved_minor],['freeInBin',x.available_cell_minor],['lookupHandling',x.handling_minor],['lookupQuarantine',x.quarantined_minor??0],['lookupOutbound',x.outbound_transit_minor??0],['lookupInbound',x.inbound_transit_minor??0],['unassigned',x.unassigned_minor]].map(([k,n])=>'<div><dt>'+(k==='lookupQuarantine'?E(t('quarantine.isolatedQty','In quarantine')):k==='lookupOutbound'?E(t('warehouse-transfers.outbound','Outbound in transit')):k==='lookupInbound'?E(t('warehouse-transfers.inbound','Expected inbound')):H(k))+'</dt><dd>'+q(n)+'</dd></div>').join('')}</dl></article>`).join('')||'<p>'+H('lookupNoBalances')+'</p>'}</div>${pager(d.warehouses,'warehouses')}`
    }else{
     if(!search){panel.innerHTML='';return}
     const d=await api.get(P+'/lookup?'+qstr({q:search,page:listPage}));if(!alive(ticket))return
     panel.innerHTML=(d.exact_barcode?'<p>'+H('lookupExact')+'</p>':'')+d.rows.map(v=>`<article class="sl-stock"><div>${variantLabel(v)}</div><button class="btn ghost" data-look-variant="${E(v.variant_id)}" type="button">${H('lookupChoose')}</button></article>`).join('')+(d.rows.length?'':'<p>'+H('noItems')+'</p>')+pager(d,'results')
    }
   }catch{if(alive(ticket))panel.innerHTML=`<p role="alert">${H('failed')}</p>`}
  }
  form.addEventListener('submit',e=>{e.preventDefault();search=form.querySelector('input').value.trim();selected=null;listPage=1;load()})
  panel.addEventListener('click',e=>{if(e.target.closest('a[data-close]')){closeModal();return}const b=e.target.closest('button');if(!b)return
   if(b.hasAttribute('data-look-back'))selected=null
   else if(b.dataset.lookVariant){selected=Number(b.dataset.lookVariant);binPage=warehousePage=1}
   else if(b.dataset.lookPage){const p=Number(b.dataset.page);if(b.dataset.lookPage==='results')listPage=p;else if(b.dataset.lookPage==='bins')binPage=p;else warehousePage=p}
   else return;load()
  })
  if(selected)load()
 }})
}
