import {stockLookupDialog} from './storage-locations.js'
import {api,$,esc,shopLocale,setPage,routeToken,routeIsCurrent,modal,closeModal,toast} from '../core.js'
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
const btn=(k,a,extra='',primary=false)=>'<button type="button" class="btn '+(primary?'':'ghost')+'" data-cat-action="'+a+'" '+extra+'>'+H(k)+'</button>'
const attrs=x=>Object.entries(x||{}).map(([k,v])=>'<span class="cat-tag"><b>'+E(k)+'</b>: '+E(v)+'</span>').join('')
const barcodeText=x=>arr(x).map(b=>'<span class="cat-tag cat-code">'+E(b.code)+' <small>'+E(b.type)+'</small></span>').join('')
const price=(x,k)=>{if(!x||!Number.isSafeInteger(x[k]))return T('noPrice');try{return new Intl.NumberFormat(shopLocale(),{style:'currency',currency:x.currency}).format(x[k]/10**currencyDigits(x.currency))}catch{return minorText(x[k],2)+' '+String(x.currency||'')}}
const pageState={q:'',group_id:'all',status:'active',page:1};let seq=0
const collapsedGroups=new Set()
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
 return '<div class="cat-table-wrap"><table class="cat-table"><thead><tr>'+fields.map(k=>'<th scope="col">'+H(k)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(x=>'<tr><td class="cat-name" data-label="'+H('name')+'"><a href="'+itemUrl(x.id)+'">'+E(x.name)+'<span aria-hidden="true" class="cat-open-arrow">›</span></a>'+(x.group_path?'<small>'+E(x.group_path)+'</small>':'')+(x.catalog_article?'<small>'+H('article')+': '+E(x.catalog_article)+'</small>':'')+'</td><td class="cat-code" data-label="'+H('code')+'">'+E(x.article)+'</td><td data-label="'+H('kind')+'">'+E(kindLabel(x))+'</td><td data-label="'+H('unit')+'">'+(x.product_type==='service'?'—':E(unitLabel(x.unit)))+'</td><td data-label="'+H('variants')+'">'+(x.product_type==='service'?'—':E(x.variant_count??0))+'</td><td data-label="'+H('status')+'">'+badge(x)+'</td></tr>').join('')+'</tbody></table></div>'
}
export async function catalogView(){
 styles();const tok=routeToken(),visit=++seq,current=()=>routeIsCurrent(tok)&&visit===seq,root=$('#view')
 setPage(T('title'),'<a class="btn ghost" href="#/inventory">'+H('inventory')+'</a>')
 root.innerHTML='<section class="catalog"><p role="status">'+H('loading')+'</p></section>'
 try{
  const result=await api.get(P+'?'+query({...pageState,page_size:30}));if(!current())return
  const rows=arr(result.rows),groups=arr(result.groups),manage=manageable(result),selected=groups.find(g=>String(g.id)===String(pageState.group_id))
  setPage(T('title'),'<a class="btn ghost" href="#/inventory">'+H('inventory')+'</a>')
  root.innerHTML='<section class="catalog catalog-page"><div class="cat-header"><div><p class="cat-eyebrow">'+H('inventory')+' / '+H('title')+'</p><h2>'+H('title')+'</h2><p>'+H('intro')+'</p></div><div class="cat-actions">'+(manage?btn('export','export')+btn('xlsx','xlsx')+btn('add','add','',true):'')+'</div></div>'+
  '<div class="cat-layout"><aside class="cat-sidebar card" aria-label="'+H('groups')+'"><div class="cat-panel-head"><h3>'+H('groups')+'</h3>'+(manage?btn('addGroup','add-group'):'')+'</div>'+groupTree(groups)+(manage&&selected?btn('renameGroup','rename-group'):'')+'</aside>'+
  '<div class="cat-main"><form id="cat-filter" class="cat-filter card"><label class="cat-search" for="cat-q"><span>'+H('search')+'</span><div><input id="cat-q" class="input" type="search" name="q" maxlength="120" value="'+E(pageState.q)+'" autocomplete="off"><button type="submit" class="btn">'+H('find')+'</button></div></label><label class="cat-mobile-groups" for="cat-group-select"><span>'+H('group')+'</span><select id="cat-group-select" class="input" name="group_id">'+groupOptions(groups,pageState.group_id,true)+'</select></label><label for="cat-status"><span>'+H('status')+'</span><select id="cat-status" class="input" name="status">'+option('active',T('active'),pageState.status)+option('all',T('allStatuses'),pageState.status)+option('archived',T('archived'),pageState.status)+'</select></label>'+
  (pageState.q?btn('clear','clear'):'')+'</form><section class="card cat-list"><div class="cat-panel-head"><div><h3>'+E(selected?groupText(selected):pageState.group_id==='none'?T('ungrouped'):T('all'))+'</h3><span class="cat-muted" role="status">'+H('count',{count:result.total??rows.length})+'</span></div>'+btn('refresh','refresh')+'</div>'+
  (rows.length?listTable(rows,manage):'<div class="cat-empty"><h3>'+H('empty')+'</h3><p>'+H(!pageState.q&&pageState.group_id==='all'? 'emptyInitial':'emptyHelp')+'</p>'+(manage&&!pageState.q?btn('add','add','',true):'')+'</div>')+pager(result.page??pageState.page,result.pages??Math.max(1,Math.ceil((result.total??0)/30)))+'</section>'+(!manage?'<p class="cat-muted">'+H('readOnly')+'</p>':'')+'</div></div></section>'
  const page=root.querySelector('.catalog-page'), form=page.querySelector('#cat-filter')
  const refresh=()=>catalogView(), doFilter=()=>{pageState.q=form.q.value.trim();pageState.status=form.status.value;pageState.group_id=form.group_id.value;pageState.page=1;refresh()}
  form.onsubmit=e=>{e.preventDefault();doFilter()};form.status.onchange=doFilter;form.group_id.onchange=doFilter

  page.addEventListener('click',e=>{const b=e.target.closest('[data-cat-action]');if(!b||!current())return;const a=b.dataset.catAction
   if(a==='toggle-group'){const key=id(b.dataset.group);const ul=page.querySelector('#cat-subgroups-'+key);if(!ul)return;const open=ul.hidden;ul.hidden=!open;b.setAttribute('aria-expanded',String(open));if(open)collapsedGroups.delete(key);else collapsedGroups.add(key)}
   else if(a==='group'){pageState.group_id=b.dataset.group;pageState.page=1;refresh()}
   else if(a==='page'){pageState.page=n(b.dataset.page);refresh()}
   else if(a==='clear'){pageState.q='';pageState.page=1;refresh()}
   else if(a==='refresh')refresh()
   else if(manage&&a==='add')itemDialog(null,groups,current,x=>{location.hash=itemUrl(x.id)},selected?.id??null)
   else if(manage&&a==='add-group')groupDialog(null,groups,current,refresh,selected?.id??null)
   else if(manage&&a==='rename-group'&&selected)groupDialog(selected,groups,current,refresh)
   else if(manage&&a==='xlsx')previewDialog(current)
   else if(manage&&a==='export')downloadCatalog(b,current)
  })
 }catch(e){if(current()){root.innerHTML='<section class="catalog"><div class="card cat-empty" role="alert">'+H(e.status===403?'errorAccess':'errorLoad')+btn('retry','retry')+'</div></section>';root.querySelector('[data-cat-action=retry]').onclick=catalogView}}
}
let detailPage=1,detailId=0
const pair=(k,v)=>v===undefined||v===null||v===''?'':'<div><dt>'+H(k)+'</dt><dd>'+E(v)+'</dd></div>'
function metadataRead(x,manage,withAttrs=false){
 const details=pair('article',x.catalog_article)+pair('external',x.external_code)+pair('description',x.description)+(withAttrs?pair('country',x.country)+(manage?pair('supplier',x.supplier)+pair('vat',x.vat):''):'')
 return '<div class="cat-details-grid"><dl>'+details+'</dl><div>'+(arr(x.barcodes).length?'<h4>'+H('barcodes')+'</h4><div class="cat-tags">'+barcodeText(x.barcodes)+'</div>':'')+(withAttrs&&Object.keys(x.attributes||{}).length?'<h4>'+H('attributes')+'</h4><div class="cat-tags">'+attrs(x.attributes)+'</div>':'')+'</div>'+(manage?'<div class="cat-price"><h4>'+H('prices')+'</h4><dl>'+pair('sale',price(x.prices,'sale_minor'))+pair('purchase',price(x.prices,'purchase_minor'))+pair('minimum',price(x.prices,'minimum_minor'))+'</dl><small>'+H('priceHint')+'</small></div>':'')+'</div>'+(!details&&!arr(x.barcodes).length&&!Object.keys(x.attributes||{}).length&&!manage?'<p class="cat-muted">'+H('noOptional')+'</p>':'')
}
function variantRow(v,manage,archived){
 return '<article class="cat-variant"><div class="cat-variant-head"><div><h4 class="cat-code">'+E(v.sku)+'</h4><div class="cat-tags">'+attrs(v.parameters)+'</div></div><div class="cat-actions">'+badge(v)+(!v.archived&&!archived?'<button type="button" class="btn ghost" data-cat-action="stock-lookup" data-id="'+id(v.id)+'">'+esc(t('storage.lookupChoose','Show locations'))+'</button>':'')+(manage?btn('edit','edit-variant','data-id="'+id(v.id)+'"'):'')+'</div></div><details><summary>'+H('more')+'</summary>'+metadataRead(v,manage)+'</details></article>'
}
export async function catalogItemView(raw){
 styles();const tok=routeToken(),visit=++seq,current=()=>routeIsCurrent(tok)&&visit===seq,root=$('#view'),key=id(raw)
 if(detailId!==key){detailPage=1;detailId=key}
 setPage(T('item'),'<a class="btn ghost" href="'+C+'">'+H('back')+'</a>')
 root.innerHTML='<section class="catalog"><p role="status">'+H('loading')+'</p></section>'
 try{
  const d=await api.get(P+'/items/'+key+'?'+query({variant_page:detailPage,variant_page_size:25}));if(!current())return
  const x=d.item,variants=arr(d.variants),manage=manageable(d)
  if(!x)throw Error('Missing item')
  setPage(x.name,'<a class="btn ghost" href="'+C+'">'+H('back')+'</a>')
  root.innerHTML='<section class="catalog catalog-card"><div class="cat-header"><div><p class="cat-eyebrow"><a href="'+C+'">'+H('title')+'</a>'+(x.group_path?' / '+E(x.group_path):'')+'</p><h2>'+E(x.name)+'</h2><div class="cat-actions"><span class="cat-code">'+E(x.article)+'</span>'+badge(x)+'</div></div><div class="cat-actions">'+(manage?btn('edit','edit-item','',true):'')+'</div></div>'+
  '<section class="card cat-list"><div class="cat-panel-head"><h3>'+H('details')+'</h3></div><dl class="cat-info">'+pair('kind',kindLabel(x))+pair('group',x.group_path||T('ungrouped'))+(x.product_type==='service'?'':pair('unit',unitLabel(x.unit))+pair('supply',sourceLabel(x.supply_mode))+pair('precision',x.precision))+pair('article',x.catalog_article)+'</dl><details class="cat-card-details"><summary>'+H('more')+'</summary>'+metadataRead(x,manage,true)+'</details></section>'+
  (x.product_type==='service'?'<div class="cat-note">'+H('serviceHelp')+'</div>':'<section class="card cat-list"><div class="cat-panel-head"><div><h3>'+H('variants')+'</h3><span class="cat-muted">'+H('variantHelp')+'</span></div>'+(manage&&!x.archived?btn('addVariant','add-variant','',true):'')+'</div><div class="cat-variants">'+(variants.length?variants.map(v=>variantRow(v,manage,x.archived)).join(''):'<div class="cat-empty"><h3>'+H('noVariants')+'</h3><p>'+H('noVariantsHelp')+'</p>'+(manage&&!x.archived?btn('addVariant','add-variant','',true):'')+'</div>')+'</div>'+(d.variant_pages?pager(d.variant_page??detailPage,d.variant_pages):'')+'</section>')+'</section>'
  const page=root.querySelector('.catalog-card'),refresh=()=>catalogItemView(key)
  page.addEventListener('click',async e=>{const b=e.target.closest('[data-cat-action]');if(!b||!current())return;const a=b.dataset.catAction
   if(a==='page'){detailPage=n(b.dataset.page);refresh();return}if(a==='stock-lookup'){stockLookupDialog(current,id(b.dataset.id));return}if(!manage)return
   if(a==='add-variant')variantDialog(null,x,current,refresh)
   if(a==='edit-variant')variantDialog(variants.find(v=>v.id===id(b.dataset.id)),x,current,refresh)
   if(a==='edit-item'){b.disabled=true;try{const g=await api.get(P+'/groups');if(current())itemDialog(x,arr(g.groups),current,refresh)}catch{if(current())toast(T('errorLoad'))}finally{b.disabled=false}}
  })
 }catch(e){if(current()){root.innerHTML='<section class="catalog"><div class="card cat-empty" role="alert">'+H(e.status===403||e.status===404?'errorAccess':'errorLoad')+'</div></section>'}}
}
let fieldSeq=0
function field(k,control,help='',cls=''){
 const ident='cat-field-'+(++fieldSeq);return '<label class="cat-field '+cls+'" for="'+ident+'"><span>'+H(k)+'</span>'+control.replace(/<(input|select|textarea)\b/, '$& id="'+ident+'"')+(help?'<small>'+H(help)+'</small>':'')+'</label>'
}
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
  const out=[],seen=new Set();for(const row of root.querySelectorAll('[data-entry]')){const key=row.querySelector('[name="barcode-key"]').value,code=row.querySelector('[name="barcode-value"]').value.trim();const norm=code.normalize('NFKC').toLowerCase();if(!code||seen.has(norm))throw Error(T('invalidBarcode'));seen.add(norm);out.push({type:key,code})}return out
 }
 const list=[],seen=new Set();for(const row of root.querySelectorAll('[data-entry]')){const k=row.querySelector('[name="'+type+'-key"]').value.trim(),v=row.querySelector('[name="'+type+'-value"]').value.trim(),norm=k.normalize('NFKC').toLowerCase();if(!k||!v||seen.has(norm)||['__proto__','constructor','prototype'].includes(norm))throw Error(T('invalidFields'));seen.add(norm);list.push([k,v])}return Object.fromEntries(list)
}
function pricesFields(x){
 const prices=x?.prices||{currency:'RUB'},digits=currencyDigits(prices.currency)
 return '<div class="cat-price-fields"><h4>'+H('prices')+'</h4><p class="cat-muted">'+H('priceHint')+'</p><div class="cat-form-grid">'+field('currency',input('currency',prices.currency||'RUB','required pattern="[A-Za-z]{3}" maxlength="3" autocomplete="off"'))+['sale','purchase','minimum'].map(k=>field(k,input(k+'_minor',minorText(prices[k+'_minor'],digits,shopLocale().startsWith('ru')?',':'.')??'','inputmode="decimal" maxlength="24" autocomplete="off"'))).join('')+'</div></div>'
}
function getPrices(f){
 const currency=f.elements.currency.value.trim().toUpperCase();if(!/^[A-Z]{3}$/.test(currency))throw Error(T('invalidPrice'));const digits=currencyDigits(currency)
 const p={currency}
 for(const k of ['sale_minor','purchase_minor','minimum_minor']){const raw=f.elements[k].value.trim(),v=raw?parseMinor(raw,digits):null;if(raw&&v===null)throw Error(T('invalidPrice'));p[k]=v}return p
}
const val=(f,k)=>f.elements[k]?.value.trim()||''
function optionalFields(x,withAttrs){
 return '<details class="cat-form-more"><summary>'+H('more')+'</summary><div class="cat-form-grid">'+field('article',input('catalog_article',x?.catalog_article??'','maxlength="100"'))+field('external',input('external_code',x?.external_code??'','maxlength="160"'))+
 (withAttrs?field('country',input('country',x?.country??'','maxlength="100"'))+field('supplier',input('supplier',x?.supplier??'','maxlength="160"'))+field('vat',input('vat',x?.vat??'','maxlength="80"')):'')+field('description',textarea('description',x?.description??'','maxlength="10000" rows="3"'),'','cat-span')+'</div>'+
 '<h4>'+H('barcodes')+'</h4>'+entries('barcode',x?.barcodes,'addBarcode')+
 (withAttrs?'<h4>'+H('attributes')+'</h4>'+entries('attribute',x?.attributes,'addField'):'')+
 pricesFields(x)+'</details>'
}
function readMetadata(f,withAttrs){
 const meta={catalog_article:val(f,'catalog_article'),external_code:val(f,'external_code'),description:val(f,'description'),barcodes:readEntries(f,'barcode'),prices:getPrices(f)}
 if(withAttrs)Object.assign(meta,{country:val(f,'country'),supplier:val(f,'supplier'),vat:val(f,'vat'),attributes:readEntries(f,'attribute')})
 return meta
}
function errorText(e){const code=e?.data?.code||''
 if(code.includes('duplicate')||code.includes('barcode')&&e.status===409)return T('duplicate')
 if(code==='catalog_barcode')return T('invalidBarcode')
 if(code==='catalog_price')return T('invalidPrice')
 if(e.status===409)return T('conflict')
 if(e.status===403)return T('errorAccess')
 if(e.status>=400&&e.status<500)return T('invalid')
 return e.status||!e.message?T('failedSave'):e.message
}
function formDialog(title,body,current,action,done,mount,saveKey='save'){
 const formId='cat-dialog-form';modal({title:T(title),wide:true,body:'<form class="cat-form" id="'+formId+'">'+body+'<p class="cat-error" role="alert" hidden></p></form>',footer:'<button type="button" class="btn ghost" data-close>'+H('cancel')+'</button><button type="submit" class="btn" form="'+formId+'">'+H(saveKey)+'</button>',onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('[type=submit]'),err=f.querySelector('.cat-error')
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
  f.onsubmit=async e=>{e.preventDefault();if(!current()||save.disabled)return;err.hidden=true;save.disabled=true
   try{const r=await action(f);if(f.isConnected&&current()){closeModal();toast(T('saved'));done(r)}}
   catch(e){if(f.isConnected){err.textContent=errorText(e);err.hidden=false;save.disabled=false}}
  }
  mount?.(f,bg)
 }})
}
function itemDialog(x,groups,current,done,defaultGroup=null){
 const editing=!!x,service=x?.product_type==='service',group=x?.group_id??defaultGroup??'none'
 let body='<p class="cat-note">'+H(editing?'immutable':'intro')+'</p><div class="cat-form-grid">'
 body+=field('name',input('name',x?.name,'required maxlength="160"'),'','cat-span')+
 field('code',input('article',x?.article,'required maxlength="100" '+(editing?'readonly':'')))+
 field('type',select('product_type',options(['stock','service'],x?.product_type??'stock'),editing?'disabled':''))+
 field('group',select('group_id',groupOptions(groups,group)))+'</div>'
 body+='<div class="cat-stock-fields cat-form-grid" '+(service?'hidden':'')+'>'+field('kind',select('kind',options(kinds,x?.kind??'product')))+field('supply',select('supply_mode',options(sources,x?.supply_mode??'unspecified',sourceLabel)))+
 field('unit',select('unit',options(units,x?.unit??'piece',unitLabel),editing?'disabled':''))+field('precision',select('precision',options([0,1,2,3],x?.precision??0,v=>String(v)),editing?'disabled':''))+'</div>'+
 '<p class="cat-service-hint cat-note" '+(service?'':'hidden')+'>'+H('serviceHelp')+'</p>'+
 (editing?stateSelect(x):'')+optionalFields(x,true)
 formDialog(editing?'edit':'createTitle',body,current,async f=>{
  const product_type=editing?x.product_type:f.elements.product_type.value,isService=product_type==='service',meta=readMetadata(f,true)
  const data={name:val(f,'name'),group_id:f.elements.group_id.value==='none'?null:id(f.elements.group_id.value),...meta}
  if(!isService)Object.assign(data,{kind:f.elements.kind.value,supply_mode:f.elements.supply_mode.value})
  if(editing){Object.assign(data,{revision:x.revision,metadata_revision:x.metadata_revision,archived:f.elements.archived.value==='true'});return (await api.put(P+'/items/'+id(x.id),data)).item}
  Object.assign(data,{product_type,article:val(f,'article')});if(!isService)Object.assign(data,{unit:f.elements.unit.value,precision:n(f.elements.precision.value)})
  return (await api.post(P+'/items',data)).item
 },done,f=>{
  const type=f.elements.product_type,stock=f.querySelector('.cat-stock-fields'),hint=f.querySelector('.cat-service-hint'),unit=f.elements.unit,precision=f.elements.precision
  const update=()=>{const isService=type.value==='service';stock.hidden=isService;hint.hidden=!isService;for(const e of stock.querySelectorAll('input,select'))e.disabled=isService||editing&&['unit','precision'].includes(e.name)
   if(!editing&&!isService){const fixed=['piece','pack','set'].includes(unit.value);if(fixed)precision.value='0';precision.disabled=fixed}
  };type.onchange=update;unit.onchange=update;update()
 })
}
function variantDialog(v,x,current,done){
 const editing=!!v
 const body='<p class="cat-note">'+H(editing?'variantImmutable':'variantHelp')+'</p>'+field('sku',input('sku',v?.sku,'required maxlength="100" '+(editing?'readonly':'')))+
 '<h4>'+H('parameters')+'</h4>'+(editing?'<div class="cat-tags">'+attrs(v.parameters)+'</div>':entries('parameter',{},'addParameter'))+
 (editing?stateSelect(v):'')+optionalFields(v,false)
 formDialog(editing?'editVariant':'addVariant',body,current,async f=>{
  const meta=readMetadata(f,false)
  if(editing)return api.put(P+'/variants/'+id(v.id),{revision:v.revision,metadata_revision:v.metadata_revision,archived:f.elements.archived.value==='true',...meta})
  return api.post(P+'/items/'+id(x.id)+'/variants',{sku:val(f,'sku'),parameters:readEntries(f,'parameter'),...meta})
 },done)
}
function groupDialog(g,groups,current,done,parent=null){
 const editing=!!g,body=field('groupName',input('name',g?.name,'required maxlength="120"'))+(editing?'':field('parent',select('parent_id',option(0,T('root'),parent||0)+arr(groups).map(x=>option(id(x.id),groupText(x),parent)).join(''))))
 formDialog(editing?'renameGroup':'addGroup',body,current,async f=>editing?api.put(P+'/groups/'+id(g.id),{name:val(f,'name'),revision:g.revision}):api.post(P+'/groups',{name:val(f,'name'),parent_id:id(f.elements.parent_id.value)||null}),done)
}
function previewDialog(current){
 modal({title:T('xlsxTitle'),wide:true,body:'<form class="cat-form" id="cat-xlsx-form"><p class="cat-note">'+H('xlsxHelp')+'</p>'+field('xlsxFile','<input class="input" type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required>')+'<p class="cat-error" role="alert" hidden></p><div class="cat-preview-results" aria-live="polite"></div></form>',footer:'<button type="button" class="btn ghost" data-close>'+H('cancel')+'</button><button class="btn" form="cat-xlsx-form" type="submit">'+H('xlsxCheck')+'</button>',onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('[type=submit]'),err=f.querySelector('.cat-error'),out=f.querySelector('.cat-preview-results')
  f.onsubmit=async e=>{e.preventDefault();if(!current()||save.disabled)return;err.hidden=true;out.innerHTML='';const file=f.elements.file.files[0];if(!file||file.size>8*1024*1024){err.hidden=false;err.textContent=T(file?'xlsxInvalid':'xlsxUpload');return}
   save.disabled=true
   try{const r=await api.post(P+'/import-preview',new FormData(f));if(!f.isConnected||!current())return;const s=r.summary||{},issues=arr(r.issues),sample=arr(r.sample)
    const counts=[['xlsxRows','rows'],['xlsxProducts','products'],['xlsxServices','services'],['xlsxVariants','variants'],['xlsxGroups','groups'],['xlsxWarnings','warnings'],['xlsxBlockers','blockers']]
    out.innerHTML='<p class="cat-note">'+H('xlsxReadOnly')+'</p><dl class="cat-preview-counts">'+counts.map(([k,a])=>pair(k,s[a]??0)).join('')+'</dl><h4>'+H('xlsxIssues')+'</h4>'+
     (issues.length?'<div class="cat-issue-list">'+issues.map(i=>'<div class="cat-issue"><span class="pill '+(i.severity==='error'?'red':'amber')+'">'+H(i.severity==='error'?'xlsxError':'xlsxWarning')+'</span><div><strong>'+H('issue_'+i.code)+'</strong><p class="cat-muted">'+E(i.field||'')+(i.row?' · '+H('xlsxRow',{row:i.row}):'')+(i.count?' · '+E(i.count):'')+(arr(i.sample_rows).length?' · '+E(i.sample_rows.join(', ')):'')+'</p></div></div>').join('')+'</div>':'<p class="cat-muted">'+H('xlsxNoIssues')+'</p>')+
     '<h4>'+H('xlsxSample')+'</h4><div class="cat-issue-list">'+sample.map(i=>'<div class="cat-issue"><b>'+E(i.code||'—')+'</b><div>'+E(i.name||i.parent_code||'')+'<p class="cat-muted">'+E(i.group_path||'')+' · '+H('type_'+i.type)+'</p></div></div>').join('')+'</div>'
   }catch{if(f.isConnected){err.textContent=T('xlsxInvalid');err.hidden=false}}finally{if(f.isConnected)save.disabled=false}}
 }})
}

async function downloadCatalog(button,current){
 button.disabled=true
 try{
  const {q,group_id,status}=pageState,r=await fetch(P+'/export.xlsx?'+query({q,group_id,status}))
  if(!r.ok){const e=await r.json().catch(()=>({}));if(e.code==='catalog_export_limit')throw Error(T('exportLimit'));throw Error(T('exportFailed'))}
  // A sign-in HTML response must not be offered as a fabricated workbook.
  if(!(r.headers.get('content-type')||'').includes('spreadsheetml'))throw Error(T('exportFailed'))
  const blob=await r.blob();if(!current())return
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='eskiz-catalog.xlsx';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)
 }catch(e){if(current())toast(e.message||T('exportFailed'))}finally{button.disabled=false}
}
