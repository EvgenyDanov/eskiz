import {reviewFilterMarkup,setupReviewFilters,xlsxSplitGuide,xlsxReviewMessage} from '../shared/xlsx-review-controls.js'
import { api, $, esc, modal, toast, closeModal,routeToken,routeIsCurrent } from '../core.js'
import {t, th} from '../i18n.js'

const tr=(key,...args)=>t('contacts.counterparty.'+key,...args)
const h=(key,...args)=>th('contacts.counterparty.'+key,...args)
function requestId(){
 if(typeof crypto.randomUUID==='function')return crypto.randomUUID()
 const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128
 const x=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');return x.slice(0,8)+'-'+x.slice(8,12)+'-'+x.slice(12,16)+'-'+x.slice(16,20)+'-'+x.slice(20)
}

export function importCounterpartiesXlsx(after){
 const token=routeToken(),current=()=>routeIsCurrent(token)
 modal({
  title:tr('title','Import counterparties from Excel'),
  wide:true,
  body:`<div class="stack" style="gap:12px">
   <p class="dim">${h('help','Upload the counterparty XLSX export from MoySklad. Review the rows and choose which new contacts to create. Existing contacts are never overwritten.')}</p>
   ${xlsxSplitGuide('contact')}
   <div class="field"><label for="cp-file">${h('xlsxFile','XLSX file (up to 8 MB, 500 rows)')}</label><input id="cp-file" class="input" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></div>
   <div id="cp-output" aria-live="polite"></div><div id="cp-review"></div>
  </div>`,
  footer:`<button class="btn ghost" data-close>${h('cancel','Cancel')}</button><button class="btn ghost" id="cp-preview">${h('preview','Preview')}</button><button class="btn" id="cp-import" disabled>${h('import','Import selected')}</button>`,
  onMount:bg=>{
   bg.classList.add('xlsx-cp-modal')
   const input=$('#cp-file',bg), out=$('#cp-output',bg), panel=$('#cp-review',bg), previewBtn=$('#cp-preview',bg), importBtn=$('#cp-import',bg)
   let preview=null, file=null, busy=false, uncertain=false, pending=null, filters=null
   const statusOf=r=>r.ready?'ready':r.existing?'existing':'blocked'
   const checked=()=>[...panel.querySelectorAll('input[data-row]:checked')].map(e=>Number(e.dataset.row))
   const errorText=e=>{
    const code=e?.data?.code
    const map={counterparty_file:'needFile',counterparty_headers:'badHeaders',counterparty_empty:'emptyFile',counterparty_limit:'tooMany',counterparty_book_limit:'bookLimit',counterparty_busy:'busy',counterparty_confirmation:'badSelection',counterparty_preview_changed:'stale',counterparty_selection:'badSelection',counterparty_warning_confirmation:'warnConfirm',counterparty_request_conflict:'stale',catalog_preview_format:'badFormat',catalog_preview_limit:'tooMany'}
    return tr(map[code]||'error','Import interrupted. Check the preview and try again.')+(e?.status===413&&code!=='counterparty_book_limit'?' '+xlsxReviewMessage('splitBase')+' '+xlsxReviewMessage('splitContact'):'')
   }
   function refresh(){
    if(!preview)return
    const chosen=new Set(checked()),w=preview.rows.some(r=>chosen.has(r.row)&&r.issues.some(i=>i.severity==='warning'))
    const ack=panel.querySelector('#cp-warnings'), confirmed=panel.querySelector('#cp-confirm')
    if(ack){ack.disabled=!w||busy||uncertain; if(!w&&!uncertain)ack.checked=false}
    const selected=panel.querySelector('#cp-selected')
    if(selected)selected.textContent=tr('selected','Selected: {count}',{count:chosen.size})
    importBtn.disabled=busy||(!uncertain&&(!chosen.size||!confirmed?.checked||(w&&!ack?.checked)))||uncertain&&!pending
    importBtn.textContent=uncertain?xlsxReviewMessage('retry'):tr('importCount','Import {count}',{count:chosen.size})
    filters?.update()
   }
   function lock(value){
    busy=value;const frozen=value||uncertain;input.disabled=frozen;previewBtn.disabled=frozen
    panel.querySelectorAll('input,button,select').forEach(e=>{e.disabled=frozen||e.hasAttribute('data-blocked')})
    refresh()
   }
   function reset(){preview=null;file=null;pending=null;uncertain=false;filters=null;panel.replaceChildren();out.textContent='';importBtn.disabled=true;importBtn.textContent=tr('import','Import selected')}
   function selectionChanged(){if(uncertain)return;pending=null;const warn=panel.querySelector('#cp-warnings'),approve=panel.querySelector('#cp-confirm');if(warn)warn.checked=false;if(approve)approve.checked=false;refresh()}
   input.onchange=reset
   function renderReview(p){
    panel.innerHTML=`<div class="row wrap-row" style="gap:8px;justify-content:space-between"><strong id="cp-selected"></strong><button class="btn ghost sm" id="cp-all" type="button">${h('allReady','Select eligible')}</button><button class="btn ghost sm" id="cp-none" type="button">${h('clear','Clear')}</button></div>
      ${reviewFilterMarkup('cp',p.rows,i=>tr('issue.'+i.code,i.code))}
      <div class="xlsx-review-list" role="group" aria-label="${h('reviewRows','Review counterparties')}" style="max-height:min(42vh,410px);overflow:auto;border:1px solid var(--line);border-radius:8px;margin:10px 0">
      ${p.rows.map(r=>`<label class="row" data-review-row="${r.row}" data-state="${statusOf(r)}" style="padding:10px;gap:12px;border-bottom:1px solid var(--line);align-items:flex-start;min-width:0;cursor:${r.ready?'pointer':'default'}"><input type="checkbox" data-row="${r.row}" ${r.ready?'checked':'disabled data-blocked'} style="flex:none;margin-top:3px" aria-label="${h('rowSelect','Row {row}: {name}',{row:r.row,name:r.name})}"><span style="min-width:0;flex:1;overflow-wrap:anywhere"><strong>${esc(r.name||'—')}</strong> <span class="pill ${r.ready?'green':r.existing?'':'red'}">${h(r.ready?'readyState':r.existing?'existingState':'blockedState',r.ready?'Eligible':r.existing?'Existing UUID':'Blocked')}</span><span class="dim" style="display:block;font-size:12px">${h('rowNo','Row {row}',{row:r.row})} · ${esc(r.type||'—')} ${r.inn?'· '+h('inn','Tax ID')+': '+esc(r.inn):''} ${r.kpp?'· '+h('kpp','KPP')+': '+esc(r.kpp):''}</span>${r.legal_name?'<span class="dim" style="display:block;font-size:12px">'+esc(r.legal_name)+'</span>':''}<span class="dim" style="display:block;font-size:12px">UUID: ${esc(r.uuid||'—')} ${r.code?'· '+h('sourceCode','Code')+': '+esc(r.code):''} ${r.external_code?'· '+h('externalCode','External code')+': '+esc(r.external_code):''}</span>${r.issues.map(i=>`<span style="display:block;color:${i.severity==='error'?'var(--red)':'var(--amber)'};font-size:12px">${h('issue.'+i.code,i.code)}</span>`).join('')}</span></label>`).join('')}
      </div>
      <label class="row" style="gap:8px;align-items:flex-start"><input type="checkbox" id="cp-warnings" style="flex:none;margin-top:3px"><span>${h('warningAck','I reviewed source-data warnings; import these rows as provided, without changing their type or tax details.')}</span></label>
      <label class="row" style="gap:8px;align-items:flex-start;margin-top:10px"><input type="checkbox" id="cp-confirm" style="flex:none;margin-top:3px"><span>${h('confirm','Create only selected new counterparties. No existing records, quotations, invoices or historical documents will be changed.')}</span></label>`
    filters=setupReviewFilters(panel,'cp',p.rows,{statusOf,searchOf:r=>[r.name,r.legal_name,r.type,r.uuid,r.code,r.external_code,r.inn,r.kpp],onSelectionChange:selectionChanged})
    $('#cp-all',bg).onclick=()=>{panel.querySelectorAll('input[data-row]:not([data-blocked])').forEach(e=>e.checked=true);selectionChanged()}
    $('#cp-none',bg).onclick=()=>{panel.querySelectorAll('input[data-row]').forEach(e=>e.checked=false);selectionChanged()}
    panel.onchange=e=>{if(e.target.matches('input[data-row]'))selectionChanged();else if(e.target.id==='cp-warnings'){pending=null;$('#cp-confirm',bg).checked=false;refresh()}else if(e.target.id==='cp-confirm')refresh()}
    refresh()
   }
   previewBtn.onclick=async()=>{
    if(busy||uncertain||!current())return
    const picked=input.files[0];reset()
    if(!picked){out.textContent=tr('needFile','Choose an XLSX file.');return}
    if(picked.size>8*1024*1024){out.textContent=xlsxReviewMessage('splitBase')+' '+xlsxReviewMessage('splitContact');return}
    file=picked;lock(true);out.textContent=tr('reading','Checking workbook…')
    try{
     const fd=new FormData();fd.set('file',file)
     preview=await api.req('POST','/api/import/counterparties/preview',fd)
     if(!bg.isConnected||!current())return
     out.innerHTML=`<div class="card-b" style="padding:12px;border:1px solid var(--line);border-radius:8px"><strong>${h('summaryReview','{total} rows · {ready} eligible · {existing} existing UUID · {blocked} other blocked',{total:preview.total,ready:preview.ready,existing:preview.existing??0,blocked:preview.blocked_other??preview.blocked})}</strong><p class="dim" style="margin-top:5px">${h('summaryWarnings','{count} eligible rows have source-data warnings. No records have been imported.',{count:preview.warnings})}</p></div>`
     renderReview(preview)
    }catch(e){if(bg.isConnected&&current()){out.textContent=errorText(e);preview=null;file=null}}
    finally{if(bg.isConnected)lock(false)}
   }
   importBtn.onclick=async()=>{
    if(busy||!preview||!file||importBtn.disabled||!current())return
    if(!pending)pending={file,preview_hash:preview.preview_hash,selected:JSON.stringify(checked()),request_id:requestId(),confirmed:'true',ack_warnings:String($('#cp-warnings',bg).checked)}
    lock(true)
    try{
     const fd=new FormData();for(const [k,v] of Object.entries(pending))fd.set(k,v)
     const result=await api.req('POST','/api/import/counterparties',fd)
     if(bg.isConnected&&current()){closeModal();toast(tr('success','Created {count} counterparties',{count:result.created}));after?.()}
    }catch(e){if(bg.isConnected){
     if(!e?.status||e.status>=500){uncertain=true;out.textContent=xlsxReviewMessage('uncertain')}
     else{
      uncertain=false;pending=null;out.textContent=errorText(e)
      if(['counterparty_preview_changed','counterparty_selection','counterparty_request_conflict'].includes(e?.data?.code)){preview=null;filters=null;panel.replaceChildren();importBtn.disabled=true}
      else {const approve=$('#cp-confirm',bg);if(approve)approve.checked=false}
     }
    }}finally{if(bg.isConnected)lock(false)}
   }
  }
 })
}

