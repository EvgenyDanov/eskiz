import {api,esc,shopNumber,fmtDate,fmtTime} from '../core.js'
import {t} from '../i18n.js'

const text={
 title:'Material requirements from approved specification',check:'Check material requirements',intro:'Review the exact SKU and quantity of each approved item. Creating a requirement does not reserve stock, approve purchases or release production.',loading:'Checking the current approved specification…',stale:'This version is no longer the current approved specification. Save and record approval of the updated specification.',incomplete:'This specification cannot be used for exact requirements. Review its source items and attachments.',failed:'Could not check requirements. Refresh and retry.',position:'Item {n}',size:'Size',quantity:'Quantity',pieces:'pcs.',source:'Supply source',chooseSupply:'Choose supply method',choose:'Choose…',from_stock:'From stock',manufactured:'Manufacture',purchased:'Purchase',reason:'Reason for supply choice',reasonRequired:'Explain the supply choice before creating the requirement.',verify:'I have checked this exact item, SKU, size and quantity.',create:'Create material requirement',created:'Requirement created. Stock has not been reserved; open requirements to continue.',open:'Open order requirements',noPositions:'No exact positions to review.',variant_missing:'No catalog variant selected.',variant_invalid:'Catalog variant unavailable or ineligible.',quantity_invalid:'Quantity is not a single exact size and piece count.',duplicate_position:'Indistinguishable duplicate position. Review the specification.',already_linked:'A requirement is already linked to this position.',manual_conflict:'An existing manual requirement might overlap. Review it before creating another.',prior_version:'A requirement exists for an earlier approved version. Review existing requirements before continuing.',unknown:'Manual review required.',retry:'Recheck',conflict:'This position or requirement changed. Recheck before retrying.'
}
Object.assign(text,{rebindTitle:'Continue unchanged requirements',rebindIntro:'Review each unchanged position against the new approved specification. Existing requirements and route tasks are retained; review cannot reserve or move stock.',rebindHistory:'Specification v{from} → v{to}; item {old} → {next}',rebindRoute:'Existing execution route will be reviewed in the same transaction.',rebindCommercial:'Commercial terms changed; no financial changes are made here.',rebindSchedule:'Dates or urgency changed; check the current schedule.',rebindReason:'Why this unchanged requirement can continue',rebindVerify:'I reviewed the exact unchanged position, SKU, quantity, source and any existing route.',rebindConfirm:'Confirm continuation',rebindDone:'Existing requirement continued under the new approved specification. No new demand or stock movement.',rebindHeld:'Held: exact continuity could not be established.',rebindChanged:'Position changed, disappeared or became ambiguous.',rebindShared:'Shared production information or files changed.',rebindReplacement:'Replacement requirements need separate review.',rebindInactive:'Requirement is cancelled or inactive.',rebindCurrent:'No requirements need a new review.',rebindHistoryTitle:'Recent continuation reviews'})
const T=(k,p)=>t('order-workspace.specDemands.'+k,text[k]||k,p),H=(k,p)=>esc(T(k,p)),E=x=>esc(x??'')
const reasonKeys={spec_demand_variant_missing:'variant_missing',spec_demand_variant_invalid:'variant_invalid',spec_demand_quantity:'quantity_invalid',spec_demand_duplicate_position:'duplicate_position',spec_demand_already_linked:'already_linked',spec_demand_manual_conflict:'manual_conflict',spec_demand_prior_version:'prior_version'}
function requestId(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const x=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');return x.slice(0,8)+'-'+x.slice(8,12)+'-'+x.slice(12,16)+'-'+x.slice(16,20)+'-'+x.slice(20)}
const errorText=e=>e?.data?.code==='spec_demand_stale'?T('stale'):e?.data?.code==='spec_demand_incomplete'?T('incomplete'):e?.status===409?T('conflict'):T('failed')
export function mountSpecMaterialDemands(root,jobId,revisionId,current){
 const url='/api/order-workspace/job/'+jobId+'/spec-revisions/'+revisionId+'/material-demands'
 const alive=()=>root.isConnected&&current()
 let busy=false
 const link=()=>'<a class="btn ghost" href="#/production-demands/job/'+jobId+'">'+H('open')+'</a>'
 function render(data,message='',reviewData=null){
  const positions=Array.isArray(data.positions)?data.positions:[]
  root.innerHTML='<h4>'+H('title')+'</h4><p class="ow-muted">'+H('intro')+'</p><p role="status" data-smd-message>'+E(message)+'</p><div class="ow-sr-actions"><button class="btn ghost" type="button" data-smd-check>'+H('retry')+'</button>'+link()+'</div><div class="ow-list">'+(positions.length?positions.map((p,i)=>'<div class="ow-card ow-smd-position"><strong>'+H('position',{n:shopNumber(Number(p.position_index)+1)})+' · '+E(p.item_name||p.sku||'')+'</strong><p>'+E(p.sku||'')+(p.size?' · '+H('size')+': '+E(p.size):'')+(Number.isSafeInteger(p.quantity_minor)?' · '+H('quantity')+': '+E(shopNumber(p.quantity_minor))+' '+H('pieces'):'')+'</p>'+(p.eligible&&p.review_sha256?'<details class="ow-smd-review"><summary>'+H('chooseSupply')+'</summary><form data-smd-form="'+i+'"><div class="ow-sr-fields"><label>'+H('source')+'<select class="input" name="source" required><option value="">'+H('choose')+'</option>'+['from_stock','manufactured','purchased'].map(k=>'<option value="'+k+'">'+H(k)+'</option>').join('')+'</select></label><label>'+H('reason')+'<input class="input" name="reason" maxlength="500" required></label></div><label class="row" style="align-items:flex-start;gap:8px"><input type="checkbox" name="verified" required><span>'+H('verify')+'</span></label><button class="btn primary" type="submit">'+H('create')+'</button></form></details>':'<p class="ow-notice">'+H(reasonKeys[p.reason_code]||'unknown')+'</p>')+'</div>').join(''):'<p class="ow-empty">'+H('noPositions')+'</p>')+'</div>'
  const requirements=Array.isArray(reviewData?.requirements)?reviewData.requirements:[]
  const why={execution_rebind_changed:'rebindChanged',execution_rebind_ambiguous:'rebindChanged',execution_rebind_shared:'rebindShared',spec_demand_rebind_replacements:'rebindReplacement',spec_demand_rebind_inactive:'rebindInactive'}
  if(reviewData?.read_only===true&&requirements.length){
   root.insertAdjacentHTML('beforeend',`<section class="ow-smd-rebind"><h4>${H('rebindTitle')}</h4><p class="ow-muted">${H('rebindIntro')}</p>${requirements.map((r,i)=>`<div class="ow-card ow-smd-position"><strong>${E(r.sku||r.demand_uid)}</strong>${r.eligible?`<p>${H('rebindHistory',{from:r.from.number,to:r.to.number,old:r.from.index+1,next:r.to.index+1})} · ${E(shopNumber(r.quantity_minor))} ${H('pieces')} · ${E(r.size)} · ${H(r.source)}</p>${r.execution?`<p>${H('rebindRoute')}</p>`:''}${r.commercial_changed?`<p class="ow-notice">${H('rebindCommercial')}</p>`:''}${r.schedule_changed?`<p class="ow-notice">${H('rebindSchedule')}</p>`:''}<details><summary>${H('rebindConfirm')}</summary><form data-smd-rebind="${i}"><label>${H('rebindReason')}<input class="input" name="reason" maxlength="500" required></label><label class="row" style="align-items:flex-start;gap:8px"><input type="checkbox" name="verified" required><span>${H('rebindVerify')}</span></label><button class="btn primary" type="submit">${H('rebindConfirm')}</button></form></details>`:`<p class="ow-notice">${H(why[r.reason_code]||'rebindHeld')}</p>`}</div>`).join('')}</section>`)
   root.querySelectorAll('[data-smd-rebind]').forEach(form=>{let retry=null;form.onsubmit=async e=>{
    e.preventDefault();if(busy||!alive()||!form.reportValidity())return
    const r=requirements[Number(form.dataset.smdRebind)],fields=new FormData(form),body={link_id:r.link_id,review_sha256:r.review_sha256,reason:String(fields.get('reason')||'').trim(),verified:fields.has('verified')}
    if(!body.reason||!body.verified)return
    const signature=JSON.stringify(body);if(retry?.signature!==signature)retry={signature,id:requestId()}
    busy=true;const buttons=[...root.querySelectorAll('button,input,select')];buttons.forEach(b=>b.disabled=true)
    try{await api.post(url+'/rebind',{...body,request_id:retry.id});if(alive()){busy=false;await load(T('rebindDone'))}}
    catch(err){if(alive())root.querySelector('[data-smd-message]').textContent=errorText(err)}
    finally{busy=false;buttons.forEach(b=>b.disabled=false)}
   }})
  }
  if(Array.isArray(reviewData?.history)&&reviewData.history.length)root.insertAdjacentHTML('beforeend',`<details class="ow-card ow-smd-history"><summary>${H('rebindHistoryTitle')}</summary>${reviewData.history.map(h=>`<div class="ow-list-row"><div><strong>${E(h.sku)} · ${H('rebindHistory',{from:h.from_number,to:h.to_number,old:h.from_position_index+1,next:h.to_position_index+1})}</strong><p>${E(h.actor)} · ${E(h.reason)}</p><small>${E(fmtDate(h.created_at))} ${E(fmtTime(h.created_at))}</small></div></div>`).join('')}</details>`)
  root.querySelector('[data-smd-check]').onclick=()=>load()
  root.querySelectorAll('[data-smd-form]').forEach(form=>{let retry=null;form.onsubmit=async e=>{
   e.preventDefault();if(busy||!alive()||!form.reportValidity())return
   const p=positions[Number(form.dataset.smdForm)],fields=new FormData(form),body={spec_sha256:data.spec_sha256,position_index:p.position_index,review_sha256:p.review_sha256,source:fields.get('source'),reason:String(fields.get('reason')||'').trim(),verified:fields.has('verified')}
   if(!body.reason){root.querySelector('[data-smd-message]').textContent=T('reasonRequired');form.querySelector('[name=reason]').focus();return}
   if(!body.verified)return
   const signature=JSON.stringify(body);if(retry?.signature!==signature)retry={signature,id:requestId()}
   busy=true;const buttons=[...root.querySelectorAll('button,input,select')];buttons.forEach(b=>b.disabled=true)
   try{await api.post(url,{...body,request_id:retry.id});if(alive()){busy=false;await load(T('created'))}}
   catch(err){if(alive())root.querySelector('[data-smd-message]').textContent=errorText(err)}
   finally{busy=false;buttons.forEach(b=>b.disabled=false)}
  }})
 }
 async function load(message=''){
  if(busy||!alive())return;busy=true
  root.innerHTML='<h4>'+H('title')+'</h4><p role="status">'+H('loading')+'</p>'
  try{const [data,review]=await Promise.all([api.get(url),api.get(url+'/rebind')]);if(alive()&&data.job_id===jobId&&data.revision_id===revisionId&&review.job_id===jobId&&review.revision_id===revisionId)render(data,message,review);else if(alive())throw Error('scope')}
  catch(e){if(alive()){root.innerHTML='<h4>'+H('title')+'</h4><p class="ow-notice" role="status">'+E(message?message+' '+errorText(e):errorText(e))+'</p><button class="btn ghost" type="button" data-smd-check>'+H('retry')+'</button> '+link();root.querySelector('[data-smd-check]').onclick=()=>load()}}
  finally{busy=false}
 }
 root.innerHTML='<h4>'+H('title')+'</h4><p class="ow-muted">'+H('intro')+'</p><button class="btn" type="button" data-smd-check>'+H('check')+'</button> '+link()
 root.querySelector('[data-smd-check]').onclick=()=>load()
}
