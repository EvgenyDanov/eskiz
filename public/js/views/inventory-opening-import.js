import {api,esc,modal,closeModal,shopLocale,toast} from '../core.js'
import {t} from '../i18n.js'
import {minorText} from '../shared/inventory-quantity.js'
const ROOT='/api/inventory/opening-import'
const T=(k,f,p)=>t('inventory.openingImport.'+k,f,p),H=(k,f,p)=>esc(T(k,f,p)),E=v=>esc(v??'')
const unit=u=>t('inventory.'+u,u)
const number=(n,p)=>minorText(n,p,shopLocale().startsWith('ru')?',':'.')??'—'
function requestId(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const x=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');return x.slice(0,8)+'-'+x.slice(8,12)+'-'+x.slice(12,16)+'-'+x.slice(16,20)+'-'+x.slice(20)}
const issueLabels={warehouse_code_invalid:'Warehouse code must be exact text',sku_invalid:'SKU must be exact text',unit_invalid:'Unknown unit',state_invalid:'Use counted or unknown',unknown_has_quantity:'Unknown count must have an empty quantity',quantity_missing:'Counted position requires a quantity, including explicit zero',extra_column:'Unexpected column',formula:'Formula is not accepted',excel_error:'Excel error cell',numeric_identifier:'Code, SKU, unit and state must be stored as text',quantity_invalid:'Invalid quantity for the inventory precision',duplicate_position:'Repeated warehouse/SKU position',warehouse_not_found:'Exact warehouse code not found',warehouse_archived:'Warehouse is archived',sku_not_found:'Exact variant SKU not found',sku_archived:'Item or SKU is archived',sku_nonstock:'Services cannot have inventory',unit_conflict:'Unit does not match the SKU inventory unit',position_known:'Already counted: use a separate reviewed stocktake',orphan_allocation:'Existing allocations or ledger history prevent an opening count',count_unknown:'Unknown count: no opening will be posted'}
const issueLabel=i=>H('issue_'+i.code,issueLabels[i.code]||i.code)
const errors={opening_import_file:'badFile',opening_import_format:'badFormat',catalog_preview_format:'badFormat',opening_import_header:'badHeader',opening_import_empty:'empty',opening_import_limit:'limit',catalog_preview_limit:'limit',opening_import_busy:'busy',opening_import_reason:'reasonNeeded',opening_import_confirmation:'confirmationNeeded',opening_import_selection:'selectionNeeded',opening_import_stale:'stale',opening_import_request_conflict:'stale'}
const errorText=e=>T(errors[e?.data?.code]||'uncertain','Result is uncertain. Retry the identical request or check the journal before changing the file.')
function stateClass(r){return r.ready?'ready':r.state==='unknown'&&!r.issues.some(i=>i.severity==='error')?'unknown':'blocked'}
function rowMarkup(r){
 const cls=stateClass(r),badge=cls==='ready'?r.quantity_minor===0?H('knownZero','Confirmed zero'):H('ready','Eligible'):cls==='unknown'?H('unknown','Unknown — skipped'):H('blocked','Blocked')
 return '<label class="inv-opening-row" data-state="'+cls+'"><input type="checkbox" data-row="'+r.row+'" '+(r.ready?'':'disabled data-blocked')+' aria-label="'+H('rowSelect','Row {row}: {sku}',{row:r.row,sku:r.sku})+'"><span class="inv-opening-row-main"><span class="inv-opening-top"><strong>'+E(r.sku||'—')+'</strong><span class="pill '+(cls==='ready'?'green':cls==='blocked'?'red':'amber')+'">'+badge+'</span></span>'+
 '<strong>'+E(r.variant?.item_name||'—')+'</strong><span class="inv-muted">'+H('row','Row {row}',{row:r.row})+' · '+H('warehouse','Warehouse')+': '+E(r.warehouse_code)+(r.warehouse?' · '+E(r.warehouse.name):'')+'</span>'+
 '<span class="inv-muted">'+H('fileQuantity','File quantity')+': '+E(r.quantity_source||'—')+' · '+E(r.unit_source||'—')+'</span>'+
 (r.variant?'<span class="inv-muted">'+H('canonical','Inventory unit: {unit}; decimal places: {precision}',{unit:unit(r.variant.unit),precision:r.variant.precision})+'</span>':'')+
 (r.ready?'<strong class="inv-opening-qty">'+H('openingQuantity','Opening: {amount} {unit}',{amount:number(r.quantity_minor,r.variant.precision),unit:unit(r.variant.unit)})+'</strong>':'')+
 (r.position?'<span class="inv-opening-error">'+H('existingBalance','Current recorded balance: {amount} {unit}',{amount:number(r.position.quantity_minor,r.variant.precision),unit:unit(r.variant.unit)})+'</span>':'')+
 r.issues.map(i=>'<span class="'+(i.severity==='error'?'inv-opening-error':'inv-muted')+'">'+issueLabel(i)+'</span>').join('')+'</span></label>'
}
export function openingImportDialog(current,after){
 modal({title:T('title','Import opening inventory counts'),wide:true,
  body:'<form class="inv-form" id="inv-opening-form"><p class="inv-notice">'+H('intro','Use this only for physically counted positions never recorded in inventory. Existing balances, reservations, quarantine and storage cells are not changed.')+'</p>'+
   '<div class="inv-opening-toolbar"><a class="btn ghost" href="'+ROOT+'/template.xlsx">'+H('templateXlsx','Download Excel template')+'</a><a class="btn ghost" href="'+ROOT+'/template.csv">'+H('templateCsv','Download CSV template')+'</a></div>'+
   '<details><summary>'+H('format','How to fill the template')+'</summary><dl class="inv-opening-fields">'+[['warehouse_code','warehouseHelp','Exact existing warehouse code'],['sku','skuHelp','Exact existing variant SKU, not a product article'],['unit','unitHelp','Exact inventory unit (piece, kg, g, m, cm, mm, l, ml, m2, cm2, pack, roll, set)'],['quantity','quantityHelp','Count in the SKU unit and its permitted decimal places; for unknown count leave empty'],['state','stateHelp','counted = verified count (0 means known zero); unknown = not counted, no movement']].map(([k,a,b])=>'<div><dt>'+E(k)+'</dt><dd>'+H(a,b)+'</dd></div>').join('')+'</dl><p class="inv-muted">'+H('identifierHelp','Keep warehouse_code and SKU as text, including leading zeroes. The Excel template already uses text columns. CSV must be UTF-8; use semicolon or comma as separator, quoting decimal commas in comma-delimited CSV. Never upload a nomenclature or price list here.')+'</p></details>'+
   '<label class="inv-field">'+H('file','XLSX or CSV file (maximum 500 rows)')+'<input type="file" class="input" name="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" required></label>'+
   '<p class="inv-error" role="alert" hidden></p><div class="inv-opening-summary" aria-live="polite"></div><div class="inv-opening-review"></div></form>',
  footer:'<button class="btn ghost" type="button" data-close>'+H('cancel','Cancel')+'</button><button type="submit" class="btn ghost" form="inv-opening-form">'+H('preview','Preview counts')+'</button><button class="btn primary" type="button" id="inv-opening-post" disabled>'+H('post','Post opening counts')+'</button>',
  onMount:bg=>{
   bg.classList.add('inv-opening-modal')
   const f=bg.querySelector('form'),fileInput=f.elements.file,previewBtn=bg.querySelector('[type=submit]'),postBtn=bg.querySelector('#inv-opening-post'),error=f.querySelector('.inv-error'),out=f.querySelector('.inv-opening-summary'),panel=f.querySelector('.inv-opening-review')
   let review=null,file=null,busy=false,request=null
   const selected=()=>Array.from(panel.querySelectorAll('input[data-row]:checked')).map(e=>Number(e.dataset.row))
   const showError=s=>{error.hidden=!s;error.textContent=s}
   function clear(){review=null;file=null;request=null;panel.replaceChildren();out.replaceChildren();postBtn.disabled=true;postBtn.textContent=T('post','Post opening counts');showError('')}
   fileInput.onchange=clear
   function refresh(){
    if(!review)return
    const chosen=new Set(selected()),zero=review.rows.filter(r=>chosen.has(r.row)&&r.quantity_minor===0).length,reason=panel.querySelector('#inv-opening-reason'),confirm=panel.querySelector('#inv-opening-approve')
    panel.querySelector('#inv-opening-selected').textContent=T('selected','Selected: {count}; confirmed zero: {zero}',{count:chosen.size,zero})
    postBtn.textContent=T('postCount','Post {count} opening counts',{count:chosen.size})
    postBtn.disabled=busy||!chosen.size||!confirm.checked||!reason.value.trim()
   }
   function lock(v){busy=v;fileInput.disabled=v;previewBtn.disabled=v;panel.querySelectorAll('input,button,select,textarea').forEach(e=>e.disabled=v||e.hasAttribute('data-blocked'));refresh()}
   function renderReview(r){
    const s=r.summary,counts=[['rows','Rows',s.rows],['eligible','Eligible',s.ready],['zero','Known zero (eligible)',s.zero],['unknown','Unknown — skipped',s.unknown],['known','Already counted',s.known],['blocked','Blocked',s.blocked]]
    out.innerHTML='<p class="inv-notice">'+H('noWrite','Preview only: nothing has been recorded. Choose only verified counts. A known zero is a real opening document; an unknown count remains unknown.')+'</p><dl class="inv-opening-counts">'+counts.map(([k,a,n])=>'<div><dt>'+H(k,a)+'</dt><dd>'+E(n)+'</dd></div>').join('')+'</dl>'
    panel.innerHTML='<div class="inv-opening-toolbar"><strong id="inv-opening-selected"></strong><button class="btn ghost" id="inv-opening-all" type="button">'+H('selectAll','Select eligible')+'</button><button class="btn ghost" id="inv-opening-none" type="button">'+H('clear','Clear')+'</button></div>'+
     '<label class="inv-field">'+H('filter','Show rows')+'<select class="input" id="inv-opening-filter"><option value="all">'+H('all','All')+'</option><option value="ready">'+H('ready','Eligible')+'</option><option value="unknown">'+H('unknown','Unknown — skipped')+'</option><option value="blocked">'+H('blocked','Blocked')+'</option></select></label>'+
     '<div class="inv-opening-scroll" role="group" aria-label="'+H('reviewRows','Review count rows')+'">'+r.rows.map(rowMarkup).join('')+'</div>'+
     '<label class="inv-field" for="inv-opening-reason">'+H('reason','Reason / count reference (required)')+'<input class="input" id="inv-opening-reason" maxlength="320" placeholder="'+H('reasonPlaceholder','Physical count date, count sheet or responsible person')+'"></label>'+
     '<label class="inv-opening-check"><input type="checkbox" id="inv-opening-approve"><span>'+H('confirm','I verified the selected physical counts, warehouse and SKU. Post immutable initial balances in the stock journal; known zero is a counted position. These opening documents cannot be reversed. No reservations, quarantine or financial documents will be created.')+'</span></label>'
    panel.querySelector('#inv-opening-all').onclick=()=>{panel.querySelectorAll('input[data-row]:not([data-blocked])').forEach(e=>e.checked=true);request=null;refresh()}
    panel.querySelector('#inv-opening-none').onclick=()=>{panel.querySelectorAll('input[data-row]').forEach(e=>e.checked=false);request=null;refresh()}
    panel.querySelector('#inv-opening-filter').onchange=e=>{panel.querySelectorAll('[data-state]').forEach(el=>el.hidden=e.target.value!=='all'&&el.dataset.state!==e.target.value)}
    panel.onchange=e=>{if(e.target.matches('input')){request=null;refresh()}}
    panel.querySelector('#inv-opening-reason').oninput=()=>{request=null;refresh()}
    refresh()
   }
   f.onsubmit=async e=>{
    e.preventDefault();if(busy||!current())return
    const chosen=fileInput.files[0];clear();if(!chosen||chosen.size>8*1024*1024){showError(T('limit','Choose a supported file within the limits.'));return}
    file=chosen;lock(true);out.textContent=T('loading','Checking counts…')
    try{const fd=new FormData();fd.set('file',file);review=await api.post(ROOT+'/review',fd);if(f.isConnected&&current())renderReview(review)}
    catch(e){if(f.isConnected){out.replaceChildren();showError(errorText(e));review=null}}
    finally{if(f.isConnected)lock(false)}
   }
   postBtn.onclick=async()=>{
    if(!review||busy||postBtn.disabled||!current())return
    const chosen=selected(),reason=panel.querySelector('#inv-opening-reason').value.trim()
    request ||= requestId();lock(true);showError('')
    try{
     const fd=new FormData();fd.set('file',file);fd.set('review_sha256',review.review_sha256);fd.set('selected',JSON.stringify(chosen));fd.set('request_id',request);fd.set('confirmed','true');fd.set('reason',reason)
     const result=await api.post(ROOT+'/commit',fd)
     if(f.isConnected&&current()){
      review=null;f.innerHTML='<div class="inv-notice" role="status">'+H('success','Posted {opened} positions, including {zero} known zero; {skipped} rows skipped.',result)+'</div><h3>'+H('documents','Opening documents')+'</h3>'+
       '<ul class="inv-opening-docs">'+result.documents.map(d=>'<li>'+E(d.number)+' · '+H('docLines','{count} positions',{count:d.lines})+'</li>').join('')+'</ul><p class="inv-muted">'+H('receipt','Audit receipt')+': '+E(result.request_id)+'</p><a class="btn ghost" href="'+ROOT+'/receipt/'+E(result.request_id)+'" target="_blank" rel="noopener">'+H('receiptJson','View audit receipt (JSON)')+'</a>'
      previewBtn.hidden=true;postBtn.hidden=true
      const footer=bg.querySelector('.modal-f');footer.innerHTML='<button class="btn" type="button" id="inv-opening-journal">'+H('journal','Open movement journal')+'</button>'
      footer.querySelector('button').onclick=()=>closeModal()
      after?.()
     }else if(current()){toast(T('success','Posted {opened} positions, including {zero} known zero; {skipped} rows skipped.',result));after?.()}
    }catch(e){if(f.isConnected){showError(errorText(e));if(['opening_import_stale','opening_import_request_conflict'].includes(e?.data?.code)){review=null;request=null;panel.replaceChildren();out.replaceChildren();postBtn.disabled=true}}}
    finally{if(f.isConnected&&review)lock(false)}
   }
  }})
}
