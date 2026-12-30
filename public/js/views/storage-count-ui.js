import {api,esc,modal,closeModal,shopLocale,fmtDate,fmtTime} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'
const ROOT='/api/storage/counts'
const T=k=>t('storage.count.'+k,k),H=k=>esc(T(k)),E=x=>esc(x??'')
const qty=(n,r)=>n==null?'—':E(minorText(n,r.precision,shopLocale().startsWith('ru')?',':'.'))+' '+E(t('inventory.'+r.unit,r.unit))
const getId=()=>{if(crypto.randomUUID)return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;return [...b].map((x,i)=>([4,6,8,10].includes(i)?'-':'')+x.toString(16).padStart(2,'0')).join('')}
const button=(id,k,cls='ghost')=>'<button type="button" class="btn '+cls+'" id="'+id+'">'+H(k)+'</button>'
function reviewRows(rows){return rows.map(r=>'<article class="sl-count-review-row"><b>'+E(r.item_name)+' · '+E(r.sku)+'</b><dl>'+[
 ['recorded',r.recorded_minor],['observed',r.observed_minor],['difference',r.delta_minor],['physical',r.position?.quantity_minor],['unassigned',r.unassigned_minor],['reserved',r.reserved_minor],['handling',r.handling_minor],['quarantine',r.quarantined_minor],['outbound',r.outbound_minor],['inbound',r.inbound_minor]
 ].map(([k,n])=>'<div><dt>'+H(k)+'</dt><dd>'+qty(n,r)+'</dd></div>').join('')+'</dl>'+(!r.cell?'<small>'+H('noCellRecord')+'</small>':'')+(!r.position?'<small>'+H('unknownPhysical')+'</small>':'')+'<p class="pill '+(r.outcome==='blocked'?'red':r.outcome==='unresolved'?'yellow':'green')+'">'+H('outcome_'+(r.block||r.outcome))+'</p>'+(r.outcome==='reconciled'?'<p>'+H(r.delta_minor>0?'placeDirection':'removeDirection')+' '+qty(Math.abs(r.delta_minor),r)+'</p><small>'+H('afterUnassigned')+': '+qty(r.unassigned_minor-r.delta_minor,r)+'</small>':'')+(r.command_id?'<small>'+H('command')+' #'+E(r.command_id)+'</small>':'')+'</article>').join('')}
