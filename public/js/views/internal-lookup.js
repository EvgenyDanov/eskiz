import {api,$,esc,setPage,routeToken,routeIsCurrent,fmtDate} from '../core.js'
import {t} from '../i18n.js'
import {parseInternalLookup} from '../shared/internal-lookup-code.js'
import {normalizeOrderSuffix} from '../shared/order-code-format.js'
const en={title:'Find an order or label',intro:'Enter the exact order number, handling unit code, defect code or warehouse bin address. You can paste a label’s internal QR link from this installation.',safe:'Finding a reference never advances a stage, reserves stock or changes quantities. Choose a matching record to open it.',input:'Order number, unit code, DEF code, bin or internal QR link',find:'Find',loading:'Searching…',none:'No authorized exact match found. Check the code or sign in to the correct organization.',ambiguous:'Several authorized records match. Choose the correct record; nothing has been opened automatically.',truncated:'Too many matching bins or codes. Enter the complete warehouse address or exact item code.',open:'Open',order:'Order',handling:'Handling unit',handling_group:'Logical container group',defect:'Defect report',cell:'Storage bin',picking:'Picking task',transfer:'Warehouse transfer',floor:'Floor mode',camera:'Phone QR labels can be opened with your phone camera. A keyboard barcode scanner can also type the printed code into this field.',lookup_invalid:'Enter a valid code (up to 160 characters) or a canonical internal QR link.',lookup_origin:'This link belongs to a different website. Use the printed human code.',lookup_link:'This is not a supported internal label. Customer tracking and public links are not accepted here.',lookup_shop:'This label belongs to another organization. Sign in to the correct organization.',lookup_unscoped_order:'This old numeric order label does not identify its organization. Enter the printed order number instead.',lookup_ambiguous:'Several orders match this code. Use the exact business order number.',lookup_not_found:'No exact order matches this code.',failed:'Could not search. Refresh and retry.',clear:'Clear',scanAnother:'Scan another label',byFull:'Exact code / label',bySuffix:'Last 4 characters',suffixInput:'Last 4 characters of the order code',suffixHint:'The customer can say the last four characters. Check the customer and order details before handover. This is not a pickup confirmation.',suffixInvalid:'Enter exactly four Crockford characters.',suffixTruncated:'Too many matching orders or the search index is not ready. Enter the full code or try again.',suffixOne:'One matching order. Verify the customer and the order before opening it.',suffixMany:'Several orders have the same ending. Compare the customer, order and date. Choose the correct order; nothing is opened automatically.',rate_limited:'Too many searches. Wait a minute and try again.',stageUnknown:'Status not confirmed',created:'Created',customer:'Customer'}
const T=k=>t('internal-lookup.'+k,en[k]??k),H=k=>esc(T(k)),E=x=>esc(x??'')
const hrefAllowed=(kind,href)=>typeof href==='string'&&({
 order:/^#\/(?:work-order\/job\/\d+|production\/jobs\/\d+\?shop=[a-zA-Z0-9_-]+)$/,
 handling:/^#\/handling-units\/[a-f0-9-]{36}$/,
 handling_group:/^#\/handling-groups\/[a-f0-9-]{36}\?shop=[a-zA-Z0-9_-]+$/,
 defect:/^#\/quarantine\/[a-f0-9-]{36}$/,
 cell:/^#\/storage\/[a-f0-9-]{36}$/,
 picking:/^#\/warehouse-picks\/[a-f0-9-]{36}$/,
 transfer:/^#\/warehouse-transfers\/[a-f0-9-]{36}$/
})[kind]?.test(href)&&(!href.includes('?shop=')||new URLSearchParams(href.split('?')[1]).get('shop')===(window.__me?.slug??'local'))
function styles(){if(!$('#internal-lookup-css')){const el=document.createElement('link');el.id='internal-lookup-css';el.rel='stylesheet';el.href='/css/internal-lookup.css';document.head.append(el)}}
export function internalLookupView(){
 styles();const token=routeToken(),current=()=>routeIsCurrent(token),root=$('#view')
 let seq=0,suffixMode=window.__me?.can_manage===true&&new URLSearchParams(location.hash.split('?')[1]||'').get('last4')==='1'
 const canSuffix=window.__me?.can_manage===true
 setPage(T('title'),`<a class="btn ghost" href="#/scan">${H('floor')}</a>`)
 root.innerHTML=`<main class="il"><header><h1>${H('title')}</h1><p>${H('intro')}</p></header><section class="il-card">${canSuffix?`<div class="il-modes" role="group" aria-label="${H('title')}"><button type="button" class="btn ghost" data-lookup-mode="full">${H('byFull')}</button><button type="button" class="btn ghost" data-lookup-mode="suffix">${H('bySuffix')}</button></div>`:""}<form id="il-form" autocomplete="off"><label for="il-code" id="il-label">${H('input')}</label><div class="il-input"><input type="text" id="il-code" maxlength="512" required placeholder="JOB-1042" inputmode="text" enterkeyhint="search" spellcheck="false" autocapitalize="off" autocomplete="off"><button type="submit" class="btn">${H('find')}</button><button type="button" class="btn ghost" id="il-clear">${H('clear')}</button></div></form><p class="il-note" id="il-help">${H('safe')}</p><p id="il-camera">${H('camera')} <a href="#/scan">${H('scanAnother')}</a></p><div id="il-result" aria-live="polite"></div></section></main>`
 const form=root.querySelector('#il-form'),input=form.querySelector('input'),panel=root.querySelector('#il-result')
 const focusEntry=()=>{input.focus();input.select()}
 const showError=k=>{panel.innerHTML=`<p role="alert" class="il-error">${H(k)}</p>`;if(!window.matchMedia?.('(pointer:coarse)').matches)focusEntry()}
 const mode=next=>{
  suffixMode=canSuffix&&next;seq++;input.value='';panel.replaceChildren()
  root.querySelector('#il-label').textContent=T(suffixMode?'suffixInput':'input')
  root.querySelector('#il-help').textContent=T(suffixMode?'suffixHint':'safe')
  root.querySelector('#il-camera').hidden=suffixMode
  input.placeholder=suffixMode?'7K4M':'JOB-1042'
  input.maxLength=suffixMode?16:512
  input.autocapitalize=suffixMode?'characters':'off'
  for(const btn of root.querySelectorAll('[data-lookup-mode]'))btn.setAttribute('aria-pressed',String((btn.dataset.lookupMode==='suffix')===suffixMode))
 }
 mode(suffixMode)
 for(const btn of root.querySelectorAll('[data-lookup-mode]'))btn.onclick=()=>{mode(btn.dataset.lookupMode==='suffix');focusEntry()}
 const stageNames={new:['board.newStage','New'],art_approval:['board.approvalStage','Art approval'],prepress:['board.prepressStage','Prepress'],production:['board.productionStage','Production'],qc:['board.qcStage','Quality control'],shipping:['board.shippingStage','Preparing handover'],complete:['board.completeStage','Complete']}
 const rowStage=r=>stageNames[r.stage]&&r.status===(r.stage==='complete'?'complete':'active')?t(...stageNames[r.stage]):T('stageUnknown')
 root.querySelector('#il-clear').onclick=()=>{seq++;input.value='';panel.replaceChildren();focusEntry()}
 input.addEventListener('input',()=>{seq++;panel.replaceChildren()})
 form.addEventListener('submit',async e=>{e.preventDefault();const ticket=++seq
  // Important: a public order tracking token in a pasted customer URL is NOT
  // sent over the network, even as a failed lookup. Only the canonical internal
  // reference (not the pasted URL) goes to the same authenticated API.
  const short=suffixMode?normalizeOrderSuffix(input.value):null
  if(suffixMode&&!short){showError('suffixInvalid');return}
  const ref=suffixMode?{type:'suffix',value:short}:parseInternalLookup(input.value,{origins:[location.origin,window.__me?.order_code_origin],tenant:window.__me?.slug??'local'})
  if(ref.error){showError(ref.error);return}
  panel.innerHTML=`<p role="status">${H('loading')}</p>`
  try{const d=await (ref.type==='suffix'?api.post('/api/internal-lookup/suffix',{suffix:ref.value}):ref.type==='unified'?api.post('/api/internal-lookup/code',{code:ref.value}):api.get('/api/internal-lookup?'+new URLSearchParams({code:ref.type==='human'?ref.value:ref.canonical})));if(!current()||ticket!==seq)return
   const rows=(Array.isArray(d.matches)?d.matches:[]).filter(r=>hrefAllowed(r.kind,r.href))
   if(suffixMode){panel.innerHTML=d.truncated?`<p role="status" class="il-note">${H('suffixTruncated')}</p>`:rows.length?`<p class="il-note">${H(rows.length>1?'suffixMany':'suffixOne')}</p><div class="il-results">${rows.map(r=>`<article class="il-row"><div><small>${H(r.kind)} · ${E(r.code)}</small><b>${E(r.label||r.code)}</b><p>${H('customer')}: ${E(r.customer||'—')}</p><p>${E(rowStage(r))}${r.created_at?' · '+H('created')+' '+E(fmtDate(r.created_at)):''}</p></div><a class="btn ghost" href="${E(r.href)}">${H('open')}</a></article>`).join('')}</div>`:`<p role="status">${H('none')}</p>`;return}
   panel.innerHTML=rows.length?`<p class="il-note">${rows.length>1?H('ambiguous'):H('safe')}${d.truncated?' '+H('truncated'):''}</p><div class="il-results">${rows.map(r=>`<article class="il-row"><div><small>${H(r.kind)}</small><b>${E(r.code)}</b>${r.label?`<p>${E(r.label)}</p>`:''}</div><a class="btn ghost" href="${E(r.href)}">${H('open')}</a></article>`).join('')}</div>`:`<p role="status">${H('none')}</p>`
  }catch(e){if(current()&&ticket===seq)showError(Object.hasOwn(en,e.data?.code)?e.data.code:'failed')}
 })
 const prefill=new URLSearchParams(location.hash.split('?')[1]||'').get('code')
 if(!prefill&&!window.matchMedia?.('(pointer:coarse)').matches)focusEntry()
 if(prefill){mode(false);const ref=parseInternalLookup(prefill,{origins:[location.origin,window.__me?.order_code_origin],tenant:window.__me?.slug??'local'});if(!ref.error){if(ref.type==='unified')history.replaceState(null,'','#/lookup');input.value=ref.type==='human'||ref.type==='unified'?ref.value:ref.canonical;form.requestSubmit()}else showError(ref.error)}
}
