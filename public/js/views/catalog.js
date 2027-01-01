import {catalogPhotoImage,catalogPhotoEditor,mountCatalogPhoto,collectCatalogPhoto} from '../shared/catalog-photo.js'
import {lockModalSave} from '../shared/modal-save-lock.js'
import {stockLookupDialog} from './storage-locations.js'
import {reviewCatalogDialog,sourceDetailsMarkup,wireSourceDetails} from './catalog-import-ui.js'
import {icon, api,$,esc,shopLocale,setPage,routeToken,routeIsCurrent,modal,closeModal,toast} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'
import {currencyDigits} from '../shared/pricing.js'
const en={"title":"Catalog","intro":"Manage products, materials, services and their variants in one place. Stock balances and movements stay in Inventory.","all":"All items","ungrouped":"Without a group","groups":"Groups","group":"Group","addGroup":"Add group","renameGroup":"Rename group","parent":"Parent group","root":"Top level","groupName":"Group name","add":"Add item","item":"Item","name":"Name","code":"Internal code","article":"Article","external":"External code","kind":"Kind","unit":"Unit","precision":"Decimal places","supply":"Supply method","status":"Status","active":"Active","archived":"Archived","allStatuses":"All statuses","activeItem":"Active","archivedItem":"Archived","sku":"Variant SKU","variants":"Variants","variant":"Variant","search":"Search by name, code, SKU or barcode","find":"Search","clear":"Clear search","count":"{count} items","page":"Page {page} of {total}","previous":"Previous","next":"Next","loading":"Loading…","empty":"No items yet","emptyHelp":"Try another group or change the search.","emptyInitial":"Create your first product, material or service.","readOnly":"Browse catalog records. Only managers can edit them.","errorLoad":"Could not load catalog.","errorAccess":"You do not have access to this record.","retry":"Retry","back":"Back to catalog","inventory":"Inventory","details":"Details","edit":"Edit","addVariant":"Add variant","editVariant":"Edit variant","stock":"Stock item","service":"Service","type":"Item type","product":"Product","raw_material":"Material","consumable":"Consumable","semi_finished":"Semi-finished product","other":"Other","description":"Description / notes","more":"Additional details","country":"Country of origin","supplier":"Supplier (reference)","vat":"VAT label (reference)","attributes":"Additional fields","parameters":"Characteristics that define the variant","key":"Field name","value":"Value","addField":"Add field","addParameter":"Add characteristic","remove":"Remove","barcodes":"Barcodes","barcode":"Barcode","barcodeType":"Barcode type","addBarcode":"Add barcode","prices":"Reference prices","currency":"Currency code","sale":"Sale price","purchase":"Purchase price","minimum":"Minimum price","priceHint":"For reference only. These amounts do not affect stock movements or current order pricing. Leave a field empty if unset.","noPrice":"Not set","noVariants":"No variants yet","noVariantsHelp":"Add a variant by SKU, even if the item does not have multiple options. Only variants can carry physical stock.","serviceHelp":"Services do not use physical stock or warehouse variants.","variantHelp":"Define a unique SKU and the characteristics of the physical variant.","immutable":"Internal code, product type, unit and precision cannot be changed after creation. They identify stock and history.","variantImmutable":"SKU and defining characteristics cannot be changed after creation; create a new variant when they change.","archiveHint":"Archiving hides the record from active operations while preserving its history.","save":"Save","cancel":"Cancel","saved":"Saved","invalid":"Check the values and required fields.","invalidFields":"Every field needs a name and a value; names must be distinct.","invalidPrice":"Enter a nonnegative amount with the permitted decimal places, or leave it empty.","invalidBarcode":"Enter a unique nonempty barcode for each row, or remove unused rows.","conflict":"This record changed or conflicts with another record. Check its code, barcode and status, then refresh.","failedSave":"Could not save. Your input is preserved; check the connection and try again.","duplicate":"This code, group, barcode or characteristic combination already exists.","refresh":"Refresh","createTitle":"New catalog item","noOptional":"No additional information entered.","xlsx":"Check XLSX export","xlsxTitle":"Check a catalog spreadsheet","xlsxHelp":"Select a MySklad XLSX export. This checks the structure and highlights issues; nothing is written to the catalog or inventory.","xlsxFile":"XLSX file","xlsxCheck":"Check file","xlsxRows":"Rows","xlsxProducts":"Products","xlsxServices":"Services","xlsxVariants":"Variants","xlsxGroups":"Groups","xlsxWarnings":"Warnings","xlsxBlockers":"Blocking issues","xlsxIssues":"Issues found","xlsxSample":"Sample records","xlsxNoIssues":"No issues found in this check.","xlsxReadOnly":"Read-only preview. Importing records is not yet available.","xlsxInvalid":"Could not check the file. Verify that it is an XLSX catalog export within the allowed size.","xlsxRow":"Row {row}","xlsxError":"Error","xlsxWarning":"Warning","xlsxUpload":"Select a workbook first.","export":"Download Excel","toggleGroup":"Expand or collapse subgroup","type_product":"Product","type_service":"Service","type_variant":"Variant","type_unknown":"Unknown type","issue_missing_uuid":"Missing UUID","issue_duplicate_uuid":"Repeated UUID","issue_unknown_type":"Unrecognized record type","issue_missing_code":"Missing code","issue_duplicate_code":"Repeated code","issue_missing_name":"Missing name","issue_missing_unit":"Missing unit","issue_unknown_unit":"Unknown unit","issue_bad_archived":"Invalid archive flag","issue_parent_uuid_code_conflict":"Parent UUID and code do not match: review linkage manually","issue_parent_unresolved":"Variant parent could not be resolved","issue_parent_code_missing":"Variant has no parent code","issue_missing_characteristics":"Variant lacks characteristics","issue_duplicate_characteristics":"Repeated variant characteristic combination","issue_duplicate_barcode":"Barcode repeats across rows","issue_bad_price":"Invalid price amount","issue_bad_currency":"Invalid currency","issue_formula_cell":"Formula found; static value is required","issue_ignored_images":"Image links are not fetched","issue_services_nonstock":"Services do not use physical stock","issue_ignored_columns":"Some columns are outside this preview","exportLimit":"The result is too large. Select a smaller group or status.","exportFailed":"Could not download Excel. Refresh the catalog and retry.","issue_invalid_uuid":"Invalid UUID","issue_bad_group_path":"Invalid group path","issue_excel_error_cell":"Excel error cell; fix the source value","issue_numeric_identifier":"Numeric code or barcode may have lost leading zeros"}
const T=(k,p)=>t('catalog.'+k,en[k]??k,p),H=(k,p)=>esc(T(k,p)),E=x=>esc(x??'')
const P='/api/catalog', C='#/catalog', arr=x=>Array.isArray(x)?x:[], n=x=>Number(x), id=x=>Number.isSafeInteger(n(x))&&n(x)>0?n(x):0
const kinds=['product','raw_material','consumable','semi_finished','other'],units=['piece','kg','g','m','cm','mm','l','ml','m2','cm2','pack','roll','set'],sources=['manufactured','purchased','mixed','unspecified'],barcodeTypes=['EAN13','EAN8','CODE128','UPC','GTIN','OTHER']
const unitLabel=x=>t('inventory.'+x,x),sourceLabel=x=>t('inventory.'+x,x),kindLabel=x=>x.product_type==='service'?T('service'):T(x.kind), itemUrl=x=>C+'/items/'+id(x)
const memberCanManage=()=>globalThis.window?.__me?.can_manage!==false
const manageable=x=>x.can_manage===true&&memberCanManage()
const groupText=g=>Array.isArray(g.path)?g.path.join(' / '):g.path||g.name
const activeLabel=x=>x.archived?'archivedItem':'activeItem'
const badge=x=>'<span class="pill '+(x.archived?'gray':'green')+'">'+H(activeLabel(x))+'</span>'
const option=(v,label,selected)=>'<option value="'+E(v)+'"'+(String(v)===String(selected)?' selected':'')+'>'+E(label)+'</option>'
const options=(xs,v,label=T)=>xs.map(x=>option(x,label(x),v)).join('')
const query=o=>new URLSearchParams(Object.entries(o).filter(([,v])=>v!==undefined&&v!==null&&v!=='')).toString()
const catalogActionIcons={add:'plus','add-group':'plus','add-variant':'plus','edit-item':'edit','edit-variant':'edit','rename-group':'edit',refresh:'refresh',retry:'refresh',export:'download',xlsx:'upload','remove-entry':'trash'}
const btn=(k,a,extra='',primary=false)=>'<button type="button" class="btn '+(primary?'':'ghost')+'" data-cat-action="'+a+'" '+extra+'>'+(catalogActionIcons[a]?icon(catalogActionIcons[a])+' ':'')+H(k)+'</button>'
const attrs=x=>Object.entries(x||{}).map(([k,v])=>'<span class="cat-tag"><b>'+E(k)+'</b>: '+E(v)+'</span>').join('')
const barcodeText=x=>arr(x).map(b=>'<span class="cat-tag cat-code">'+E(b.code)+' <small>'+E(b.type)+'</small></span>').join('')
const price=(x,k)=>{if(!x||!Number.isSafeInteger(x[k]))return T('noPrice');try{return new Intl.NumberFormat(shopLocale(),{style:'currency',currency:x.currency}).format(x[k]/10**currencyDigits(x.currency))}catch{return minorText(x[k],2)+' '+String(x.currency||'')}}
const defaultPageState=()=>({q:'',group_id:'all',status:'active',type:'all',page:1})
let pageState=defaultPageState(),seq=0,account
const collapsedGroups=new Set()
function checkAccount(){const who=globalThis.window?.__me;if(account!==who){account=who;pageState=defaultPageState();collapsedGroups.clear();detailPage=1;detailId=0}return who}
const hasFilters=()=>!!(pageState.q||pageState.group_id!=='all'||pageState.status!=='active'||pageState.type!=='all')
function listQuery(){
 const {q,group_id,status,type}=pageState
 return {q,group_id,status,...(type==='service'?{product_type:'service'}:type!=='all'?{product_type:'stock',kind:type}:{})}
}
const typeOptions=()=>[option('all',T('allTypes'),pageState.type),option('service',T('service'),pageState.type),...kinds.map(k=>option(k,T(k),pageState.type))].join('')
Object.assign(en,{addGroupHere:'Create a group',addParentHere:'Create a parent group',inlineGroupTitle:'New group',groupNameHint:'The group is saved separately and will stay in the catalog even if you cancel this item.',groupNameInvalid:'Enter a group name without a slash or backslash.',groupCreating:'Creating group…',groupCreated:'Group created and selected.',groupError:'Could not confirm group creation. Refresh the groups or retry; your input is preserved.',groupDuplicate:'A group with this name already exists here. Refresh the list and choose the existing group, or change the name.',groupRefresh:'Refresh groups',groupRefreshDone:'Group list updated. Cancel group creation to select an existing group.',groupRefreshFailed:'Could not refresh groups. Your input is preserved.',groupLimit:'The group limit or maximum nesting depth has been reached.',allTypes:'All types',resetFilters:'Reset filters',noResults:'No matching items',filterActive:'Filters applied',activeOnly:'Active items',filterSearch:'Search: {q}',filterType:'Type: {type}',filterStatus:'Status: {status}',showAllStatuses:'Show all statuses',filterExport:'Download matching Excel',notActive:'No active items',filterRange:'Showing {start}–{end} of {total}'})