const labels={name:'Name',legal_name:'Legal name',type:'Source counterparty type',inn:'Tax ID',kpp:'KPP',okpo:'OKPO',ogrn:'OGRN',ogrnip:'OGRNIP',last_name:'Last name',first_name:'First name',middle_name:'Middle name',legal_address:'Legal address',legal_address_comment:'Legal address comment',actual_address:'Actual address',actual_address_comment:'Actual address comment',phone:'Source phone',fax:'Fax',email:'Source email',bik:'BIK',bank:'Bank',bank_location:'Bank location',bank_corr:'Correspondent account',bank_account:'Settlement account',certificate:'Certificate number',certificate_date:'Certificate date',source_status:'Source status',archived:'Source archived',comment:'Source comment',group:'Source groups',code:'Source code',uuid:'Source UUID',external_code:'External code',discount_card:'Discount card',sex:'Source sex',birthday:'Date of birth',legal_fias:'Legal FIAS code',actual_fias:'Actual FIAS code',vk:'VK',tg:'TG'}
export function counterpartyCard(record){
 if(!record?.details)return ''
 const rows=Object.entries(labels).filter(([k])=>record.details[k]).map(([k,label])=>`<div style="min-width:0;overflow-wrap:anywhere"><div class="dim" style="font-size:11px">${h('field.'+k,label)}</div><div style="white-space:pre-wrap">${esc(record.details[k])}</div></div>`).join('')
 return `<details class="card"><summary class="card-h fold-sum"><h3>${h('details','Imported counterparty requisites')}</h3></summary><div class="card-b"><p class="dim" style="margin-bottom:12px">${h('detailsHelp','Original values from the import. These reference details do not change document addresses, taxes or payment terms.')}</p><div class="grid2" style="gap:12px">${rows}</div></div></details>`
}
