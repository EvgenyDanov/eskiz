import {t} from '../i18n.js'
import {esc} from '../core.js'
import {readCatalogSourceRasterHeader} from './raster-header.js'

const T=(k,fallback)=>t('catalog.photo_'+k,fallback)
const MAX_FILE=10*1024*1024,MAX_PREVIEW=512*1024,MAX_EDGE=1400
const sessions=new WeakMap()
let seq=0
export function catalogPhotoUrl(kind,record){
 if(!record?.photo||!Number.isSafeInteger(record.id)||record.id<=0||!/^[a-f0-9]{64}$/.test(record.photo.sha256))return ''
 return '/api/catalog/'+(kind==='variant'?'variants':'items')+'/'+record.id+'/photo?v='+record.photo.sha256
}
export function catalogPhotoImage(kind,record,cls=''){
 const src=catalogPhotoUrl(kind,record)
 return src?'<img class="cat-photo-image '+esc(cls)+'" src="'+esc(src)+'" alt="'+esc(T('title','Photo'))+'" loading="lazy" decoding="async">':''
}
// A separate, optional field group: a picked file never writes until the enclosing record is saved.
export function catalogPhotoEditor(kind,record,parent){
 const own=catalogPhotoUrl(kind,record),fallback=kind==='variant'?catalogPhotoUrl('item',parent):'',n=++seq
 return '<div class="cat-photo-editor" data-own="'+esc(own)+'" data-fallback="'+esc(fallback)+'">'+
 '<div class="cat-photo-frame"><img alt="'+esc(T('title','Photo'))+'" '+(own||fallback?'src="'+esc(own||fallback)+'"':'hidden')+'><span '+(own||fallback?'hidden':'')+'>'+esc(T('empty','No photo'))+'</span></div>'+
 '<div class="cat-photo-editor-controls"><input type="file" id="cat-photo-'+n+'" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" hidden aria-label="'+esc(T('choose','Choose photo'))+'">'+
 '<div class="cat-photo-buttons"><button type="button" class="btn ghost" data-photo-select aria-describedby="cat-photo-hint-'+n+'">'+esc(own?T('replace','Replace photo'):T('choose','Choose photo'))+'</button>'+
 '<button type="button" class="btn ghost" data-photo-remove '+(own?'':'hidden')+'>'+esc(T('remove','Remove photo'))+'</button></div>'+
 '<p class="cat-muted" id="cat-photo-hint-'+n+'">'+esc(T('hint','PNG, JPEG or WebP, up to 10 MB. A smaller preview is saved with the record. Maximum source image: 6000 px per edge and 24 MP.'))+'</p>'+
 '<p class="cat-photo-status" tabindex="-1" role="status" aria-live="polite">'+(fallback&&!own?esc(T('inherited','Using the item photo')):'')+'</p>'+
 '<p class="cat-photo-error" role="alert" hidden></p></div></div>'
}
function toBlob(canvas,mime,quality){return new Promise(resolve=>canvas.toBlob(resolve,mime,quality))}
async function thumbnail(file){
 if(!file?.size||file.size>MAX_FILE)throw Error(T('input_size','Choose a PNG, JPEG or WebP file up to 10 MB.'))
 let header
 try{header=readCatalogSourceRasterHeader(new Uint8Array(await file.arrayBuffer()))}
 catch{throw Error(T('bad_format','The file must be a valid still PNG, JPEG or WebP up to 6000 px per edge and 24 MP.'))}
 if(header.animated)throw Error(T('bad_format','Choose a valid still PNG, JPEG or WebP.'))
 const bitmap=await createImageBitmap(file)
 try{
  let edge=MAX_EDGE
  // Re-encode browser-decoded pixels: strip all source metadata, preserve alpha and orientation,
  // and guarantee the whole record remains safely below the existing 1 MiB JSON cap.
  for(let i=0;i<5;i++){
   const scale=Math.min(1,edge/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas')
   canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale))
   const ctx=canvas.getContext('2d');if(!ctx)throw Error(T('decode','Could not prepare this photo.'))
   ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
   for(const quality of [.84,.70,.55]){
    const blob=await toBlob(canvas,'image/webp',quality)
    if(blob&&blob.size>0&&blob.size<=MAX_PREVIEW){
     const result=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob)})
     if(typeof result==='string'&&/^data:image\/(webp|png|jpeg);base64,/.test(result))return result
    }
   }
   edge=Math.round(edge*.72)
  }
  throw Error(T('too_large','Could not prepare a preview under 512 KB. Choose a smaller image.'))
 }finally{bitmap.close()}
}
export function mountCatalogPhoto(form,{focus=false}={}){
 const root=form.querySelector('.cat-photo-editor');if(!root)return
 const input=root.querySelector('input'),pick=root.querySelector('[data-photo-select]'),remove=root.querySelector('[data-photo-remove]'),img=root.querySelector('img'),empty=root.querySelector('.cat-photo-frame span'),status=root.querySelector('[role=status]'),error=root.querySelector('[role=alert]')
 const own=root.dataset.own,fallback=root.dataset.fallback
 const state={value:undefined,pending:null,invalid:false,discarded:false,serial:0,root,input}
 sessions.set(form,state)
 const render=()=>{
  const hasOwn=state.value===undefined?!!own:state.value!==null
  const src=typeof state.value==='string'?state.value:state.value===undefined?own||fallback:fallback
  img.hidden=!src;empty.hidden=!!src;if(src)img.src=src;else img.removeAttribute('src')
  pick.disabled=!!state.pending
  remove.hidden=state.discarded||!hasOwn&&!state.invalid&&!state.pending
  remove.textContent=state.pending||state.invalid?T('discard','Discard selection'):hasOwn?T('remove','Remove photo'):T('discard','Discard selection')
  pick.textContent=hasOwn?T('replace','Replace photo'):T('choose','Choose photo')
  status.textContent=state.pending?(state.discarded?T('discarding','Discarding selection…'):T('preparing','Preparing photo…')):typeof state.value==='string'?T('ready','Photo will be saved with the record.'):state.value===null?T('removing','Photo will be removed when the record is saved.'):fallback&&!own?T('inherited','Using the item photo'):''
 }
 pick.onclick=()=>input.click()
 remove.onclick=()=>{
  ++state.serial
  if(state.pending||state.invalid){state.discarded=!!state.pending;state.invalid=false;error.hidden=true}
  else {state.value=own?null:undefined;error.hidden=true}
  input.value='';render();(pick.disabled?status:pick).focus()
 }
 input.onchange=()=>{
  const file=input.files[0];input.value='';if(!file||state.pending)return
  const serial=++state.serial
  state.invalid=false;state.discarded=false;error.hidden=true
  state.pending=thumbnail(file).then(data=>{
   if(serial!==state.serial||!root.isConnected)return
   state.value=data
  }).catch(e=>{
   if(serial!==state.serial||!root.isConnected)return
   state.invalid=true;error.textContent=e.message||T('decode','Could not prepare this photo.');error.hidden=false
  }).finally(()=>{state.pending=null;state.discarded=false;if(root.isConnected){render();if(document.activeElement===status)pick.focus({preventScroll:true})}})
  render()
 }
 if(focus){root.scrollIntoView({block:'center'});pick.focus({preventScroll:true})}
}
export async function collectCatalogPhoto(form){
 const state=sessions.get(form);if(!state)return {}
 // Form lock keeps the snapshot stable while photo preparation or save is pending.
 while(state.pending)await state.pending
 if(state.invalid)throw Error(T('fix','Choose a valid photo or discard the invalid selection before saving.'))
 return state.value===undefined?{}:{photo:state.value===null?null:state.value.split(',')[1]}
}