function styles(){if(!$('#catalog-css')){const el=document.createElement('link');el.id='catalog-css';el.rel='stylesheet';el.href='/css/catalog.css';document.head.append(el)}}
function pager(page,pages){return '<div class="cat-pagination">'+btn('previous','page','data-page="'+(page-1)+'" '+(page<=1?'disabled':''))+'<span>'+H('page',{page,total:pages})+'</span>'+btn('next','page','data-page="'+(page+1)+'" '+(page>=pages?'disabled':''))+'</div>'}
function groupTree(groups){
 const nodes=new Map(),seen=new Set();for(const g of groups){const parent=id(g.parent_id);if(!nodes.has(parent))nodes.set(parent,[]);nodes.get(parent).push(g)}
 const render=(parent,depth)=>depth>20?'':(nodes.get(parent)||[]).map(g=>{const key=id(g.id);if(!key||seen.has(key))return '';seen.add(key);return '<li><div class="cat-group-line"><button type="button" class="cat-group" data-cat-action="group" data-group="'+key+'" aria-pressed="'+(String(pageState.group_id)===String(key))+'"><span class="cat-folder" aria-hidden="true"></span><span>'+E(g.name)+'</span></button>'+(nodes.has(key)?'<button type="button" class="cat-tree-toggle" aria-label="'+H('toggleGroup')+'" data-cat-action="toggle-group" data-group="'+key+'" aria-expanded="'+(!collapsedGroups.has(key))+'" aria-controls="cat-subgroups-'+key+'">⌄</button>':'')+'</div>'+(nodes.has(key)?'<ul id="cat-subgroups-'+key+'" '+(collapsedGroups.has(key)?'hidden':'')+'>'+render(key,depth+1)+'</ul>':'')+'</li>'}).join('')
 return '<ul class="cat-tree"><li><button class="cat-group cat-all" type="button" data-cat-action="group" data-group="all" aria-pressed="'+(pageState.group_id==='all')+'">'+H('all')+'</button></li><li><button class="cat-group" type="button" data-cat-action="group" data-group="none" aria-pressed="'+(pageState.group_id==='none')+'">'+H('ungrouped')+'</button></li>'+render(0,0)+'</ul>'
}
const groupOptions=(gs,v,allowAll=false)=> (allowAll?option('all',T('all'),v):'')+option('none',T('ungrouped'),v??'none')+arr(gs).map(g=>option(id(g.id),groupText(g),v)).join('')
function listTable(rows,manage){
 const fields=['name','code','kind','unit','variants','status']
 return '<div class="cat-table-wrap"><table class="cat-table"><thead><tr>'+fields.map(k=>'<th scope="col">'+H(k)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(x=>'<tr><td class="cat-name" data-label="'+H('name')+'"><div class="cat-photo-name">'+catalogPhotoImage('item',x,'cat-photo-thumb')+'<div><a href="'+itemUrl(x.id)+'">'+E(x.name)+'<span aria-hidden="true" class="cat-open-arrow">›</span></a>'+(x.group_path?'<small>'+E(x.group_path)+'</small>':'')+(x.catalog_article?'<small>'+H('article')+': '+E(x.catalog_article)+'</small>':'')+'</div></div></td><td class="cat-code" data-label="'+H('code')+'">'+E(x.article)+'</td><td data-label="'+H('kind')+'">'+E(kindLabel(x))+'</td><td data-label="'+H('unit')+'">'+(x.product_type==='service'?'—':E(unitLabel(x.unit)))+'</td><td data-label="'+H('variants')+'">'+(x.product_type==='service'?'—':E(x.variant_count??0))+'</td><td data-label="'+H('status')+'">'+badge(x)+'</td></tr>').join('')+'</tbody></table></div>'
}
export async function catalogView(focusSelector=''){
 styles();const who=checkAccount(),tok=routeToken(),visit=++seq,current=()=>routeIsCurrent(tok)&&visit===seq&&globalThis.window?.__me===who,root=$('#view')
 const restoreFocus=()=>{if(!focusSelector||!current())return;const active=document.activeElement;if(active===document.body||!active||root.contains(active)) (root.querySelector(focusSelector)||root.querySelector('#cat-q'))?.focus?.({preventScroll:true})}
 setPage(T('title'),'<a class="btn ghost" href="#/inventory">'+H('inventory')+'</a>')
 root.innerHTML='<section class="catalog"><p role="status">'+H('loading')+'</p></section>'
 try{
  let result=await api.get(P+'?'+query({...listQuery(),page:pageState.page,page_size:30}));if(!current())return
  // A concurrent archive or edit can remove the last page. Never claim an empty catalog in that case.
  if(result.total>0&&result.pages<pageState.page){pageState.page=result.pages;result=await api.get(P+'?'+query({...listQuery(),page:pageState.page,page_size:30}));if(!current())return}
  const rows=arr(result.rows),groups=arr(result.groups),manage=manageable(result),selected=groups.find(g=>String(g.id)===String(pageState.group_id)),filtered=hasFilters()
  const details=[pageState.q?H('filterSearch',{q:pageState.q}):'',pageState.type!=='all'?H('filterType',{type:T(pageState.type)}):'',pageState.status!=='active'?H('filterStatus',{status:T(pageState.status==='all'?'allStatuses':'archived')}):''].filter(Boolean)
  const pageNumber=result.page??pageState.page,total=result.total??rows.length
  const range=total&&rows.length?H('filterRange',{start:(pageNumber-1)*30+1,end:(pageNumber-1)*30+rows.length,total}):H('count',{count:total})
  setPage(T('title'),'<a class="btn ghost" href="#/inventory">'+H('inventory')+'</a>')
  root.innerHTML='<section class="catalog catalog-page"><div class="cat-header"><div><p class="cat-eyebrow">'+H('inventory')+' / '+H('title')+'</p><h2>'+H('title')+'</h2><p>'+H('intro')+'</p></div><div class="cat-actions">'+(manage?btn('filterExport','export')+btn('xlsx','xlsx')+btn('add','add','',true):'')+'</div></div>'+
  '<div class="cat-layout"><aside class="cat-sidebar card" aria-label="'+H('groups')+'"><div class="cat-panel-head"><h3>'+H('groups')+'</h3>'+(manage?btn('addGroup','add-group'):'')+'</div>'+groupTree(groups)+(manage&&selected?btn('renameGroup','rename-group'):'')+'</aside>'+
  '<div class="cat-main"><form id="cat-filter" class="cat-filter card"><label class="cat-search" for="cat-q"><span>'+H('search')+'</span><div><input id="cat-q" class="input" type="search" name="q" maxlength="120" value="'+E(pageState.q)+'" autocomplete="off"><button type="submit" class="btn">'+H('find')+'</button></div></label><label class="cat-mobile-groups" for="cat-group-select"><span>'+H('group')+'</span><select id="cat-group-select" class="input" name="group_id">'+groupOptions(groups,pageState.group_id,true)+'</select></label><label for="cat-type"><span>'+H('kind')+'</span><select id="cat-type" class="input" name="type">'+typeOptions()+'</select></label><label for="cat-status"><span>'+H('status')+'</span><select id="cat-status" class="input" name="status">'+option('active',T('active'),pageState.status)+option('all',T('allStatuses'),pageState.status)+option('archived',T('archived'),pageState.status)+'</select></label>'+
  btn('resetFilters','reset','id="cat-reset" '+(filtered?'':'disabled'))+'</form><section class="card cat-list"><div class="cat-panel-head"><div class="cat-list-heading"><h3>'+E(selected?groupText(selected):pageState.group_id==='none'?T('ungrouped'):T('all'))+'</h3><span class="cat-muted" role="status">'+range+'</span>'+(filtered?'<p class="cat-filter-summary"><strong>'+H('filterActive')+'</strong>'+(details.length?' · '+details.join(' · '):'')+'</p>':'')+'</div>'+btn('refresh','refresh')+'</div>'+
  (rows.length?listTable(rows,manage):'<div class="cat-empty"><h3>'+H(filtered?'noResults':'notActive')+'</h3><p>'+H(filtered?'emptyHelp':manage?'emptyInitial':'readOnly')+'</p><div class="cat-actions">'+(filtered?btn('resetFilters','reset'):((manage?btn('add','add','',true):'')+btn('showAllStatuses','all-statuses')))+'</div></div>')+(rows.length&&result.pages>1?pager(pageNumber,result.pages):'')+'</section>'+(!manage?'<p class="cat-muted">'+H('readOnly')+'</p>':'')+'</div></div></section>'
  const page=root.querySelector('.catalog-page'), form=page.querySelector('#cat-filter')
  const refresh=(selector='')=>catalogView(typeof selector==='string'?selector:''), doFilter=(selector)=>{pageState.q=form.q.value.trim();pageState.status=form.status.value;pageState.type=form.type.value;pageState.group_id=form.group_id.value;pageState.page=1;refresh(selector)}
  const syncGroups=()=>{
   if(!current())return
   // Keep the route and draft; refresh only the reference widgets.
   const tree=page.querySelector('.cat-tree')
   if(tree)tree.outerHTML=groupTree(groups)
   const selectedValue=form.group_id.value
   form.group_id.innerHTML=groupOptions(groups,selectedValue,true)
  }
  form.onsubmit=e=>{e.preventDefault();doFilter('#cat-q')};form.status.onchange=()=>doFilter('#cat-status');form.type.onchange=()=>doFilter('#cat-type');form.group_id.onchange=()=>doFilter('#cat-group-select')
  form.q.addEventListener('input',()=>{form.querySelector('#cat-reset').disabled=!hasFilters()&&!form.q.value})
  page.addEventListener('click',e=>{const b=e.target.closest('[data-cat-action]');if(!b||!current())return;const a=b.dataset.catAction
   if(a==='toggle-group'){const key=id(b.dataset.group);const ul=page.querySelector('#cat-subgroups-'+key);if(!ul)return;const open=ul.hidden;ul.hidden=!open;b.setAttribute('aria-expanded',String(open));if(open)collapsedGroups.delete(key);else collapsedGroups.add(key)}
   else if(a==='group'){pageState.group_id=b.dataset.group;pageState.q=form.q.value.trim();pageState.page=1;refresh('[data-cat-action="group"][data-group="'+b.dataset.group+'"]')}
   else if(a==='page'){pageState.page=n(b.dataset.page);refresh('[data-cat-action="page"]:not([disabled])')}
   else if(a==='reset'){pageState=defaultPageState();refresh('#cat-q')}
   else if(a==='all-statuses'){pageState.status='all';pageState.page=1;refresh('#cat-status')}
   else if(a==='refresh')refresh('[data-cat-action="refresh"]')
   else if(manage&&a==='add')itemDialog(null,groups,current,x=>{location.hash=itemUrl(x.id)},selected?.id??null,syncGroups)
   else if(manage&&a==='add-group')groupDialog(null,groups,current,refresh,selected?.id??null,syncGroups)
   else if(manage&&a==='rename-group'&&selected)groupDialog(selected,groups,current,refresh)
   else if(manage&&a==='xlsx')reviewCatalogDialog(current,refresh)
   else if(manage&&a==='export')downloadCatalog(b,current)
  })
  const newItem=new URLSearchParams(location.hash.split('?')[1]||'').get('new')==='1'
  if(newItem&&current()){
   history.replaceState(null,'','#/catalog')
   if(manage)itemDialog(null,groups,current,x=>{location.hash=itemUrl(x.id)},selected?.id??null,syncGroups)
  }
  restoreFocus()
 }catch(e){if(current()){root.innerHTML='<section class="catalog"><div class="card cat-empty" role="alert">'+H(e.status===403?'errorAccess':'errorLoad')+btn('retry','retry')+btn('resetFilters','reset')+'</div></section>';root.querySelector('[data-cat-action=retry]').onclick=()=>catalogView();root.querySelector('[data-cat-action=reset]').onclick=()=>{pageState=defaultPageState();catalogView('#cat-q')}}}
}
let detailPage=1,detailId=0
const pair=(k,v)=>v===undefined||v===null||v===''?'':'<div><dt>'+H(k)+'</dt><dd>'+E(v)+'</dd></div>'
function metadataRead(x,manage,withAttrs=false){
 const details=pair('article',x.catalog_article)+pair('external',x.external_code)+pair('description',x.description)+(withAttrs?pair('country',x.country)+(manage?pair('supplier',x.supplier)+pair('vat',x.vat):''):'')
 return '<div class="cat-details-grid"><dl>'+details+'</dl><div>'+(arr(x.barcodes).length?'<h4>'+H('barcodes')+'</h4><div class="cat-tags">'+barcodeText(x.barcodes)+'</div>':'')+(withAttrs&&Object.keys(x.attributes||{}).length?'<h4>'+H('attributes')+'</h4><div class="cat-tags">'+attrs(x.attributes)+'</div>':'')+'</div>'+(manage?'<div class="cat-price"><h4>'+H('prices')+'</h4><dl>'+pair('sale',price(x.prices,'sale_minor'))+pair('purchase',price(x.prices,'purchase_minor'))+pair('minimum',price(x.prices,'minimum_minor'))+'</dl><small>'+H('priceHint')+'</small></div>':'')+'</div>'+(!details&&!arr(x.barcodes).length&&!Object.keys(x.attributes||{}).length&&!manage?'<p class="cat-muted">'+H('noOptional')+'</p>':'')
}
function variantRow(v,manage,archived,parent){
 return '<article class="cat-variant"><div class="cat-variant-head"><div class="cat-photo-name">'+(v.photo?catalogPhotoImage('variant',v,'cat-photo-thumb'):catalogPhotoImage('item',parent,'cat-photo-thumb'))+'<div><h4 class="cat-code">'+E(v.sku)+'</h4><div class="cat-tags">'+attrs(v.parameters)+'</div>'+(!v.photo&&parent?.photo?'<small class="cat-muted">'+E(t('catalog.photo_inherited','Using the item photo'))+'</small>':'')+'</div></div><div class="cat-actions">'+badge(v)+(!v.archived&&!archived?'<button type="button" class="btn ghost" data-cat-action="stock-lookup" data-id="'+id(v.id)+'">'+esc(t('storage.lookupChoose','Show locations'))+'</button>':'')+(manage?btn('edit','edit-variant','data-id="'+id(v.id)+'"'):'')+'</div></div><details><summary>'+H('more')+'</summary>'+metadataRead(v,manage)+'</details>'+(manage&&v.has_import_source?sourceDetailsMarkup('variant',v.id):'')+'</article>'
}
export async function catalogItemView(raw){
 styles();const who=checkAccount(),tok=routeToken(),visit=++seq,current=()=>routeIsCurrent(tok)&&visit===seq&&globalThis.window?.__me===who,root=$('#view'),key=id(raw)
 if(detailId!==key){detailPage=1;detailId=key}
 setPage(T('item'),'<a class="btn ghost" href="'+C+'">'+H('back')+'</a>')
 root.innerHTML='<section class="catalog"><p role="status">'+H('loading')+'</p></section>'
 try{
  const d=await api.get(P+'/items/'+key+'?'+query({variant_page:detailPage,variant_page_size:25}));if(!current())return
  const x=d.item,variants=arr(d.variants),manage=manageable(d)
  if(!x)throw Error('Missing item')
  setPage(x.name,'<a class="btn ghost" href="'+C+'">'+H('back')+'</a>')
  root.innerHTML='<section class="catalog catalog-card"><div class="cat-header"><div><p class="cat-eyebrow"><a href="'+C+'">'+H('title')+'</a>'+(x.group_path?' / '+E(x.group_path):'')+'</p><h2>'+E(x.name)+'</h2><div class="cat-actions"><span class="cat-code">'+E(x.article)+'</span>'+badge(x)+'</div></div><div class="cat-actions">'+(manage?btn('edit','edit-item','',true):'')+'</div></div>'+
  '<section class="card cat-list"><div class="cat-panel-head"><h3>'+H('details')+'</h3></div><div class="cat-item-overview"><div class="cat-item-photo">'+(catalogPhotoImage('item',x,'cat-photo-detail')||'<span class="cat-photo-empty">'+E(t('catalog.photo_empty','No photo'))+'</span>')+(manage?'<button type="button" class="btn ghost" data-cat-action="edit-item-photo">'+E(t(x.photo?'catalog.photo_replace':'catalog.photo_choose',x.photo?'Replace photo':'Choose photo'))+'</button>':'')+'</div><dl class="cat-info">'+pair('kind',kindLabel(x))+pair('group',x.group_path||T('ungrouped'))+(x.product_type==='service'?'':pair('unit',unitLabel(x.unit))+pair('supply',sourceLabel(x.supply_mode))+pair('precision',x.precision))+pair('article',x.catalog_article)+'</dl></div><details class="cat-card-details"><summary>'+H('more')+'</summary>'+metadataRead(x,manage,true)+'</details>'+(manage&&x.has_import_source?sourceDetailsMarkup('item',x.id):'')+'</section>'+
  (x.product_type==='service'?'<div class="cat-note">'+H('serviceHelp')+'</div>':'<section class="card cat-list"><div class="cat-panel-head"><div><h3>'+H('variants')+'</h3><span class="cat-muted">'+H('variantHelp')+'</span></div>'+(manage&&!x.archived?btn('addVariant','add-variant','',true):'')+'</div><div class="cat-variants">'+(variants.length?variants.map(v=>variantRow(v,manage,x.archived,x)).join(''):'<div class="cat-empty"><h3>'+H('noVariants')+'</h3><p>'+H('noVariantsHelp')+'</p>'+(manage&&!x.archived?btn('addVariant','add-variant','',true):'')+'</div>')+'</div>'+(d.variant_pages?pager(d.variant_page??detailPage,d.variant_pages):'')+'</section>')+'</section>'
  const page=root.querySelector('.catalog-card'),refresh=()=>catalogItemView(key)
  if(manage)wireSourceDetails(page,current)
  page.addEventListener('click',async e=>{const b=e.target.closest('[data-cat-action]');if(!b||!current())return;const a=b.dataset.catAction
   if(a==='page'){detailPage=n(b.dataset.page);refresh();return}if(a==='stock-lookup'){stockLookupDialog(current,id(b.dataset.id));return}if(!manage)return
   if(a==='add-variant')variantDialog(null,x,current,refresh)
   if(a==='edit-variant')variantDialog(variants.find(v=>v.id===id(b.dataset.id)),x,current,refresh)
   if(a==='edit-item'||a==='edit-item-photo'){b.disabled=true;try{const g=await api.get(P+'/groups');if(current())itemDialog(x,arr(g.groups),current,refresh,null,undefined,a==='edit-item-photo')}catch{if(current())toast(T('errorLoad'))}finally{b.disabled=false}}
  })
 }catch(e){if(current()){root.innerHTML='<section class="catalog"><div class="card cat-empty" role="alert">'+H(e.status===403||e.status===404?'errorAccess':'errorLoad')+'</div></section>'}}
}
let fieldSeq=0
function field(k,control,help='',cls=''){
 const ident='cat-field-'+(++fieldSeq),required=/\brequired\b/.test(control.split('>')[0].replace(/"[^"]*"/g,''))
 const attrs=' id="'+ident+'"'+(help?' aria-describedby="'+ident+'-hint"':'')
 return '<div class="cat-field '+cls+'"><label for="'+ident+'">'+H(k)+(required?' <span aria-hidden="true">*</span>':'')+'</label>'+control.replace(/<(input|select|textarea)\b/, '$&'+attrs)+(help?'<small id="'+ident+'-hint">'+H(help)+'</small>':'')+'</div>'
}
const formGroup=(key,body,cls='',hidden=false)=>'<section class="cat-editor-group '+cls+'" aria-label="'+H(key)+'" '+(hidden?'hidden':'')+'><h4>'+H(key)+'</h4>'+body+'</section>'
const fieldError=(message,input)=>Object.assign(Error(message),{input})
const input=(name,value='',attr='')=>'<input class="input" name="'+name+'" value="'+E(value)+'" '+attr+'>'
const select=(name,opts,attr='')=>'<select class="input" name="'+name+'" '+attr+'>'+opts+'</select>'
const textarea=(name,value='',attr='')=>'<textarea class="input" name="'+name+'" '+attr+'>'+E(value)+'</textarea>'
const stateSelect=x=>field('status',select('archived',option('false',T('activeItem'),String(!!x.archived))+option('true',T('archivedItem'),String(!!x.archived))),'archiveHint')
function entryRow(type,k='',v='',removable=true){
 const prefix=type==='barcode'?'barcode':type==='parameter'?'parameter':'attribute'
 const typeControl=type==='barcode'?select(prefix+'-key',options(barcodeTypes,k||'EAN13',x=>x)):input(prefix+'-key',k,'required maxlength="80"')
 return '<div class="cat-entry-row" data-entry><div>'+field(type==='barcode'?'barcodeType':'key',typeControl)+'</div><div>'+field(type==='barcode'?'barcode':'value',input(prefix+'-value',v,'required maxlength="'+(type==='barcode'?120:type==='parameter'?120:500)+'"'))+'</div>'+(removable?btn('remove','remove-entry'):'')+'</div>'
}
function entries(type,values,addLabel){
 return '<div class="cat-entries" data-entry-type="'+type+'"><div class="cat-entry-list">'+(type==='barcode'?arr(values).map(v=>entryRow(type,v.type,v.code)).join(''):Object.entries(values||{}).map(([k,v])=>entryRow(type,k,v)).join(''))+'</div>'+btn(addLabel,'add-entry')+'</div>'
}
function readEntries(f,type){
 const root=f.querySelector('[data-entry-type="'+type+'"]');if(!root)return type==='barcode'?[]:{}
 if(type==='barcode'){
  const out=[],seen=new Set();for(const row of root.querySelectorAll('[data-entry]')){const key=row.querySelector('[name="barcode-key"]').value,code=row.querySelector('[name="barcode-value"]').value.trim();const norm=code.normalize('NFKC').toLowerCase();if(!code||seen.has(norm))throw fieldError(T('invalidBarcode'),row.querySelector('[name="barcode-value"]'));seen.add(norm);out.push({type:key,code})}return out
 }
 const list=[],seen=new Set();for(const row of root.querySelectorAll('[data-entry]')){const k=row.querySelector('[name="'+type+'-key"]').value.trim(),v=row.querySelector('[name="'+type+'-value"]').value.trim(),norm=k.normalize('NFKC').toLowerCase();if(!k||!v||seen.has(norm)||['__proto__','constructor','prototype'].includes(norm))throw fieldError(T('invalidFields'),row.querySelector('[name="'+type+((!k||seen.has(norm)||['__proto__','constructor','prototype'].includes(norm))?'-key':'-value')+'"]'));seen.add(norm);list.push([k,v])}return Object.fromEntries(list)
}
function pricesFields(x){
 const prices=x?.prices||{currency:'RUB'},digits=currencyDigits(prices.currency)
 return formGroup('prices','<p class="cat-muted">'+H('priceHint')+'</p>'+
 '<div class="cat-currency-row">'+field('currency',input('currency',prices.currency||'RUB','required pattern="[A-Za-z]{3}" maxlength="3" autocomplete="off" list="cat-currency-choices"'),'currencyHelp')+'<datalist id="cat-currency-choices">'+['RUB','USD','EUR','KZT','BYN','CHF','GBP','CNY','AMD','TRY','JPY'].map(x=>'<option value="'+x+'"></option>').join('')+'</datalist></div>'+
 '<div class="cat-price-grid">'+['sale','purchase','minimum'].map(k=>field(k,input(k+'_minor',minorText(prices[k+'_minor'],digits,shopLocale().startsWith('ru')?',':'.')??'','inputmode="decimal" maxlength="24" autocomplete="off" placeholder="—"'))).join('')+'</div>','cat-price-fields')
}
function getPrices(f){
 const currency=f.elements.currency.value.trim().toUpperCase();if(!/^[A-Z]{3}$/.test(currency))throw fieldError(T('invalidPrice'),f.elements.currency);const digits=currencyDigits(currency)
 const p={currency}
 for(const k of ['sale_minor','purchase_minor','minimum_minor']){const raw=f.elements[k].value.trim(),v=raw?parseMinor(raw,digits):null;if(raw&&v===null)throw fieldError(T('invalidPrice'),f.elements[k]);p[k]=v}return p
}
const val=(f,k)=>f.elements[k]?.value.trim()||''
function optionalFields(x,withAttrs){
 return pricesFields(x)+'<details class="cat-form-more"><summary>'+H('moreSections')+'</summary>'+
 formGroup('referenceData','<div class="cat-form-grid">'+field('external',input('external_code',x?.external_code??'','maxlength="160"'))+
 (withAttrs?field('country',input('country',x?.country??'','maxlength="100"'))+field('supplier',input('supplier',x?.supplier??'','maxlength="160"'))+field('vat',input('vat',x?.vat??'','maxlength="80"')):'')+field('description',textarea('description',x?.description??'','maxlength="10000" rows="3"'),'','cat-span')+'</div>')+
 formGroup('barcodes',entries('barcode',x?.barcodes,'addBarcode'))+
 (withAttrs?formGroup('attributes',entries('attribute',x?.attributes,'addField')):'')+'</details>'
}
function readMetadata(f,withAttrs){
 const meta={catalog_article:val(f,'catalog_article'),external_code:val(f,'external_code'),description:val(f,'description'),barcodes:readEntries(f,'barcode'),prices:getPrices(f)}
 if(withAttrs)Object.assign(meta,{country:val(f,'country'),supplier:val(f,'supplier'),vat:val(f,'vat'),attributes:readEntries(f,'attribute')})
 return meta
}
function errorText(e){const code=e?.data?.code||''
 if(code==='catalog_photo_invalid')return t('catalog.photo_bad_format','Choose a valid still PNG, JPEG or WebP.')
 if(code==='catalog_photo_quota')return t('catalog.photo_quota','The catalog photo storage limit has been reached.')
 if(code.includes('duplicate')||code.includes('barcode')&&e.status===409)return T('duplicate')
 if(code==='catalog_barcode')return T('invalidBarcode')
 if(code==='catalog_price')return T('invalidPrice')
 if(e.status===409)return T('conflict')
 if(e.status===403)return T('errorAccess')
 if(e.status>=400&&e.status<500)return T('invalid')
 return e.status||!e.message?T('failedSave'):e.message
}
function formDialog(title,body,current,action,done,mount,saveKey='save'){
 const formId='cat-dialog-form';modal({title:T(title),wide:true,body:'<form class="cat-form" id="'+formId+'"><p class="cat-error" role="alert" hidden></p>'+body+'</form>',footer:'<button type="button" class="btn ghost" data-close>'+H('cancel')+'</button><button type="submit" class="btn" form="'+formId+'">'+H(saveKey)+'</button>',onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('[type=submit]'),err=f.querySelector('.cat-error')
  bg.classList.add('cat-editor-modal')
  f.addEventListener('input',e=>{const el=e.target;el.removeAttribute('aria-invalid');if(el.dataset.catErrorId){const references=(el.getAttribute('aria-describedby')||'').split(' ').filter(x=>x&&x!==el.dataset.catErrorId);document.getElementById(el.dataset.catErrorId)?.remove();delete el.dataset.catErrorId;if(references.length)el.setAttribute('aria-describedby',references.join(' '));else el.removeAttribute('aria-describedby')}err.hidden=true})
  f.addEventListener('click',e=>{const b=e.target.closest('[data-cat-action]');if(!b)return;const root=b.closest('[data-entry-type]');if(!root)return
   if(b.dataset.catAction==='remove-entry')b.closest('[data-entry]')?.remove()
   else if(b.dataset.catAction==='add-entry'){
    const type=root.dataset.entryType,list=root.querySelector('.cat-entry-list'),max=type==='barcode'?20:type==='parameter'?12:50
    if(list.children.length>=max){err.hidden=false;err.textContent=T('invalid');return}
    list.insertAdjacentHTML('beforeend',entryRow(type));list.lastElementChild.querySelector('input,select')?.focus()
   }
  })
  // Enter in an optional field keeps native form semantics. A hidden invalid input is
  // expanded immediately so users can fix it instead of getting an unfocusable control.
  f.addEventListener('invalid',e=>{const parent=e.target.closest('details');if(parent)parent.open=true},true)
  f.onsubmit=async e=>{e.preventDefault();if(!current()||save.disabled)return;err.hidden=true;const unlock=lockModalSave(bg,f,save,t('catalog.saving','Saving…'))
   try{const r=await action(f);if(f.isConnected&&current()){closeModal();toast(T('saved'));done(r)}}
   catch(e){unlock();if(f.isConnected){err.textContent=errorText(e);err.hidden=false;if(e.input){e.input.closest('details')?.setAttribute('open','');e.input.setAttribute('aria-invalid','true');const inline=document.createElement('span');inline.className='cat-inline-error';inline.id=e.input.id+'-error';const old=document.getElementById(inline.id);old?.remove();inline.textContent=errorText(e);e.input.after(inline);e.input.dataset.catErrorId=inline.id;e.input.setAttribute('aria-describedby',[...new Set((e.input.getAttribute('aria-describedby')||'').split(' ').filter(Boolean).concat(inline.id))].join(' '));e.input.focus()}else err.scrollIntoView({block:'nearest'})}}
   finally{unlock()}
  }
  mount?.(f,bg)
 }})
}
// A saved reference is a separate record, not free text. Keep the enclosing
// form and its nodes intact; never navigate or auto-submit the item.
const parentOptions=(gs,v)=>option(0,T('root'),v||0)+arr(gs).map(g=>option(id(g.id),groupText(g),v)).join('')
function groupPickerField(label,name,groups,value){
 const isParent=name==='parent_id',options=isParent?parentOptions(groups,value):groupOptions(groups,value)
 const panelId='cat-inline-group-'+(++fieldSeq),nameId=panelId+'-name',parentId=panelId+'-parent',statusId=panelId+'-status'
 return field(label,'<div class="cat-group-picker"><div class="cat-group-picker-line">'+select(name,options)+
 '<button type="button" class="btn ghost cat-group-create" data-inline-group-open aria-controls="'+panelId+'" aria-expanded="false">'+icon('plus')+' '+H(isParent?'addParentHere':'addGroupHere')+'</button></div>'+
 '<div class="cat-inline-group" id="'+panelId+'" data-inline-group-panel hidden role="group" aria-label="'+H('inlineGroupTitle')+'">'+
 '<h4>'+H('inlineGroupTitle')+'</h4><p class="cat-muted">'+H('groupNameHint')+'</p>'+
 '<div class="cat-field"><label for="'+nameId+'">'+H('groupName')+' <span aria-hidden="true">*</span></label><input id="'+nameId+'" class="input" type="text" maxlength="120" autocomplete="off" data-inline-group-name aria-required="true" aria-describedby="'+statusId+'"></div>'+
 '<div class="cat-field"><label for="'+parentId+'">'+H('parent')+'</label><select class="input" id="'+parentId+'" data-inline-group-parent>'+parentOptions(groups,id(value))+'</select></div>'+
 '<div class="cat-actions"><button type="button" class="btn" data-inline-group-save>'+H('addGroupHere')+'</button><button type="button" class="btn ghost" data-inline-group-cancel>'+H('cancel')+'</button><button type="button" class="btn ghost" data-inline-group-refresh hidden>'+H('groupRefresh')+'</button></div>'+
 '<p class="cat-inline-group-status" id="'+statusId+'" role="status" aria-live="polite"></p></div><p class="cat-inline-group-result cat-muted" role="status" aria-live="polite" hidden></p></div>')
}
function mountGroupPicker(f,bg,name,groups,current,onGroupsUpdated){
 const chooser=f.elements[name],picker=chooser.closest('.cat-group-picker'),opener=picker.querySelector('[data-inline-group-open]'),panel=picker.querySelector('[data-inline-group-panel]'),nameInput=panel.querySelector('[data-inline-group-name]'),parent=panel.querySelector('[data-inline-group-parent]'),create=panel.querySelector('[data-inline-group-save]'),cancel=panel.querySelector('[data-inline-group-cancel]'),refresh=panel.querySelector('[data-inline-group-refresh]'),status=panel.querySelector('.cat-inline-group-status'),result=picker.querySelector('.cat-inline-group-result'),outerSave=bg.querySelector('button[form="cat-dialog-form"]')
 const live=()=>f.isConnected&&current()
 let pending=false
 const showSelectedPath=()=>{chooser.title=chooser.selectedOptions[0]?.textContent||''}
 chooser.addEventListener('change',showSelectedPath);showSelectedPath()
 const message=(k,error=false)=>{status.textContent=T(k);status.classList.toggle('cat-error',error)}
 const resetOptions=(choose,parentChoice=parent.value)=>{
  chooser.innerHTML=name==='parent_id'?parentOptions(groups,choose):groupOptions(groups,choose)
  parent.innerHTML=parentOptions(groups,parentChoice)
  showSelectedPath();onGroupsUpdated?.()
 }
 const finish=(focus=true)=>{
  panel.hidden=true;opener.setAttribute('aria-expanded','false');opener.disabled=false;chooser.disabled=false;outerSave.disabled=false
  nameInput.value='';nameInput.removeAttribute('aria-invalid');refresh.hidden=true;status.textContent=''
  if(focus)opener.focus()
 }
 opener.onclick=()=>{
  if(pending||!live())return
  panel.hidden=false;opener.setAttribute('aria-expanded','true');chooser.disabled=true;opener.disabled=true;outerSave.disabled=true
  result.hidden=true;parent.innerHTML=parentOptions(groups,id(chooser.value))
  nameInput.focus()
 }
 cancel.onclick=()=>{if(!pending)finish()}
 bg.addEventListener('keydown',e=>{
  if(panel.hidden||pending)return
  if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();finish()}
  else if(e.key==='Enter'&&(e.target===nameInput)){e.preventDefault();e.stopImmediatePropagation();create.click()}
 },true)
 nameInput.addEventListener('input',()=>{nameInput.removeAttribute('aria-invalid');status.textContent=''})
 create.onclick=async()=>{
  if(pending||panel.hidden||!live())return
  const groupName=nameInput.value.trim(),parentId=id(parent.value)||null
  if(!groupName||groupName.length>120||/[\/]/.test(groupName)||groupName==='.'||groupName==='..'){
   nameInput.setAttribute('aria-invalid','true');message('groupNameInvalid',true);nameInput.focus();return
  }
  pending=true;message('groupCreating');const unlock=lockModalSave(bg,f,outerSave,T('groupCreating'));let created=null
  try{
   const r=await api.post(P+'/groups',{name:groupName,parent_id:parentId}),g=r?.group
   // Only the confirmed API identity and hierarchy may become selectable.
   if(!id(g?.id)||typeof g.name!=='string'||typeof g.path!=='string'||(g.parent_id??null)!==parentId)throw Error('Unconfirmed group response')
   if(!live())return
   const existing=groups.findIndex(x=>id(x.id)===id(g.id));if(existing===-1)groups.push(g);else groups[existing]=g
   resetOptions(id(g.id),parentId);created=g
  }catch(e){
   if(!live())return
   const code=e?.data?.code
   message(code==='catalog_group_duplicate'?'groupDuplicate':code==='catalog_groups_limit'?'groupLimit':e.status===403?'errorAccess':e.status===400?'groupNameInvalid':'groupError',true)
   refresh.hidden=false
  }finally{
   unlock();pending=false
   if(live()){
    if(created){finish(false);result.textContent=T('groupCreated');result.hidden=false;chooser.focus()}
    else nameInput.focus({preventScroll:true})
   }
  }
 }
 refresh.onclick=async()=>{
  if(pending||panel.hidden||!live())return
  pending=true;const old=chooser.value,parentId=parent.value,unlock=lockModalSave(bg,f,outerSave,T('loading'))
  try{
   const r=await api.get(P+'/groups')
   if(!Array.isArray(r?.groups)||r.can_manage!==true)throw Error('Unconfirmed group list')
   if(!live())return
   groups.splice(0,groups.length,...r.groups);resetOptions(old,parentId);message('groupRefreshDone')
  }catch{if(live())message('groupRefreshFailed',true)}
  finally{unlock();pending=false;if(live())nameInput.focus({preventScroll:true})}
 }
}

