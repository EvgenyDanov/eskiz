import {api,esc,modal,closeModal,toast,shopLocale} from '../core.js'
import {t} from '../i18n.js'
import {reviewFilterMarkup,setupReviewFilters,xlsxSplitGuide,xlsxReviewMessage} from '../shared/xlsx-review-controls.js'
import {currencyDigits} from '../shared/pricing.js'
const T=(k,f,p)=>t('catalog.write.'+k,f,p),H=(k,f,p)=>esc(T(k,f,p)),E=x=>esc(x??'')
const unit=u=>t('inventory.'+u,u)
const typeLabel=k=>t('catalog.type_'+k,k)
function requestId(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const x=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');return x.slice(0,8)+'-'+x.slice(8,12)+'-'+x.slice(12,16)+'-'+x.slice(16,20)+'-'+x.slice(20)}
const money=(n,c)=>n==null?'—':new Intl.NumberFormat(shopLocale(),{style:'currency',currency:c}).format(n/10**currencyDigits(c))
const issues={unknown_type:'Unrecognized source type',invalid_uuid:'Invalid source UUID',invalid_code:'Invalid code',invalid_name:'Invalid name',invalid_parent_uuid:'Invalid parent UUID',invalid_identifier:'Invalid identifier',unexpected_parent:'Unexpected parent reference',archived:'Archived rows are excluded',invalid_archive:'Invalid archive value',missing_header:'A populated spreadsheet column has no header',formula_cell:'Excel formula found',excel_error_cell:'Excel error cell',numeric_identifier:'Identifier is not stored as text; leading zeroes may be lost',group_invalid:'Invalid group path',unknown_unit:'Unknown inventory unit; correct the file',service_unit_reference:'Service unit is retained only as a source field',duplicate_fields:'Duplicate field labels',missing_characteristics:'Variant has no characteristics',invalid_characteristics:'Invalid characteristics',invalid_barcode:'Invalid or duplicate barcode',invalid_metadata:'Invalid catalog metadata',price_reference_only:'Prices are retained in the source only; they could not be mapped safely',source_fields_reference:'Unmapped source fields are retained for reference only',images_reference:'Image links are retained as text only and not loaded',variant_name_reference:'Variant name is stored in the source; the product name is unchanged',duplicate_uuid:'Repeated UUID',duplicate_code:'Repeated ambiguous code',duplicate_external:'Repeated external code',duplicate_barcode:'Repeated barcode',duplicate_gtin:'Repeated GTIN identity',source_changed:'Previously imported UUID has a changed source record',already_imported:'Already imported',existing_code:'Internal code or SKU already exists',existing_external:'External code already exists',existing_barcode:'Barcode already exists',existing_gtin:'GTIN identity already exists',group_limit:'Group tree limit would be exceeded',parent_code_missing:'Parent code is missing; exact UUID matched',parent_conflict:'Parent UUID and code conflict with a known record',parent_unresolved:'Parent could not be resolved',parent_unavailable:'Parent is not eligible or is archived',variant_unit_conflict:'Variant unit conflicts with its parent',variant_group_reference:'Variant group retained in the source; parent group is unchanged',existing_characteristics:'Characteristic combination already exists',duplicate_characteristics:'Repeated characteristic combination',archived_code_duplicate:'This code is shared only with excluded archived records; the active row retains its code',normalized_code:'Internal code will use canonical Unicode normalization; original text retained'}
const issueText=i=>H('issue_'+i.code,issues[i.code]||i.code)
const statusClass=r=>r.ready?'ready':r.existing&&!r.issues.some(i=>i.severity==='error')?'existing':'blocked'
const statusText=r=>r.ready?T('ready','Eligible'):statusClass(r)==='existing'?T('existing','Already imported'):T('blocked','Blocked')
const errors={catalog_write_empty:'empty',catalog_write_limit:'limit',catalog_preview_limit:'limit',catalog_preview_format:'format',catalog_write_file:'format',catalog_write_busy:'busy',catalog_write_stale:'stale',catalog_write_request_conflict:'stale',catalog_write_selection:'selection',catalog_write_parent_selection:'parentSelection',catalog_write_parent_review:'parentReviewNeeded',catalog_write_warnings:'warningsNeeded'}
const errText=e=>e?.status===413?T('limit','Workbook exceeds the file or row limits.')+' '+xlsxReviewMessage('splitBase')+' '+xlsxReviewMessage('splitTitle')+': '+xlsxReviewMessage('splitCatalog'):T(errors[e?.data?.code]||'error','Import interrupted. Check the review and try again.')
const field=(k,v)=>'<span class="cat-write-caption">'+H(k,k)+': '+E(v)+'</span>'
function rowMarkup(r){
 const price=r.prices
 const priceText=price?[['sale','Sale',price.sale_minor],['purchase','Purchase',price.purchase_minor],['minimum','Minimum',price.minimum_minor]].filter(x=>x[2]!=null).map(([k,f,n])=>H(k,f)+': '+E(money(n,price.currency))).join(' · '):''
 return '<label class="cat-write-row" data-state="'+statusClass(r)+'" data-review-row="'+r.row+'"><input type="checkbox" data-row="'+r.row+'" '+(r.ready?'checked':'disabled data-blocked')+' aria-label="'+H('rowSelect','Row {row}: {code}',{row:r.row,code:r.code})+'"><span class="cat-write-row-main"><span class="cat-write-row-top"><strong>'+E(r.code||'—')+'</strong><span class="pill '+(r.ready?'green':statusClass(r)==='blocked'?'red':'')+'">'+E(statusText(r))+'</span></span><strong>'+E(r.name||r.parent?.name||'—')+'</strong><span class="cat-muted">'+H('row','Row {row}',{row:r.row})+' · '+E(typeLabel(r.type))+' · UUID: '+E(r.uuid)+'</span>'+
 (r.internal_code!==r.code?field('internalCode',r.internal_code):'')+(r.article?field('article',r.article):'')+(r.external?field('external',r.external):'')+(r.group_path?field('group',r.group_path):'')+
 (r.barcodes?.length?field('barcodes',r.barcodes.map(b=>b.type+' '+b.code).join(' · ')):'')+
 (r.unit&&r.type!=='service'?'<span class="cat-muted">'+H('unitPrecision','Unit: {unit}; decimal places: {precision}',{unit:unit(r.unit),precision:r.precision})+'</span>':'')+
 (r.parent?'<span class="cat-muted">'+H('parent','Parent')+': '+E(r.parent.code)+' · '+E(r.parent.name)+(r.parent.row?' · '+H('row','Row {row}',{row:r.parent.row}):' · '+H('existing','Already imported'))+'</span>':'')+
 (r.ready&&r.parent_review?'<span class="cat-write-warning">'+H('mappingRequired','Parent mapping must be reviewed below')+'</span>':'')+
 (r.parameters&&Object.keys(r.parameters).length?'<span class="cat-muted">'+Object.entries(r.parameters).map(([k,v])=>E(k)+': '+E(v)).join(' · ')+'</span>':'')+
 (priceText?'<span class="cat-muted">'+priceText+'</span>':'')+
 r.issues.map(i=>'<span class="cat-write-'+(i.severity==='error'?'error':i.severity==='warning'?'warning':'caption')+'">'+issueText(i)+'</span>').join('')+'</span></label>'
}
export function reviewCatalogDialog(current,after){
 modal({title:T('title','Import catalog from Excel'),wide:true,
  body:'<form class="cat-form" id="cat-xlsx-form"><p class="cat-note">'+H('intro','Choose the MySklad workbook. The first step only reviews it and writes nothing. Existing records are never overwritten.')+'</p>'+xlsxSplitGuide('catalog')+'<label class="cat-field">'+H('file','XLSX file (maximum 500 rows)')+'<input class="input" type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required></label><p class="cat-error" role="alert" hidden></p><div class="cat-preview-results" aria-live="polite"></div><div class="cat-write-review"></div></form>',
  footer:'<button type="button" class="btn ghost" data-close>'+H('cancel','Cancel')+'</button><button class="btn ghost" form="cat-xlsx-form" type="submit">'+H('review','Preview import')+'</button><button class="btn primary" type="button" id="cat-write-confirm" disabled>'+H('import','Import selected')+'</button>',
  onMount:bg=>{
   bg.classList.add('cat-write-modal')
   const f=bg.querySelector('form'),fileInput=f.elements.file,previewBtn=bg.querySelector('[type=submit]'),commitBtn=bg.querySelector('#cat-write-confirm'),err=f.querySelector('.cat-error'),out=f.querySelector('.cat-preview-results'),panel=f.querySelector('.cat-write-review')
   let review=null,file=null,busy=false,uncertain=false,pending=null,filters=null
   const selected=()=>Array.from(panel.querySelectorAll('input[data-row]:checked')).map(e=>Number(e.dataset.row))
   const acknowledged=()=>new Set(Array.from(panel.querySelectorAll('input[data-map]:checked')).map(e=>e.dataset.map))
   const showError=s=>{err.textContent=s;err.hidden=!s}
   function clear(){review=null;file=null;pending=null;uncertain=false;filters=null;panel.replaceChildren();out.replaceChildren();commitBtn.disabled=true;commitBtn.textContent=T('import','Import selected');showError('')}
   fileInput.onchange=clear
   function refresh(){
    if(!review)return
    const chosen=new Set(selected()),ack=acknowledged(),rows=review.rows.filter(r=>chosen.has(r.row)),groups=new Set(rows.map(r=>r.parent_review).filter(Boolean))
    const missingParent=rows.filter(r=>r.parent&&r.parent.id===null&&!chosen.has(r.parent.row)).length
    const missingGroups=[...groups].filter(k=>!ack.has(k)).length,hasWarnings=rows.some(r=>r.issues.some(i=>i.severity==='warning'))
    const warn=panel.querySelector('#cat-write-warnings'),confirm=panel.querySelector('#cat-write-approve')
    warn.disabled=busy||uncertain||!hasWarnings;if(!hasWarnings&&!uncertain)warn.checked=false
    panel.querySelector('#cat-write-selected').textContent=T('selected','Selected: {count}',{count:chosen.size})
    panel.querySelector('#cat-write-missing').textContent=[missingParent?T('missingParents','{count} variants need their parent rows selected',{count:missingParent}):'',missingGroups?T('missingReviews','{count} parent mappings still need confirmation',{count:missingGroups}):''].filter(Boolean).join(' · ')
    commitBtn.textContent=uncertain?xlsxReviewMessage('retry'):T('importCount','Import {count}',{count:chosen.size})
    commitBtn.disabled=busy||(!uncertain&&(!chosen.size||missingParent>0||missingGroups>0||hasWarnings&&!warn.checked||!confirm.checked))||uncertain&&!pending
    filters?.update()
   }
   function lock(v){busy=v;const frozen=v||uncertain;fileInput.disabled=frozen;previewBtn.disabled=frozen;panel.querySelectorAll('input,button,select').forEach(e=>e.disabled=frozen||e.hasAttribute('data-blocked'));refresh()}
   function selectionChanged(){if(uncertain)return;pending=null;const warn=panel.querySelector('#cat-write-warnings'),approve=panel.querySelector('#cat-write-approve');if(warn)warn.checked=false;if(approve)approve.checked=false;refresh()}
   function mappingChanged(){if(uncertain)return;pending=null;const approve=panel.querySelector('#cat-write-approve');if(approve)approve.checked=false;refresh()}
   function renderReview(r){
    const s=r.summary,counts=[['rows','Rows',s.rows],['eligible','Eligible',s.ready],['existing','Already imported',s.existing],['blocked','Blocked',s.blocked],['warnings','Warnings',s.warnings],['groupsNew','New groups',s.new_groups]]
    out.innerHTML='<p class="cat-note">'+H('readOnly','Review only: nothing is written. Reference prices and source fields do not change balances, orders or invoices.')+'</p><dl class="cat-preview-counts">'+counts.map(([k,a,n])=>'<div><dt>'+H(k,a)+'</dt><dd>'+E(n)+'</dd></div>').join('')+'</dl>'
    const groups=new Map();for(const row of r.rows)for(const g of row.group_plan)groups.set(g.key,g)
    panel.innerHTML='<div class="cat-write-toolbar"><strong id="cat-write-selected"></strong><button class="btn ghost" type="button" id="cat-write-all">'+H('selectAll','Select eligible')+'</button><button class="btn ghost" type="button" id="cat-write-none">'+H('clear','Clear')+'</button></div>'+
     reviewFilterMarkup('cat-write',r.rows,i=>T('issue_'+i.code,issues[i.code]||i.code))+
     '<div class="cat-write-scroll xlsx-review-list" role="group" aria-label="'+H('reviewRows','Review spreadsheet rows')+'">'+r.rows.map(rowMarkup).join('')+'</div>'+
     (groups.size?'<details><summary>'+H('groupTree','Group hierarchy')+' · '+groups.size+'</summary><div class="cat-write-scroll compact">'+[...groups.values()].sort((a,b)=>a.path.localeCompare(b.path)).map(g=>'<div class="cat-write-group"><span style="padding-inline-start:'+Math.min(5,g.path.split('/').length-1)*10+'px">'+E(g.path)+'</span><span class="pill">'+H(g.id?'groupExisting':'groupNew',g.id?'Existing':'New')+'</span></div>').join('')+'</div></details>':'')+
     (r.parent_reviews.length?'<details open><summary>'+H('mappings','Confirm variant-to-parent mappings')+' · '+r.parent_reviews.length+'</summary><p class="cat-note">'+H('mappingHelp','The supplied parent UUID did not resolve. Each group shows the unique active product candidate for the source code. Verify both sides. No mapping is accepted until checked.')+'</p><div class="cat-write-toolbar"><button class="btn ghost" type="button" id="cat-write-map-all">'+H('mapAll','I reviewed all shown parent mappings; confirm all')+'</button><button class="btn ghost" type="button" id="cat-write-map-none">'+H('clear','Clear')+'</button></div><div class="cat-write-scroll" role="group" aria-label="'+H('mappings','Confirm variant-to-parent mappings')+'">'+r.parent_reviews.map(g=>'<label class="cat-write-row"><input type="checkbox" data-map="'+E(g.key)+'"><span class="cat-write-row-main"><strong>'+E(g.source_code)+' → '+E(g.target.code)+' · '+E(g.target.name)+'</strong><span class="cat-muted">'+H('sourceParent','Source parent UUID')+': '+E(g.source_uuid||'—')+'</span><span class="cat-muted">'+H('candidateParent','Actual candidate UUID')+': '+E(g.target.uuid)+(g.target.row?' · '+H('row','Row {row}',{row:g.target.row}):'')+'</span><span class="cat-muted">'+H('affected','Variants: {count}',{count:g.rows.length})+' · '+E(g.rows.join(', '))+'</span></span></label>').join('')+'</div></details>':'')+
     '<p class="cat-write-warning" id="cat-write-missing" role="status"></p><label class="cat-write-check"><input type="checkbox" id="cat-write-warnings"><span>'+H('ackWarnings','I reviewed the warnings. Units and reference prices use the displayed mapping; unsupported source fields are retained only for reference.')+'</span></label><label class="cat-write-check"><input type="checkbox" id="cat-write-approve"><span>'+H('confirm','Create only selected new catalog records and groups. No stock or financial documents will be created. Products without variants do not yet have a stock SKU.')+'</span></label>'
    filters=setupReviewFilters(panel,'cat-write',r.rows,{statusOf:statusClass,searchOf:x=>[x.name,x.code,x.internal_code,x.uuid,x.external,x.article,x.group_path,x.unit_source,x.source_parent_code,x.source_parent_uuid],onSelectionChange:selectionChanged})
    panel.querySelector('#cat-write-all').onclick=()=>{panel.querySelectorAll('input[data-row]:not([data-blocked])').forEach(e=>e.checked=true);selectionChanged()}
    panel.querySelector('#cat-write-none').onclick=()=>{panel.querySelectorAll('input[data-row]').forEach(e=>e.checked=false);selectionChanged()}
    panel.querySelector('#cat-write-map-all')?.addEventListener('click',()=>{panel.querySelectorAll('input[data-map]').forEach(e=>e.checked=true);mappingChanged()})
    panel.querySelector('#cat-write-map-none')?.addEventListener('click',()=>{panel.querySelectorAll('input[data-map]').forEach(e=>e.checked=false);mappingChanged()})
    panel.onchange=e=>{if(e.target.matches('input[data-row]'))selectionChanged();else if(e.target.matches('input[data-map],#cat-write-warnings'))mappingChanged();else if(e.target.id==='cat-write-approve')refresh()}
    refresh()
   }
   f.onsubmit=async e=>{
    e.preventDefault();if(busy||uncertain||!current())return
    const chosen=fileInput.files[0];clear();if(!chosen||chosen.size>8*1024*1024){showError(T('limit','Choose a supported XLSX within the limits.')+' '+xlsxReviewMessage('splitBase'));return}
    file=chosen;lock(true);out.textContent=T('loading','Checking workbook…')
    try{const fd=new FormData();fd.set('file',file);review=await api.post('/api/catalog/import-review',fd);if(f.isConnected&&current())renderReview(review)}
    catch(e){if(f.isConnected){out.replaceChildren();showError(errText(e));review=null}}
    finally{if(f.isConnected)lock(false)}
   }
   commitBtn.onclick=async()=>{
    if(!review||busy||commitBtn.disabled||!current())return
    if(!pending){
     const chosen=selected(),choice=new Set(chosen),ack=acknowledged(),parentReviews=[...new Set(review.rows.filter(r=>choice.has(r.row)).map(r=>r.parent_review).filter(k=>k&&ack.has(k)))]
     pending={file,review_hash:review.review_hash,selected:JSON.stringify(chosen),parent_reviews:JSON.stringify(parentReviews),request_id:requestId(),confirmed:'true',ack_warnings:String(panel.querySelector('#cat-write-warnings').checked)}
    }
    lock(true);showError('')
    try{
     const fd=new FormData();for(const [k,v] of Object.entries(pending))fd.set(k,v)
     const result=await api.post('/api/catalog/import',fd)
     if(f.isConnected&&current()){closeModal();toast(T('success','Created {total} records, {groups} groups; skipped {skipped} rows',result));after?.()}
    }catch(e){if(f.isConnected){
     if(!e?.status||e.status>=500){uncertain=true;showError(xlsxReviewMessage('uncertain'))}
     else {uncertain=false;pending=null;if(e?.data?.code==='catalog_write_stale'||e?.data?.code==='catalog_write_request_conflict'){review=null;filters=null;panel.replaceChildren();out.replaceChildren();commitBtn.disabled=true}else {const approve=panel.querySelector('#cat-write-approve');if(approve)approve.checked=false}showError(errText(e))}
    }}
    finally{if(f.isConnected)lock(false)}
   }
  }})
}
export function sourceDetailsMarkup(kind,id){
 return '<details class="cat-source" data-kind="'+E(kind)+'" data-id="'+E(id)+'"><summary>'+H('sourceDetails','Original imported fields')+'</summary><div class="cat-source-body"></div></details>'
}
export function wireSourceDetails(root,current){
 for(const el of root.querySelectorAll('.cat-source'))el.addEventListener('toggle',async()=>{
  if(!el.open||el.dataset.loaded==='yes'||el.dataset.pending==='yes')return
  const body=el.querySelector('.cat-source-body');el.dataset.pending='yes';body.textContent=T('loading','Loading…')
  try{const d=await api.get('/api/catalog/import-source/'+encodeURIComponent(el.dataset.kind)+'/'+encodeURIComponent(el.dataset.id))
   if(!el.isConnected||!current())return
   if(!d.source){body.textContent=T('noSource','This record was not imported from the source workbook.');el.dataset.loaded='yes';return}
   const x=d.source,fields=Object.entries(x.source_payload||{})
   body.innerHTML='<p class="cat-note">'+H('sourceNote','Original source values; not an active inventory or financial document. Image links are plain text.')+'</p>'+
    (x.resolved_parent_uuid?'<p>'+H('candidateParent','Actual candidate UUID')+': '+E(x.resolved_parent_uuid)+'</p>':'')+
    '<dl>'+fields.map(([k,v])=>'<div><dt>'+E(k)+'</dt><dd>'+E(v)+'</dd></div>').join('')+'</dl>'
   el.dataset.loaded='yes'
  }catch{if(el.isConnected)body.textContent=T('error','Could not load original source fields. Close and reopen to retry.')}
  finally{el.dataset.pending='no'}
 })
}
