import {api,esc,modal,closeModal,toast,routeToken,routeIsCurrent} from '../core.js'
import {t} from '../i18n.js'
const ROOT='/api/storage/location-batch',MAX=200
const T=(k,f,p)=>t('storage.batch.'+k,f,p),H=(k,f,p)=>esc(T(k,f,p)),E=x=>esc(x??'')
const scopePath=(w,p)=>p?.path||w?.code||''
const uid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
function requestId(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const x=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');return x.slice(0,8)+'-'+x.slice(8,12)+'-'+x.slice(12,16)+'-'+x.slice(16,20)+'-'+x.slice(20)}
const errorKeys={storage_batch_invalid:'invalid',storage_batch_scope:'scopeUnavailable',storage_batch_range:'rangeError',storage_batch_limit:'limit',storage_batch_length:'length',storage_batch_confirmation:'confirmNeeded',storage_batch_request_conflict:'stale',storage_batch_stale:'stale',storage_batch_collision:'collisionError',storage_batch_capacity:'capacityError',storage_batch_labels_invalid:'labelsLimit',storage_batch_labels_scope:'labelsUnavailable',storage_batch_labels_limit:'labelsLimit',storage_batch_origin:'originError',storage_not_found:'labelsUnavailable'}
const errorText=e=>T(errorKeys[e?.data?.code]||'uncertain','Result is uncertain. Retry the identical request or refresh the address list.')
export function batchBinsInScope(locations,warehouseId,parentUid=null){
 const rows=locations.filter(l=>l.warehouse_id===Number(warehouseId)&&!l.archived&&!l.warehouse_archived),byParent=new Map()
 for(const l of rows){const key=l.parent_uid??null;if(!byParent.has(key))byParent.set(key,[]);byParent.get(key).push(l)}
 const bins=[],queue=[parentUid],seen=new Set()
 while(queue.length){const parent=queue.pop();if(seen.has(parent))continue;seen.add(parent);for(const l of byParent.get(parent)||[]){if(l.kind==='bin')bins.push(l);else queue.push(l.uid)}}
 return bins.sort((a,b)=>a.path.localeCompare(b.path)||a.uid.localeCompare(b.uid))
}
export function batchLocationDialog(warehouse,parent,current,after){
 modal({title:T('title','Create a series of storage bins'),wide:true,
  body:'<form class="sl-form" id="sl-batch-form"><p class="sl-notice">'+H('intro','Generate up to 200 empty bins in the selected warehouse, zone or rack. The first step previews the complete list; no stock or existing addresses are changed.')+'</p><div class="sl-batch-scope"><span>'+H('scope','Create inside')+'</span><strong>'+E(scopePath(warehouse,parent))+'</strong></div>'+
   '<fieldset><div class="sl-batch-fields"><label>'+H('prefix','Code prefix')+'<input name="prefix" maxlength="40" value="B-"></label><label>'+H('namePrefix','Name prefix')+'<input name="name_prefix" maxlength="150" value="'+H('exampleName','Bin')+'"></label><label>'+H('from','From')+'<input type="number" name="from" min="0" max="999999" step="1" value="1" required></label><label>'+H('to','To')+'<input type="number" name="to" min="0" max="999999" step="1" value="10" required></label><label>'+H('padding','Minimum digits')+'<select name="padding">'+Array.from({length:6},(_,i)=>'<option value="'+(i+1)+'" '+(i===1?'selected':'')+'>'+String(1).padStart(i+1,'0')+'</option>').join('')+'</select></label></div><p class="sl-batch-example">'+H('example','For prefix B-, numbers 1–3 and two digits: B-01, B-02, B-03. Names use the name prefix and number.')+'</p></fieldset>'+
   '<p role="alert" hidden></p><div class="sl-batch-review" aria-live="polite"></div></form>',
  footer:'<button class="btn ghost" type="button" data-close>'+H('cancel','Cancel')+'</button><button type="submit" class="btn ghost" form="sl-batch-form">'+H('preview','Preview series')+'</button><button type="button" class="btn primary" id="sl-batch-create" disabled>'+H('create','Create bins')+'</button>',
  onMount:bg=>{
   bg.classList.add('sl-batch-modal')
   const f=bg.querySelector('form'),fields=f.querySelector('fieldset'),previewBtn=bg.querySelector('[type=submit]'),createBtn=bg.querySelector('#sl-batch-create'),err=f.querySelector('[role=alert]'),reviewEl=f.querySelector('.sl-batch-review')
   let review=null,request=null,busy=false
   const showError=s=>{err.textContent=s;err.hidden=!s}
   function refresh(){createBtn.disabled=busy||!review?.summary?.can_create||!reviewEl.querySelector('#sl-batch-approve')?.checked;createBtn.textContent=review?T('createCount','Create {count} bins',{count:review.rows.length}):T('create','Create bins')}
   function clear(){review=null;request=null;reviewEl.replaceChildren();showError('');refresh()}
   fields.addEventListener('input',clear);fields.addEventListener('change',clear)
   function lock(v){busy=v;fields.disabled=v;previewBtn.disabled=v;const checkbox=reviewEl.querySelector('#sl-batch-approve');if(checkbox)checkbox.disabled=v||!review?.summary?.can_create;refresh()}
   function input(){return {warehouse_id:Number(warehouse.id),parent_uid:parent?.uid??null,prefix:f.elements.prefix.value,name_prefix:f.elements.name_prefix.value,from:Number(f.elements.from.value),to:Number(f.elements.to.value),padding:Number(f.elements.padding.value)}}
   function renderReview(r){
    const s=r.summary,count=s.count
    reviewEl.innerHTML='<div class="sl-batch-counts"><div><small>'+H('count','Bins in series')+'</small><strong>'+count+'</strong></div><div><small>'+H('collisions','Code conflicts')+'</small><strong>'+s.collisions+'</strong></div><div><small>'+H('archivedCollisions','Of which archived')+'</small><strong>'+s.archived_collisions+'</strong></div></div>'+
     (!s.can_create?'<p class="sl-batch-error" role="status">'+H(s.collisions?'collisionError':'capacityError',s.collisions?'A code already exists. Change the range or prefix; no addresses will be created.':'Address capacity would be exceeded. Remaining slots: {available}.',{available:s.available})+'</p>':'<p class="sl-notice">'+H('noWrite','Preview only: nothing has been created.')+'</p>')+
     '<div class="sl-batch-rows" role="group" aria-label="'+H('reviewRows','Generated bin addresses')+'">'+r.rows.map(x=>'<article class="sl-batch-row '+(x.existing?'conflict':'')+'"><div><strong>'+E(x.code)+' · '+E(x.name)+'</strong><small>'+E(x.path)+'</small>'+(x.existing?'<small>'+H('existing','Existing')+': '+E(x.existing.name)+' · '+E(x.existing.path)+'</small>':'')+'</div><span class="pill '+(x.existing?'red':'green')+'">'+H(x.existing?(x.existing.archived?'archived':'activeConflict'):'new',x.existing?(x.existing.archived?'Archived code':'Active code'):'New')+'</span></article>').join('')+'</div>'+
     '<label class="sl-batch-check"><input type="checkbox" id="sl-batch-approve" '+(s.can_create?'':'disabled')+'><span>'+H('confirm','Create exactly the reviewed empty bins. Codes, paths and IDs will stay stable. Existing active and archived addresses will not be reused or changed.')+'</span></label>'
    reviewEl.querySelector('#sl-batch-approve').onchange=()=>{request=null;refresh()}
    refresh()
   }
   f.onsubmit=async e=>{
    e.preventDefault();if(busy||!current())return
    clear();lock(true);reviewEl.textContent=T('loading','Checking range…')
    try{review=await api.post(ROOT+'/preview',input());if(f.isConnected&&current())renderReview(review)}
    catch(e){if(f.isConnected){reviewEl.replaceChildren();review=null;showError(errorText(e))}}
    finally{if(f.isConnected)lock(false)}
   }
   createBtn.onclick=async()=>{
    if(!review||busy||createBtn.disabled||!current())return
    request ||= requestId();lock(true);showError('')
    try{
     const result=await api.post(ROOT,{...review.input,request_id:request,preview_sha256:review.preview_sha256,confirmed:true})
     if(f.isConnected&&current()){
      review=null;f.innerHTML='<p class="sl-notice" role="status">'+H('success','Created {created} empty bins.',result)+'</p><p class="sl-batch-example">'+H('receipt','Batch receipt')+': '+E(result.request_id)+'</p><div class="sl-batch-rows">'+result.locations.map(l=>'<article class="sl-batch-row"><div><strong>'+E(l.code)+' · '+E(l.name)+'</strong><small>'+E(l.path)+'</small></div><span class="pill green">'+H('new','New')+'</span></article>').join('')+'</div>'
      const footer=bg.querySelector('.modal-f');footer.innerHTML='<button class="btn ghost" type="button" id="sl-batch-done">'+H('done','Done')+'</button><button class="btn primary" type="button" id="sl-batch-print-new">'+H('printNew','Print QR labels for new bins')+'</button>'
      footer.querySelector('#sl-batch-done').onclick=()=>closeModal()
      footer.querySelector('#sl-batch-print-new').onclick=()=>{const token=routeToken();labelsDialog(result.locations,()=>routeIsCurrent(token),true)}
      after?.()
     }else if(current()){toast(T('success','Created {created} empty bins.',result));after?.()}
    }catch(e){if(f.isConnected){showError(errorText(e));if(['storage_batch_stale','storage_batch_scope','storage_batch_request_conflict','storage_batch_collision','storage_batch_capacity'].includes(e?.data?.code)){review=null;request=null;reviewEl.replaceChildren();refresh()}}}
    finally{if(f.isConnected&&review)lock(false);else if(f.isConnected&&fields.isConnected){busy=false;fields.disabled=false;previewBtn.disabled=false;refresh()}}
   }
  }})
}
export function labelsDialog(locations,current,preselect=false){
 const available=locations.filter(l=>uid.test(l.uid)&&l.kind==='bin'&&!l.archived&&!l.warehouse_archived)
 modal({title:T('labelsTitle','Batch QR labels'),wide:true,
  body:'<div class="sl-form sl-label-picker"><p class="sl-notice">'+H('labelsIntro','Choose existing active bins and prepare a printable sheet with internal links. Scanning requires employee access and never changes stock.')+'</p><label>'+H('labelsSearch','Search by code, name or address')+'<input id="sl-label-search" type="search" maxlength="120"></label><div class="sl-actions"><button class="btn ghost" type="button" id="sl-label-all">'+H('selectVisible','Select shown')+'</button><button class="btn ghost" type="button" id="sl-label-clear">'+H('clear','Clear')+'</button><strong id="sl-label-count"></strong></div><p id="sl-label-limit" class="sl-batch-example"></p><div class="sl-batch-rows" id="sl-label-choices"></div><p id="sl-label-error" role="alert" hidden></p></div><div class="sl-print-sheet" hidden></div>',
  footer:'<button class="btn ghost" type="button" data-close>'+H('cancel','Cancel')+'</button><button class="btn ghost" id="sl-label-preview" type="button">'+H('prepare','Prepare labels')+'</button><button class="btn primary" id="sl-label-print" type="button" disabled>'+H('print','Print labels')+'</button>',
  onMount:bg=>{
   bg.classList.add('sl-batch-modal','sl-label-modal')
   const picker=bg.querySelector('.sl-label-picker'),sheet=bg.querySelector('.sl-print-sheet'),search=bg.querySelector('#sl-label-search'),list=bg.querySelector('#sl-label-choices'),count=bg.querySelector('#sl-label-count'),limit=bg.querySelector('#sl-label-limit'),all=bg.querySelector('#sl-label-all'),clearBtn=bg.querySelector('#sl-label-clear'),prepare=bg.querySelector('#sl-label-preview'),print=bg.querySelector('#sl-label-print'),error=bg.querySelector('#sl-label-error')
   const selected=new Set(preselect?available.slice(0,MAX).map(l=>l.uid):[])
   let busy=false,shown=[]
   function invalidate(){sheet.hidden=true;sheet.replaceChildren();print.disabled=true;error.hidden=true}
   function paint(){
    const q=search.value.normalize('NFKC').trim().toLowerCase(),matched=available.filter(l=>!q||[l.code,l.name,l.path].some(s=>s.normalize('NFKC').toLowerCase().includes(q)))
    shown=matched.slice(0,MAX)
    list.innerHTML=shown.map(l=>'<label class="sl-batch-row sl-batch-check"><input type="checkbox" data-label-uid="'+E(l.uid)+'" '+(selected.has(l.uid)?'checked':'')+' '+(busy||!selected.has(l.uid)&&selected.size>=MAX?'disabled':'')+'><span><strong>'+E(l.code)+' · '+E(l.name)+'</strong><small>'+E(l.path)+'</small></span></label>').join('')||'<p>'+H('noBins','No matching active bins.')+'</p>'
    count.textContent=T('selectedLabels','Selected: {count} / {max}',{count:selected.size,max:MAX})
    limit.textContent=matched.length>MAX?T('showFirst','Showing the first {max} of {total}; narrow the search to choose other bins.',{max:MAX,total:matched.length}):''
    all.disabled=busy||!shown.length||new Set([...selected,...shown.map(l=>l.uid)]).size>MAX
    clearBtn.disabled=busy||!selected.size;prepare.disabled=busy||!selected.size;search.disabled=busy
   }
   list.onchange=e=>{const el=e.target;if(!el.matches('[data-label-uid]')||busy)return;invalidate();if(el.checked&&selected.size<MAX)selected.add(el.dataset.labelUid);else selected.delete(el.dataset.labelUid);const key=el.dataset.labelUid;paint();list.querySelector('[data-label-uid="'+key+'"]')?.focus()}
   all.onclick=()=>{if(all.disabled)return;invalidate();for(const l of shown)selected.add(l.uid);paint()}
   clearBtn.onclick=()=>{invalidate();selected.clear();paint()}
   search.oninput=paint
   prepare.onclick=async()=>{
    if(busy||!selected.size||!current())return
    invalidate();busy=true;paint()
    try{
     const ids=available.filter(l=>selected.has(l.uid)).map(l=>l.uid),result=await api.post(ROOT+'/labels',{uids:ids})
     if(!bg.isConnected||!current())return
     if(!Array.isArray(result.labels)||result.labels.length!==ids.length||result.labels.some((l,i)=>l.uid!==ids[i]||!/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(l.image)))throw Error('Invalid QR sheet')
     sheet.innerHTML=result.labels.map(l=>'<article class="sl-print-label"><img src="'+E(l.image)+'" alt="'+H('qr','QR label')+'" width="180" height="180"><strong>'+E(l.code)+'</strong><p>'+E(l.path)+'</p><small>'+E(l.name)+'</small></article>').join('')
     sheet.hidden=false
     await Promise.all([...sheet.querySelectorAll('img')].map(im=>im.decode()))
     if(bg.isConnected&&current())print.disabled=false
    }catch(e){if(bg.isConnected){invalidate();error.textContent=errorText(e);error.hidden=false}}
    finally{if(bg.isConnected){busy=false;paint()}}
   }
   print.onclick=()=>{if(print.disabled||sheet.hidden||!current())return;document.body.classList.add('sl-print-labels');try{window.print()}finally{document.body.classList.remove('sl-print-labels')}}
   paint()
  }})
}
