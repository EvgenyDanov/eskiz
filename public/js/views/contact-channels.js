import {api,$,esc,copyText,toast,guardLeave,confirmModal,go} from '../core.js'
import {t,th} from '../i18n.js'

const T=(k,f,v)=>t('contacts.channels.'+k,f,v),H=(k,f,v)=>th('contacts.channels.'+k,f,v)
const kinds=[['vk','VK'],['telegram','Telegram'],['whatsapp','WhatsApp'],['other','Other']]
const channelName=r=>r.type==='other'?r.label:T(r.type,kinds.find(x=>x[0]===r.type)?.[1]||'Other')
const newProfile=(primary=false)=>({type:'telegram',label:'',identifier:'',url:'',primary})
function href(value){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port?u.href:''}catch{return ''}
}
// Rendering has a second HTTPS-only check, independent of server validation and escaped attributes.
function profileRows(profiles,compact){
 if(!profiles.length)return `<p class="dim cc-empty">${H('empty','No social or messenger profiles recorded.')}</p>`
 return `<div class="cc-list${compact?' cc-compact-list':''}">${[...profiles].sort((a,b)=>Number(b.primary)-Number(a.primary)).map(p=>{
  const url=href(p.url),name=channelName(p),host=url?new URL(url).hostname:''
  return `<article class="cc-profile"><div class="cc-avatar" aria-hidden="true">${esc(p.type==='vk'?'VK':p.type==='telegram'?'TG':p.type==='whatsapp'?'WA':name.slice(0,2).toUpperCase())}</div><div class="cc-profile-copy"><div class="cc-profile-title"><strong>${esc(name)}</strong>${p.primary?`<span class="cc-primary">${H('primary','Primary')}</span>`:''}</div>${p.identifier?`<p>${esc(p.identifier)}</p>`:''}${url?`<a class="cc-open" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(url)}">${esc(host)} · ${H('open','Open profile')} ↗</a>`:''}</div>${p.identifier&&!compact?`<button type="button" class="btn ghost sm cc-copy" data-copy-id="${esc(p.identifier)}" aria-label="${H('copy','Copy identifier')}">${H('copy','Copy identifier')}</button>`:''}</article>`
 }).join('')}</div>`
}
function errorText(error){
 if(error?.data?.code==='contact_channels_stale')return T('stale','These profiles changed elsewhere. Your draft is preserved; cancel and reopen to review the current profiles.')
 if(error?.data?.code==='contact_channel_invalid')return T('invalid','Check the channel, identifier and direct HTTPS link, including the network domain. Only one primary channel is allowed.')
 if(error?.status===403)return T('forbidden','Only a manager may edit contact channels.')
 return T('failed','Could not save contact channels. Your draft is preserved.')
}
function field(i,k,label,value,extra=''){
 return `<label class="cc-field" for="cc-${i}-${k}"><span>${label}</span><input id="cc-${i}-${k}" class="input" data-cc-field="${k}" value="${esc(value)}" ${extra}></label>`
}
function renderEditor(root,profiles){
 root.innerHTML=profiles.map((r,i)=>`<section class="cc-edit-row" data-cc-row="${i}"><div class="cc-row-heading"><strong>${H('profileNumber','Channel {n}',{n:i+1})}</strong><label class="cc-check"><input type="checkbox" data-cc-primary ${r.primary?'checked':''}> ${H('primary','Primary')}</label><button type="button" class="btn ghost sm" data-cc-remove aria-label="${H('remove','Remove channel')} ${i+1}">×</button></div>
 <div class="cc-editor-grid"><label class="cc-field" for="cc-${i}-type"><span>${H('channel','Channel')}</span><select id="cc-${i}-type" class="input" data-cc-field="type">${kinds.map(([key,fallback])=>`<option value="${key}"${key===r.type?' selected':''}>${H(key,fallback)}</option>`).join('')}</select></label>
 <div data-cc-other ${r.type==='other'?'':'hidden'}>${field(i,'label',H('customLabel','Channel name'),r.label,'maxlength="80" placeholder="MAX"')}</div>
 ${field(i,'identifier',H('identifier','Username, ID or phone number'),r.identifier,'maxlength="160" placeholder="@name"')}
 <div class="cc-url-field">${field(i,'url',H('url','Direct HTTPS link (optional)'),r.url,'maxlength="1000" type="url" placeholder="https://" autocomplete="off"')}</div></div></section>`).join('')
}
export async function mountContactChannels(root,id,{editable=false,compact=false,current=()=>root?.isConnected}={}){
 if(!root||!Number.isSafeInteger(Number(id))||Number(id)<1)return
 const alive=()=>root.isConnected&&current()
 const endpoint='/api/contacts/'+Number(id)+'/channels'
 let data=null,draft=[],editing=false,busy=false,dirty=false
 let beforeUnload=null
 const title=H('title','Social networks and messengers')
 const header=(actions='')=>`<div class="cc-head"><h3>${title}</h3>${actions}</div>`
 root.classList.add('contact-channels',compact?'cc-compact':'cc-full')
 root.innerHTML=header()+`<p class="dim" role="status">${H('loading','Loading contact channels…')}</p>`
 const resetGuard=()=>{if(beforeUnload)window.removeEventListener('beforeunload',beforeUnload);beforeUnload=null}
 const endEdit=()=>{editing=false;dirty=false;resetGuard();paint()}
 const paint=()=>{
  if(!alive())return
  root.innerHTML=header(editable?`<button type="button" class="btn ghost sm" id="cc-edit">${data.profiles.length?H('edit','Edit channels'):H('add','Add channel')}</button>`:'')+profileRows(data.profiles,compact)
  root.querySelectorAll('[data-copy-id]').forEach(b=>b.onclick=()=>copyText(b.dataset.copyId))
  if(editable)$('#cc-edit',root).onclick=()=>openEditor()
 }
 const load=async()=>{
  try{
   data=await api.get(endpoint)
   if(!alive())return
   if(!Array.isArray(data.profiles)||typeof data.revision!=='string')throw Error('Invalid channel response')
   paint()
  }catch{
   if(alive()){root.innerHTML=header()+`<p class="dim" role="status">${H('loadFailed','Could not load contact channels.')}</p><button class="btn ghost sm" type="button" id="cc-retry">${H('retry','Retry')}</button>`;$('#cc-retry',root).onclick=load}
  }
 }
 function openEditor(){
  if(!alive()||!editable||editing)return
  editing=true;dirty=false;draft=data.profiles.map(r=>({...r}))
  if(!draft.length)draft.push(newProfile(true))
  root.innerHTML=header()+`<p class="dim">${H('hint','Record profiles and direct links. No account lookup, synchronization or message will be sent.')}</p><div id="cc-editor"></div><button type="button" class="btn ghost" id="cc-add">+ ${H('add','Add channel')}</button><p class="cc-error" id="cc-error" role="alert" hidden></p><div class="cc-actions"><button type="button" class="btn ghost" id="cc-cancel">${H('cancel','Cancel')}</button><button type="button" class="btn primary" id="cc-save">${H('save','Save channels')}</button></div>`
  const editor=$('#cc-editor',root),add=$('#cc-add',root),save=$('#cc-save',root),cancel=$('#cc-cancel',root),error=$('#cc-error',root)
  const tell=(text='')=>{error.textContent=text;error.hidden=!text}
  const sync=()=>{
   editor.querySelectorAll('[data-cc-row]').forEach(card=>{
    const row=draft[Number(card.dataset.ccRow)]
    card.querySelectorAll('[data-cc-field]').forEach(input=>row[input.dataset.ccField]=input.value)
    row.primary=card.querySelector('[data-cc-primary]').checked
    if(row.type!=='other')row.label=''
   })
  }
  const draw=()=>{renderEditor(editor,draft);add.disabled=draft.length>=20}
  const lock=state=>{busy=state;root.querySelectorAll('input,select,button').forEach(el=>el.disabled=state);if(!state)add.disabled=draft.length>=20}
  editor.addEventListener('input',()=>{sync();dirty=true;tell()})
  editor.addEventListener('change',ev=>{
   const card=ev.target.closest('[data-cc-row]');if(!card)return
   if(ev.target.matches('[data-cc-primary]')&&ev.target.checked)editor.querySelectorAll('[data-cc-primary]').forEach(x=>{if(x!==ev.target)x.checked=false})
   if(ev.target.matches('[data-cc-field=type]')){const custom=card.querySelector('[data-cc-other]');custom.hidden=ev.target.value!=='other';if(custom.hidden)custom.querySelector('input').value=''}
   sync();dirty=true;tell()
  })
  editor.addEventListener('click',ev=>{
   const remove=ev.target.closest('[data-cc-remove]');if(!remove||busy)return
   sync();draft.splice(Number(remove.closest('[data-cc-row]').dataset.ccRow),1);dirty=true;draw();tell()
  })
  add.onclick=()=>{if(busy||draft.length>=20)return;sync();draft.push(newProfile(!draft.some(r=>r.primary)));dirty=true;draw();editor.lastElementChild.querySelector('select')?.focus()}
  cancel.onclick=()=>{if(busy)return;if(!dirty){endEdit();return}confirmModal(T('discardTitle','Discard channel edits?'),T('discard','Unsaved profile changes will be lost.'),endEdit,T('discardButton','Discard changes'))}
  save.onclick=async()=>{
   if(busy||!alive())return
   sync();tell()
   const profiles=draft.map(r=>({type:r.type,label:r.type==='other'?r.label.trim():'',identifier:r.identifier.trim(),url:r.url.trim(),primary:r.primary}))
   if(profiles.some(r=>!r.identifier&&!r.url||r.type==='other'&&!r.label||r.url&&!href(r.url))){tell(T('invalid','Check the channel, identifier and direct HTTPS link, including the network domain. Only one primary channel is allowed.'));return}
   lock(true)
   try{const saved=await api.put(endpoint,{revision:data.revision,profiles});if(!alive())return;data=saved;endEdit();toast(T('saved','Contact channels saved.'))}
   catch(e){if(alive())tell(errorText(e))}
   finally{lock(false)}
  }
  guardLeave(to=>{
   if(!alive()||!editing)return true
   if(busy){toast(T('busy','Wait for the current channel save to finish.'),true);return false}
   if(!dirty){resetGuard();return true}
   // Do not discard on a same-route repaint. A true navigation asks before releasing the draft.
   if(String(to).split('?')[0]==='#/contacts/'+Number(id))return false
   confirmModal(T('discardTitle','Discard channel edits?'),T('discard','Unsaved profile changes will be lost.'),()=>{dirty=false;resetGuard();go(to)},T('discardButton','Discard changes'));return false
  })
  beforeUnload=e=>{if(alive()&&editing&&(dirty||busy)){e.preventDefault();e.returnValue=''}}
  window.addEventListener('beforeunload',beforeUnload)
  draw()
 }
 await load()
}
