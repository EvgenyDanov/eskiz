import {api,esc,shopLocale} from '../core.js'
import {t} from '../i18n.js'
import {minorText} from '../shared/inventory-quantity.js'
const en={title:'My current work',intro:'Only current assignments and incoming transfers for you. Open the original task to record work or confirm actual receipt.',route:'Production tasks',picking:'Stock picking',handoff:'Incoming containers',transfer:'Incoming warehouse transfers',ready:'Ready to work',running:'In progress',blocked:'Waiting for prerequisites',held:'On hold — review source',review_required:'Open task to verify files',awaiting_receipt:'Awaiting actual receipt',unavailable:'Could not verify state',empty:'No current work',more:'More current work exists. Open the full list.',refresh:'Refresh',loading:'Checking your assignments…',failed:'Could not check assignments. Try again.',full:'Full list',open:'Open',sample:'Showing up to six current entries per section; this is not a total count.'}
const T=k=>t('sales-extra.work-inbox.'+k,en[k]),H=k=>esc(T(k)),E=esc
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x)
const pos=n=>Number.isSafeInteger(n)&&n>0
const links={route:'#/production-execution/mine',picking:'#/warehouse-picks',handoff:'#/handling-transfers/mine',transfer:'#/warehouse-transfers'}
const href=(kind,r)=>kind==='handoff'&&pos(r.id)?'#/handling-transfers/'+r.id:uuid(r.uid)?kind==='route'?'#/production-execution/'+r.uid+(pos(r.task_id)?'?task='+r.task_id:''):kind==='picking'?'#/warehouse-picks/'+r.uid:kind==='transfer'?'#/warehouse-transfers/'+r.uid:null:null
const amount=r=>Number.isSafeInteger(r.quantity_minor)?(minorText(r.quantity_minor,r.precision,shopLocale().startsWith('ru')?',':'.')??'—')+' '+t('inventory.'+r.unit,r.unit):''
export function mountWorkInbox(root,current){
 if(!document.getElementById('work-inbox-css')){const el=document.createElement('link');el.id='work-inbox-css';el.rel='stylesheet';el.href='/css/work-inbox.css';document.head.append(el)}
 root.innerHTML=`<header><div><h2>${H('title')}</h2><p>${H('intro')}</p></div><button class="btn ghost" type="button" data-work-refresh>${H('refresh')}</button></header><div data-work-results role="status">${H('loading')}</div>`
 const box=root.querySelector('[data-work-results]'),btn=root.querySelector('[data-work-refresh]');let serial=0
 const alive=()=>root.isConnected&&current()
 async function load(){const turn=++serial;btn.disabled=true;box.textContent=T('loading')
  try{const d=await api.get('/api/work-inbox');if(!alive()||turn!==serial)return
   if(!Array.isArray(d.sections)||d.sections.length!==4)throw Error('invalid work inbox')
   box.innerHTML=`<div class="wi-groups">`+Object.keys(links).map(kind=>{
    const s=d.sections.find(s=>s.kind===kind);if(!s)throw Error('invalid section')
    const rows=(Array.isArray(s.rows)?s.rows:[]).filter(r=>href(kind,r))
    return `<section class="wi-group" data-work-kind="${kind}"><div class="wi-group-head"><h3>${H(kind)}</h3><a href="${links[kind]}">${H('full')}</a></div>${s.available!==true?`<p class="wi-unknown">${H('unavailable')}</p>`:rows.length?`<ul>${rows.map(r=>`<li><a href="${E(href(kind,r))}"><div><strong>${E(r.title||r.sku)}</strong><small>${E([r.code,r.sku,amount(r)].filter(Boolean).join(' · '))}</small></div><span class="wi-state" data-state="${Object.hasOwn(en,r.state)?E(r.state):'unavailable'}">${H(Object.hasOwn(en,r.state)?r.state:'unavailable')}</span></a></li>`).join('')}</ul>`:!s.more?`<p class="wi-empty">${H('empty')}</p>`:''}${s.more?`<p class="wi-note">${H('more')}</p>`:''}</section>`
   }).join('')+`</div><p class="wi-note">${H('sample')}</p>`
  }catch{if(alive()&&turn===serial)box.textContent=T('failed')}
  finally{if(alive()&&turn===serial)btn.disabled=false}
 }
 btn.onclick=load;load()
}
