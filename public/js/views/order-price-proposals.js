import {api,esc,fmtDate,fmtTime,confirmModal} from '../core.js'
import {getLanguage} from '../i18n.js'
import {salesOrderUid,scopedInvoiceAmount} from '../../custom-workspace/desk.js'

const words={ru:{title:'Внутренние предложения цен',hint:'Не счета и не документы для оплаты. Здесь только предложенная цена каждой позиции и количество. НДС, коммерческое согласование, покупатель, продавец, реквизиты и срок оплаты проверяются отдельно в обычном процессе выставления.',review:'Отметить просмотр',return:'Вернуть на доработку',reviewConfirm:'Подтверждаю, что ознакомился с этим предложением. Это не согласование коммерческих условий и не выставление счёта.',returnConfirm:'Предложение останется в истории. Сотрудник сможет подготовить новую версию, если заказ не изменился.',waiting:'Ожидает просмотра',reviewed:'Владелец ознакомился',returned:'Возвращено',current:'Источник не изменился',stale:'Источник или полномочия изменились',historical:'Историческая версия',noApproval:'Не согласовано · не выставлено',sum:'Сумма предложенных цен × количество',position:'Позиция',qty:'Количество',unitPrice:'Цена за шт.',amount:'Сумма позиции',author:'Автор на момент сохранения',historicalId:'Исторический ID',refresh:'Обновить',back:'Назад',next:'Далее',page:'Страница',failed:'Не удалось проверить предложения. Обновите список.',staleReview:'Данные изменились. Проверьте обновлённую запись перед повтором.',empty:'Предложений пока нет.',close:'Отмена',loading:'Проверяем…'},en:{title:'Internal proposed prices',hint:'Not invoices or documents for payment. Only proposed unit prices and quantities are shown. Tax, commercial approval, buyer, seller, legal details and payment due date must be verified separately through the normal invoicing workflow.',review:'Mark as viewed',return:'Return for revision',reviewConfirm:'I have reviewed this proposal. This does not approve commercial terms or issue an invoice.',returnConfirm:'The proposal stays in history. The employee can prepare a new version if the order remains eligible.',waiting:'Awaiting review',reviewed:'Owner reviewed',returned:'Returned',current:'Source unchanged',stale:'Source or access changed',historical:'Historical version',noApproval:'Not commercially approved · not issued',sum:'Sum of proposed prices × quantity',position:'Item',qty:'Quantity',unitPrice:'Unit price',amount:'Line amount',author:'Author at time of saving',historicalId:'Historical ID',refresh:'Refresh',back:'Previous',next:'Next',page:'Page',failed:'Could not check proposals. Refresh the list.',staleReview:'The data changed. Review the refreshed record before retrying.',empty:'No proposals yet.',close:'Cancel',loading:'Checking…'}}
const E=v=>esc(v??'')
// Mount only for an owner with a proven order UID; the API still independently
// checks fresh owner session and tenant on every read and review.
export async function mountOwnerPriceProposals(root,d,current){
 if(!root||!current()||window.__me?.authed!==true||window.__me?.is_owner!==true||window.__me?.custom_access_admin!==true||d?.kind!=='job'||!Number.isSafeInteger(d.job?.id)||typeof d.job.job_number!=='string')return
 const lang=getLanguage()==='en'?'en':'ru',T=k=>words[lang][k],H=k=>E(T(k)),date=x=>x?fmtDate(x)+' '+fmtTime(x):'—',alive=()=>current()&&root.isConnected
 const money=(v,p)=>E(scopedInvoiceAmount(v,p.currency,2,lang)||'—')
 let endpoint,uid,page=1,busy=false,ticket=0,notice=''
 const button=(key,attr)=>`<button class="btn ghost" type="button" ${attr}>${H(key)}</button>`
 const header=()=>`<div class="ow-card-head"><h3>${H('title')}</h3>${button('refresh','data-owner-price-refresh')}</div><p class="ow-muted">${H('hint')}</p>`
 const wireRefresh=()=>{root.querySelector('[data-owner-price-refresh]')?.addEventListener('click',()=>{if(!busy){notice='';load()}})}
 const valid=p=>salesOrderUid(p?.proposal_uid)&&p.issued===false&&p.commercial_approval===false&&Array.isArray(p.rows)&&p.rows.length>0&&p.rows.length<=50&&p.precision===2&&Number.isSafeInteger(p.line_sum_minor)&&[null,'reviewed_internal','returned'].includes(p.decision)
 const state=p=>p.decision==='reviewed_internal'?'reviewed':p.decision==='returned'?'returned':'waiting'
 const row=p=>`<article class="ow-price-proposal" data-owner-price="${E(p.proposal_uid)}"><div class="ow-list-row"><div><b>${H(state(p))}</b><p>${H('author')}: ${E(p.author_name||T('historicalId')+' #'+p.author_id)} · ${E(date(p.created_at))}</p><small>${H(!p.latest?'historical':p.source_current?'current':'stale')}</small></div><div class="ow-row-total"><small>${H('noApproval')}</small><strong>${money(p.line_sum_minor,p)}</strong></div></div><p><b>${H('sum')}: ${money(p.line_sum_minor,p)}</b></p><div class="ow-list">${p.rows.map(r=>`<div class="ow-list-row"><div><b>${H('position')} ${E(r.position)} · ${E(r.sku)}</b><p>${H('qty')}: ${E(r.quantity)} · ${Object.entries(r.sizes||{}).map(([k,n])=>E(k)+' × '+E(n)).join(' / ')}</p></div><div class="ow-row-total"><small>${H('unitPrice')}: ${money(r.unit_price_minor,p)}</small><b>${H('amount')}: ${money(r.line_sum_minor,p)}</b></div></div>`).join('')}</div>${p.latest&&p.decision===null?`<div class="ow-action-grid">${p.source_current?button('review','data-owner-price-choice="reviewed_internal"'):''}${button('return','data-owner-price-choice="returned"')}</div>`:''}</article>`
 async function load(){
  const n=++ticket;if(!alive())return
  try{
   if(!endpoint){const q=new URLSearchParams({job_id:String(d.job.id),job_number:d.job.job_number}),r=await api.get('/api/custom-access/orders/resolve?'+q);if(!alive()||n!==ticket)return;if(!salesOrderUid(r.order_uid)||r.job_number!==d.job.job_number)return;uid=r.order_uid;endpoint='/api/custom-access/orders/'+uid+'/price-proposals'}
   const result=await api.get(endpoint+'?page='+page);if(!alive()||n!==ticket)return
   if(result?.order_uid!==uid||!Array.isArray(result.rows)||!result.rows.every(valid)||!Number.isSafeInteger(result.pages)||result.pages<1)throw Error('Proposal review mismatch')
   // Do not add a new empty card to every old order. On explicit refresh of a
   // previously shown card, explain an empty result instead.
   if(!result.rows.length&&page===1&&root.hidden)return
   root.hidden=false;root.innerHTML=header()+(notice?`<p role="status">${E(notice)}</p>`:'')+result.rows.map(row).join('')+(result.rows.length?'':`<p>${H('empty')}</p>`)+(result.pages>1?`<div class="ow-action-grid"><button class="btn ghost" data-price-page="${page-1}" ${page<=1?'disabled':''}>${H('back')}</button><span>${H('page')} ${page} / ${result.pages}</span><button class="btn ghost" data-price-page="${page+1}" ${page>=result.pages?'disabled':''}>${H('next')}</button></div>`:'')
   wireRefresh();root.querySelectorAll('[data-price-page]').forEach(b=>b.onclick=()=>{if(!busy){page=Number(b.dataset.pricePage);notice='';load()}})
   root.querySelectorAll('[data-owner-price-choice]').forEach(b=>b.onclick=()=>{if(busy)return;const id=b.closest('[data-owner-price]').dataset.ownerPrice,decision=b.dataset.ownerPriceChoice,p=result.rows.find(x=>x.proposal_uid===id);if(!p||!p.latest||p.decision!==null)return
    confirmModal(T(decision==='returned'?'return':'review'),T(decision==='returned'?'returnConfirm':'reviewConfirm'),async()=>{
     if(!alive()||busy||n!==ticket)return;busy=true;root.querySelectorAll('button').forEach(el=>el.disabled=true)
     try{const response=await api.post(endpoint+'/'+id+'/review',{decision,confirmed:true});if(response.order_uid!==uid||response.proposal?.proposal_uid!==id||response.proposal?.decision!==decision||response.proposal?.issued!==false||response.proposal?.commercial_approval!==false)throw Error('Unconfirmed review');notice=T(decision==='returned'?'returned':'reviewed')}
     catch(e){notice=T(e.status===409?'staleReview':'failed')}
     finally{busy=false;if(alive())await load()}
    },T(decision==='returned'?'return':'review'))
   })
  }catch(e){if(!alive()||n!==ticket)return;if(e.status===403||e.status===401||e.status===404){root.hidden=true;return}root.hidden=false;root.innerHTML=header()+`<p role="alert">${H('failed')}</p>`;wireRefresh()}
 }
 await load()
}
