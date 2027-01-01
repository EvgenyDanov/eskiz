import {mountConstructorOrderCreate} from './constructor-order-create.js'
import {api,esc,shopNumber,fmtDate,fmtTime,$} from '../core.js'
import {t,th} from '../i18n.js'
import {renderConstructorPreview} from './constructor-preview.js'
const T=(k,f,v)=>t('tools-extra.constructor-preview.intake-'+k,f,v)
const H=(k,f,v)=>th('tools-extra.constructor-preview.intake-'+k,f,v)
const PATH='/api/integrations/constructor/intake'
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const states={pending:['pending','To review'],reviewed:['reviewed','Internally reviewed'],discarded:['archived','Archived'],linked:['linked','Order created']}
const actions={saved:['saved-event','Saved to incoming requests'],reviewed:['reviewed-event','Internal review recorded'],discarded:['archived-event','Archived'],order_created:['linked','Order created']}
const state=s=>Object.hasOwn(states,s)?T(...states[s]):T('unknown','Unknown state')
const action=s=>Object.hasOwn(actions,s)?T(...actions[s]):T('unknown','Unknown state')
const count=n=>Number.isSafeInteger(n)?shopNumber(n):'—'
const datetime=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))?fmtDate(s)+' · '+fmtTime(s):'—'
const validRequest=r=>r&&typeof r.uid==='string'&&UUID.test(r.uid)&&(r.state==='linked'?(r.eskiz_order_id===null||Number.isSafeInteger(r.eskiz_order_id)&&r.eskiz_order_id>0):r.eskiz_order_id===null)&&r.source_authenticity_verified===false&&Object.hasOwn(states,r.state)
const uid=()=>{if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const x=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');return x.slice(0,8)+'-'+x.slice(8,12)+'-'+x.slice(12,16)+'-'+x.slice(16,20)+'-'+x.slice(20)}
const requestNumber=r=>T('request','Request № {number}',{number:String(r.source_order_id)})
const reason=e=>{
  const code=e?.data?.code
  if(code==='constructor_intake_stale')return T('stale','The request changed. Refresh and review it before recording a decision.')
  if(code==='constructor_intake_integrity')return T('integrity','The saved source failed its integrity check. Do not process this request.')
  if(code==='constructor_intake_invalid')return T('invalid','Check the review action and note.')
  if([401,403].includes(e?.status))return T('denied','Only a signed-in manager or owner can access this queue.')
  if(e?.status===404)return T('missing','The incoming request is unavailable.')
  return T('failed','Could not load or update incoming requests. Try again.')
}
export function constructorIntakeMarkup(){
  return `<section class="mi-file constructor-preview" id="constructor-intake" aria-labelledby="cqi-heading">
    <div class="cmp-heading"><h2 id="cqi-heading">${H('title','Incoming design requests')}</h2><span class="cmp-pill">${H('not-orders','Not orders')}</span></div>
    <p class="cmp-desc">${H('intro','Manually saved constructor files awaiting processing. Reviewing or archiving a request does not approve it, create an order or start production.')}</p>
    <div class="st-row cqi-toolbar"><div class="field"><label for="cqi-filter">${H('filter','Filter requests')}</label><select class="input" id="cqi-filter" >
      <option value="all">${H('all','All requests')}</option><option value="pending" selected>${H('pending','To review')}</option><option value="reviewed">${H('reviewed','Internally reviewed')}</option><option value="linked">${H('linked','Order created')}</option><option value="discarded">${H('archived','Archived')}</option>
    </select></div><button class="btn ghost" type="button" id="cqi-refresh">${H('refresh','Refresh')}</button></div>
    <p id="cqi-list-message" class="cmp-message" role="status" aria-live="polite"></p>
    <div id="cqi-list" class="cqi-list"></div><button type="button" class="btn ghost" id="cqi-more" hidden>${H('more','Show more')}</button>
    <div class="cqi-detail" id="cqi-detail" tabindex="-1" hidden></div>
  </section>`
}
function listRow(r){
  return `<button class="cqi-row" type="button" data-intake-uid="${esc(r.uid)}" aria-pressed="false"><span><strong>${esc(requestNumber(r))}</strong><small>${esc(r.source_label)} · ${esc(datetime(r.created_at))}</small></span><span class="cqi-row-summary"><small>${H('quantity','{positions} positions · {quantity} pcs',{positions:count(r.positions),quantity:count(r.quantity)})}</small><span class="cmp-pill">${esc(state(r.state))}</span></span></button>`
}
function renderDetail(d){
  const r=d?.request
  if(!validRequest(r)||d.actual_order_created!==(r.state==='linked')||d.read_only_source!==true||!Array.isArray(d.history)||
     d.preview?.source?.sha256!==r.source_sha256||d.preview?.source?.order_id!==r.source_order_id)
    throw Error('invalid_intake_detail')
  const history=d.history.map(e=>`<li><strong>${esc(action(e.action))}</strong><small>${esc(e.actor||'')} · ${esc(datetime(e.at))}</small>${e.note?`<p>${esc(e.note)}</p>`:''}</li>`).join('')
  return `<header class="cmp-heading"><div><h3>${esc(requestNumber(r))}</h3><span class="cmp-muted">${esc(r.source_label)}</span></div><span class="cmp-pill">${esc(state(r.state))}</span></header>
    <p class="cmp-notice">${r.state==='linked'?H('order-linked-hint','An order was created. The source remains immutable; no prices or approvals were transferred.'):H('detail-safety','This is only an incoming design request. No order has been created; origin, approval, customer and SKU mappings remain unverified.')}</p>
    <details class="cmp-details cqi-snapshot"><summary>${H('snapshot','Saved source snapshot')}</summary>${renderConstructorPreview(d.preview,r.source_label)}</details>
    ${r.state==='linked'?`<p>${r.eskiz_order_id?`<a class="btn primary" href="#/work-order/job/${r.eskiz_order_id}">${H('order-open','Open order')} · ${esc(r.linked_order?.job_number||'')}</a>`:H('order-removed','Linked order removed; the request cannot create another order.')}</p>`:''}
    ${r.state==='reviewed'?'<section class="cqi-review" id="cqi-order-create"></section>':''}
    ${['pending','reviewed'].includes(r.state)?`<section class="cqi-review"><h4>${H('review-actions','Internal processing status')}</h4>
      <label for="cqi-note">${H('note','Review note (required to archive)')}</label><textarea class="input" id="cqi-note" maxlength="500" rows="2"></textarea>
      <div class="st-row">${r.state==='pending'?`<button class="btn primary" type="button" id="cqi-review">${H('mark-reviewed','Mark as reviewed')}</button>`:''}<button class="btn ghost" type="button" id="cqi-archive">${H('archive','Archive request')}</button></div>
      <p class="cmp-muted">${H('archive-hint','Archiving retains the original file and history; the request is not deleted or processed as an order.')}</p><p id="cqi-action-message" class="cmp-message" role="status" aria-live="polite"></p></section>`:''}
    <section class="cqi-review cqi-events"><h4>${H('review-history','Processing history')} · ${count(d.history.length)}</h4><ol class="cqi-history">${history}</ol></section><p class="cmp-muted">${H('identity-hint','Duplicates are checked only by the manually entered source code, request number and file hash. The code does not authenticate the source.')}</p>`
}

export function mountConstructorIntake(root){
  if(!root)return {open:()=>{}}
  const filter=$('#cqi-filter',root),refresh=$('#cqi-refresh',root),list=$('#cqi-list',root),message=$('#cqi-list-message',root),more=$('#cqi-more',root),detail=$('#cqi-detail',root)
  let listSeq=0,detailSeq=0,cursor=null,selected=null,mutating=false
  const msg=(text='',bad=false)=>{message.textContent=text;message.classList.toggle('bad',bad)}
  const active=()=>root.isConnected
  async function load(append=false){
    const seq=++listSeq
    if(!append){list.replaceChildren();cursor=null}
    const q=new URLSearchParams({state:filter.value})
    if(append&&cursor)q.set('before',String(cursor))
    more.hidden=true;msg(T('loading','Loading incoming requests…'));refresh.disabled=true
    try{
      const data=await api.get(PATH+'?'+q)
      if(!active()||seq!==listSeq)return
      if(data?.actual_order_created!==false||data?.read_only_source!==true||!Array.isArray(data.items)||data.items.length>30||data.items.some(r=>!validRequest(r)))throw Error('invalid_intake_list')
      list.insertAdjacentHTML('beforeend',data.items.map(listRow).join(''))
      cursor=Number.isSafeInteger(data.next_before)&&data.next_before>0?data.next_before:null
      more.hidden=cursor===null
      msg(list.children.length?'':T('empty','No incoming requests for this filter.'))
      for(const b of list.querySelectorAll('[data-intake-uid]')){b.setAttribute('aria-pressed',String(b.dataset.intakeUid===selected));b.onclick=()=>openDetail(b.dataset.intakeUid,true)}
    }catch(error){if(active()&&seq===listSeq)msg(reason(error),true)}
    finally{if(active()&&seq===listSeq)refresh.disabled=false}
  }
  function show(d){
    detail.innerHTML=renderDetail(d);detail.hidden=false
    const note=$('#cqi-note',root),review=$('#cqi-review',root),archive=$('#cqi-archive',root),m=$('#cqi-action-message',root)
    const update=async(cmd)=>{
      if(mutating)return
      if(cmd==='discarded'&&!note.value.trim()){m.textContent=T('archive-note','Enter the reason for archiving.');m.classList.add('bad');note.focus();return}
      const request=d.request,seq=detailSeq;mutating=true
      if(review)review.disabled=true
      if(archive)archive.disabled=true
      m.textContent=T('saving','Saving processing status…');m.classList.remove('bad')
      try{
        const data=await api.post(PATH+'/'+encodeURIComponent(request.uid)+'/events',{action:cmd,expected_revision:request.revision,request_id:uid(),note:note.value.trim()})
        if(!active()||detailSeq!==seq)return
        if(data?.request?.uid!==request.uid||data.request.state!==cmd)throw Error('unexpected_intake')
        show(data);await load()
      }catch(error){if(active()&&detailSeq===seq){m.textContent=reason(error);m.classList.add('bad')}}
      finally{mutating=false;if(review?.isConnected)review.disabled=false;if(archive?.isConnected)archive.disabled=false}
    }
    const create=$('#cqi-order-create',root),seq=detailSeq
    if(create)mountConstructorOrderCreate(create,d,{current:()=>active()&&detailSeq===seq&&create.isConnected,uid,onCreated:data=>{show(data);filter.value='all';load()}})
    if(review)review.onclick=()=>update('reviewed')
    if(archive)archive.onclick=()=>update('discarded')
  }
  async function openDetail(id,focus=false){
    if(typeof id!=='string'||!UUID.test(id))return
    const seq=++detailSeq;selected=id;detail.hidden=false
    for(const b of list.querySelectorAll('[data-intake-uid]'))b.setAttribute('aria-pressed',String(b.dataset.intakeUid===id))
    detail.textContent=T('loading','Loading incoming requests…')
    try{
      const data=await api.get(PATH+'/'+encodeURIComponent(id))
      if(!active()||detailSeq!==seq)return
      if(data?.request?.uid!==id)throw Error('unexpected_intake')
      show(data);if(focus){detail.focus({preventScroll:true});detail.scrollIntoView({block:'start',behavior:'instant'})}
    }catch(error){if(active()&&detailSeq===seq)detail.textContent=reason(error)}
  }
  filter.onchange=()=>{selected=null;detailSeq++;detail.hidden=true;detail.replaceChildren();load()}
  refresh.onclick=()=>{load();if(selected)openDetail(selected)}
  more.onclick=()=>load(true)
  load()
  return {open:id=>{if(!active()||!UUID.test(id))return;filter.value='all';load();openDetail(id,true)}}
}
