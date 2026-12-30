import {api,$,esc,shopLocale,setPage,routeToken,routeIsCurrent,modal,closeModal,toast,fmtDate,fmtTime} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'

const en={
 title:'Warehouse transfers',my:'My incoming transfers',intro:'Confirm dispatch and actual receipt separately. Goods in transit stay blocked at the source warehouse until receipt or confirmed physical return.',staffIntro:'Your assigned transfers. Confirm only the quantity that actually arrived, or record a discrepancy.',back:'All transfers',refresh:'Refresh',loading:'Loading…',failed:'Could not load. Refresh and retry.',missing:'Transfer not available.',none:'No matching transfers.',all:'All',status:'Status',in_transit:'In transit',received:'Received',returned:'Returned',resolved:'Resolved in parts',dispatch:'Confirm dispatch',receive:'Confirm receipt',return:'Confirm physical return',discrepancy:'Record discrepancy',reassign:'Change receiver',from:'Source warehouse',to:'Receiving warehouse',sender:'Sent by',receiver:'Received by / assigned to',sku:'SKU',search:'Search name, article, SKU or barcode',find:'Find',choose:'Choose this SKU',select:'Choose…',noItems:'No matching stock variants.',noWarehouses:'No recorded warehouse positions for this variant.',reason:'Reason / details',qty:'Quantity',dispatched:'Dispatched',remaining:'Still in transit',receivedQty:'Actually received',returnedQty:'Physically returned',physical:'Recorded physical total',free:'Free unassigned stock',outbound:'Outbound in transit',inbound:'Expected inbound',dispatchHint:'Choose the exact SKU, two known warehouse positions and another employee. Dispatch blocks free stock at the source. It does not yet decrease the source physical total or increase destination stock.',receiveHint:'Enter only the quantity that actually arrived. Acceptance records exactly that physical movement between warehouses; the unresolved remainder stays blocked.',returnHint:'Only confirm goods that physically returned to the source warehouse. The quantity is released from transit, with no new physical receipt. Goods lost or not returned must remain unresolved.',discrepancyHint:'Describe the discrepancy. This does not receive, return, write off or unlock any quantity in transit.',reassignHint:'Choose another active receiver, not the original sender. This does not change stock or confirm receipt.',noRelease:'Do not confirm a fictional return to close an unresolved transfer. Lost goods remain blocked until a separately reviewed resolution.',confirm:'Confirm',cancel:'Cancel',invalid:'Check the warehouse, employee, quantities, precision and reason.',conflict:'Transfer or stock position changed. Close this form and refresh before retrying.',uncertain:'Result uncertain. Retry the identical request below; do not enter another operation.',retry:'Retry identical request',saved:'Saved',previous:'Previous',next:'Next',page:'Page {page} of {total}',open:'Open transfer',history:'History',emptyHistory:'No recorded history.',scanLabel:'TRF code or QR link',scanHelp:'Enter a transfer code, identifier or scan its QR label. Sign-in is required; opening a transfer does not confirm receipt.',scanInvalid:'Enter a valid TRF code, identifier or link from this installation.',copy:'Copy transfer link',copied:'Link copied',id:'Transfer ID',label:'QR label',downloadLabel:'Download QR label',notRecorded:'No eligible confirmed warehouse position',history_dispatch:'Dispatched',history_receive:'Actually received',history_return:'Physically returned',history_discrepancy:'Discrepancy recorded',history_reassign:'Receiver changed',instantWarning:'Use the ordinary inventory transfer only for an already physically completed movement. Do not record the same consignment twice.',knownHint:'Both warehouse positions must have a confirmed count, even if the destination currently has zero.',sourceFree:'Free at source',destination:'Destination count',warehousePage:'Warehouse list — page {page} of {total}',noReceiver:'No other eligible active receiver.',detail:'Transfer details',actualQty:'Actual quantity',partial:'Any remaining quantity stays in transit.',receiveOnly:'Only the currently assigned receiver can confirm receipt.',journalLabel:'Confirmed warehouse transfer',opened:'Expected incoming is not part of physical or available stock.',newTransfer:'New transfer',oldInstant:'Ordinary confirmed movement',document:'Stock document',confirmReturn:'I confirm this quantity physically returned to the source warehouse.'
}
const T=(k,p)=>t('warehouse-transfers.'+k,en[k]??k,p),H=(k,p)=>esc(T(k,p)),E=x=>esc(x??'')
const P='/api/warehouse-transfers',R='#/warehouse-transfers'
const uid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x)
const posId=x=>/^[1-9]\d*$/.test(String(x))&&Number.isSafeInteger(Number(x))?Number(x):null
const arr=x=>Array.isArray(x)?x:[]
const unit=x=>t('inventory.'+x,String(x??''))
const num=(n,p)=>minorText(n,p,shopLocale().startsWith('ru')?',':'.')??'—'
const qty=(n,d)=>num(n,d.precision)+' '+unit(d.unit)
const query=x=>new URLSearchParams(Object.entries(x).filter(([,v])=>v!==undefined&&v!==null&&v!=='')).toString()
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const link=x=>R+'/'+encodeURIComponent(x)
const opt=(v,s,sel)=>`<option value="${E(v)}"${String(v)===String(sel)?' selected':''}>${E(s)}</option>`
const button=(k,a,extra='',primary=false)=>`<button type="button" class="btn ${primary?'':'ghost'}" data-wt-action="${a}" ${extra}>${H(k)}</button>`
function styles(){if(!$('#warehouse-transfers-css')){const el=document.createElement('link');el.id='warehouse-transfers-css';el.rel='stylesheet';el.href='/css/warehouse-transfers.css';document.head.append(el)}}
const metrics=(d,pairs=[['dispatched',d.quantity_minor],['remaining',d.remaining_minor],['receivedQty',d.received_minor],['returnedQty',d.returned_minor]])=>`<dl class="wt-metrics">${pairs.map(([k,v])=>`<div><dt>${H(k)}</dt><dd>${E(qty(v,d))}</dd></div>`).join('')}</dl>`
const header=d=>`<div class="wt-title"><div><p class="wt-eyebrow">${E(d.display_code)}</p><h2>${E(d.item_name)} · ${E(d.sku)}</h2><p>${E(d.from_warehouse)} → ${E(d.to_warehouse)}</p><p>${H('receiver')}: ${E(d.receiver_name)}</p></div><span class="wt-status wt-status-${E(d.status)}">${H(d.status)}</span></div>`
const pager=(p,key)=>p.pages>1?`<div class="wt-actions">${button('previous','page','data-key="'+key+'" data-page="'+(p.page-1)+'" '+(p.page<=1?'disabled':''))}<small>${H('page',{page:p.page,total:p.pages})}</small>${button('next','page','data-key="'+key+'" data-page="'+(p.page+1)+'" '+(p.page>=p.pages?'disabled':''))}</div>`:''
function saveForm(form,save,error,make,url,current,done){
 let pending=null
 form.addEventListener('submit',async e=>{e.preventDefault();if(!current()||save.disabled)return;error.hidden=true
  if(!pending)try{pending={...make(),request_id:requestId()}}catch{error.hidden=false;error.textContent=T('invalid');return}
  save.disabled=true;form.querySelector('fieldset').disabled=true
  try{const response=await api.post(url,pending);if(current()&&form.isConnected){toast(T('saved'));done(response)}}catch(e){if(!current()||!form.isConnected)return
   if(!e.status||e.status>=500){error.textContent=T('uncertain');save.textContent=T('retry')}
   else{pending=null;error.textContent=T(e.status===409?'conflict':'invalid');save.textContent=save.dataset.original;if(e.status===409){error.hidden=false;return}form.querySelector('fieldset').disabled=false}
   error.hidden=false;save.disabled=false
  }
 })
}
const footer=(key)=>`<button class="btn ghost" data-close>${H('cancel')}</button><button type="submit" class="btn" form="wt-form" data-original="${H(key)}">${H(key)}</button>`
let visit=0
export async function warehouseTransfersView(raw=''){
 styles();const ticket=++visit,token=routeToken(),current=()=>routeIsCurrent(token)&&ticket===visit,root=$('#view')
 const params=new URLSearchParams(location.hash.split('?')[1]||''),prefill={from:posId(params.get('warehouse')),variant:posId(params.get('variant'))}
 let page=1,seq=0,status='',openNew=params.get('new')==='1'
 setPage(T('title'),`<a class="btn ghost" href="${R}">${H('back')}</a><button type="button" class="btn ghost" id="wt-refresh">${H('refresh')}</button>`)
 async function render(){const stamp=++seq;root.innerHTML=`<section class="wt"><p role="status">${H('loading')}</p></section>`
  try{
   if(raw){const d=await api.get(P+'/'+encodeURIComponent(raw));if(!current()||stamp!==seq)return;detail(root,d,current,render)}
   else{
    const d=await api.get(P+'?'+query({page,page_size:20,status,warehouse_id:prefill.from,variant_id:prefill.variant}));if(!current()||stamp!==seq)return
    root.innerHTML=`<main class="wt"><header><div class="wt-title"><div><h1>${H(d.can_manage?'title':'my')}</h1><p>${H(d.can_manage?'intro':'staffIntro')}</p></div>${d.can_manage?button('newTransfer','new','id="wt-new"',true):''}</div></header><section class="wt-card"><form id="wt-scan" class="wt-search"><label>${H('scanLabel')}<input type="search" autocomplete="off" maxlength="240" required></label><button class="btn ghost" type="submit">${H('find')}</button><p class="wt-scan-hint">${H('scanHelp')}</p><p role="alert" hidden></p></form><div class="wt-title"><h2>${H('back')}</h2><label>${H('status')} <select id="wt-status">${['','in_transit','received','returned','resolved'].map(x=>opt(x,T(x||'all'),status)).join('')}</select></label></div><div class="wt-list">${arr(d.rows).map(r=>`<article class="wt-row">${header(r)}${metrics(r)}<a class="btn ghost" href="${link(r.uid)}">${H('open')}</a></article>`).join('')||'<p>'+H('none')+'</p>'}</div>${pager(d,'transfers')}</section></main>`
    root.querySelector('#wt-new')?.addEventListener('click',()=>newDialog(prefill,current,x=>location.hash=link(x.uid)))
    root.querySelector('#wt-status').onchange=e=>{status=e.target.value;page=1;render()}
    root.querySelector('.wt').onclick=e=>{const b=e.target.closest('[data-wt-action="page"]');if(b&&!b.disabled){page=Number(b.dataset.page);render()}}
    root.querySelector('#wt-scan').onsubmit=async e=>{e.preventDefault();const f=e.currentTarget,raw=f.querySelector('input').value.trim(),error=f.querySelector('[role=alert]');let value=raw
     if(!uid(value)){const prefix=raw.startsWith(R+'/')?R+'/':location.origin+'/'+R+'/';if(raw.startsWith(prefix))value=raw.slice(prefix.length)}
     if(uid(value)){location.hash=link(value);return}
     if(/^TRF-[0-9]{6,16}$/.test(raw)){try{const result=await api.get(P+'/lookup?'+query({code:raw}));if(current()&&f.isConnected&&uid(result.transfer?.uid))location.hash=link(result.transfer.uid);return}catch{if(current()&&f.isConnected){error.hidden=false;error.textContent=T('missing')}return}}
     error.hidden=false;error.textContent=T('scanInvalid')
    }
    if(openNew){openNew=false;if(d.can_manage)newDialog(prefill,current,x=>location.hash=link(x.uid))}
   }
  }catch(e){if(current()&&stamp===seq)root.innerHTML=`<section class="wt wt-card"><p role="alert">${H(e.status===403||e.status===404?'missing':'failed')}</p><a href="${R}" class="btn ghost">${H('back')}</a></section>`}
 }
 $('#wt-refresh').onclick=render;await render()
}