function itemDialog(x,groups,current,done,defaultGroup=null,onGroupsUpdated,focusPhoto=false){
 const editing=!!x,service=x?.product_type==='service',group=x?.group_id??defaultGroup??'none'
 const precisionLabel=v=>v===0?T('precisionWhole'):T('precisionExample',{sample:(1/10**v).toLocaleString(shopLocale(),{maximumFractionDigits:3})})
 let body=formGroup('identityGroup','<div class="cat-form-grid">'+
 field('name',input('name',x?.name,'required maxlength="160"'),'','cat-span')+
 field('type',select('product_type',options(['stock','service'],x?.product_type??'stock'),editing?'disabled':''),'typeHelp')+
 groupPickerField('group','group_id',groups,group)+
 field('code',input('article',x?.article,'required maxlength="100" '+(editing?'readonly':'')),'codeHelp')+
 field('article',input('catalog_article',x?.catalog_article??'','maxlength="100"'),'articleHelp')+'</div>')
 body+=formGroup('photo_title',catalogPhotoEditor('item',x))
 body+=formGroup('stockGroup','<div class="cat-form-grid">'+field('kind',select('kind',options(kinds,x?.kind??'product')))+field('supply',select('supply_mode',options(sources,x?.supply_mode??'unspecified',sourceLabel)))+
 field('unit',select('unit',options(units,x?.unit??'piece',unitLabel),editing?'disabled':''),'unitHelp')+field('precisionStep',select('precision',options([0,1,2,3],x?.precision??0,precisionLabel),editing?'disabled':''),'precisionHelp')+'</div>'+(editing?'<p class="cat-muted">'+H('immutable')+'</p>':''),'cat-stock-fields',service)+
 '<p class="cat-service-hint cat-note" '+(service?'':'hidden')+'>'+H('serviceHelp')+'</p>'+
 optionalFields(x,true)+(editing?formGroup('recordState',stateSelect(x)):'')
 formDialog(editing?'edit':'createTitle',body,current,async f=>{
  const product_type=editing?x.product_type:f.elements.product_type.value,isService=product_type==='service',meta=readMetadata(f,true)
  const data={name:val(f,'name'),group_id:f.elements.group_id.value==='none'?null:id(f.elements.group_id.value),...meta,...await collectCatalogPhoto(f)}
  if(!isService)Object.assign(data,{kind:f.elements.kind.value,supply_mode:f.elements.supply_mode.value})
  if(editing){Object.assign(data,{revision:x.revision,metadata_revision:x.metadata_revision,archived:f.elements.archived.value==='true'});return (await api.put(P+'/items/'+id(x.id),data)).item}
  Object.assign(data,{product_type,article:val(f,'article')});if(!isService)Object.assign(data,{unit:f.elements.unit.value,precision:n(f.elements.precision.value)})
  return (await api.post(P+'/items',data)).item
 },done,(f,bg)=>{
  mountGroupPicker(f,bg,'group_id',groups,current,onGroupsUpdated)
  const type=f.elements.product_type,stock=f.querySelector('.cat-stock-fields'),hint=f.querySelector('.cat-service-hint'),unit=f.elements.unit,precision=f.elements.precision
  const update=()=>{const isService=type.value==='service';stock.hidden=isService;hint.hidden=!isService;for(const e of stock.querySelectorAll('input,select'))e.disabled=isService||editing&&['unit','precision'].includes(e.name)
   if(!editing&&!isService){const fixed=['piece','pack','set'].includes(unit.value);if(fixed)precision.value='0';precision.disabled=fixed}
  };type.onchange=update;unit.onchange=update;update();mountCatalogPhoto(f,{focus:focusPhoto})
 })
}
function variantDialog(v,x,current,done){
 const editing=!!v
 const body=formGroup('variantIdentity',field('sku',input('sku',v?.sku,'required maxlength="100" '+(editing?'readonly':'')),'skuHelp')+
 field('article',input('catalog_article',v?.catalog_article??'','maxlength="100"'),'articleHelp')+
 '<p class="cat-muted">'+H(editing?'variantImmutable':'variantHelp')+'</p>')+
 formGroup('photo_title',catalogPhotoEditor('variant',v,x))+
 formGroup('parameters',editing?'<div class="cat-tags">'+(attrs(v.parameters)||H('noOptional'))+'</div>':entries('parameter',{},'addParameter'))+
 optionalFields(v,false)+(editing?formGroup('recordState',stateSelect(v)):'')
 formDialog(editing?'editVariant':'addVariant',body,current,async f=>{
  const meta={...readMetadata(f,false),...await collectCatalogPhoto(f)}
  if(editing)return api.put(P+'/variants/'+id(v.id),{revision:v.revision,metadata_revision:v.metadata_revision,archived:f.elements.archived.value==='true',...meta})
  return api.post(P+'/items/'+id(x.id)+'/variants',{sku:val(f,'sku'),parameters:readEntries(f,'parameter'),...meta})
 },done,f=>mountCatalogPhoto(f))
}
function groupDialog(g,groups,current,done,parent=null,onGroupsUpdated){
 const editing=!!g,body=field('groupName',input('name',g?.name,'required maxlength="120"'))+(editing?'':groupPickerField('parent','parent_id',groups,parent||0))
 formDialog(editing?'renameGroup':'addGroup',body,current,async f=>editing?api.put(P+'/groups/'+id(g.id),{name:val(f,'name'),revision:g.revision}):api.post(P+'/groups',{name:val(f,'name'),parent_id:id(f.elements.parent_id.value)||null}),done,editing?undefined:(f,bg)=>mountGroupPicker(f,bg,'parent_id',groups,current,onGroupsUpdated))
}

async function downloadCatalog(button,current){
 button.disabled=true
 try{
  const filters=listQuery(),r=await fetch(P+'/export.xlsx?'+query(filters))
  if(!r.ok){const e=await r.json().catch(()=>({}));if(e.code==='catalog_export_limit')throw Error(T('exportLimit'));throw Error(T('exportFailed'))}
  // A sign-in HTML response must not be offered as a fabricated workbook.
  if(!(r.headers.get('content-type')||'').includes('spreadsheetml'))throw Error(T('exportFailed'))
  const blob=await r.blob();if(!current())return
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='eskiz-catalog.xlsx';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)
 }catch(e){if(current())toast(e.message||T('exportFailed'))}finally{button.disabled=false}
}
