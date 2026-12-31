import {api,$,esc,setPage,routeToken,routeIsCurrent} from '../core.js'
import {updWords} from '../../custom-workspace/issued-upd.js'
const words={
 ru:{title:'Реестр УПД',intro:'Сохранённые бумажные УПД, подготовленные для подписания. Реестр не подтверждает подписи, проведение или отправку в ЭДО.',search:'Номер УПД, заказ, продавец или покупатель',find:'Найти',previous:'Назад',next:'Далее',page:'Страница',count:'Документов',empty:'Документов не найдено.',denied:'Реестр доступен только владельцу организации.',error:'Не удалось получить реестр. Обновите.',back:'Счета'},
 en:{title:'UPD register',intro:'Saved paper UPDs prepared for signing. The register does not prove signatures, posting or EDI delivery.',search:'UPD number, order, seller or buyer',find:'Find',previous:'Previous',next:'Next',page:'Page',count:'Documents',empty:'No documents found.',denied:'Only the organization owner can view this register.',error:'Could not load the register. Refresh.',back:'Invoices'}
}
const lang=()=>document.documentElement.lang==='en'?'en':'ru'
export const updRegisterTitle=()=>words[lang()].title
const ok=x=>x?.posted===false&&x?.signed===false&&x?.electronic_document===false
const row=x=>ok(x)&&/^[a-f0-9]{32}$/.test(x.document_uid||'')&&['upd1','upd2'].includes(x.kind)&&x.status==='prepared_for_signing'&&['number','document_date','transfer_date','order_number','seller_name','buyer_name'].every(k=>typeof x[k]==='string'&&x[k].length>0)
export async function updRegisterView(){
 const l=lang(),w=words[l],u=updWords[l],H=k=>esc(w[k]),U=k=>esc(u[k]),token=routeToken(),current=()=>routeIsCurrent(token)&&location.hash.split('?')[0]==='#/invoices/upd-register'
 setPage(w.title,`<button class="btn ghost" type="button" data-upd-reg-refresh>${U('refresh')}</button>`,`<a href="#/invoices">${H('back')}</a> /`)
 const root=$('#view')
 if(window.__me?.role!=='owner'||window.__me?.can_edit_profile!==true){root.innerHTML=`<section class="card card-b"><p role="alert">${H('denied')}</p></section>`;return}
 let page=1,q='',seq=0
 const date=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)?esc(l==='ru'?v.split('-').reverse().join('.'):v):'—'
 const info=(key,value)=>`<span><small class="dim">${U(key)}:</small> ${value}</span>`
 root.innerHTML=`<section class="settings-workspace stack"><p class="dim">${H('intro')}</p><form class="row" data-upd-reg-search style="gap:8px;flex-wrap:wrap;"><input class="input" type="search" name="q" maxlength="120" placeholder="${H('search')}" aria-label="${H('search')}" style="flex:1;min-width:0"><button class="btn primary" type="submit">${H('find')}</button></form><div class="stack" data-upd-reg-rows></div></section>`
 const list=root.querySelector('[data-upd-reg-rows]'),form=root.querySelector('[data-upd-reg-search]')
 async function load(){
  const n=++seq;list.innerHTML=`<section class="card card-b" role="status">${U('loading')}</section>`
  try{const p=await api.get('/api/primary-documents/upd-register?'+new URLSearchParams({page:String(page),q}));if(!current()||n!==seq)return
   if(!ok(p)||!Array.isArray(p.rows)||!p.rows.every(row)||!Number.isSafeInteger(p.page)||!Number.isSafeInteger(p.pages)||!Number.isSafeInteger(p.total))throw Error('Invalid UPD register')
   page=p.page;list.innerHTML=`<p class="dim">${H('count')}: <b>${esc(p.total)}</b> · ${H('page')} ${esc(page)} / ${esc(p.pages)}</p>`+(p.rows.length?p.rows.map(r=>`<section class="card card-b stack"><div class="row" style="gap:8px;flex-wrap:wrap;justify-content:space-between"><strong>${esc(r.number)} · ${U(r.kind)}</strong><a class="btn primary" href="/api/primary-documents/upd-register/${r.document_uid}/print" target="_blank" rel="noopener noreferrer" data-upd-reg-print>${U('print')} ↗</a></div><div class="row" style="gap:12px;flex-wrap:wrap;overflow-wrap:anywhere">${info('order',esc(r.order_number))}${info('date',date(r.document_date))}${info('transferDate',date(r.transfer_date))}</div><div style="overflow-wrap:anywhere">${info('seller',esc(r.seller_name))}<br>${info('buyer',esc(r.buyer_name))}</div><p class="dim">${U('unsigned')}</p></section>`).join(''):`<section class="card card-b">${H('empty')}</section>`)+`<div class="row" style="gap:8px"><button type="button" class="btn ghost" data-upd-reg-prev${page<=1?' disabled':''}>${H('previous')}</button><button type="button" class="btn ghost" data-upd-reg-next${page>=p.pages?' disabled':''}>${H('next')}</button></div>`
   list.querySelector('[data-upd-reg-prev]').onclick=()=>{if(page>1){page--;load()}};list.querySelector('[data-upd-reg-next]').onclick=()=>{if(page<p.pages){page++;load()}}
  }catch(e){if(current()&&n===seq)list.innerHTML=`<section class="card card-b" role="alert">${H([401,403].includes(e?.status)?'denied':'error')}</section>`}
 }
 form.onsubmit=e=>{e.preventDefault();q=form.elements.q.value.trim().slice(0,120);page=1;load()};$('[data-upd-reg-refresh]').onclick=()=>load()
 await load()
}
