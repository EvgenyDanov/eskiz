import {api,$,esc,shopLocale,setPage,routeToken,routeIsCurrent,modal,closeModal,toast,fmtDate,fmtTime} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'

const en={
 title:'Storage locations',intro:'Find what is stored where, label shelves and move quantities between storage locations in one warehouse.',back:'Warehouse balances',warehouse:'Warehouse',search:'Find a location by code or name',find:'Find',structure:'Storage structure',zone:'Zone',rack:'Rack',bin:'Bin',add:'Add location',addZone:'Add zone',addRack:'Add rack',addBin:'Add bin',code:'Location code',name:'Location name',parent:'Parent location',select:'Select…',chooseWarehouse:'Create a warehouse in Inventory first.',noLocations:'No storage locations yet. Start by adding a zone.',chooseLocation:'Select a location on the left or scan its QR label with your phone.',children:'Locations inside',noChildren:'No storage locations inside yet.',contents:'Contents of this bin',empty:'This bin is empty.',qr:'QR label',download:'Download QR label',scan:'Scan this label with your phone camera to open this bin. Sign-in is required; scanning never changes stock.',archived:'Archived',readOnly:'You can view storage locations. Only managers may edit them or redistribute stock.',place:'Place stock in bin',remove:'Take out of bin',move:'Move to another bin',edit:'Rename location',addRoot:'Add to warehouse',addChild:'Add inside',save:'Save',cancel:'Cancel',loading:'Loading…',failed:'Could not load. Refresh and retry.',conflict:'Stock or location has changed, is unavailable, or the quantity is insufficient. Refresh and review before retrying.',invalid:'Check the values, quantity and selection.',saved:'Saved',uncertain:'Result uncertain. Retry the identical request below; do not enter a second operation.',retry:'Retry identical request',notice:'This is a distribution of recorded stock inside the warehouse, not a receipt or issue. Taking stock out of a bin makes it unassigned in the warehouse; it is not shipped or consumed.',item:'Item',variant:'SKU / variant',quantity:'Quantity',destination:'Destination bin',findProduct:'Search name, SKU or barcode',noItems:'No matching items.',noVariants:'No active variants on this page.',unit:'Unit',previous:'Previous',next:'Next',page:'Page {page} of {total}',history:'Location history',noHistory:'No recorded location operations.',refresh:'Refresh',pick:'Find stock locations',pickHint:'Suggested picking quantities only. No goods are reserved, issued or transferred.',required:'Required',inHandling:'Already packed to this demand',atBins:'Assigned to locations',notAssigned:'Unassigned warehouse stock',remaining:'Still to locate',shortage:'Insufficient available stock',noPick:'No matching stock in bins.',available:'Available in bin',noMatches:'No locations match.',archive:'Archive',noDestination:'No other active bins in this warehouse.',selectProductFirst:'Choose an item and SKU first.',unassigned:'Unassigned in warehouse',unknown:'Warehouse balance has not been counted.',archiveHint:'Only empty locations without active children can be archived; the history remains.',kind:'Location type',reason:'Comment (optional)',after:'Bin balance after operation'
}
const T=(k,p)=>t('storage.'+k,en[k]??k,p),H=(k,p)=>esc(T(k,p)),E=x=>esc(x??'')
const P='/api/storage',U='#/storage'
const arr=x=>Array.isArray(x)?x:[]
const validUid=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x)
const link=x=>U+'/'+encodeURIComponent(x)
const path=x=>Array.isArray(x?.path)?x.path.map(p=>typeof p==='object'?p.code??p.name??'':p).join(' / '):x?.path||x?.code||''
const unit=x=>t('inventory.'+x,String(x??''))
const qty=(q,p,u)=>[minorText(q,p,shopLocale().startsWith('ru')?',':'.')??'—',unit(u)].join(' ')
const option=(v,s,selected)=>`<option value="${E(v)}"${String(v)===String(selected)?' selected':''}>${E(s)}</option>`
const button=(k,action,attrs='',main=false)=>`<button class="btn ${main?'':'ghost'}" type="button" data-storage-action="${action}" ${attrs}>${H(k)}</button>`
const qstr=x=>new URLSearchParams(x).toString()
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const error=e=>!e?.status||e.status>=500?T('uncertain'):e.status===409?T('conflict'):T('invalid')
function styles(){if(!$('#storage-css')){const el=document.createElement('link');el.id='storage-css';el.rel='stylesheet';el.href='/css/storage-locations.css';document.head.append(el)}}
function locationRow(x,selected){return `<a class="sl-address ${x.uid===selected?'current':''}" href="${link(x.uid)}" ${x.uid===selected?'aria-current="page"':''}><span class="sl-kind" aria-hidden="true">${x.kind==='bin'?'▣':x.kind==='rack'?'▤':'▧'}</span><span><b>${E(x.code)}</b> <span>${E(x.name)}</span><small>${H(x.kind)}${x.archived?' · '+H('archived'):''}</small></span></a>`}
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
  const detailMarkup=selected?`<section class="sl-card"><div class="sl-card-head"><div><div class="sl-path">${E(path(selected))}</div><h2>${E(selected.name||selected.code)}</h2><p>${E(selected.code)} · ${H(selected.kind)}${selected.archived?' · '+H('archived'):''}</p></div><div class="sl-actions">${manage&&active&&selected.kind!=='bin'?button('addChild','create','data-kind="'+(selected.kind==='zone'?'rack':'bin')+'" data-parent="'+E(selected.uid)+'"',true):''}${manage&&active&&selected.kind==='bin'?button('place','place','',true):''}${manage&&active?button('edit','rename')+button('archive','archive'):''}</div></div>
  ${selected.kind!=='bin'?`<h3>${H('children')}</h3><div class="sl-children">${children(list(),selected.uid,uid)||`<p class="sl-empty">${H('noChildren')}</p>`}</div>`:`<div class="sl-bin"><div><h3>${H('contents')}</h3><div class="sl-contents">${arr(detail.stock).filter(x=>x.quantity_minor>0).map(x=>`<article class="sl-stock"><div><b>${E(x.name??x.item_name)}</b><small>${E(x.sku)}</small></div><strong>${E(qty(x.quantity_minor,x.precision,x.unit))}</strong>${manage&&active?`<div class="sl-actions">${button('remove','remove','data-variant="'+E(x.variant_id)+'"')}${button('move','move','data-variant="'+E(x.variant_id)+'"')}</div>`:''}</article>`).join('')||`<p class="sl-empty">${H('empty')}</p>`}</div></div><aside class="sl-qr"><h3>${H('qr')}</h3><img alt="${H('qr')}" src="${P}/locations/${E(uid)}/qr" width="160" height="160"><a class="btn ghost" href="${P}/locations/${E(uid)}/qr" download>${H('download')}</a><small>${H('scan')}</small></aside></div><p class="sl-notice">${H('notice')}</p>
  <h3>${H('history')}</h3><div class="sl-contents">${arr(detail.history).map(x=>`<article class="sl-stock"><div><b>${H(x.kind)}</b><small>${E(x.sku??'')} · ${E(x.actor??'')}</small>${x.reason&&x.reason!=='Address allocation'?'<small>'+E(x.reason)+'</small>':''}<small>${E(x.created_at?fmtDate(x.created_at)+' '+fmtTime(x.created_at):'')}</small></div><div><strong>${x.delta_minor>0?'+':''}${E(qty(x.delta_minor,x.precision,x.unit))}</strong><small>${H('after')}: ${E(qty(x.quantity_minor,x.precision,x.unit))}</small></div></article>`).join('')||`<p class="sl-empty">${H('noHistory')}</p>`}</div>`}</section>`:`<section class="sl-card sl-empty-card"><h2>${H('structure')}</h2><p>${H(warehouse?list().length?'chooseLocation':'noLocations':'chooseWarehouse')}</p>${!warehouse?`<a href="#/inventory" class="btn">${H('back')}</a>`:manage&&!warehouse.archived&&!list().length?button('addZone','create','data-kind="zone"',true):''}</section>`
  $('#view').innerHTML=`<main class="storage"><header class="sl-intro"><h1>${H('title')}</h1><p>${H('intro')}</p>${!manage?`<p>${H('readOnly')}</p>`:''}</header><div class="sl-layout"><aside class="sl-card sl-nav"><div class="sl-card-head"><h2>${H('structure')}</h2>${manage&&warehouse&&!warehouse.archived?button('addRoot','create','data-kind="zone"'):''}</div><label>${H('warehouse')}<select id="sl-warehouse">${warehouses.map(w=>option(w.id,w.name+' · '+w.code,warehouseChoice)).join('')}</select></label><label>${H('search')}<input id="sl-search" value="${E(searchText)}" type="search" autocomplete="off"></label><nav id="sl-addresses" aria-label="${H('structure')}">${navSearch(list(),searchText,uid)}</nav></aside><div class="sl-main">${detailMarkup}</div></div></main>`
  const root=$('.storage')
  root.querySelector('#sl-warehouse').onchange=e=>{warehouseChoice=e.target.value;searchText='';if(uid)location.hash=U;else storageLocationsView()}
  root.querySelector('#sl-search').oninput=e=>{searchText=e.target.value;root.querySelector('#sl-addresses').innerHTML=navSearch(list(),searchText,uid)}
  root.addEventListener('click',e=>{const b=e.target.closest('button[data-storage-action]');if(!b||!manage)return
   const action=b.dataset.storageAction
   if(action==='create')locationDialog({kind:b.dataset.kind,parent_uid:b.dataset.parent||null,warehouse_id:Number(warehouseChoice)},current,loc=>{searchText='';if(validUid(loc?.uid))location.hash=link(loc.uid);else storageLocationsView(uid)})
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
const footer=`<button class="btn ghost" type="button" data-close>${H('cancel')}</button><button type="submit" form="sl-form" class="btn">${H('save')}</button>`
function locationDialog(base,current,done){
 modal({title:T('add'),body:`<form id="sl-form" class="sl-form"><fieldset><label>${H('kind')}<select name="kind">${['zone','rack','bin'].map(k=>option(k,T(k),base.kind)).join('')}</select></label><label>${H('code')}<input name="code" maxlength="40" required></label><label>${H('name')}<input name="name" maxlength="160" required></label></fieldset><p role="alert" hidden></p></form>`,footer,onMount:bg=>{
  const f=bg.querySelector('form');submit(bg,P+'/locations',current,()=>({...base,kind:f.elements.kind.value,code:f.elements.code.value.trim(),name:f.elements.name.value.trim()}),r=>done(r.location))
 }})
}
function renameDialog(location,current,done){
 modal({title:T('edit'),body:`<form id="sl-form" class="sl-form"><fieldset><label>${H('name')}<input name="name" maxlength="160" value="${E(location.name)}" required></label></fieldset><p role="alert" hidden></p></form>`,footer,onMount:bg=>{const f=bg.querySelector('form');submit(bg,P+'/locations/'+location.uid,current,()=>({revision:location.revision,name:f.elements.name.value.trim()}),done,'put') }})
}
function archiveDialog(location,current,done){
 const k='archive'
 modal({title:T(k),body:`<form id="sl-form" class="sl-form"><fieldset><p>${H('archiveHint')}</p><b>${E(path(location))}</b></fieldset><p role="alert" hidden></p></form>`,footer,onMount:bg=>submit(bg,P+'/locations/'+location.uid,current,()=>({revision:location.revision,archived:true}),done,'put')})
}
function operationDialog(kind,location,row,all,current,done){
 const targets=all.filter(x=>x.kind==='bin'&&!x.archived&&x.uid!==location.uid)
 modal({title:T(kind),wide:true,body:`<form id="sl-form" class="sl-form"><fieldset><p class="sl-notice">${H('notice')}</p>${row?`<p><b>${E(row.name??row.item_name)} · ${E(row.sku)}</b><br>${H('available')}: ${E(qty(row.quantity_minor,row.precision,row.unit))}</p>`:`<label>${H('findProduct')}<input id="sl-product-query" maxlength="120" type="search"></label><button class="btn ghost" id="sl-product-find" type="button">${H('find')}</button><label>${H('item')}<select id="sl-item" required></select></label><div id="sl-item-pages"></div><label>${H('variant')}<select id="sl-variant" required></select></label><div id="sl-variant-pages"></div>`}
 ${kind==='move'?`<label>${H('destination')}<select name="destination" required>${option('',T('select'))}${targets.map(x=>option(x.uid,path(x))).join('')}</select></label>`:''}
 <label>${H('quantity')}<input name="quantity" required inputmode="decimal" maxlength="18"></label><p id="sl-operation-note" role="status"></p><label>${H('reason')}<input name="reason" maxlength="500"></label></fieldset><p role="alert" hidden></p></form>`,footer,onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('[type=submit]'),note=f.querySelector('#sl-operation-note')
  let items=[],variants=[],item=null,chosen=row??null,destination=null,busy=false,seq=0,search=''
  const alive=()=>current()&&f.isConnected
  const update=()=>{save.disabled=busy||!chosen||kind==='move'&&!destination}
  const defaultOption=()=>option('',T('select'))
  const pages=(id,page,total)=>`<div class="sl-actions"><button type="button" class="btn ghost" data-page-for="${id}" data-page="${page-1}" ${page<=1?'disabled':''}>${H('previous')}</button><small>${H('page',{page,total})}</small><button type="button" class="btn ghost" data-page-for="${id}" data-page="${page+1}" ${page>=total?'disabled':''}>${H('next')}</button></div>`
  const loadItems=async(page=1)=>{const ticket=++seq;busy=true;chosen=null;item=null;variants=[];items=[];update();f.querySelector('#sl-item').innerHTML=f.querySelector('#sl-variant').innerHTML=defaultOption();note.textContent=T('loading')
   try{const d=await api.get('/api/catalog?'+qstr({q:search,product_type:'stock',page,page_size:25}));if(!alive()||ticket!==seq)return;items=d.rows;f.querySelector('#sl-item').innerHTML=defaultOption()+items.map(x=>option(x.id,x.name+' · '+x.article)).join('');f.querySelector('#sl-item-pages').innerHTML=pages('items',d.page,d.pages);f.querySelector('#sl-variant-pages').innerHTML='';note.textContent=items.length?T('selectProductFirst'):T('noItems')}catch{if(alive())note.textContent=T('failed')}finally{if(alive()&&ticket===seq){busy=false;update()}}
  }
  const loadVariants=async(page=1)=>{const ticket=++seq;busy=true;chosen=null;variants=[];item=items.find(x=>String(x.id)===f.querySelector('#sl-item').value);f.querySelector('#sl-variant').innerHTML=defaultOption();update();if(!item){busy=false;update();return}
   try{const d=await api.get('/api/catalog/items/'+item.id+'?'+qstr({variant_page:page,variant_page_size:50}));if(!alive()||ticket!==seq)return;variants=d.variants.filter(x=>!x.archived);f.querySelector('#sl-variant').innerHTML=defaultOption()+variants.map(x=>option(x.id,x.sku+' '+Object.entries(x.parameters??{}).map(([k,v])=>k+': '+v).join(', ')+(x.barcodes?.length?' · '+x.barcodes.map(b=>b.code).join(', '):''))).join('');f.querySelector('#sl-variant-pages').innerHTML=pages('variants',d.variant_page,d.variant_pages);note.textContent=variants.length?'':T('noVariants')}catch{if(alive())note.textContent=T('failed')}finally{if(alive()&&ticket===seq){busy=false;update()}}
  }
  if(!row){
   f.querySelector('#sl-product-find').onclick=()=>{search=f.querySelector('#sl-product-query').value.trim();loadItems()}
   f.querySelector('#sl-product-query').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();f.querySelector('#sl-product-find').click()}}
   f.querySelector('#sl-item').onchange=()=>loadVariants()
   f.querySelector('#sl-variant').onchange=async e=>{const v=variants.find(x=>String(x.id)===e.target.value);const ticket=++seq;chosen=null;busy=!!v;update();if(!v)return
    try{const [d,pos]=await Promise.all([api.get(P+'/locations/'+location.uid),api.get('/api/inventory/position?'+qstr({warehouse_id:location.warehouse_id,variant_id:v.id}))]);if(!alive()||ticket!==seq)return;chosen={...arr(d.stock).find(x=>x.variant_id===v.id),variant_id:v.id,precision:item.precision,unit:item.unit,unassigned_minor:pos.unassigned_minor};note.textContent=pos.known?T('unassigned')+': '+qty(pos.unassigned_minor,item.precision,item.unit):T('unknown')}catch{if(alive())note.textContent=T('failed')}finally{if(alive()&&ticket===seq){busy=false;update()}}
   }
   f.addEventListener('click',e=>{const b=e.target.closest('[data-page-for]');if(b&&!b.disabled)(b.dataset.pageFor==='items'?loadItems:loadVariants)(Number(b.dataset.page))})
   loadItems()
  }
  if(kind==='move'){f.elements.destination.onchange=async e=>{const target=targets.find(x=>x.uid===e.target.value),ticket=++seq;destination=null;busy=!!target;update();if(!target)return
   try{const d=await api.get(P+'/locations/'+target.uid);if(!alive()||ticket!==seq)return;destination={uid:target.uid,revision:arr(d.stock).find(x=>x.variant_id===row.variant_id)?.revision??0}}catch{if(alive())note.textContent=T('failed')}finally{if(alive()&&ticket===seq){busy=false;update()}}
  };if(!targets.length)note.textContent=T('noDestination')}
  update()
  submit(bg,P+'/commands',current,()=>{const q=parseMinor(f.elements.quantity.value,chosen?.precision);if(!q||!chosen||busy||kind==='place'&&(!Number.isSafeInteger(chosen.unassigned_minor)||q>chosen.unassigned_minor)||kind!=='place'&&q>row.quantity_minor||kind==='move'&&!destination)throw Error(T('invalid'))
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
   const stats=[['required',p.requested_minor],['inHandling',p.in_handling_minor],['reservedExisting',p.reserved_minor??0],['atBins',p.assigned_minor],['notAssigned',p.unassigned_stock_minor],['remaining',p.remaining_minor],['shortage',p.shortage_minor]]
   root.innerHTML=`<p class="sl-notice">${H('pickHint')}</p><div class="sl-stats">${stats.map(([k,v])=>`<div><small>${k==='reservedExisting'?E(t('warehouse-picks.reserved','Reserved remaining')):H(k)}</small><strong class="${k==='shortage'&&v>0?'sl-shortage':''}">${q(v)}</strong></div>`).join('')}</div><h3>${E(d.item_name)} · ${E(d.sku)}</h3><div class="sl-contents">${arr(p.lines).map(x=>`<article class="sl-stock"><a href="${link(x.location.uid)}" data-close>${E(path(x.location))}</a><strong>${q(x.quantity_minor)}</strong></article>`).join('')||`<p>${H('noPick')}</p>`}</div>`
   }catch{if(current()&&root.isConnected)root.innerHTML=`<p role="alert">${H('failed')}</p>`}
 }})
}
