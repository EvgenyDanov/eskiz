import { t as px, th as pxh } from '../i18n.js'
const stageLabels={new:['board.newStage','New'],art_approval:['board.approvalStage','Art Approval'],prepress:['board.prepressStage','Prepress'],production:['board.productionStage','Production'],qc:['board.qcStage','QC'],shipping:['board.shippingStage','Shipping'],complete:['board.completeStage','Complete']}
const stageLabel=(key,fallback=key)=>Object.hasOwn(stageLabels,key)?px(...stageLabels[key]):fallback
const decorationLabels={'Screen Print':'board.press','DTF Transfer':'board.dtf','DTF':'board.dtf','Embroidery':'board.embroidery','UV DTF':'board.uvdtf','Vinyl':'board.vinyl','Patch':'board.patch','Laser':'board.laser','Promo':'board.promo','Sublimation':'prod-extra.cml-dispatch.sublimation'}
const decorationLabel=value=>Object.hasOwn(decorationLabels,value)?px(decorationLabels[value],value):value
import {parseInternalLookup} from '../shared/internal-lookup-code.js'
import { api, $, esc, icon, setPage, fmtDate, relTime, announce,routeToken,routeIsCurrent } from '../core.js'

// A camera read is always a read-only exact label lookup. Manual legacy
// order lookup retains its explicit stage actions; scanning itself never writes.
let activeCamera=null,lookupSeq=0
const S=(k,p)=>px('prod-extra.scan.'+k,k,p),SH=(k,p)=>esc(S(k,p))
const lookupError=e=>e?.data?.code?.startsWith('lookup_')?px('internal-lookup.'+e.data.code,e.data.code):px('internal-lookup.failed','Could not search. Refresh and retry.')
const scanRoute=()=>location.hash.split('?')[0]==='#/scan'
function cameraCapability(){
 if(!window.isSecureContext)return 'secureRequired'
 if(typeof window.BarcodeDetector!=='function'||typeof navigator.mediaDevices?.getUserMedia!=='function')return 'unsupported'
 return null
}
// Stop each track even if one browser track throws; detach the captured stream from
// the original view, not a later page that happens to use matching IDs.
export function releaseScanMedia(stream,video=null){
 for(const track of stream?.getTracks?.()||[])try{track.stop()}catch{}
 if(video){video.srcObject=null;video.hidden=true}
}
function stopCamera(message=null){activeCamera?.stop(message);activeCamera=null}
if(typeof window!=='undefined'){
 window.addEventListener('hashchange',()=>{if(!scanRoute())stopCamera()})
 window.addEventListener('pagehide',()=>stopCamera())
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')stopCamera(S('paused'))})
}
export async function scanView(){
 stopCamera();++lookupSeq
 const token=routeToken(),current=()=>routeIsCurrent(token)&&scanRoute()
 const unavailable=cameraCapability()
 setPage(S('floor-mode'),'<a class="btn ghost" href="#/lookup">'+pxh('internal-lookup.title','Find an order or label')+'</a>', '<span class="dim">'+SH('production')+'</span>')
 $('#view').innerHTML=`
 <main class="scan-wrap">
  <header class="scan-intro"><h1>${SH('scanLabels')}</h1><p>${SH('scanSafe')}</p></header>
  <div class="scan-options">
    <section class="card scan-entry-card"><h2>${SH('manualTitle')}</h2>
      <form id="scan-form" class="scan-form" autocomplete="off">
        <label for="scan-input">${pxh('internal-lookup.input','Order number, unit code, DEF code, bin or internal QR link')}</label>
        <input id="scan-input" name="code" maxlength="512" inputmode="text" enterkeyhint="search" autocapitalize="off" spellcheck="false" autocomplete="off" placeholder="JOB-1042" aria-describedby="scan-keyboard-help" required>
        <p id="scan-keyboard-help" class="dim">${SH('keyboardHint')}</p>
        <div class="scan-controls"><button class="btn primary" type="submit">${SH('findLabel')}</button><button class="btn ghost" type="button" id="scan-clear">${SH('clear')}</button></div>
        <div class="scan-legacy-option"><label class="scan-legacy"><input id="scan-legacy" type="checkbox" aria-describedby="scan-legacy-help"><span>${SH('legacyLabel')}</span></label><p class="dim" id="scan-legacy-help">${SH('legacyMode')}</p></div>
      </form>
      <p id="scan-error" class="scan-inline-error" role="alert" hidden></p><p id="scan-status" role="status" aria-live="polite"></p>
    </section>
    <section class="card scan-cam-card"><h2>${SH('cameraTitle')}</h2><p id="scan-cam-hint" role="status" aria-live="polite">${SH(unavailable||'point-camera')}</p>
      <video id="scan-video" aria-hidden="true" playsinline muted hidden></video>
      ${unavailable?'':`<div class="scan-controls"><button class="btn ghost" type="button" id="scan-start">${SH('start-camera')}</button><button class="btn ghost" type="button" id="scan-stop" hidden>${SH('stop-camera')}</button></div>`}
      <p class="dim">${SH('nativeFallback')}</p>
    </section>
  </div><div id="scan-job"></div></main>`
 const root=$('.scan-wrap'),input=root.querySelector('#scan-input'),form=root.querySelector('#scan-form'),errorEl=root.querySelector('#scan-error'),status=root.querySelector('#scan-status'),video=root.querySelector('#scan-video'),hint=root.querySelector('#scan-cam-hint'),start=root.querySelector('#scan-start'),stop=root.querySelector('#scan-stop')
 const alive=()=>current()&&root.isConnected
 const error=text=>{errorEl.textContent=text;errorEl.hidden=!text;status.textContent=''}
 const clearResult=()=>{++lookupSeq;root.querySelector('#scan-job').replaceChildren();error('')}
 const focusEntry=()=>{input.focus();input.select()}
 // A focused normal input supports USB scanners that type a code and Enter.
 // Do not install document-wide key handlers or intercept other text fields.
 input.addEventListener('input',clearResult)
 root.querySelector('#scan-legacy').onchange=()=>{clearResult();focusEntry()}
 root.querySelector('#scan-clear').onclick=()=>{stopCamera(S('paused'));input.value='';clearResult();focusEntry()}
 form.onsubmit=e=>{e.preventDefault();stopCamera(S('paused'));if(input.value.trim())lookup(input.value,false)}
 form.addEventListener('keydown',e=>{if(e.key==='Escape'){clearResult();input.value='';focusEntry()}})
 if(!window.matchMedia?.('(pointer:coarse)').matches)focusEntry()
 let generation=0,stream=null,timer=0
 function teardown(message=null){
  generation++;if(timer)clearTimeout(timer);timer=0;releaseScanMedia(stream,video);stream=null
  if(start){start.hidden=false;start.disabled=false}if(stop)stop.hidden=true
  if(message&&alive())hint.textContent=message
 }
 const controller={stop:teardown}
 async function cameraStart(){
  if(!alive()||cameraCapability()||!start||start.disabled)return
  clearResult();stopCamera();activeCamera=controller;const ticket=++generation
  const valid=()=>alive()&&activeCamera===controller&&ticket===generation&&document.visibilityState!=='hidden'
  start.disabled=true;stop.hidden=false;hint.textContent=S('cameraStarting')
  try{
   let formats=['qr_code','code_128']
   if(typeof window.BarcodeDetector.getSupportedFormats==='function'){
    const supported=await window.BarcodeDetector.getSupportedFormats()
    if(!valid())return
    formats=formats.filter(f=>supported.includes(f))
   }
   if(!formats.length){teardown(S('unsupported'));return}
   const detector=new window.BarcodeDetector({formats})
   const acquired=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false})
   // A permission prompt can resolve AFTER navigation, stop or tab hiding.
   if(!valid()){releaseScanMedia(acquired);return}
   stream=acquired
   for(const track of stream.getTracks())track.addEventListener?.('ended',()=>{if(valid())stopCamera(S('cameraEnded'))},{once:true})
   video.srcObject=stream;video.hidden=false;await video.play()
   if(!valid())return
   if(!stream.getTracks().some(t=>t.readyState!=='ended')){stopCamera(S('cameraEnded'));return}
   hint.textContent=S('scanning');start.hidden=true
   let failures=0
   async function frame(){
    if(!valid())return
    try{
     const detected=await detector.detect(video)
     if(!valid())return
     failures=0
     const codes=[...new Set((Array.isArray(detected)?detected:[]).map(x=>x.rawValue).filter(x=>typeof x==='string'&&x.length))]
     if(codes.length>1){hint.textContent=S('oneLabel')}
     else if(codes.length===1){const code=codes[0];stopCamera(S('scanRead'));lookup(code,true);return}
     else hint.textContent=S('scanning')
    }catch{if(!valid())return;if(++failures>=3){stopCamera(S('cameraFailed'));return}}
    if(valid())timer=setTimeout(frame,250)
   }
   timer=setTimeout(frame,100)
  }catch{if(valid())stopCamera(S('cameraFailed'))}
 }
 if(start)start.onclick=cameraStart
 if(stop)stop.onclick=()=>stopCamera(S('paused'))
 let advancing=false
 root.addEventListener('click',async e=>{
  const btn=e.target.closest('button[data-advance]')
  if(!btn||advancing||!alive())return
  const ticket=lookupSeq,jobId=Number(btn.dataset.scanjob),stage=btn.dataset.advance,host=root.querySelector('#scan-job')
  advancing=true;host.querySelectorAll('button[data-advance]').forEach(x=>x.disabled=true)
  try{
   const d=await api.post('/api/scan',{job_id:jobId,to_stage:stage})
   if(alive()&&ticket===lookupSeq)renderJob(d,S('moved',{stage:stageLabel(d.stage,d.stage_label)}))
  }catch(err){if(alive()&&ticket===lookupSeq){error(err.message);host.querySelectorAll('button[data-advance]').forEach(x=>x.disabled=false)}}
  finally{advancing=false}
 })
 async function lookup(raw,fromCamera){
  if(!alive())return
  const ticket=++lookupSeq,valid=()=>alive()&&ticket===lookupSeq
  root.querySelector('#scan-job').replaceChildren();error('')
  const ref=parseInternalLookup(raw,{origins:[location.origin,window.__me?.order_code_origin],tenant:window.__me?.slug??'local'})
  if(ref.error){error(px('internal-lookup.'+ref.error,ref.error));if(!fromCamera)focusEntry();return}
  const code=ref.type==='human'||ref.type==='unified'?ref.value:ref.canonical
  status.textContent=px('internal-lookup.loading','Searching…')
  // Only canonical internal references enter the hash. Camera reads ALWAYS
  // use the unified exact read-only screen; no implicit legacy numeric alias.
  if(ref.type==='unified'||fromCamera||!root.querySelector('#scan-legacy').checked){location.hash='#/lookup?'+new URLSearchParams({code});return}
  try{
   const found=await api.get('/api/internal-lookup?'+new URLSearchParams({code}))
   if(!valid())return
   if(ref.type==='id'||found.truncated||found.matches.length>1||found.matches.some(x=>x.kind!=='order')){
    location.hash='#/lookup?'+new URLSearchParams({code});return
   }
   // Explicitly typed order or legacy numeric job alias remains usable.
   // An exact result is checked first so a bin/HU/DEF cannot become an order.
   if(!found.matches.length&&!/^(?:job[-\s_]?)?\d{1,10}$/i.test(code)){error(px('internal-lookup.none','No authorized exact match found.'));focusEntry();return}
   const d=await api.get('/api/scan/'+encodeURIComponent(code))
   if(!valid())return
   if(d.workflow?.revision){location.hash='#/production/jobs/'+d.id;return}
   status.textContent='';renderJob(d)
  }catch(e){if(valid()){error(lookupError(e));focusEntry()}}
 }
}

