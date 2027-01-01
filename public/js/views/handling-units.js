import {mountBinReturn} from './handling-bin-return.js'
import { api,$,esc,fmtDate,fmtTime,setPage,routeToken,routeIsCurrent,modal,closeModal,toast,shopLocale } from '../core.js'
import { mountCustody,assignedUnitTransfer } from './handling-custody.js'
import { t } from '../i18n.js'
import { minorText,parseMinor } from '../shared/inventory-quantity.js'

const P='/api/handling-units',T=(key,vars)=>t('handling.'+key,key,vars),H=(key,vars)=>esc(T(key,vars)),E=v=>esc(v??'')
const uid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s)
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const quantity=(v,p,u)=>minorText(v,p,shopLocale().startsWith('ru')?',':'.')+' '+t('inventory.'+u,u)
const unitLink=id=>'#/handling-units/'+id
const scope=u=>u.demand_kind==='job'?`${H('orderNumber')}: ${E(u.job_number)}${!u.job_id?' · '+H('orderDetached'):''}`:H('stockReplenishment')
const orderLink=u=>u.demand_kind==='job'&&Number.isSafeInteger(u.job_id)&&u.job_id>0?`<a class="btn ghost" href="#/work-order/job/${u.job_id}">${H('openOrder')}</a>`:''
const errorText=e=>!e?.status||e.status>=500?T('uncertain'):e.status===403?T('denied'):e.status===404?T('missing'):e.data?.code==='handling_stock'?T('stockError'):e.data?.code==='handling_demand'?T('demandError'):e.status===409?T('conflict'):T('invalid')
const link=(id,label)=>`<a href="${unitLink(id)}" class="btn ghost">${E(label)}</a>`
const button=(kind)=>`<button type="button" class="btn ghost" data-kind="${kind}">${H(kind)}</button>`
const pager=(page,pages)=>`<div class="pd-pagination"><button type="button" class="btn ghost" id="hu-prev" ${page<=1?'disabled':''}>${H('previous')}</button><span>${H('page',{page,total:pages})}</span><button type="button" class="btn ghost" id="hu-next" ${page>=pages?'disabled':''}>${H('next')}</button></div>`
function styles(){if(!$('#production-demand-style')){const el=document.createElement('link');el.id='production-demand-style';el.rel='stylesheet';el.href='/css/production-demand.css';document.head.append(el)}}
export async function handlingUnitsView(rawId){
 styles()
 const hash=location.hash,token=routeToken(),current=()=>routeIsCurrent(token)&&location.hash===hash
 const demand=new URLSearchParams(hash.split('?')[1]||'').get('demand')||''
 const detail=uid(rawId)?rawId:null
 let page=1,seq=0
 setPage(T('title'),`<a class="btn ghost" href="#/inventory">${H('backInventory')}</a> <a class="btn ghost" href="#/handling-units">${H('allUnits')}</a> <a class="btn ghost" href="#/handling-transfers/mine">${E(t('handling.custody.mine','My handoffs'))}</a> <button class="btn ghost" id="hu-refresh">${H('refresh')}</button>`)
 const render=async()=>{
  const ticket=++seq
  $('#view').innerHTML=`<section class="pd"><p role="status">${H('loading')}</p></section>`
  try{
   const data=await api.get(detail?P+'/'+detail+'/history?page='+page:P+'?'+new URLSearchParams({page,...(uid(demand)?{demand_uid:demand}:{})}))
   if(!current()||ticket!==seq)return
   if(page>data.pages){page=data.pages;return render()}
   const rows=data.rows,unit=data.unit
   const listing=`<form id="hu-search"><label for="hu-code">${H('findCode')}</label><div class="pd-buttons"><input class="input" id="hu-code" required maxlength="160" autocomplete="off"><button type="submit" class="btn ghost">${H('find')}</button></div><p id="hu-search-error" role="alert"></p></form>${uid(demand)?`<p><code>${E(demand)}</code></p><button id="hu-create" class="btn">${H('create')}</button>`:''}<div class="pd-list">${rows.map(u=>`<article class="pd-row"><div><strong>${E(u.display_code)} · ${E(u.sku)}</strong><p>${E(u.item_name)} · ${E(u.warehouse)}</p><p>${scope(u)} · ${H(u.state)}</p></div><div class="pd-result"><strong>${E(quantity(u.quantity_minor,u.precision,u.unit))}</strong>${link(u.id,T('openCard'))}</div></article>`).join('')||H('empty')}</div>`
   const body=unit?`<article class="pd-row"><div><h2>${E(unit.display_code)}</h2><p>${scope(unit)}</p>${orderLink(unit)}<p>${E(unit.item_name)} · ${E(unit.sku)}</p><p>${E(unit.warehouse)} · ${H(unit.state)}</p><p><strong>${E(quantity(unit.quantity_minor,unit.precision,unit.unit))}</strong></p><p><code>${E(unit.id)}</code></p><div class="pd-buttons">${unit.state==='open'&&unit.custody_state!=='in_transit'?['pack','unpack','split','merge','close'].map(button).join(''):''}${unit.state==='open'&&unit.quantity_minor>0&&unit.custody_state!=='in_transit'?`<a class="btn ghost" href="#/quarantine?new=1&variant=${E(unit.variant_id)}&warehouse=${E(unit.warehouse_id)}${uid(unit.demand_uid)?'&demand='+E(unit.demand_uid):''}">${E(t('quarantine.report','Report a defect'))}</a>`:''}</div></div><div class="pd-result"><img alt="${H('qr')}" width="180" height="188" src="${P}/${unit.id}/label.svg"><a class="btn ghost" href="${P}/${unit.id}/label.svg" download="${E(unit.display_code)}.svg">${H('downloadLabel')}</a></div></article><section id="hu-bin-return"></section><section id="hu-custody"></section><h3>${H('history')}</h3><div class="pd-list">${rows.map(e=>`<article class="pd-row"><div><strong>${H(e.kind)} · ${E(e.actor)}</strong><p>${E(e.reason)}</p><small>${E(fmtDate(e.created_at))} ${E(fmtTime(e.created_at))}</small></div><div class="pd-result"><strong>${E(quantity(e.quantity_minor,unit.precision,unit.unit))}</strong><span>${H(e.state)}</span></div></article>`).join('')}</div>`:listing
   $('#view').innerHTML=`<section class="pd"><div class="pd-head"><div><h2>${H('title')}</h2><p>${H('intro')}</p>${!detail&&!uid(demand)?`<p>${H('startFromDemand')}</p>`:''}</div></div>${body}${pager(data.page,data.pages)}</section>`
   $('#hu-prev').onclick=()=>{page--;render()};$('#hu-next').onclick=()=>{page++;render()}
   $('#hu-create')?.addEventListener('click',()=>edit('create',null,demand,current,render))
   $('#hu-search')?.addEventListener('submit',async e=>{e.preventDefault();const err=$('#hu-search-error');err.textContent='';try{const code=$('#hu-code').value.trim(),r=await api.get(P+'/lookup?'+new URLSearchParams({code}));if(current())location.hash=unitLink(r.unit.id)}catch(error){if(current())err.textContent=errorText(error)}})
   $('.pd').querySelectorAll('[data-kind]').forEach(b=>b.onclick=()=>edit(b.dataset.kind,unit,demand,current,render))
   if(unit){const stillCurrent=()=>current()&&ticket===seq;await Promise.all([mountBinReturn(unit,$('#hu-bin-return'),stillCurrent,render),mountCustody(unit,$('#hu-custody'),stillCurrent,render)])}
  }catch(e){if(current()&&seq===ticket){
    if(detail&&e.status===403){try{await assignedUnitTransfer(detail,()=>current()&&seq===ticket,$('#view'),render);return}catch{}}
    if(current()&&seq===ticket)$('#view').innerHTML=`<section class="pd"><p role="alert">${H(e.status===403?'denied':e.status===404?'missing':'failed')}</p></section>`
   }}
 }
 $('#hu-refresh').onclick=render
 await render()
}
function edit(kind,unit,demand,current,done){
 const hasQty=['pack','unpack','split'].includes(kind),merge=kind==='merge',create=kind==='create'
 modal({title:T(kind),body:`<form id="hu-form" class="pd-form"><fieldset>${create?`<label for="hu-warehouse">${H('warehouse')}</label><select class="input" required id="hu-warehouse"></select><p id="hu-warehouse-info" role="status"></p><div class="pd-buttons"><button id="hu-wh-prev" type="button" class="btn ghost">${H('previous')}</button><button id="hu-wh-next" type="button" class="btn ghost">${H('next')}</button></div>`:''}${hasQty?`<label for="hu-quantity">${H('quantity')} · ${E(t('inventory.'+unit.unit,unit.unit))}</label><input class="input" id="hu-quantity" inputmode="decimal" maxlength="18" required>`:''}${merge?`<label for="hu-target">${H('target')}</label><input class="input" id="hu-target" required maxlength="160" autocomplete="off">`:''}<label for="hu-reason">${H('reason')}</label><textarea class="input" id="hu-reason" required maxlength="500" rows="3"></textarea></fieldset><p role="alert" class="pd-error" hidden></p></form>`,footer:`<button class="btn ghost" type="button" data-close>${H('cancel')}</button><button class="btn" form="hu-form" type="submit" ${create?'disabled':''}>${H('save')}</button>`,onMount:bg=>{
  const f=bg.querySelector('form'),submit=bg.querySelector('[type=submit]'),err=f.querySelector('.pd-error')
  let pending=null,warehousePage=1,loadTicket=0
  if(create){
   const select=f.querySelector('#hu-warehouse'),prev=f.querySelector('#hu-wh-prev'),next=f.querySelector('#hu-wh-next'),info=f.querySelector('#hu-warehouse-info')
   const load=async()=>{const ticket=++loadTicket;submit.disabled=true;select.innerHTML='';prev.disabled=next.disabled=true;try{const d=await api.get('/api/inventory/warehouses?page='+warehousePage+'&page_size=25');if(!current()||!f.isConnected||ticket!==loadTicket)return;select.innerHTML='<option value="">'+H('select')+'</option>'+d.rows.filter(w=>!w.archived).map(w=>`<option value="${w.id}">${E(w.code+' · '+w.name)}</option>`).join('');info.textContent=T('page',{page:d.page,total:d.pages});prev.disabled=d.page<=1;next.disabled=d.page>=d.pages;select.onchange=()=>{submit.disabled=!select.value}}catch(e){if(f.isConnected)info.textContent=T('failed')}}
   prev.onclick=()=>{warehousePage--;load()};next.onclick=()=>{warehousePage++;load()};load()
  }
  f.addEventListener('submit',async e=>{
   e.preventDefault();if(!current()||submit.disabled)return
   err.hidden=true;submit.disabled=true;f.querySelector('fieldset').disabled=true
   try{
    if(!pending){
     const reason=f.querySelector('#hu-reason').value.trim();if(!reason)throw Object.assign(Error(),{status:400})
     const b={kind,reason,request_id:requestId()}
     if(create){b.demand_uid=demand;b.warehouse_id=Number(f.querySelector('#hu-warehouse').value)}
     else{b.unit_id=unit.id;b.revision=unit.revision;b.custody_revision=unit.custody_revision}
     if(hasQty){const q=parseMinor(f.querySelector('#hu-quantity').value,unit.precision);if(!q)throw Object.assign(Error(),{status:400});b.quantity_minor=q}
     if(merge){const code=f.querySelector('#hu-target').value.trim(),r=await api.get(P+'/lookup?'+new URLSearchParams({code}));b.target_id=r.unit.id;b.target_revision=r.unit.revision;b.target_custody_revision=r.unit.custody_revision}
     pending=b
    }
    await api.post('/api/handling-commands',pending)
    if(current()&&f.isConnected){closeModal();toast(T('saved'));done()}
   }catch(error){if(!f.isConnected)return;err.textContent=errorText(error);err.hidden=false;if(!pending||(error.status&&error.status<500)){pending=null;f.querySelector('fieldset').disabled=false}else submit.textContent=T('retry');submit.disabled=false}
  })
 }})
}
