import {api,esc,fmtDate,fmtTime,modal,closeModal,shopLocale} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'

const ROOT='/api/handling-bin-returns',T=k=>t('handling.binReturn.'+k,k),H=k=>esc(T(k)),E=esc
const quantity=(n,u)=>E(minorText(n,u.precision,shopLocale().startsWith('ru')?',':'.'))+' '+E(t('inventory.'+u.unit,u.unit))
const id=()=>{if(crypto.randomUUID)return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;return [...b].map((x,i)=>([4,6,8,10].includes(i)?'-':'')+x.toString(16).padStart(2,'0')).join('')}
export async function mountBinReturn(unit,root,current,done){
 if(!root)return
 const alive=()=>root.isConnected&&current()
 try{
  const d=await api.get('/api/handling-units/'+unit.id+'/bin-returns')
  if(!alive()||d.unit_id!==unit.id)return
  if(!d.can_return&&!d.recent.length&&d.blocked!=='bin_return_defect')return
  root.innerHTML=`<article class="pd-row"><div><h3>${H('title')}</h3><p>${H('intro')}</p>${d.can_return?'<button type="button" class="btn ghost" id="hu-return-bin">'+H('open')+'</button>':('<p>'+H(d.blocked||'unavailable')+'</p>')}${d.recent.length?'<h4>'+H('history')+'</h4>'+d.recent.map(x=>`<p><strong>${quantity(x.quantity_minor,x)}</strong> → <a href="#/storage/${E(x.location_uid)}">${E(x.location_path)}</a> · ${E(x.actor)} · ${E(fmtDate(x.created_at))} ${E(fmtTime(x.created_at))}<br>${E(x.reason)}</p>`).join(''):''}</div></article>`
  root.querySelector('#hu-return-bin')?.addEventListener('click',()=>edit(unit,current,done))
 }catch{if(alive())root.innerHTML='<p role="status">'+H('unavailable')+'</p>'}
}
function edit(unit,current,done){
 modal({title:T('title'),body:`<div class="pd-form" id="hbr-root"><p><strong>${E(unit.display_code)} · ${E(unit.sku)}</strong> — ${quantity(unit.quantity_minor,unit)}</p><p>${H('intro')}</p><fieldset id="hbr-inputs"><label for="hbr-search">${H('search')}</label><input class="input" id="hbr-search" type="search" autocomplete="off" maxlength="160"><label for="hbr-cell">${H('cell')}</label><select class="input" required id="hbr-cell"></select><label for="hbr-qty">${H('quantity')}</label><input class="input" id="hbr-qty" inputmode="decimal" value="${E(minorText(unit.quantity_minor,unit.precision,shopLocale().startsWith('ru')?',':'.'))}" maxlength="18"><label for="hbr-reason">${H('reason')}</label><textarea class="input" id="hbr-reason" maxlength="300"></textarea></fieldset><div id="hbr-review" aria-live="polite"></div><fieldset id="hbr-confirm" hidden><label for="hbr-physical"><input id="hbr-physical" type="checkbox"> ${H('physical')}</label><label for="hbr-fit"><input id="hbr-fit" type="checkbox"> ${H('fit')}</label></fieldset><p role="alert" hidden></p></div>`,footer:`<button class="btn ghost" data-close type="button">${H('later')}</button><button class="btn ghost" type="button" id="hbr-preview" disabled>${H('preview')}</button><button class="btn primary" type="button" id="hbr-apply" disabled>${H('apply')}</button>`,onMount:bg=>{
 const root=bg.querySelector('#hbr-root'),inputs=root.querySelector('#hbr-inputs'),search=root.querySelector('#hbr-search'),cell=root.querySelector('#hbr-cell'),qty=root.querySelector('#hbr-qty'),reason=root.querySelector('#hbr-reason'),panel=root.querySelector('#hbr-review'),confirm=root.querySelector('#hbr-confirm'),physical=root.querySelector('#hbr-physical'),fit=root.querySelector('#hbr-fit'),err=root.querySelector('[role=alert]'),preview=bg.querySelector('#hbr-preview'),apply=bg.querySelector('#hbr-apply')
 let bins=[],review=null,pending=null,busy=false
 const alive=()=>root.isConnected&&current()
 const error=e=>{err.hidden=false;err.textContent=T(e?.data?.code&&['bin_return_stale','bin_return_defect','bin_return_transit','bin_return_cell','bin_return_scope','bin_return_empty','bin_return_confirmation','bin_return_quantity','bin_return_inactive','bin_return_request_conflict'].includes(e.data.code)?e.data.code:'failed')}
 const clear=()=>{review=null;pending=null;panel.textContent='';err.hidden=true;confirm.hidden=true;physical.checked=fit.checked=false;apply.disabled=true;apply.textContent=T('apply')}
 const renderBins=()=>{const selected=cell.value,q=search.value.trim().toLowerCase();cell.innerHTML='<option value="">'+H('select')+'</option>'+bins.filter(b=>(b.path+' '+b.name).toLowerCase().includes(q)).map(b=>`<option value="${E(b.uid)}">${E(b.path+' · '+b.name)}</option>`).join('');if([...cell.options].some(o=>o.value===selected))cell.value=selected;preview.disabled=!cell.value||busy}
 inputs.addEventListener('input',()=>{if(busy||pending)return;clear();renderBins()})
 inputs.addEventListener('change',()=>{if(busy||pending)return;clear();preview.disabled=!cell.value})
 const toggle=()=>{apply.disabled=busy||!review?.can_apply||!physical.checked||!fit.checked}
 physical.onchange=fit.onchange=toggle
 preview.onclick=async()=>{
  if(!alive()||busy)return
  clear();const n=parseMinor(qty.value,unit.precision)
  if(!cell.value||n===null||n<1||n>unit.quantity_minor||!reason.value.trim()){error({data:{code:'bin_return_quantity'}});return}
  busy=true;inputs.disabled=preview.disabled=true
  try{
   const r=await api.post(ROOT+'/preview',{unit_id:unit.id,location_uid:cell.value,quantity_minor:n,reason:reason.value.trim()})
   if(!alive())return
   if(r.unit.id!==unit.id||r.location.uid!==cell.value||r.input.quantity_minor!==n)throw Error('wrong preview')
   review=r
   panel.innerHTML=`<p><strong>${E(r.unit.display_code)} → ${E(r.location.path)}</strong></p><p>${H('remaining')}: ${quantity(r.unit.quantity_minor-n,unit)} · ${H('after')}: ${quantity(r.cell.quantity_minor+n,unit)}</p>${r.can_apply?'':'<p role="alert">'+H('bin_return_quantity')+'</p>'}`
   confirm.hidden=!r.can_apply
  }catch(e){if(alive())error(e)}
  finally{if(alive()){busy=false;inputs.disabled=false;preview.disabled=!cell.value;toggle()}}
 }
 apply.onclick=async()=>{
  if(!alive()||busy||(!pending&&(!review?.can_apply||!physical.checked||!fit.checked)))return
  if(!pending)pending={...review.input,request_id:id(),preview_sha256:review.preview_sha256,physically_returned:true,unused_and_fit:true}
  busy=true;inputs.disabled=confirm.disabled=preview.disabled=apply.disabled=true;err.hidden=true
  try{
   await api.post(ROOT,pending)
   if(!alive())return
   closeModal();await done()
  }catch(e){
   if(!alive())return
   busy=false
   if(!e.status||e.status>=500){err.hidden=false;err.textContent=T('uncertain');apply.textContent=T('retry');apply.disabled=false}
   else{clear();inputs.disabled=confirm.disabled=false;preview.disabled=!cell.value;error(e)}
  }
 }
 ;(async()=>{try{const data=await api.get('/api/storage/locations');if(!alive())return;bins=data.locations.filter(x=>x.warehouse_id===unit.warehouse_id&&x.kind==='bin'&&!x.archived&&!x.warehouse_archived);renderBins()}catch(e){if(alive())error(e)}})()
 }})
}
