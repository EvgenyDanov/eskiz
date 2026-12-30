import {api,esc,shopNumber} from '../core.js'
import {t} from '../i18n.js'

const text={
 title:'Material requirements from approved specification',check:'Check material requirements',intro:'Review the exact SKU and quantity of each approved item. Creating a requirement does not reserve stock, approve purchases or release production.',loading:'Checking the current approved specification…',stale:'This version is no longer the current approved specification. Save and record approval of the updated specification.',incomplete:'This specification cannot be used for exact requirements. Review its source items and attachments.',failed:'Could not check requirements. Refresh and retry.',position:'Item {n}',size:'Size',quantity:'Quantity',pieces:'pcs.',source:'Supply source',chooseSupply:'Choose supply method',choose:'Choose…',from_stock:'From stock',manufactured:'Manufacture',purchased:'Purchase',reason:'Reason for supply choice',reasonRequired:'Explain the supply choice before creating the requirement.',verify:'I have checked this exact item, SKU, size and quantity.',create:'Create material requirement',created:'Requirement created. Stock has not been reserved; open requirements to continue.',open:'Open order requirements',noPositions:'No exact positions to review.',variant_missing:'No catalog variant selected.',variant_invalid:'Catalog variant unavailable or ineligible.',quantity_invalid:'Quantity is not a single exact size and piece count.',duplicate_position:'Indistinguishable duplicate position. Review the specification.',already_linked:'A requirement is already linked to this position.',manual_conflict:'An existing manual requirement might overlap. Review it before creating another.',prior_version:'A requirement exists for an earlier approved version. Review existing requirements before continuing.',unknown:'Manual review required.',retry:'Recheck',conflict:'This position or requirement changed. Recheck before retrying.'
}
const T=(k,p)=>t('order-workspace.specDemands.'+k,text[k]||k,p),H=(k,p)=>esc(T(k,p)),E=x=>esc(x??'')
const reasonKeys={spec_demand_variant_missing:'variant_missing',spec_demand_variant_invalid:'variant_invalid',spec_demand_quantity:'quantity_invalid',spec_demand_duplicate_position:'duplicate_position',spec_demand_already_linked:'already_linked',spec_demand_manual_conflict:'manual_conflict',spec_demand_prior_version:'prior_version'}
function requestId(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const x=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');return x.slice(0,8)+'-'+x.slice(8,12)+'-'+x.slice(12,16)+'-'+x.slice(16,20)+'-'+x.slice(20)}
const errorText=e=>e?.data?.code==='spec_demand_stale'?T('stale'):e?.data?.code==='spec_demand_incomplete'?T('incomplete'):e?.status===409?T('conflict'):T('failed')
export function mountSpecMaterialDemands(root,jobId,revisionId,current){
 const url='/api/order-workspace/job/'+jobId+'/spec-revisions/'+revisionId+'/material-demands'
 const alive=()=>root.isConnected&&current()
 let busy=false
 const link=()=>'<a class="btn ghost" href="#/production-demands/job/'+jobId+'">'+H('open')+'</a>'
 function render(data,message=''){
  const positions=Array.isArray(data.positions)?data.positions:[]
  root.innerHTML='<h4>'+H('title')+'</h4><p class="ow-muted">'+H('intro')+'</p><p role="status" data-smd-message>'+E(message)+'</p><div class="ow-sr-actions"><button class="btn ghost" type="button" data-smd-check>'+H('retry')+'</button>'+link()+'</div><div class="ow-list">'+(positions.length?positions.map((p,i)=>'<div class="ow-card ow-smd-position"><strong>'+H('position',{n:shopNumber(Number(p.position_index)+1)})+' · '+E(p.item_name||p.sku||'')+'</strong><p>'+E(p.sku||'')+(p.size?' · '+H('size')+': '+E(p.size):'')+(Number.isSafeInteger(p.quantity_minor)?' · '+H('quantity')+': '+E(shopNumber(p.quantity_minor))+' '+H('pieces'):'')+'</p>'+(p.eligible&&p.review_sha256?'<details class="ow-smd-review"><summary>'+H('chooseSupply')+'</summary><form data-smd-form="'+i+'"><div class="ow-sr-fields"><label>'+H('source')+'<select class="input" name="source" required><option value="">'+H('choose')+'</option>'+['from_stock','manufactured','purchased'].map(k=>'<option value="'+k+'">'+H(k)+'</option>').join('')+'</select></label><label>'+H('reason')+'<input class="input" name="reason" maxlength="500" required></label></div><label class="row" style="align-items:flex-start;gap:8px"><input type="checkbox" name="verified" required><span>'+H('verify')+'</span></label><button class="btn primary" type="submit">'+H('create')+'</button></form></details>':'<p class="ow-notice">'+H(reasonKeys[p.reason_code]||'unknown')+'</p>')+'</div>').join(''):'<p class="ow-empty">'+H('noPositions')+'</p>')+'</div>'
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
  try{const data=await api.get(url);if(alive()&&data.job_id===jobId&&data.revision_id===revisionId)render(data,message);else if(alive())throw Error('scope')}
  catch(e){if(alive()){root.innerHTML='<h4>'+H('title')+'</h4><p class="ow-notice" role="status">'+E(message?message+' '+errorText(e):errorText(e))+'</p><button class="btn ghost" type="button" data-smd-check>'+H('retry')+'</button> '+link();root.querySelector('[data-smd-check]').onclick=()=>load()}}
  finally{busy=false}
 }
 root.innerHTML='<h4>'+H('title')+'</h4><p class="ow-muted">'+H('intro')+'</p><button class="btn" type="button" data-smd-check>'+H('check')+'</button> '+link()
 root.querySelector('[data-smd-check]').onclick=()=>load()
}
