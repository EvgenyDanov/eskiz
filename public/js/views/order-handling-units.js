import {groupT,groupSummary,groupListHref,groupStyles} from './handling-groups.js'
import {api,esc,shopLocale} from '../core.js'
import {t} from '../i18n.js'
import {minorText} from '../shared/inventory-quantity.js'
const en={orderUnits:'Order containers',orderUnitsIntro:'Containers linked to this exact production job, including closed ones. Quantities are recorded container contents, not stock availability or order fulfilment. Open each container to see its complete history.',orderUnitsEmpty:'No containers are linked to this job yet.',orderUnitsFailed:'Could not load linked containers. Try refreshing.',orderUnitsTotal:'Recorded containers: {n}',orderUnitsRefresh:'Refresh containers',orderUnitsContents:'Current contents',orderUnitsClosedLocation:'Last recorded custody',orderUnitsLocation:'Recorded custody',orderUnitsDestination:'Destination',orderUnitsReceiver:'Assigned receiver',orderUnitsPage:'Page {page} of {total}',orderUnitsLabel:'QR label',orderUnitsOpen:'Open container and history'}
const T=(k,p)=>t('handling.'+k,en[k]??k,p),H=(k,p)=>esc(T(k,p)),E=v=>esc(v??'')
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const orderHandlingPlaceholder=d=>d?.kind==='job'&&d?.capabilities?.sales===true&&Number.isSafeInteger(d.id)?`<section class="ow-card ow-order-units" data-order-handling><h3>${H('orderUnits')}</h3></section>`:''
const quantity=u=>{const n=minorText(u.quantity_minor,u.precision,shopLocale().startsWith('ru')?',':'.');return n===null?'—':n+' '+t('inventory.'+u.unit,u.unit)}
const custody=u=>{const state=['unlocated','at_location','in_transit'].includes(u.custody_state)?t('handling.custody.'+u.custody_state,u.custody_state):'—';return state+(u.location_name?' · '+u.location_name:'')}
export function renderOrderHandling(data,jobId){
 if(!Array.isArray(data?.rows)||data.rows.some(u=>u.job_id!==jobId||u.demand_kind!=='job'||!UUID.test(u.id)))throw Error('Invalid handling scope')
 const rows=data.rows.map(u=>`<article class="ow-order-unit"><div><strong>${E(u.display_code)}</strong> <span class="ow-muted">${E(t('handling.'+u.state,u.state))}</span><p>${E(u.item_name)} · ${E(u.sku)}</p><p>${E(u.warehouse)}</p><p>${H(u.state==='closed'?'orderUnitsClosedLocation':'orderUnitsLocation')}: ${E(custody(u))}</p>${u.custody_state==='in_transit'?`<p>${H('orderUnitsDestination')}: ${E(u.destination??'—')} · ${H('orderUnitsReceiver')}: ${E(u.receiver??'—')}</p>`:''}</div><div class="ow-order-unit-actions"><small>${H('orderUnitsContents')}</small><strong>${E(quantity(u))}</strong><a class="btn ghost" href="#/handling-units/${u.id}">${H('orderUnitsOpen')}</a><a class="btn ghost" href="/api/handling-units/${u.id}/label.svg" target="_blank" rel="noopener noreferrer">${H('orderUnitsLabel')}</a></div></article>`).join('')
 return `<div aria-live="polite"><p class="ow-muted">${H('orderUnitsTotal',{n:data.total})}</p><div class="ow-order-unit-list">${rows||`<p>${H('orderUnitsEmpty')}</p>`}</div>${data.pages>1?`<div class="ow-order-units-page"><button class="btn ghost" data-units-page="${data.page-1}" ${data.page<=1?'disabled':''}>${E(t('handling.previous','Previous'))}</button><span>${H('orderUnitsPage',{page:data.page,total:data.pages})}</span><button class="btn ghost" data-units-page="${data.page+1}" ${data.page>=data.pages?'disabled':''}>${E(t('handling.next','Next'))}</button></div>`:''}</div>`
}
export async function mountOrderHandling(panel,d,current,onState=()=>{}){
 const root=panel?.querySelector('[data-order-handling]');if(!root||d.capabilities?.sales!==true||d.kind!=='job')return
 let page=1,seq=0,groupOpen=false
 groupStyles()
 const groupsMarkup=()=>`<details class="ow-group-preview" ${groupOpen?'open':''}><summary>${E(groupT('title'))}</summary><p class="ow-muted">${E(groupT('scope'))}</p><a class="btn ghost" href="${E(groupListHref(d.id))}">${E(groupT('manage'))}</a><div data-hg-summary></div></details>`
 function wireGroups(){const details=root.querySelector('.ow-group-preview');if(!details)return;let ticket=0;async function fetchGroups(){const n=++ticket,holder=details.querySelector('[data-hg-summary]');holder.textContent=groupT('loading');try{const r=await api.get('/api/handling-groups?'+new URLSearchParams({job_id:d.id,page_size:5}));if(current()&&details.isConnected&&details.open&&n===ticket)holder.innerHTML=`<p>${E(groupT('groupCount',{n:r.total}))}</p>${r.rows.map(groupSummary).join('')}`}catch{if(current()&&details.isConnected&&details.open&&n===ticket)holder.textContent=groupT('failed')}}details.ontoggle=()=>{groupOpen=details.open;if(groupOpen)fetchGroups()};if(details.open)fetchGroups()}
 const shell=()=>`<div class="ow-order-units-head"><h3>${H('orderUnits')}</h3><button type="button" class="btn ghost" data-units-refresh>${H('orderUnitsRefresh')}</button></div><p class="ow-muted">${H('orderUnitsIntro')}</p>`
 async function load(){const ticket=++seq;const alive=()=>current()&&root.isConnected&&ticket===seq
  if(!alive())return;root.innerHTML=shell()+`<p role="status">${E(t('handling.loading','Loading…'))}</p>`
  try{const r=await api.get('/api/handling-units?'+new URLSearchParams({job_id:d.id,page,page_size:10}));if(!alive())return
   if(!Number.isSafeInteger(r.pages)||r.pages<1||!Number.isSafeInteger(r.page)||!Number.isSafeInteger(r.total)||r.total<0)throw Error('Invalid paging')
   if(page>r.pages){page=r.pages;return load()}
   root.innerHTML=shell()+renderOrderHandling(r,d.id)+groupsMarkup();wireGroups();onState({total:r.total})
  }catch{if(alive()){root.innerHTML=shell()+`<p role="alert">${H('orderUnitsFailed')}</p>`;onState(null)}}
 }
 root.onclick=e=>{const b=e.target.closest?.('[data-units-page],[data-units-refresh]');if(!b||b.disabled)return;if(b.hasAttribute('data-units-refresh')){load();return}const n=Number(b.dataset.unitsPage);if(Number.isSafeInteger(n)&&n>=1){page=n;load()}}
 await load()
}
