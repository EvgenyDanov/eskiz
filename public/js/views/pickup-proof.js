import {api,fmtDate,fmtTime,copyText,announce} from '../core.js'
import {t} from '../i18n.js'

const en={title:'Verified customer collection',scope:'A separate single-use collection code for this production job. It is not the public tracking QR and does not itself confirm delivery or handover.',state:'Verification status',absent:'Not issued',active:'Code active',expired:'Expired',revoked:'Revoked',collected:'Verified collection recorded',customer:'Customer on this job',number:'Order number',expires:'Code expires',issue:'Issue pickup code',rotate:'Reissue code',revoke:'Revoke code',refresh:'Refresh',issueHint:'Check the customer/authorized recipient before issuing. This code is valid for 24 hours, for this job only. It is shown after issue; copy it or download the QR and give it to the intended recipient yourself. Nothing is sent automatically.',rotateHint:'Reissuing immediately invalidates the previous code. The new code is valid for 24 hours.',revokeHint:'Revoking invalidates the current code immediately.',customerCheck:'I reviewed the current customer and the intended authorized recipient',confirm:'Confirm',cancel:'Cancel',code:'Separate pickup code',copy:'Copy code',copied:'Code copied',qr:'Pickup verification QR',download:'Download QR',codeNote:'The QR contains the code as text, not a public link. Do not send it with a publicly shared status QR. Once you close or reload this card, issue a new code if needed.',verify:'Check pickup code',verifyLabel:'Enter the separate pickup code, or paste text scanned from its QR',verifyHint:'Checking the code does not record collection. The customer should present the code; no identity document or secret is stored in this receipt.',verified:'Valid code for this order. Confirm only after the actual physical handover.',recipientCheck:'I have checked the recipient and their authority to collect this order',actualCheck:'I confirm the whole production job has actually been handed over',collect:'Record verified collection',collectHint:'This records one verified full-job handover. It does not record a new shipment, move the production stage, release inventory, settle an invoice or send a message. Partial handovers use the existing logistics workflow and are not covered by this proof.',receipt:'Verified collection receipt',receiptNumber:'Receipt number',collectedAt:'Actual collection recorded at',collectedBy:'Confirmed by',receiptMethod:'Single-use code, recipient and actual handover confirmed',history:'Verification history',issue_event:'Issued',rotate_event:'Reissued',revoke_event:'Revoked',invalidated_event:'Automatically invalidated',collect_event:'Verified collection recorded',system:'System',customer_checked:'Customer reviewed',recipient_checked_actual_collection:'Recipient and handover confirmed',customer_changed:'Customer changed',order_changed:'Order identity changed',readiness_changed:'Order no longer eligible',job_deleted:'Order deleted',pickup_already_recorded:'A recorded dated pickup already exists.',pickup_collected:'A verified full-job receipt already exists; another one cannot be issued.',pickup_customer_required:'This job needs a current customer and order number.',pickup_association_changed:'The job and sales order have different customers. Correct that association first.',pickup_not_ready_short:'Pickup code not available at this stage',pickup_not_ready:'The job must be at the shipping or completed production stage before issuing or verifying a pickup code. Physical readiness must still be checked.',pickup_stale:'The code or job changed. Refresh and retry.',pickup_customer_changed:'The customer changed. Review the current customer and reissue if appropriate.',pickup_identity_required:'Confirm the customer/recipient and actual handover as required.',pickup_code_invalid:'The code is incorrect or invalid. This is not a verified collection.',pickup_request_conflict:'The request was already used with different details. Refresh.',pickup_auth_required:'Manager sign-in is required.',pickup_missing:'Order not found.',pickup_invalid:'Check the entered details.',blockedExisting:'A dated pickup is already recorded in the existing logistics ledger for this job/order. This pilot does not issue another full-job verification receipt for that event; review the existing record.',loading:'Loading…',failed:'Could not load pickup verification.',uncertain:'Result uncertain. Retry the identical request below; do not enter another handover.',retry:'Retry identical request',rate_limited:'Too many code attempts. Try again shortly.',error:'Could not complete the request. Refresh before retrying.'
}
const T=k=>t('pickup-proof.'+k,en[k]??k)
const el=(tag,text='',cls='')=>{const x=document.createElement(tag);if(text)x.textContent=text;if(cls)x.className=cls;return x}
const link=(text,url)=>{const a=el('a',text,'btn ghost');a.href=url;return a}
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const validCode=x=>typeof x==='string'&&/^PK-(?:[0-9A-F]{4}-){3}[0-9A-F]{4}$/.test(x)
const normalize=x=>String(x??'').trim().toUpperCase().replace(/^ESKIZ-PICKUP:/,'')
const validQr=x=>typeof x==='string'&&x.length<100000&&/^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+={0,2}$/.test(x)
const reasonText=x=>Object.hasOwn(en,x)?T(x):T('error')
const timestamp=x=>x?fmtDate(x)+' '+fmtTime(x):'—'
export const pickupProofPlaceholder=d=>d.kind==='job'&&d.capabilities?.sales===true?'<section class="ow-card ow-pickup" data-pickup-proof></section>':''
export async function mountPickupProof(panel,d,current,onState=()=>{}){
 const root=panel?.querySelector('[data-pickup-proof]');if(!root||d.kind!=='job'||d.capabilities?.sales!==true)return
 const endpoint='/api/jobs/'+d.id+'/pickup-proof',alive=()=>current()&&root.isConnected
 let data=null,issued=null,verified=null,pending=null,busy=false,error='',confirming=''
 const btn=(k,cb,primary=false)=>{const b=el('button',T(k),'btn '+(primary?'':'ghost'));b.type='button';b.onclick=cb;return b}
 const check=(key,id)=>{const label=el('label','','ow-pickup-check'),input=el('input');input.type='checkbox';input.id=id;label.append(input,el('span',T(key)));return {label,input}}
 const info=(key,val)=>{const row=el('div','','ow-info');row.append(el('dt',T(key)),el('dd',String(val??'—')));return row}
 const showError=k=>{error=reasonText(k);render()}
 const start=()=>{root.replaceChildren();root.append(el('h3',T('title')));root.setAttribute('aria-label',T('title'))}
 function render(){
  if(!alive())return;start()
  onState(data?{label:T(data.state),reason:data.reason_code==='pickup_not_ready'?T('pickup_not_ready_short'):data.reason_code&&data.reason_code!=='pickup_collected'?reasonText(data.reason_code==='pickup_already_recorded'?'blockedExisting':data.reason_code):'',eligible:data.can_issue===true||data.can_verify===true||!!data.receipt}:null)
  if(!data){const p=el('p',T('failed'),'ow-notice');p.setAttribute('role','alert');root.append(p,btn('refresh',load));return}
  root.append(el('p',T('scope'),'ow-muted'))
  const dl=el('dl','','ow-details');dl.append(info('number',data.number),info('customer',data.customer?.name),info('state',T(data.state)));if(data.expires_at&&data.state==='active')dl.append(info('expires',timestamp(data.expires_at)));root.append(dl)
  if(data.reason_code&&data.reason_code!=='pickup_collected')root.append(el('p',T(data.reason_code==='pickup_already_recorded'?'blockedExisting':data.reason_code),'ow-notice'))
  if(error){const p=el('p',error,'ow-notice');p.setAttribute('role','alert');root.append(p)}
  if(pending&&!busy){root.append(el('p',T('uncertain'),'ow-notice'),btn('retry',()=>send(pending),true));return}
  if(data.receipt){const receipt=data.receipt,card=el('div','','ow-pickup-receipt');card.append(el('h4',T('receipt')))
   const facts=el('dl','','ow-details');facts.append(info('receiptNumber',receipt.number),info('collectedAt',timestamp(receipt.collected_at)),info('collectedBy',receipt.actor),info('number',receipt.order_number));card.append(facts,el('p',T('receiptMethod')),el('p',T('collectHint'),'ow-muted'));root.append(card)
  }else{
   if(issued&&validCode(issued.code)&&data.can_verify&&issued.generation===data.generation){
    const block=el('div','','ow-tracking-share'),copy=btn('copy',()=>copyText(issued.code,T('copied')),true),label=el('label',T('code')),inp=el('input')
    inp.value=issued.code;inp.id='ow-pickup-code';inp.readOnly=true;label.htmlFor=inp.id
    const codeBlock=el('div','','ow-tracking-link');codeBlock.append(label,inp,copy,el('small',T('codeNote')))
    if(validQr(issued.qr)){const qr=el('div','','ow-tracking-qr'),img=el('img');img.src=issued.qr;img.width=180;img.height=180;img.alt=T('qr');const download=link(T('download'),issued.qr);download.download='pickup-code.svg';qr.append(img,download);block.append(qr)}
    block.append(codeBlock);root.append(block)
   }
   const actions=el('div','','ow-action-grid')
   if(data.can_issue){const a=data.state==='absent'?'issue':'rotate';actions.append(btn(a,()=>{confirming=a;verified=null;error='';render()},true))}
   if(data.can_revoke)actions.append(btn('revoke',()=>{confirming='revoke';verified=null;error='';render()}))
   actions.append(btn('refresh',load));root.append(actions)
   if(confirming){
    const box=el('div','','ow-notice');box.append(el('p',T(confirming==='revoke'?'revokeHint':confirming==='rotate'?'rotateHint':'issueHint')))
    let identity
    if(confirming!=='revoke'){identity=check('customerCheck','ow-pickup-customer-check');box.append(identity.label)}
    const row=el('div','','ow-action-grid'),save=btn('confirm',()=>{const action=confirming,body={action,generation:data.generation,request_id:requestId()}
      if(action!=='revoke'){if(!identity.input.checked)return;Object.assign(body,{customer_id:data.customer?.id,customer_checked:true})}
      send(body)
    },true);save.dataset.pickupConfirm='1'
    if(identity){save.disabled=true;identity.input.onchange=()=>{save.disabled=!identity.input.checked}}
    row.append(save,btn('cancel',()=>{confirming='';render()}));box.append(row);root.append(box)
   }else if(data.can_verify){
    const form=el('div','','ow-pickup-verify'),label=el('label',T('verifyLabel')),input=el('input')
    input.id='ow-pickup-verify-code';input.type='text';input.autocomplete='off';input.maxLength=80;input.spellcheck=false;label.htmlFor=input.id
    input.value=verified?.code??''
    const checkCode=btn('verify',async()=>{if(busy)return;const code=normalize(input.value);if(!validCode(code)){showError('pickup_code_invalid');return}busy=true;for(const b of root.querySelectorAll('button'))b.disabled=true
     try{const result=await api.post(endpoint+'/verify',{generation:data.generation,code});if(!alive())return
      if(result.verified!==true||result.generation!==data.generation)throw Error('invalid')
      verified={code,generation:result.generation};error=''
     }catch(e){if(alive()){verified=null;error=reasonText(e.data?.code)}}
     finally{busy=false;if(alive())render()}
    },true)
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();checkCode.click()}}
    input.oninput=()=>{if(verified){verified=null;root.querySelector('.ow-pickup-verified')?.remove()}}
    form.append(el('h4',T('verify')),el('p',T('verifyHint'),'ow-muted'),label,input,checkCode);root.append(form)
    if(verified&&verified.generation===data.generation){
     const verifiedBox=el('div','','ow-notice ow-pickup-verified');verifiedBox.append(el('p',T('verified')),el('p',T('collectHint')))
     const identity=check('recipientCheck','ow-pickup-recipient-check'),actual=check('actualCheck','ow-pickup-actual-check'),confirm=btn('collect',()=>{if(!identity.input.checked||!actual.input.checked||!verified)return;send({action:'confirm',generation:verified.generation,request_id:requestId(),customer_id:data.customer?.id,code:verified.code,recipient_checked:true,actual_collection:true})},true)
     confirm.disabled=true;const update=()=>confirm.disabled=!(identity.input.checked&&actual.input.checked)
     identity.input.onchange=actual.input.onchange=update;verifiedBox.append(identity.label,actual.label,confirm);root.append(verifiedBox)
    }
   }
  }
  if(Array.isArray(data.history)&&data.history.length){const history=el('details','','ow-tracking-history');history.append(el('summary',T('history')));const list=el('div','','ow-list')
   for(const event of data.history.slice(0,50)){const row=el('div','','ow-list-row'),left=el('div');left.append(el('strong',T(event.action+'_event')),el('p',event.actor==='System'?T('system'):String(event.actor??'')));if(event.reason)left.append(el('small',reasonText(event.reason)));row.append(left,el('small',timestamp(event.at)));list.append(row)}history.append(list);root.append(history)
  }
  if(busy)for(const b of root.querySelectorAll('button'))b.disabled=true
 }
 async function load(){
  if(!alive())return;issued=verified=pending=null;confirming='';error='';start();root.append(el('p',T('loading')))
  try{data=await api.get(endpoint);render()}catch{if(alive()){data=null;render()}}
 }
 async function send(body){
  if(busy||!alive())return;busy=true;pending=body;error='';issued=null;verified=null;render()
  try{const result=await api.post(endpoint,body);if(!alive())return
   data=result;issued=validCode(result.code)?{code:result.code,qr:result.qr,generation:result.generation}:null;verified=null;confirming='';pending=null;error='';announce(T(result.receipt?'collected':'state'))
  }catch(e){if(!alive())return
   if(!e.status||e.status>=500){error=T('uncertain')}
   else{pending=null;issued=null;verified=null;confirming='';error=reasonText(e.data?.code);try{data=await api.get(endpoint)}catch{data=null}}
  }finally{busy=false;if(alive())render()}
 }
 return load()
}
