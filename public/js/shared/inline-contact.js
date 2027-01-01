import {api,esc} from '../core.js'
import {t,th,localizeErrorMessage} from '../i18n.js'

const T=(key,fallback)=>t('shared-extra.inline-contact.'+key,fallback)
const H=(key,fallback)=>th('shared-extra.inline-contact.'+key,fallback)
const fields=[
 ['name','Name *','text',160,'aria-required="true"'],
 ['company','Company','text',240,''],
 ['email','Email','email',254,''],
 ['phone','Phone','tel',80,''],
]
export function canCreateContact(me){
 // This uses the established tenant contact endpoint (staff and managers). Custom/worker
 // accounts have their own bounded workplace API and must not be offered a broad route.
 return !!me&&(me.single_tenant===true||['owner','manager','staff'].includes(me.role))
}
export function inlineContactMarkup(prefix){
 return '<details class="inline-contact" data-inline-contact id="'+esc(prefix)+'"><summary>'+H('new','+ New counterparty')+'</summary>'+
 '<div class="inline-contact-body"><p class="dim">'+H('hint','Creates and selects only a new counterparty. Your current document is not saved or sent.')+'</p>'+
 fields.map(([name,fallback,type,max,attr])=>'<label class="inline-contact-field" for="'+esc(prefix+'-'+name)+'">'+H(name,fallback)+'<input class="input" type="'+type+'" data-contact-field="'+name+'" id="'+esc(prefix+'-'+name)+'" aria-describedby="'+esc(prefix+'-status')+'" maxlength="'+max+'" autocomplete="off" '+attr+'></label>').join('')+
 '<div class="inline-contact-actions"><button type="button" class="btn primary" data-contact-create>'+H('create','Create and select')+'</button><button type="button" class="btn ghost" data-contact-cancel>'+H('cancel','Cancel')+'</button><button type="button" class="btn ghost" data-contact-refresh hidden>'+H('refresh','Refresh counterparties')+'</button></div><p id="'+esc(prefix+'-status')+'" data-contact-status role="status" aria-live="polite" class="dim inline-contact-status"></p></div></details>'
}
function style(){
 if(document.getElementById('inline-contact-css'))return
 const link=document.createElement('link');link.rel='stylesheet';link.id='inline-contact-css';link.href='/css/inline-contact.css';document.head.append(link)
}
/** Mount quick creation inside an existing document without a nested form or route change.
 * POST /contacts isn't idempotent. An ambiguous write is never silently repeated. Refresh
 * fetches the real list but never assumes a matching name is the created record. */