function newDialog(pre,current,done){
 modal({title:T('dispatch'),wide:true,body:`<form id="wt-form" class="wt-form"><fieldset><p class="wt-note">${H('dispatchHint')}</p><p>${H('knownHint')}</p><div id="wt-product-search"><label>${H('search')}<input type="search" name="search" maxlength="120" autocomplete="off"></label><button class="btn ghost" type="button" id="wt-find">${H('find')}</button><div id="wt-results"></div></div><div id="wt-variant-note" aria-live="polite"></div><div class="wt-grid"><label>${H('from')}<select name="from" required>${opt('',T('select'))}</select></label><label>${H('to')}<select name="to" required>${opt('',T('select'))}</select></label></div><div id="wt-warehouse-pages"></div><div id="wt-position" aria-live="polite"></div><label>${H('receiver')}<select name="receiver" required>${opt('',T('select'))}</select></label><p id="wt-member-note"></p><label>${H('qty')}<input name="quantity" inputmode="decimal" maxlength="18" required></label><label>${H('reason')}<textarea name="reason" maxlength="500" rows="3" required></textarea></label><p>${H('instantWarning')}</p></fieldset><p role="alert" hidden></p></form>`,footer:footer('dispatch'),onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('button[form=wt-form]'),results=f.querySelector('#wt-results'),note=f.querySelector('#wt-variant-note'),position=f.querySelector('#wt-position'),pages=f.querySelector('#wt-warehouse-pages'),memberNote=f.querySelector('#wt-member-note')
  let selected=null,warehouseRows=[],from=null,to=null,fromPos=null,toPos=null,seq=0,busy=false,search='',membersReady=false
  const alive=()=>current()&&f.isConnected
  function ready(){const q=parseMinor(f.elements.quantity.value,selected?.precision);save.disabled=busy||!selected||!membersReady||!fromPos?.known||!toPos?.known||fromPos.warehouse_id===toPos.warehouse_id||!q||q>fromPos.unassigned_minor||toPos.quantity_minor+(toPos.inbound_transit_minor??0)+q>1e12||!f.elements.receiver.value||!f.elements.reason.value.trim()}
  function clear(){selected=null;warehouseRows=[];from=to=fromPos=toPos=null;note.replaceChildren();position.replaceChildren();pages.replaceChildren();f.elements.from.innerHTML=f.elements.to.innerHTML=opt('',T('select'));ready()}
  f.addEventListener('input',ready);f.addEventListener('change',ready)
  api.get(P+'/members').then(d=>{if(!alive())return;const members=arr(d.members).filter(m=>m.id!==d.self_id);f.elements.receiver.innerHTML=opt('',T('select'))+members.map(m=>opt(m.id,m.name)).join('');membersReady=members.length>0;if(!membersReady)memberNote.textContent=T('noReceiver');ready()}).catch(()=>{if(alive())memberNote.textContent=T('failed')})
  async function searchItems(page=1){
   const ticket=++seq;clear();busy=true;ready();results.innerHTML=`<p>${H('loading')}</p>`;if(!search){busy=false;results.replaceChildren();ready();return}
   try{const p=await api.get('/api/storage/lookup?'+query({q:search,page,page_size:15}));if(!alive()||ticket!==seq)return
    results.innerHTML=p.rows.length?`<div class="wt-list">${p.rows.map(v=>`<article class="wt-result"><div><b>${E(v.item_name)}</b><small>${E(v.article)} · ${E(v.sku)}</small><small>${E(Object.entries(v.parameters??{}).map(([k,val])=>k+': '+val).join(', '))}</small></div>${button('choose','choose','data-variant="'+E(v.variant_id)+'"')}</article>`).join('')}</div>${pager(p,'products')}`:`<p>${H('noItems')}</p>`
   }catch{if(alive()&&ticket===seq)results.innerHTML=`<p role="alert">${H('failed')}</p>`}finally{if(alive()&&ticket===seq){busy=false;ready()}}
  }
  function showWarehouses(){
   for(const [name,value] of [['from',from],['to',to]]){
    const choices=[...warehouseRows];if(value&&!choices.some(w=>w.warehouse_id===value.warehouse_id))choices.push(value)
    f.elements[name].innerHTML=opt('',T('select'))+choices.map(w=>opt(w.warehouse_id,(w.warehouse_name??w.warehouse)+(w.warehouse_code?' · '+w.warehouse_code:''),value?.warehouse_id)).join('')
   }
  }
  const positionApi=(id,warehouse)=>api.get('/api/inventory/position?'+query({variant_id:id,warehouse_id:warehouse}))
  const good=p=>p?.known&&!p.item_archived&&!p.variant_archived&&!p.warehouse_archived
  async function warehouses(id,page=1,prefillFrom=null){
   const ticket=++seq;busy=true;ready();note.innerHTML=`<p>${H('loading')}</p>`
   try{const r=await api.get('/api/storage/lookup/'+id+'?'+query({warehouse_page:page,warehouse_page_size:25,page_size:1}));if(!alive()||ticket!==seq)return
    selected=r.variant;warehouseRows=r.warehouses.rows
    note.innerHTML=`<div class="wt-note"><b>${E(selected.item_name)} · ${E(selected.sku)}</b><p>${E(unit(selected.unit))}</p></div>`
    if(prefillFrom){const p=await positionApi(id,prefillFrom);if(!alive()||ticket!==seq)return;if(good(p))from={warehouse_id:p.warehouse_id,warehouse:p.warehouse}}
    showWarehouses();pages.innerHTML=warehouseRows.length?pager(r.warehouses,'warehouses'):`<p>${H('noWarehouses')}</p>`
   }catch{if(alive()&&ticket===seq){clear();note.innerHTML=`<p role="alert">${H('failed')}</p>`}}finally{if(alive()&&ticket===seq){busy=false;ready();if(selected&&from)await loadPositions()}}
  }
  async function loadPositions(){
   const ticket=++seq;busy=true;fromPos=toPos=null;ready();position.innerHTML=`<p>${H('loading')}</p>`
   if(!selected||!from&&!to){busy=false;position.replaceChildren();ready();return}
   if(from&&to&&from.warehouse_id===to.warehouse_id){position.innerHTML=`<p role="alert">${H('invalid')}</p>`;busy=false;ready();return}
   try{const [a,b]=await Promise.all([from?positionApi(selected.variant_id,from.warehouse_id):null,to?positionApi(selected.variant_id,to.warehouse_id):null]);if(!alive()||ticket!==seq)return
    fromPos=good(a)?a:null;toPos=good(b)?b:null
    position.innerHTML=(from?fromPos?`<h3>${H('from')}: ${E(fromPos.warehouse)}</h3>${metrics(selected,[['physical',fromPos.quantity_minor],['free',fromPos.unassigned_minor],['outbound',fromPos.outbound_transit_minor??0]])}`:`<p>${H('notRecorded')}</p>`:'')+(to?toPos?`<h3>${H('to')}: ${E(toPos.warehouse)}</h3>${metrics(selected,[['physical',toPos.quantity_minor],['inbound',toPos.inbound_transit_minor??0]])}<p>${H('opened')}</p>`:`<p>${H('notRecorded')}</p>`:'')
   }catch{if(alive()&&ticket===seq)position.innerHTML=`<p role="alert">${H('failed')}</p>`}finally{if(alive()&&ticket===seq){busy=false;ready()}}
  }
  f.querySelector('#wt-find').onclick=()=>{search=f.elements.search.value.trim();searchItems()}
  f.elements.search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();f.querySelector('#wt-find').click()}}
  f.elements.search.oninput=()=>{seq++;busy=false;clear();results.replaceChildren()}
  f.addEventListener('click',e=>{const b=e.target.closest('button[data-wt-action]');if(!b)return
   if(b.dataset.wtAction==='choose'){results.replaceChildren();from=to=fromPos=toPos=null;warehouses(posId(b.dataset.variant))}
   else if(b.dataset.wtAction==='page'){if(b.dataset.key==='products')searchItems(Number(b.dataset.page));else if(selected)warehouses(selected.variant_id,Number(b.dataset.page))}
  })
  for(const name of ['from','to'])f.elements[name].onchange=()=>{const id=posId(f.elements[name].value),choice=[...warehouseRows,from,to].find(w=>w?.warehouse_id===id)??null;if(name==='from')from=choice;else to=choice;loadPositions()}
  if(pre.variant)warehouses(pre.variant,1,pre.from);else ready()
  saveForm(f,save,f.querySelector('[role=alert]'),()=>{const quantity_minor=parseMinor(f.elements.quantity.value,selected?.precision),reason=f.elements.reason.value.trim(),receiver_id=posId(f.elements.receiver.value)
   if(!fromPos?.known||!toPos?.known||fromPos.warehouse_id===toPos.warehouse_id||!quantity_minor||quantity_minor>fromPos.unassigned_minor||toPos.quantity_minor+(toPos.inbound_transit_minor??0)+quantity_minor>1e12||!receiver_id||!reason||!selected)throw Error('invalid')
   return {from_warehouse_id:fromPos.warehouse_id,to_warehouse_id:toPos.warehouse_id,variant_id:selected.variant_id,quantity_minor,from_revision:fromPos.revision,to_revision:toPos.revision,receiver_id,reason}
  },P,alive,r=>{closeModal();done(r.transfer)})
 }})
}
function detail(root,data,current,refresh){
 const d=data.transfer,manage=data.can_manage===true,active=d.remaining_minor>0,receive=d.can_receive===true
 root.innerHTML=`<main class="wt"><section class="wt-card">${header(d)}${metrics(d)}<p><b>${H('sender')}:</b> ${E(d.sender_name)} · ${E(d.created_at?fmtDate(d.created_at)+' '+fmtTime(d.created_at):'')}</p><p><b>${H('reason')}:</b> ${E(d.reason)}</p><div class="wt-actions">${active&&receive?button('receive','receive','',true):''}${active?button('discrepancy','discrepancy'):''}${active&&manage?button('return','return')+button('reassign','reassign'):''}</div>${active&&!receive?`<p>${H('receiveOnly')}</p>`:''}${active?`<p class="wt-note">${H('noRelease')}</p>`:''}</section><section class="wt-card"><h2>${H('detail')}</h2><p>${H('id')}: <code>${E(d.uid)}</code></p><div class="wt-actions">${button('copy','copy')}</div>${uid(d.uid)?`<div class="wt-label"><img src="${E(P+'/'+d.uid+'/label.svg')}" alt="${H('label')}"><a href="${E(P+'/'+d.uid+'/label.svg')}" class="btn ghost" download>${H('downloadLabel')}</a></div>`:''}<p>${H('scanHelp')}</p></section><section class="wt-card"><h2>${H('history')}</h2><div class="wt-list">${arr(d.history).map(h=>`<article class="wt-history"><b>${H('history_'+h.kind)}</b><span>${E(h.actor??'')} · ${E(h.created_at?fmtDate(h.created_at)+' '+fmtTime(h.created_at):'')}</span>${h.quantity_minor>0?`<strong>${E(qty(h.quantity_minor,d))}</strong>`:''}<p>${E(h.reason??'')}</p>${h.inventory_document_id?`<small>${H('document')}: ${E(h.inventory_document_id)}</small>`:''}</article>`).join('')||'<p>'+H('emptyHistory')+'</p>'}</div></section></main>`
 root.querySelector('.wt').onclick=async e=>{const b=e.target.closest('[data-wt-action]');if(!b||!current())return;const k=b.dataset.wtAction
  if(k==='copy'){try{await navigator.clipboard.writeText(location.origin+'/'+link(d.uid));toast(T('copied'))}catch{toast(T('failed'),true)}return}
  if(!active)return
  if(k==='reassign'&&manage){b.disabled=true;try{const m=await api.get(P+'/members');if(current())commandDialog(d,k,arr(m.members).filter(x=>x.id!==d.sender_id&&x.id!==d.receiver_id),current,refresh)}catch{if(current())toast(T('failed'),true)}finally{b.disabled=false}}
  else if(k==='receive'&&receive||k==='return'&&manage||k==='discrepancy')commandDialog(d,k,[],current,refresh)
 }
}
function commandDialog(d,kind,members,current,refresh){
 const receive=kind==='receive',returned=kind==='return',reassign=kind==='reassign',quantity=receive||returned
 const hint=({receive:'receiveHint',return:'returnHint',reassign:'reassignHint',discrepancy:'discrepancyHint'})[kind]
 modal({title:T(kind),body:`<form id="wt-form" class="wt-form"><fieldset><p class="wt-note">${H(hint)}</p><p><b>${E(d.display_code)} · ${E(d.sku)}</b></p><p>${E(d.from_warehouse)} → ${E(d.to_warehouse)}</p><p>${H('remaining')}: ${E(qty(d.remaining_minor,d))}</p>${quantity?`<label>${H('actualQty')}<input name="quantity" inputmode="decimal" maxlength="18" required></label><p>${H('partial')}</p>`:''}${reassign?`<label>${H('receiver')}<select name="receiver" required>${opt('',T('select'))+members.map(x=>opt(x.id,x.name)).join('')}</select></label>${!members.length?'<p>'+H('noReceiver')+'</p>':''}`:''}<label>${H('reason')}<textarea name="reason" maxlength="500" rows="3" required></textarea></label>${returned?`<label class="wt-check"><input name="confirmReturn" type="checkbox" required>${H('confirmReturn')}</label>`:''}</fieldset><p role="alert" hidden></p></form>`,footer:footer('confirm'),onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('button[form=wt-form]');if(reassign&&!members.length)save.disabled=true
  saveForm(f,save,f.querySelector('[role=alert]'),()=>{const reason=f.elements.reason.value.trim();if(!reason)throw Error('invalid')
    const body={kind,revision:d.revision,reason}
    if(quantity){const q=parseMinor(f.elements.quantity.value,d.precision);if(!q||q>d.remaining_minor)throw Error('invalid');body.quantity_minor=q;body.from_revision=d.from_revision;if(receive)body.to_revision=d.to_revision;else if(!f.elements.confirmReturn.checked)throw Error('invalid')}
    if(reassign){const receiver_id=posId(f.elements.receiver.value);if(!members.some(m=>m.id===receiver_id))throw Error('invalid');body.receiver_id=receiver_id}
    return body
  },P+'/'+d.uid+'/commands',()=>current()&&f.isConnected,()=>{closeModal();refresh()})
 }})
}