function renderJob(d, note) {
  // A detect cycle can land after the view is gone; there is nothing to draw into then.
  const host = $('#scan-job')
  if (!host) return
  const mins = d.minutes_in_production
  const stageBtns = d.stages.map((s) => s.key === d.stage
    ? `<span class="scan-stage cur">${esc(stageLabel(s.key,s.label))}</span>`
    : `<button class="scan-stage" data-advance="${esc(s.key)}" data-scanjob="${d.id}">${esc(stageLabel(s.key,s.label))}</button>`).join('')
  host.innerHTML = `
    <div class="card scan-job-card">
      <div class="scan-done-wrap" role="status" aria-live="polite" aria-atomic="true">${note ? `<div class="scan-done">${icon('check', 'ico ico-inline')} ${esc(note)}</div>` : ''}</div>
      <div class="scan-job-head">
        <div>
          <div class="scan-num">${esc(d.job_number)} ${d.rush ? ("<span class=\"pill red\">" + pxh("prod-extra.scan.rush","RUSH") + "</span>") : ''}</div>
          <h2>${esc(d.title || '')}</h2>
          <div class="dim">${esc(d.contact_name)} · ${pxh("prod-extra.scan.pieces","{count} pcs",{count:d.pieces})}${d.decoration ? ` · ${esc(decorationLabel(d.decoration))}` : ''}${d.due_date ? ` · ${pxh("prod-extra.scan.due","due {date}",{date:fmtDate(d.due_date)})}` : ''}</div>
        </div>
      </div>
      ${d.next_stage ? `<button class="btn primary scan-advance" data-advance="${esc(d.next_stage.key)}" data-scanjob="${d.id}">${pxh("prod-extra.scan.advance","Advance to {stage} →",{stage:stageLabel(d.next_stage.key,d.next_stage.label)})}</button>` : ("<div class=\"scan-done\">" + pxh("prod-extra.scan.complete","✓ Complete") + "</div>")}
      <div class="scan-stages">${stageBtns}</div>
      ${mins > 0 ? `<div class="dim" style="margin-top:10px">${icon('clock', 'ico ico-inline')} ${pxh("prod-extra.scan.production-time","Recorded production time: {minutes} min",{minutes:mins})}</div>` : ''}
      ${d.scans.length ? `<div class="scan-log">${d.scans.map((s) => `<div class="dim">${esc(stageLabel(s.to_stage,s.to_stage.replace('_', ' ')))} — ${esc(s.actor || '')} · ${esc(relTime(s.created_at))}</div>`).join('')}</div>` : ''}
    </div>`
  host.scrollIntoView({ behavior: 'smooth', block: 'start' })
  // Floor Mode is a phone page used one-handed on the shop floor, and every tap here stamps a
  // labour timestamp the profitability report is built from, with no undo. It confirmed the scan
  // by swapping this whole block's innerHTML — visible if you can see it, and completely silent
  // otherwise. A press operator using VoiceOver tapped "Advance to production" and heard nothing:
  // no confirmation, no new stage, no error. The only safe thing to do is tap it again.
  announce(note
    ? `${note}. ${d.job_number}, ${d.title || ''}.`
    : px("prod-extra.scan.scan-announcement","{number}, {title}, {customer}, {count} pieces, currently {stage}.",{number:d.job_number,title:d.title||'',customer:d.contact_name,count:d.pieces,stage:stageLabel(d.stage)}))
  // Keep the scanner field ready; a second Enter from a keyboard scanner must
  // never accidentally activate a stage button.
  $('#scan-input')?.focus?.();$('#scan-input')?.select?.()
}