export function mountInlineContact(root,{active=()=>true,onCreated,onRefresh,onBusy=()=>{},onToggle=()=>{},canStart=()=>true}){
 if(!root)return {hasWork:()=>false,isBusy:()=>false,isOpen:()=>false,sync:()=>{}}
 style()
 const inputs=[...root.querySelectorAll('[data-contact-field]')],summary=root.querySelector('summary'),create=root.querySelector('[data-contact-create]'),cancel=root.querySelector('[data-contact-cancel]'),refresh=root.querySelector('[data-contact-refresh]'),status=root.querySelector('[data-contact-status]')
 let busy=false,uncertain=false,blocked=false,releasePendingModal=()=>{}
 const alive=()=>root.isConnected&&active()
 const show=(message='',error=false)=>{status.textContent=message;status.classList.toggle('inline-contact-error',error)}
 const values=()=>Object.fromEntries(inputs.map(i=>[i.dataset.contactField,i.value.trim()]))
 const sync=()=>{inputs.forEach(i=>i.disabled=!root.open||busy||uncertain||blocked);create.disabled=!root.open||busy||uncertain||blocked;cancel.disabled=!root.open||busy||blocked;refresh.disabled=!root.open||busy||blocked;refresh.hidden=!uncertain;summary.setAttribute('aria-disabled',String(busy||blocked))}
 const work=()=>busy||uncertain||inputs.some(i=>i.value.trim())
 const close=()=>{if(busy||blocked)return;root.open=false;if(!uncertain){inputs.forEach(i=>{i.value='';i.removeAttribute('aria-invalid')});show()}summary.focus()}
 // A quick-create inside an existing modal must not let an Escape or backdrop click
 // discard that whole document while a non-cancellable contact POST is pending.
 function protectModal(){
  const bg=root.closest('.modal-bg');if(!bg)return ()=>{}
  const prevent=e=>{if(!alive()||!busy)return;if(e.type==='keydown'?e.key==='Escape':e.target===bg||e.target.closest?.('[data-close]')){e.preventDefault();e.stopImmediatePropagation()}}
  bg.addEventListener('mousedown',prevent,true);bg.addEventListener('click',prevent,true);document.addEventListener('keydown',prevent,true)
  return ()=>{bg.removeEventListener('mousedown',prevent,true);bg.removeEventListener('click',prevent,true);document.removeEventListener('keydown',prevent,true)}
 }
 const lock=v=>{busy=v;releasePendingModal();releasePendingModal=v?protectModal():()=>{};sync();onBusy(v)}
 const unlock=target=>{if(alive()){lock(false);if(target?.isConnected&&typeof target.focus==='function')target.focus()}else releasePendingModal()}

 const start=()=>root.open&&!busy&&!blocked&&alive()&&canStart()
 async function submit(){
  if(!start()||uncertain)return
  const body=values();const name=inputs[0],email=inputs.find(i=>i.dataset.contactField==='email')
  if(!body.name){show(T('required','Enter the counterparty name.'),true);name.setAttribute('aria-invalid','true');name.focus();return}
  if(!email.validity.valid){show(T('invalid-email','Enter a valid email address.'),true);email.setAttribute('aria-invalid','true');email.focus();return}
  let focusTarget=null
  lock(true);show(T('saving','Creating…'))
  try{
   const contact=await api.post('/api/contacts',body)
   if(!alive())return
   if(!Number.isSafeInteger(contact?.id)||contact.id<=0||typeof contact.name!=='string')throw Error('Missing contact identity')
   focusTarget=onCreated(contact)
   inputs.forEach(i=>{i.value='';i.removeAttribute('aria-invalid')})
   root.open=false;show()
  }catch(error){
   if(!alive())return
   if(Number.isInteger(error.status)&&error.status>=400&&error.status<500&&error.status!==408&&error.status!==429){
    show(localizeErrorMessage(error.message)||T('failed','The counterparty was not created.'),true)
   }else{
    uncertain=true;show(T('uncertain','Creation was not confirmed. Refresh the list and choose the correct record manually. Do not create it again until you have checked.'),true)
   }
  }finally{unlock(focusTarget)}
 }
 async function refreshList(){
  if(!start()||!uncertain)return
  let focusTarget=null;lock(true)
  try{
   const reply=await api.get('/api/contacts')
   if(!alive())return
   if(!Array.isArray(reply?.contacts))throw Error('Missing contact list')
   focusTarget=onRefresh?.(reply.contacts)
   show(T('refreshed','List refreshed. Choose the correct saved counterparty manually. The previous creation is still unconfirmed.'))
  }catch(e){if(alive())show(T('refresh-failed','Could not refresh the list.'),true)}
  finally{unlock(focusTarget)}
 }
 summary.addEventListener('click',e=>{if(busy||blocked||!canStart())e.preventDefault()})
 root.addEventListener('toggle',()=>{if(alive()){sync();onToggle(root.open)}})
 create.onclick=submit;cancel.onclick=close;refresh.onclick=refreshList
 root.addEventListener('input',e=>{e.stopPropagation();e.target.removeAttribute('aria-invalid')})
 root.addEventListener('change',e=>e.stopPropagation())
 root.addEventListener('focusout',e=>e.stopPropagation())
 root.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&root.open){e.preventDefault();e.stopPropagation();close()}
  if(e.key==='Enter'&&e.target.matches('[data-contact-field]')){e.preventDefault();e.stopPropagation();submit()}
 })
 sync()
 return {hasWork:work,isBusy:()=>busy,isOpen:()=>root.open,sync(v=false){blocked=v;sync()}}
}
