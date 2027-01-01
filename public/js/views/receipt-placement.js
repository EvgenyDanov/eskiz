import {api,esc,modal,closeModal,shopLocale,routeToken,routeIsCurrent} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'
const ROOT='/api/storage/receipt-placement',T=k=>t('storage.receiptPlacement.'+k,k),H=k=>esc(T(k)),E=x=>esc(x??'')
const qty=(n,r)=>n==null?'—':E(minorText(n,r.precision,shopLocale().startsWith('ru')?',':'.'))+' '+E(t('inventory.'+r.unit,r.unit))
const key=l=>l.warehouse_id+':'+l.variant_id
const btn=(id,k,cls='ghost')=>'<button type="button" class="btn '+cls+'" id="'+id+'">'+H(k)+'</button>'
const id=()=>{if(crypto.randomUUID)return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;return [...b].map((x,i)=>([4,6,8,10].includes(i)?'-':'')+x.toString(16).padStart(2,'0')).join('')}
const stat=(k,n,r)=>'<div><small>'+H(k)+'</small><strong>'+qty(n,r)+'</strong></div>'
const stats=l=>'<div class="rp-stats">'+[['received',l.delta_minor],['guided',l.guided_minor],['cap',l.cap_minor],['unassigned',l.position.unassigned_minor],['available',l.available_minor]].map(([k,n])=>stat(k,n,l)).join('')+'</div>'
function style(){if(!document.querySelector('#receipt-placement-css')){const link=document.createElement('link');link.id='receipt-placement-css';link.rel='stylesheet';link.href='/css/receipt-placement.css';document.head.append(link)}}
export function placementButtonLabel(){return T('title')}
export function receiptPlacementDialog(documentId,{after,justReceived=false,remaining=null}={}){
 style();const token=routeToken(),current=()=>routeIsCurrent(token)
 modal({title:T('title'),wide:true,body:'<div class="rp"><p class="rp-note">'+H(justReceived?'receivedNow':'intro')+'</p>'+(remaining&&remaining.quantity_minor>0?'<p class="rp-note warning">'+H('partial')+' '+qty(remaining.quantity_minor,remaining)+'</p>':'')+'<p>'+H('fungible')+'</p><div id="rp-summary" aria-live="polite"></div><fieldset id="rp-fields"><label>'+H('line')+'<select class="input" id="rp-line"></select></label><div id="rp-line-stats"></div><label>'+H('search')+'<input class="input" id="rp-search" type="search" maxlength="160" autocomplete="off"></label><label>'+H('bin')+'<select class="input" id="rp-bin"></select></label><p id="rp-bin-count"></p><label>'+H('quantity')+'<input class="input" id="rp-quantity" inputmode="decimal" maxlength="18" autocomplete="off"></label>'+btn('rp-fill','fill')+'</fieldset><p role="alert" hidden></p><div id="rp-review" aria-live="polite"></div><details id="rp-history"><summary>'+H('history')+'</summary><div></div></details></div>',footer:'<button type="button" class="btn ghost" data-close>'+H('later')+'</button>'+btn('rp-preview','preview')+btn('rp-apply','apply','primary'),onMount:bg=>{
 const root=bg.querySelector('.rp'),fields=root.querySelector('fieldset'),summaryEl=root.querySelector('#rp-summary'),lineEl=root.querySelector('#rp-line'),lineStats=root.querySelector('#rp-line-stats'),search=root.querySelector('#rp-search'),bin=root.querySelector('#rp-bin'),binCount=root.querySelector('#rp-bin-count'),quantity=root.querySelector('#rp-quantity'),fill=root.querySelector('#rp-fill'),reviewEl=root.querySelector('#rp-review'),err=root.querySelector('[role=alert]'),previewBtn=bg.querySelector('#rp-preview'),applyBtn=bg.querySelector('#rp-apply'),history=root.querySelector('#rp-history')
 let data=null,locations=[],review=null,request=null,busy=false,uncertain=false
 const alive=()=>root.isConnected&&current(),selected=()=>data?.lines.find(l=>key(l)===lineEl.value)
 const say=k=>{err.hidden=!k;err.textContent=k?T(k):''}
 function refresh(){const l=selected();fields.disabled=busy||uncertain||!data;previewBtn.disabled=busy||uncertain||!l||l.available_minor<1||!bin.value;applyBtn.disabled=busy||!review?.can_apply||!reviewEl.querySelector('#rp-confirm')?.checked;applyBtn.textContent=T(uncertain?'retry':'apply');fill.disabled=!l||l.available_minor<1}
 function clear(){if(uncertain)return;review=null;request=null;reviewEl.replaceChildren();say(null);refresh()}
 function bins(){const l=selected(),q=search.value.normalize('NFKC').trim().toLowerCase(),old=bin.value,options=locations.filter(x=>x.warehouse_id===l?.warehouse_id&&x.kind==='bin'&&!x.archived&&!x.warehouse_archived&&(!q||[x.path,x.name,x.code].some(s=>s.normalize('NFKC').toLowerCase().includes(q))))
 bin.innerHTML='<option value="">'+H('choose')+'</option>'+options.slice(0,200).map(x=>'<option value="'+E(x.uid)+'">'+E(x.path+' · '+x.name)+'</option>').join('')
 if(options.slice(0,200).some(x=>x.uid===old))bin.value=old
 binCount.textContent=!options.length?T('noBins'):options.length>200?T('narrow'):''
 refresh()}
 function lineChange(){quantity.value='';bin.value='';search.value='';const l=selected();lineStats.innerHTML=l?stats(l):'';clear();bins()}
 async function load(keep=null){
  busy=true;refresh();summaryEl.textContent=T('loading')
  try{const [r,ls]=await Promise.all([api.get(ROOT+'/'+documentId),api.get('/api/storage/locations')]);if(!alive())return;data=r;locations=ls.locations
   summaryEl.innerHTML='<strong>'+E(r.number)+'</strong><p>'+H('receiptRecorded')+'</p>';lineEl.innerHTML='<option value="">'+H('choose')+'</option>'+r.lines.map(l=>'<option value="'+E(key(l))+'">'+E(l.item_name+' · '+l.sku+' · '+l.warehouse)+'</option>').join('')
   if(keep&&r.lines.some(l=>key(l)===keep))lineEl.value=keep;else if(r.lines.length===1)lineEl.value=key(r.lines[0]);lineChange()
   history.querySelector('div').innerHTML=r.recent.map(x=>'<article><b>'+E(x.sku)+' · '+qty(x.quantity_minor,x)+'</b><small>'+E(x.location.path)+' · '+H('command')+' #'+E(x.command_id)+'</small></article>').join('')||'<p>'+H('noHistory')+'</p>'
  }catch(e){if(alive()){data=null;summaryEl.textContent=T(e?.status===409?'notReceipt':'failed');say('failed')}}
  finally{busy=false;if(alive())refresh()}
 }
 fields.addEventListener('input',e=>{clear();if(e.target===search)bins()});bin.onchange=clear;lineEl.onchange=lineChange
 fill.onclick=()=>{const l=selected();if(l){quantity.value=minorText(l.available_minor,l.precision,shopLocale().startsWith('ru')?',':'.');clear()}}
 previewBtn.onclick=async()=>{if(previewBtn.disabled||!alive())return;clear();const l=selected(),n=parseMinor(quantity.value,l.precision);if(!n||!bin.value){say('invalid');return}
 busy=true;refresh()
 try{review=await api.post(ROOT+'/preview',{document_id:documentId,warehouse_id:l.warehouse_id,variant_id:l.variant_id,location_uid:bin.value,quantity_minor:n});if(!alive())return;const r=review,raw=r.line
 reviewEl.innerHTML='<section class="rp-review"><h3>'+H('review')+'</h3><b>'+E(r.location.path)+' · '+E(raw.sku)+'</b>'+stats(raw)+'<div class="rp-stats">'+stat('placing',r.input.quantity_minor,raw)+stat('cellBefore',r.cell?.quantity_minor??0,raw)+(r.can_apply?stat('cellAfter',(r.cell?.quantity_minor??0)+r.input.quantity_minor,raw)+stat('unassignedAfter',raw.position.unassigned_minor-r.input.quantity_minor,raw):'')+'</div><p>'+H(r.can_apply?'noWrite':'insufficient')+'</p><label class="rp-check"><input id="rp-confirm" type="checkbox" '+(r.can_apply?'':'disabled')+'><span>'+H('confirm')+'</span></label></section>'
 reviewEl.querySelector('#rp-confirm').onchange=refresh;reviewEl.scrollIntoView({block:'nearest'})
 }catch(e){if(alive()){say('stale');review=null}}
 finally{busy=false;if(alive())refresh()}
 }
 applyBtn.onclick=async()=>{if(applyBtn.disabled||!alive())return;request ||= id();busy=true;refresh();say(null)
 try{const r=await api.post(ROOT,{...review.input,request_id:request,preview_sha256:review.preview_sha256,confirmed:true});if(!alive())return;const keep=key(review.line);uncertain=false;review=null;request=null;await load(keep);if(alive()){reviewEl.innerHTML='<p class="rp-note" role="status">'+H('placed')+' '+qty(r.quantity_minor,r)+' · '+E(r.location.path)+' · '+H('command')+' #'+E(r.command_id)+'</p>';after?.()}}
 catch(e){if(alive()){if(e?.status&&e.status<500){uncertain=false;clear();say('stale')}else{uncertain=true;say('uncertain')}}}
 finally{busy=false;if(alive())refresh()}
 }
 refresh();load()
 }})
}