export function cycleCountDialog(location,stock,current,after){
 const rows=new Map(stock.slice(0,100).map(s=>[s.variant_id,{...s,item_name:s.item_name||s.name}]))
 modal({title:T('title'),wide:true,body:'<div class="sl-form sl-count"><p class="sl-notice">'+H('intro')+'</p><strong>'+E(location.path)+'</strong><fieldset id="sl-count-fields"><div class="sl-count-search"><label>'+H('search')+'<input id="sl-count-search" type="search" maxlength="120"></label>'+button('sl-count-find','find')+'</div><div id="sl-count-results"></div>'+(stock.length>100?'<p>'+H('limited')+'</p>':'')+'<p>'+H('blankHint')+'</p><div id="sl-count-rows" class="sl-count-rows"></div><label>'+H('reason')+'<input id="sl-count-reason" maxlength="400" required></label></fieldset><p role="alert" hidden></p><div id="sl-count-review" aria-live="polite"></div></div>',
 footer:'<button type="button" class="btn ghost" data-close>'+H('cancel')+'</button>'+button('sl-count-preview','preview')+button('sl-count-apply','apply','primary'),
 onMount:bg=>{
 const root=bg.querySelector('.sl-count'),fields=root.querySelector('fieldset'),list=root.querySelector('#sl-count-rows'),results=root.querySelector('#sl-count-results'),search=root.querySelector('#sl-count-search'),reason=root.querySelector('#sl-count-reason'),err=root.querySelector('[role=alert]'),reviewEl=root.querySelector('#sl-count-review'),previewBtn=bg.querySelector('#sl-count-preview'),applyBtn=bg.querySelector('#sl-count-apply'),find=bg.querySelector('#sl-count-find')
 let review=null,input=null,request=null,busy=false,seq=0,uncertain=false
 const alive=()=>current()&&root.isConnected
 const say=k=>{err.hidden=!k;err.textContent=k?T(k):''}
 function refresh(){applyBtn.disabled=busy||!review?.can_apply||!reviewEl.querySelector('#sl-count-confirm')?.checked;previewBtn.disabled=busy||uncertain;fields.disabled=busy||uncertain;applyBtn.textContent=T(uncertain?'retry':'apply')}
 function clear(){if(uncertain)return;review=null;input=null;request=null;reviewEl.replaceChildren();say(null);refresh()}
 function append(r){const card=document.createElement('article');card.className='sl-count-row';card.dataset.id=r.variant_id;card.innerHTML='<div><b>'+E(r.item_name)+' · '+E(r.sku)+'</b><small>'+H('recorded')+': '+(r.quantity_minor==null?H('noCellRecord'):qty(r.quantity_minor,r))+'</small></div><label>'+H('observed')+' ('+E(t('inventory.'+r.unit,r.unit))+')<input inputmode="decimal" maxlength="18" placeholder="—" data-observed></label><label>'+H('resolution')+'<select data-resolution><option value="record">'+H('recordOnly')+'</option><option value="reconcile">'+H('reconcile')+'</option></select></label><button type="button" class="btn ghost" data-remove>'+H('remove')+'</button>';card.querySelector('[data-remove]').onclick=()=>{rows.delete(r.variant_id);card.remove();clear()};list.append(card)}
 for(const r of rows.values())append(r)
 fields.addEventListener('input',clear);fields.addEventListener('change',clear)
 search.oninput=()=>{seq++;results.replaceChildren()}
 async function lookup(){if(!search.value.trim()||busy||uncertain)return;const ticket=++seq;results.textContent=T('loading');try{const d=await api.get('/api/storage/lookup?'+new URLSearchParams({q:search.value.trim(),page_size:25}));if(!alive()||ticket!==seq)return;results.replaceChildren();for(const r of d.rows){const b=document.createElement('button');b.type='button';b.className='btn ghost';b.textContent=r.item_name+' · '+r.sku;b.disabled=rows.has(r.variant_id)||rows.size>=100;b.onclick=()=>{if(busy||uncertain||rows.has(r.variant_id)||rows.size>=100)return;const old=stock.find(x=>x.variant_id===r.variant_id);const row={...r,...old};rows.set(r.variant_id,row);append(row);clear();results.replaceChildren();list.lastElementChild.querySelector('input').focus()};results.append(b)}if(!d.rows.length)results.textContent=T('none');if(d.total>25){const p=document.createElement('p');p.textContent=T('narrow');results.append(p)}}catch{if(alive()&&ticket===seq)results.textContent=T('failed')}}
 find.onclick=lookup;search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();lookup()}}
 previewBtn.onclick=async()=>{if(busy||uncertain||!alive())return;clear();const counted=[]
 for(const card of list.children){const id=Number(card.dataset.id),raw=card.querySelector('[data-observed]').value.trim();if(!raw)continue;const n=parseMinor(raw,rows.get(id).precision);if(n===null){say('invalid');return}counted.push({variant_id:id,observed_minor:n,cell_revision:rows.get(id).revision??0,resolution:card.querySelector('[data-resolution]').value})}
 if(!counted.length||!reason.value.trim()){say('invalid');return}
 input={location_uid:location.uid,rows:counted,reason:reason.value};busy=true;seq++;results.replaceChildren();refresh()
 try{review=await api.post(ROOT+'/preview',input);if(!alive())return;reviewEl.innerHTML='<h3>'+H('review')+'</h3><p>'+H('reviewHint')+'</p>'+reviewRows(review.rows)+'<label class="sl-batch-check"><input type="checkbox" id="sl-count-confirm" '+(review.can_apply?'':'disabled')+'><span>'+H('confirm')+'</span></label>';reviewEl.querySelector('#sl-count-confirm').onchange=refresh;reviewEl.scrollIntoView({block:'nearest'})}
 catch(e){if(alive())say(e?.status===409?'draftStale':'failed')}
 finally{busy=false;if(alive())refresh()}
 }
 applyBtn.onclick=async()=>{if(!alive()||applyBtn.disabled||busy)return;request ||= getId();busy=true;refresh();say(null)
 try{const r=await api.post(ROOT,{...input,request_id:request,preview_sha256:review.preview_sha256,confirmed:true});if(alive()){root.innerHTML='<p role="status">'+H('success')+'</p><p>'+H('receipt')+': '+E(r.request_id)+'</p>'+reviewRows(r.rows);bg.querySelector('.modal-f').innerHTML=button('sl-count-done','done');bg.querySelector('#sl-count-done').onclick=()=>closeModal();after?.()}}
 catch(e){if(alive()){if(e?.status&&e.status<500){uncertain=false;clear();say('stale')}else{uncertain=true;say('uncertain')}}}
 finally{busy=false;if(root.isConnected&&reviewEl.isConnected)refresh()}
 }
 refresh()
 }})
}
export function cycleCountHistory(location,current,requestId=null,back=null){
 const footer=(back?'<button type="button" class="btn ghost" id="sl-count-back">'+E(t('storage.countReport.back','Back to report'))+'</button>':'')+'<button class="btn ghost" data-close>'+H('done')+'</button>'
 modal({title:requestId?T('receipt'):T('history'),wide:true,body:'<div class="sl-form sl-count" id="sl-count-history"><p>'+H('loading')+'</p></div>',footer,onMount:async bg=>{
 const root=bg.querySelector('#sl-count-history');if(back)bg.querySelector('#sl-count-back').onclick=back
 try{
  const path=ROOT+'/'+location.uid+(requestId?'/receipts/'+requestId:'')
  const data=await api.get(path);if(!root.isConnected||!current())return
  const receipts=requestId?[data.receipt]:data.rows
  root.innerHTML=(requestId?'<p>'+E(data.receipt.location.path)+'</p><p>'+E(t('storage.countReport.historyHint','Historical observation; not a current stock variance.'))+'</p>':'<p>'+H('historyHint')+'</p>')+receipts.map(r=>'<details class="sl-count-history-row" '+(requestId?'open':'')+'><summary><b>'+E(fmtDate(r.created_at)+' '+fmtTime(r.created_at))+' · '+E(r.actor)+'</b> · '+E(r.rows.length)+'</summary><p>'+E(r.reason)+'</p><small>'+E(r.request_id)+'</small>'+reviewRows(r.rows)+'</details>').join('')+(receipts.length?'':'<p>'+H('noHistory')+'</p>')
 }catch{if(root.isConnected)root.textContent=T('failed')}
 }})
}
