import { api,$,esc,fmtDate,fmtTime,setPage,routeToken,routeIsCurrent,modal,closeModal,toast,shopLocale } from '../core.js'
import { t } from '../i18n.js'
import { minorText,parseMinor } from '../shared/inventory-quantity.js'

const CP='/api/custom-access/handling-handoffs',P='/api/handling-custody',T=(key,vars)=>t('handling.custody.'+key,key,vars),H=(key,vars)=>esc(T(key,vars)),E=v=>esc(v??'')
const reqId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const q=(v,p,u)=>minorText(v,p,shopLocale().startsWith('ru')?',':'.')+' '+t('inventory.'+u,u)
const errText=e=>!e?.status||e.status>=500?T('uncertain'):e.data?.code==='custody_discrepancy'?T('discrepancy'):e.status===403?T('denied'):e.status===404?T('missing'):e.status===409?T('conflict'):T('invalid')
const option=(id,name)=>`<option value="${id}">${E(name)}</option>`
const button=k=>`<button type="button" class="btn ghost" data-custody-kind="${k}">${H(k)}</button>`
const pager=(page,pages)=>`<div class="pd-pagination"><button type="button" class="btn ghost" data-custody-page="${page-1}" ${page<=1?'disabled':''}>${H('previous')}</button><span>${H('page',{page,total:pages})}</span><button type="button" class="btn ghost" data-custody-page="${page+1}" ${page>=pages?'disabled':''}>${H('next')}</button></div>`
function styles(){if(!$('#production-demand-style')){const el=document.createElement('link');el.id='production-demand-style';el.rel='stylesheet';el.href='/css/production-demand.css';document.head.append(el)}}
function transferMarkup(x){
 return `<article class="pd-row"><div><h3>${E(x.display_code)} · ${H(x.status)}</h3><p>${E(x.sku)} · ${E(x.item_name)}</p><p><strong>${E(q(x.quantity_minor,x.precision,x.unit))}</strong></p><p>${H('warehouse')}: ${E(x.warehouse)}</p><p>${H('route')}: ${E(x.from_location)} → ${E(x.to_location)}</p><p>${H('sender')}: ${E(x.sender)} · ${H('recipient')}: ${E(x.receiver)}</p><p>${E(x.reason)}</p><small>${E(fmtDate(x.created_at))} ${E(fmtTime(x.created_at))}</small>${x.resolved_at?`<p>${H('resolved')}: ${E(x.resolved_by)} · ${E(x.resolution_reason)} · ${E(fmtDate(x.resolved_at))}</p>`:''}</div><div class="pd-result">${x.can_receive?button('receive'):''}${x.can_return?button('return'):''}</div></article>`
}
function wireTransfer(root,x,current,done){
 root.querySelectorAll('[data-custody-kind]').forEach(b=>b.onclick=()=>transferDialog(b.dataset.custodyKind,x,current,done))
}
export async function assignedUnitTransfer(raw,current,root,done){
 const data=await api.get(P+'/for-unit/'+raw)
 if(!current())return
 root.innerHTML=`<section class="pd"><div class="pd-head"><div><h2>${H('mine')}</h2><p>${H('receiptIntro')}</p></div><a class="btn ghost" href="#/handling-transfers/mine">${H('allMine')}</a></div>${transferMarkup(data.transfer)}</section>`
 wireTransfer(root,data.transfer,current,done)
}
export async function transfersView(raw){
 styles();const token=routeToken(),hash=location.hash,current=()=>routeIsCurrent(token)&&location.hash===hash
 const mine=raw===undefined,detail=mine?null:Number(raw)
 let page=1,seq=0
 setPage(T('mine'),`<a class="btn ghost" href="#/production">${H('backProduction')}</a> <a class="btn ghost" href="#/handling-transfers/mine">${H('allMine')}</a> <button type="button" class="btn ghost" id="custody-refresh">${H('refresh')}</button>`)
 const render=async()=>{
  const ticket=++seq
  $('#view').innerHTML=`<section class="pd"><p role="status">${H('loading')}</p></section>`
  try{
   const data=await api.get(mine?P+'/mine?page='+page:P+'/transfers/'+detail)
   if(!current()||ticket!==seq)return
   if(mine&&page>data.pages){page=data.pages;return render()}
   $('#view').innerHTML=`<section class="pd"><div class="pd-head"><div><h2>${H('mine')}</h2><p>${H('receiptIntro')}</p></div></div>${mine?`<div class="pd-list">${data.rows.map(x=>`<article class="pd-row"><div><strong>${E(x.display_code)} · ${H(x.status)}</strong><p>${E(x.sku)} · ${E(x.from_location)} → ${E(x.to_location)}</p><p>${E(q(x.quantity_minor,x.precision,x.unit))}</p></div><a class="btn ghost" href="#/handling-transfers/${x.id}">${H('openTransfer')}</a></article>`).join('')||H('empty')}</div>${pager(data.page,data.pages)}`:transferMarkup(data.transfer)}</section>`
   const root=$('#view .pd')
   if(!mine)wireTransfer(root,data.transfer,current,render)
   else root.querySelectorAll('[data-custody-page]').forEach(b=>b.onclick=()=>{page=Number(b.dataset.custodyPage);render()})
  }catch(e){if(current()&&seq===ticket)$('#view').innerHTML=`<section class="pd"><p role="alert">${E(errText(e))}</p></section>`}
 }
 $('#custody-refresh').onclick=render;await render()
}
// Mounted inside the manager's physical unit card; independent custody history paging.
export async function mountCustody(unit,root,current,refresh){
 let page=1,seq=0
 const render=async()=>{
  const ticket=++seq;root.innerHTML=`<p role="status">${H('loading')}</p>`
  try{
   const [data,transfer]=await Promise.all([api.get(P+'/history/'+unit.id+'?page='+page),unit.active_transfer_id?api.get(P+'/transfers/'+unit.active_transfer_id):null])
   if(!current()||!root.isConnected||ticket!==seq)return
   if(page>data.pages){page=data.pages;return render()}
   const c=data.custody
   root.innerHTML=`<h3>${H('title')}</h3><p>${H('intro')}</p><p><strong>${H(c.custody_state)}</strong>${c.location_name?' · '+E(c.location_name):''}</p>${unit.state==='open'&&c.custody_state!=='in_transit'?`<div class="pd-buttons">${button('createLocation')}${c.custody_state==='unlocated'?button('place'):unit.quantity_minor>0?button('dispatch'):''}</div>`:''}${transfer?transferMarkup(transfer.transfer):''}<h4>${H('history')}</h4><div class="pd-list">${data.rows.map(e=>`<article class="pd-row"><div><strong>${H(e.kind)} · ${E(e.actor)}</strong><p>${e.from_location?E(e.from_location)+' → ':''}${E(e.to_location)}${e.receiver?' · '+E(e.receiver):''}</p><p>${E(e.reason)}</p><small>${E(fmtDate(e.created_at))} ${E(fmtTime(e.created_at))}</small></div><strong>${E(q(e.quantity_minor,unit.precision,unit.unit))}</strong></article>`).join('')||H('emptyHistory')}</div>${pager(data.page,data.pages)}`
   root.querySelectorAll('[data-custody-kind]').forEach(b=>b.onclick=()=>{
     const k=b.dataset.custodyKind
     if(k==='createLocation')locationDialog(unit,current,refresh)
     else if(k==='place'||k==='dispatch')dispatchDialog(k,unit,c,current,refresh)
     else if(transfer)transferDialog(k,transfer.transfer,current,refresh)
   })
   root.querySelectorAll('[data-custody-page]').forEach(b=>b.onclick=()=>{page=Number(b.dataset.custodyPage);render()})
  }catch(e){if(current()&&root.isConnected&&ticket===seq)root.innerHTML=`<p role="alert">${E(errText(e))}</p>`}
 }
 await render()
}
function submitRequest(f,submit,error,current,make,path,done){
 let pending=null
 f.addEventListener('submit',async e=>{
  e.preventDefault();if(!current()||submit.disabled)return
  error.hidden=true;submit.disabled=true;f.querySelector('fieldset').disabled=true
  try{
   if(!pending)pending={...make(),request_id:reqId()}
   await api.post(typeof path==='function'?path(pending):path,pending)
   if(current()&&f.isConnected){closeModal();toast(T('saved'));done()}
  }catch(e){if(!f.isConnected)return;error.textContent=errText(e);error.hidden=false
   if(!pending||(e.status&&e.status<500)){pending=null;f.querySelector('fieldset').disabled=false}else submit.textContent=T('retry')
   submit.disabled=false
  }
 })
}
const bad=()=>Object.assign(Error(),{status:400})
function dialog(kind,body,mount,disabled=false){
 modal({title:T(kind),body:`<form id="custody-form" class="pd-form"><fieldset>${body}</fieldset><p role="alert" class="pd-error" hidden></p></form>`,footer:`<button class="btn ghost" type="button" data-close>${H('cancel')}</button><button type="submit" class="btn" form="custody-form" ${disabled?'disabled':''}>${H('save')}</button>`,onMount:bg=>{const f=bg.querySelector('form');mount(f,bg.querySelector('[type=submit]'),f.querySelector('.pd-error'))}})
}
function locationDialog(unit,current,done){
 dialog('createLocation',`<p>${E(unit.warehouse)}</p><label for="custody-code">${H('code')}</label><input class="input" id="custody-code" maxlength="80" required><label for="custody-name">${H('name')}</label><input class="input" id="custody-name" maxlength="160" required>`,(f,b,e)=>submitRequest(f,b,e,current,()=>({warehouse_id:unit.warehouse_id,code:f.querySelector('#custody-code').value.trim(),name:f.querySelector('#custody-name').value.trim()}),P+'/locations',done))
}
function dispatchDialog(kind,unit,c,current,done){
 const dispatch=kind==='dispatch',customOwner=dispatch&&window.__me?.is_owner===true&&window.__me?.custom_access_admin===true
 dialog(kind,`<p>${H(dispatch?'dispatchIntro':'placeIntro')}</p><p>${E(unit.display_code)} · ${E(q(unit.quantity_minor,unit.precision,unit.unit))}</p><label for="custody-location">${H('destination')}</label><select class="input" id="custody-location" required></select><p id="custody-location-paging" role="status"></p><div class="pd-buttons" id="custody-location-controls"><button type="button" class="btn ghost" id="custody-loc-prev">${H('previous')}</button><button type="button" class="btn ghost" id="custody-loc-next">${H('next')}</button></div>${dispatch?`<label for="custody-receiver">${H('recipient')}</label><select class="input" id="custody-receiver" required></select>${customOwner?`<p id="custody-custom-status" role="status" hidden></p><label id="custody-custom-confirm-label" hidden><input type="checkbox" id="custody-custom-confirm"> ${H('customPhysical')}</label>`:''}`:''}<label for="custody-reason">${H('reason')}</label><textarea class="input" id="custody-reason" required maxlength="500" rows="3"></textarea>`,(f,b,e)=>{
  let page=1,ticket=0,locationsReady=false,membersReady=!dispatch
  const select=f.querySelector('#custody-location'),receiver=f.querySelector('#custody-receiver'),prev=f.querySelector('#custody-loc-prev'),next=f.querySelector('#custody-loc-next'),info=f.querySelector('#custody-location-paging')
  const customChoice=()=>customOwner&&receiver?.value.startsWith('custom:')
  if(dispatch)b.textContent=T('dispatchAction')
  const controls=f.querySelector('#custody-location-controls'),check=f.querySelector('#custody-custom-confirm'),checkLabel=f.querySelector('#custody-custom-confirm-label')
  const update=()=>{if(checkLabel)checkLabel.hidden=!customChoice();b.disabled=!locationsReady||!membersReady||!select.value||(dispatch&&!receiver.value)||customChoice()&&!check.checked}
  const loadMembers=async()=>{try{
   const legacy=await api.get(P+'/recipients');let custom=[]
   if(customOwner){try{const result=await api.get(CP+'/recipients');if(Array.isArray(result.members))custom=result.members}catch{if(f.isConnected&&current()){const status=f.querySelector('#custody-custom-status');status.textContent=T('customRecipientsUnavailable');status.hidden=false}}}
   if(!f.isConnected||!current())return
   receiver.innerHTML=option('',T('select'))+(customOwner&&custom.length?`<optgroup label="${H('legacyRecipients')}">${legacy.members.map(m=>option(m.id,m.name)).join('')}</optgroup><optgroup label="${H('customRecipients')}">${custom.filter(m=>Number.isSafeInteger(m.id)&&m.id>0).map(m=>option('custom:'+m.id,m.name)).join('')}</optgroup>`:legacy.members.map(m=>option(m.id,m.name)).join(''))
   membersReady=true;update()
  }catch(error){if(f.isConnected){e.textContent=errText(error);e.hidden=false}}}

  const load=async()=>{const seq=++ticket;locationsReady=false;update();prev.disabled=next.disabled=true;select.innerHTML='';info.hidden=false;controls.hidden=false;try{
   const d=await api.get(P+'/locations?'+new URLSearchParams({warehouse_id:unit.warehouse_id,page,page_size:25}))
   if(!current()||!f.isConnected||seq!==ticket)return
   select.innerHTML=option('',T('select'))+d.rows.filter(l=>l.id!==c.location_id).map(l=>option(l.id,l.code+' · '+l.name)).join('')
   info.textContent=T('page',{page:d.page,total:d.pages});info.hidden=controls.hidden=d.pages<=1;prev.disabled=d.page<=1;next.disabled=d.page>=d.pages;locationsReady=true;update()
  }catch(error){if(f.isConnected){info.textContent=errText(error);update()}}}
  if(dispatch)loadMembers()
  select.onchange=()=>{if(check)check.checked=false;update()};if(receiver)receiver.onchange=()=>{if(check)check.checked=false;update()};if(check)check.onchange=update
  prev.onclick=()=>{page--;load()};next.onclick=()=>{page++;load()};load()
  submitRequest(f,b,e,current,()=>{
   const to_location_id=Number(select.value),reason=f.querySelector('#custody-reason').value.trim()
   const recipient=dispatch?Number(customChoice()?receiver.value.slice(7):receiver.value):0
   if(!to_location_id||!reason||dispatch&&!Number.isSafeInteger(recipient)||dispatch&&recipient<=0||customChoice()&&!check.checked)throw bad()
   const common={unit_id:unit.id,stock_revision:unit.revision,custody_revision:c.custody_revision,to_location_id,reason}
   if(customChoice())return {...common,receiver_id:recipient,physical_confirmed:true}
   return {kind,...common,...(dispatch?{receiver_id:recipient}:{})}
  },pending=>pending.physical_confirmed===true?CP+'/dispatch':P+'/commands',done)
 },true)
}
function transferDialog(kind,x,current,done){
 dialog(kind,`<p>${H(kind==='receive'?'receiveIntro':'returnIntro')}</p><p>${E(x.display_code)} · ${E(q(x.quantity_minor,x.precision,x.unit))}</p><label for="custody-actual">${H('actualQuantity')} · ${E(t('inventory.'+x.unit,x.unit))}</label><input class="input" id="custody-actual" inputmode="decimal" maxlength="18" required><label for="custody-confirm-reason">${H('reason')}</label><textarea class="input" id="custody-confirm-reason" maxlength="500" rows="3" required></textarea>`,(f,b,e)=>submitRequest(f,b,e,current,()=>{
  const quantity_minor=parseMinor(f.querySelector('#custody-actual').value,x.precision),reason=f.querySelector('#custody-confirm-reason').value.trim()
  if(!quantity_minor||!reason)throw bad()
  return {kind,dispatch_id:x.id,custody_revision:x.custody_revision,quantity_minor,reason}
 },P+'/commands',done))
}
