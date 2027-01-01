import {icon,  api, $, esc, fmtDate, fmtTime, shopLocale, setPage, routeToken, routeIsCurrent, modal, closeModal, toast } from '../core.js'
import { t } from '../i18n.js'
import { receiptPlacementDialog,placementButtonLabel } from './receipt-placement.js'
import { inventoryExportDialog } from './inventory-export.js'
import { replenishmentDialog } from './inventory-replenishment.js'
import { openingImportDialog } from './inventory-opening-import.js'
import { parseMinor, minorText, MAX_MINOR } from '../shared/inventory-quantity.js'
const en = {
  "title": "Inventory",
  "moreTools": "Other warehouse operations",
  "intro": "Stock held in your own warehouses, separate from supplier availability, purchases and orders.",
  "balances": "Balances",
  "catalog": "Catalog & warehouses",
  "journal": "Movement journal",
  "refresh": "Refresh",
  "loading": "Loading inventory…",
  "failed": "Could not load inventory.",
  "retry": "Retry",
  "readonly": "You can view inventory. Only managers can record movements or edit the catalog.",
  "items": "Items",
  "item": "Item",
  "warehouses": "Warehouses",
  "warehouse": "Warehouse",
  "variants": "Variants",
  "variant": "Variant",
  "addItem": "Add item",
  "addWarehouse": "Add warehouse",
  "addVariant": "Add variant",
  "search": "Search by name, article or SKU",
  "find": "Search",
  "clearFilters":"Clear filters",
  "itemsFound":"Catalog items: {count}",
  "positionsFound":"Recorded positions: {count}",
  "movementsFound":"Documents: {count}",
  "positionHint":"Select a specific variant and warehouse to check its exact balance or record a movement.",
  "article": "Article",
  "name": "Name",
  "kind": "Kind",
  "unit": "Unit",
  "precision": "Decimal places",
  "source": "Supply method",
  "code": "Code",
  "sku": "Variant SKU",
  "params": "Variant parameters",
  "paramName": "Parameter",
  "paramValue": "Value",
  "addParam": "Add parameter",
  "remove": "Remove",
  "noItems": "No items yet. Add an item and at least one variant.",
  "noVariants": "No variants yet.",
  "noWarehouses": "No warehouses yet.",
  "noBalances": "No recorded balances for this selection. An uncounted position is unknown, not zero.",
  "noJournal": "No movements for this selection.",
  "unknown": "Not counted",
  "current": "Recorded balance",
  "select": "Choose…",
  "all": "All",
  "edit": "Edit",
  "save": "Save",
  "cancel": "Cancel",
  "archived": "Archived",
  "active": "Active",
  "immutable": "Article, SKU, parameters, unit and precision cannot be changed after creation.",
  "page": "Page {page} of {total}",
  "previous": "Previous",
  "next": "Next",
  "knownHint": "Opening establishes the first counted balance, including zero. Other movements require a known balance.",
  "position": "Check a position",
  "recorded": "Recorded positions",
  "newMovement": "Record movement",
  "movement": "Movement",
  "opening": "Opening balance",
  "receipt": "Receipt",
  "issue": "Issue",
  "transfer": "Transfer",
  "stocktake": "Stocktake",
  "reversal": "Reversal",
  "destination": "Destination warehouse",
  "quantity": "Quantity",
  "actual": "Counted quantity",
  "reason": "Reason / reference",
  "record": "Record",
  "confirmHint": "This records an inventory document. The journal preserves history.",
  "invalidQuantity": "Enter a valid nonnegative quantity with the allowed decimal places; receipt, issue and transfer must be greater than zero.",
  "notKnown": "Count an opening balance first.",
  "destinationUnknown": "The destination must have an opening balance, even if it is zero.",
  "tooMuch": "Quantity exceeds the recorded balance.",
  "duplicateParam": "Parameter names must be distinct and nonempty.",
  "noParamValue": "Each parameter needs a nonempty value.",
  "saved": "Saved.",
  "conflict": "The inventory changed. Close this form and refresh before creating a new document.",
  "uncertain": "The request result is uncertain. Retry the identical document; do not create a second movement.",
  "reverse": "Reverse document",
  "reversed": "Reversed",
  "reverseHint": "Only the latest unreversed non-opening document at every affected position can be reversed. Reversal creates a new journal entry.",
  "balanceAfter": "Balance after",
  "quantityChange": "Change",
  "emptyParams": "No parameters",
  "selectItem": "Select an item",
  "selectVariant": "Choose a variant to filter by item, or clear the item to view all variants.",
  "noStockLink": "No order, supplier or production quantities are changed by an inventory document.",
  "archiveHint": "Archiving preserves history and excludes the record from active operations.",
  "documentExists": "Document recorded",
  "transferSame": "Choose another warehouse.",
  "noAccess": "Inventory access is unavailable.",
  "invalid": "Check the entered values.",
  "product": "Product",
  "raw_material": "Raw material",
  "consumable": "Consumable",
  "semi_finished": "Semi-finished product",
  "other": "Other",
  "manufactured": "Manufactured",
  "purchased": "Purchased",
  "mixed": "Manufactured or purchased",
  "unspecified": "Unspecified",
  "piece": "pcs",
  "kg": "kg",
  "g": "g",
  "m": "m",
  "cm": "cm",
  "mm": "mm",
  "l": "l",
  "ml": "ml",
  "m2": "m²",
  "cm2": "cm²",
  "pack": "pack",
  "roll": "roll",
  "set": "set",
  "errorDuplicate": "An item, warehouse, SKU or parameter combination already exists.",
  "errorArchived": "Archived records cannot be used.",
  "errorBalance": "Not enough stock, or the inventory limit was exceeded.",
  "errorReverse": "This document cannot be reversed. Check later movements.",
  "errorInvalid": "Check the values and required fields.",
  "allocated": "In handling units",
  "unpacked": "Outside handling units",
  "cellAllocated": "In bins",
  "unassigned": "Unassigned",
  "allocatedError": "Free the bins or unpack handling units before decreasing their recorded stock. Confirm quarantine disposition and transit separately.",
  "allocatedHint": "To reduce the warehouse balance, first remove the necessary quantity from bins or unpack handling units."
}
Object.assign(en,{filterPositions:'Filter stock',filterExact:'Exact position / opening balance',exactHint:'Choose an item, variant and warehouse only to inspect a specific position, including uncounted stock. Recorded positions can be opened directly below.',positionActions:'Movement',quantityUnit:'Quantity ({unit})',actualUnit:'Counted quantity ({unit})',progressReceipt:'Balance after receipt',progressIssue:'Balance after issue',progressTransfer:'Balance after transfer (source)',progressStocktake:'Balance after count',progressOpening:'Opening balance',movementImpact:'Warehouse impact',movementInvalidQuantity:'Enter a quantity to see the new balance.',movementAllocated:'Free stock without address',movementContext:'Selected stock position',movementReasonHelp:'Specify the source document or what happened.',movementEffect:'No goods are assigned to a bin or linked to an order by this document.',movementTypeHelp:'Receipt adds to stock; issue subtracts; stocktake sets the actual count.',transferTargetHelp:'Choose the destination warehouse and check its counted balance.',moveStock:'Record movement',positionTotal:'Recorded total'})
const T=(k,vars)=>t('inventory.'+k,en[k],vars), H=(k,vars)=>esc(T(k,vars))
const kinds=['product','raw_material','consumable','semi_finished','other'], sources=['manufactured','purchased','mixed','unspecified'], units=['piece','kg','g','m','cm','mm','l','ml','m2','cm2','pack','roll','set']
const A=x=>Array.isArray(x)?x:[], n=x=>Number(x), active=x=>x&&!x.archived, id=x=>Number.isSafeInteger(n(x))&&n(x)>0?n(x):0
const E=x=>esc(x??''), label=x=>Object.hasOwn(en,x)?T(x):String(x??''), qty=(v,p,u)=>{const s=minorText(v,p,shopLocale().startsWith('ru')?',':'.');return s===null?`<span class="inv-unknown">${H('unknown')}</span>`:`${E(s)} ${E(label(u))}`}
const option=(v,text,selected)=>`<option value="${E(v)}"${String(v)===String(selected)?' selected':''}>${E(text)}</option>`
let fieldSerial=0
const options=(xs,v)=>xs.map(x=>option(x,label(x),v)).join(''), field=(k,body)=>{const existing=body.match(/<(?:input|select|textarea)\b[^>]*\bid="([^"]+)"/);const controlId=existing?.[1]||`inv-field-${++fieldSerial}`;return `<label class="inv-field" for="${controlId}">${H(k)}${existing?body:body.replace(/<(input|select|textarea)\b/,`<$1 id="${controlId}"`)}</label>`}
const input=(name,value='',extra='')=>`<input class="input" name="${name}" value="${E(value)}" ${extra}>`
const selector=(name,body,extra='')=>`<select class="input" name="${name}" ${extra}>${body}</select>`
const btn=(k,action,extra='',primary=false)=>`<button type="button" class="btn ${primary?'':'ghost'}" data-action="${action}" ${extra}>${H(k)}</button>`
const empty=k=>`<div class="inv-empty">${H(k)}</div>`, section=(title,body,actions='')=>`<section class="inv-section"><div class="inv-section-head"><h3>${H(title)}</h3><div class="inv-actions">${actions}</div></div>${body}</section>`
const params=v=>Object.entries(v?.parameters||{}).length?`<div class="inv-params">${Object.entries(v.parameters).map(([k,val])=>`<span>${E(k)}: ${E(val)}</span>`).join('')}</div>`:`<div class="inv-muted">${H('emptyParams')}</div>`
const state={tab:'balances',q:'',itemPage:1,variantPage:1,warehousePage:1,positionPage:1,journalPage:1,item:0,variant:0,warehouse:0}; let serial=0
function styles(){if(!$('#inventory-styles')){const e=document.createElement('link');e.id='inventory-styles';e.rel='stylesheet';e.href='/css/inventory.css';document.head.append(e)}}
const qstr=obj=>new URLSearchParams(Object.entries(obj).filter(([,v])=>v!==0&&v!==''&&v!=null)).toString()
const P='/api/inventory', pageSize=20
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const pageNav=(key,page,total,size=pageSize)=>{const max=Math.max(1,Math.ceil(total/size));if(max===1&&page===1)return '';return `<div class="inv-pagination">${btn('previous','page',`data-key="${key}" data-page="${page-1}" ${page<=1?'disabled':''}`)}${H('page',{page,total:max})}${btn('next','page',`data-key="${key}" data-page="${page+1}" ${page>=max?'disabled':''}`)}</div>`}
const refs=()=>({warehouse_id:state.warehouse,variant_id:state.variant,item_id:state.item,q:state.variant?'':state.q})
const position=(warehouse_id,variant_id)=>api.get(P+'/position?'+qstr({warehouse_id,variant_id}))
async function load(token,visit){
 const current=()=>routeIsCurrent(token)&&visit===serial;
 const [catalog,warehouseData]=await Promise.all([api.get(P+'/catalog?'+qstr({page:state.itemPage,page_size:pageSize,q:state.q})),api.get(P+'/warehouses?'+qstr({page:state.warehousePage,page_size:pageSize}))]);
 if(!current())return null;
 const items=A(catalog.items),warehouses=A(warehouseData.rows),item=items.find(x=>x.id===state.item);
 if(!item){state.item=state.variant=0;state.variantPage=1}
 const variantData=item?await api.get(P+'/items/'+id(item.id)+'/variants?'+qstr({page:state.variantPage,page_size:pageSize,q:state.q})):null;
 if(!current())return null;
 const variants=A(variantData?.rows),variant=variants.find(x=>x.id===state.variant);if(!variant)state.variant=0
 const warehouse=warehouses.find(x=>x.id===state.warehouse);if(!warehouse)state.warehouse=0
 const filter=refs(); const [balances,journal,selected]=await Promise.all([
  state.tab==='balances'?api.get(P+'/positions?'+qstr({...filter,page:state.positionPage,page_size:pageSize})):null,
  state.tab==='journal'?api.get(P+'/journal?'+qstr({...filter,page:state.journalPage,page_size:pageSize})):null,
  state.tab==='balances'&&state.variant&&state.warehouse?position(state.warehouse,state.variant):null])
 return {items,warehouses,item,variants,variant,warehouse,warehouseTotal:warehouseData.total,itemTotal:catalog.total,variantTotal:variantData?.total??0,manage:catalog.can_manage===true,balances,journal,selected}
}
const searchForm=()=>`<div class="inv-search-tools"><form class="inv-filter" id="inv-search">${field('search',input('q',state.q,'maxlength="120" type="search"'))}<button type="submit" class="btn">${H('find')}</button></form>${btn('clearFilters','clear',state.q||state.item||state.variant||state.warehouse?'':'disabled')}</div>`
const choice=x=>x.archived?' · '+T('archived'):''
function filters(d){return `${searchForm()}<div class="inv-filter-selection"><div>${field('warehouse',selector('warehouse',option(0,T('all'),state.warehouse)+d.warehouses.map(x=>option(x.id,x.code+' · '+x.name+choice(x),state.warehouse)).join('')))}${pageNav('warehousePage',state.warehousePage,d.warehouseTotal)}</div><div>${field('item',selector('item',option(0,T('all'),state.item)+d.items.map(x=>option(x.id,x.article+' · '+x.name+choice(x),state.item)).join('')))}${pageNav('itemPage',state.itemPage,d.itemTotal)}</div><div>${field('variant',selector('variant',option(0,d.item?T('all'):T('selectItem'),state.variant)+d.variants.map(x=>option(x.id,x.sku+choice(x),state.variant)).join(''),!d.item?'disabled':''))}${d.item?pageNav('variantPage',state.variantPage,d.variantTotal):''}</div></div><p class="inv-muted inv-result-count" role="status">${H('itemsFound',{count:d.itemTotal})}</p>`}

const itemRow=(x,d)=>`<div class="inv-row"><div><strong>${E(x.name)}</strong><div class="inv-muted">${E(x.article)} · ${E(label(x.kind))} · ${E(label(x.unit))} · ${E(label(x.supply_mode))}${E(choice(x))}</div></div><div class="inv-actions">${btn('variants','choose-item',`data-id="${id(x.id)}"`)}${d.manage?btn('edit','edit-item',`data-id="${id(x.id)}"`):''}</div></div>`
function catalogue(d){return `${searchForm()}<div class="inv-grid">${section('items',`<div class="inv-list">${d.items.map(x=>itemRow(x,d)).join('')||empty('noItems')}</div>${pageNav('itemPage',state.itemPage,d.itemTotal)}`,d.manage?btn('addItem','add-item','',true):'')}${section('variants',d.item?`<strong>${E(d.item.name)}</strong><div class="inv-list">${d.variants.map(x=>`<div class="inv-row"><div><strong>${E(x.sku)}</strong>${params(x)}${x.archived?`<div class="inv-muted">${H('archived')}</div>`:''}</div>${d.manage?btn('edit','edit-variant',`data-id="${id(x.id)}"`):''}</div>`).join('')||empty('noVariants')}</div>${pageNav('variantPage',state.variantPage,d.variantTotal)}`:empty('selectItem'),d.manage&&active(d.item)?btn('addVariant','add-variant','',true):'')}</div>${section('warehouses',`<div class="inv-list">${d.warehouses.map(x=>`<div class="inv-row"><div><strong>${E(x.name)}</strong><div class="inv-muted">${E(x.code+choice(x))}</div></div>${d.manage?btn('edit','edit-warehouse',`data-id="${id(x.id)}"`):''}</div>`).join('')||empty('noWarehouses')}</div>${pageNav('warehousePage',state.warehousePage,d.warehouseTotal)}`,d.manage?btn('addWarehouse','add-warehouse','',true):'')}`}
const stockAllocation=(x,p,u)=>x.known?`<div class="inv-muted">${H('allocated')}: ${qty(x.allocated_minor,p,u)} · ${H('cellAllocated')}: ${qty(x.cell_allocated_minor,p,u)}${x.reserved_minor>0?` (${H('reservedInCells')}: ${qty(x.reserved_minor,p,u)})`:''} · ${esc(t('quarantine.isolatedQty','In quarantine'))}: ${qty(x.quarantined_minor??0,p,u)} · ${esc(t('warehouse-transfers.outbound','Outbound in transit'))}: ${qty(x.outbound_transit_minor??0,p,u)} · ${esc(t('warehouse-transfers.inbound','Expected inbound'))}: ${qty(x.inbound_transit_minor??0,p,u)} · ${H('unassigned')}: ${qty(x.unassigned_minor,p,u)}</div>`:''
const confirmedTransferLink=(variant,warehouse)=>`<a class="btn ghost" href="#/warehouse-transfers?new=1&variant=${encodeURIComponent(variant)}&warehouse=${encodeURIComponent(warehouse)}">${esc(t('warehouse-transfers.newTransfer','New transfer'))}</a>`
const defectLink=(variant,warehouse,demand)=>`<a class="btn ghost" href="#/quarantine?new=1&variant=${encodeURIComponent(variant)}&warehouse=${encodeURIComponent(warehouse)}${demand?'&demand='+encodeURIComponent(demand):''}">${esc(t('quarantine.report','Report a defect'))}</a>`
const positionActive=x=>!x.warehouse_archived&&!x.variant_archived&&!x.item_archived
function stockCard(x,d,exact=false){
 const actions=[(d.manage&&positionActive(x))?(exact?btn('newMovement','movement','',true):btn('moveStock','row-movement',`data-warehouse="${id(x.warehouse_id)}" data-variant="${id(x.variant_id)}"`,true)):'',d.manage&&x.known&&x.unassigned_minor>0&&positionActive(x)?confirmedTransferLink(x.variant_id,x.warehouse_id):'',x.known&&x.quantity_minor>0&&positionActive(x)?defectLink(x.variant_id,x.warehouse_id):''].filter(Boolean).join('')
 return `<article class="inv-row inv-position" ${exact?'id="inv-selected"':''}><div class="inv-position-title"><strong>${E(x.item_name)} · ${E(x.sku)}</strong><span class="inv-muted">${E(x.warehouse)}</span></div><div class="inv-position-qty"><small>${H('positionTotal')}</small><div class="inv-amount">${qty(x.quantity_minor,x.precision,x.unit)}</div></div>${stockAllocation(x,x.precision,x.unit)}${actions?`<div class="inv-actions inv-position-actions">${actions}</div>`:''}</article>`
}
function balances(d){const selected=d.selected,rows=A(d.balances?.rows),same=x=>selected&&x.warehouse_id===selected.warehouse_id&&x.variant_id===selected.variant_id,selectedInRows=rows.some(same);return `${section('filterPositions',filters(d)+(!selected?`<p class="inv-muted">${H('exactHint')}</p>`:selectedInRows?'':stockCard(selected,d,true)))}${section('recorded',`<p class="inv-muted inv-result-count" role="status">${H('positionsFound',{count:d.balances?.total??0})}</p><div class="inv-list">${rows.map(x=>stockCard(same(x)?selected:x,d,!!same(x))).join('')||empty('noBalances')}</div>${d.balances?pageNav('positionPage',state.positionPage,d.balances.total):''}<p class="inv-muted">${H('knownHint')}</p>`)}`}

function journal(d){return `${section('position',filters(d))}${section('journal',`<p class="inv-muted inv-result-count" role="status">${H('movementsFound',{count:d.journal?.total??0})}</p><div class="inv-list">${A(d.journal?.rows).map(x=>`<article class="inv-row" data-document-id="${id(x.id)}"><div><strong>${E(x.number)} · ${x.quarantine_scrap?esc(t('quarantine.journalScrap','Defect write-off')):x.confirmed_transfer?esc(t('warehouse-transfers.journalLabel','Confirmed warehouse transfer')):E(label(x.kind))}${x.reversed_by?' · '+H('reversed'):''}</strong><div class="inv-muted">${E(fmtDate(x.created_at))} ${E(fmtTime(x.created_at))} · ${E(x.actor)}</div><p>${E(x.reason)}</p><div class="inv-journal-lines">${A(x.lines).map(l=>`<div class="inv-journal-line"><strong>${E(l.sku)} · ${E(l.warehouse)}</strong><span>${H('quantityChange')}: ${qty(l.delta_minor,l.precision,l.unit)} · ${H('balanceAfter')}: ${qty(l.quantity_after_minor,l.precision,l.unit)}</span></div>`).join('')}</div></div>${d.manage&&x.kind==='receipt'&&!x.reversed_by?`<button type="button" class="btn ghost" data-action="receipt-placement" data-id="${id(x.id)}">${E(placementButtonLabel())}</button>`:''}${d.manage&&!x.quarantine_scrap&&!x.confirmed_transfer&&!x.reversed_by&&!['opening','reversal'].includes(x.kind)?btn('reverse','reverse',`data-id="${id(x.id)}"`):''}</article>`).join('')||empty('noJournal')}</div>${d.journal?pageNav('journalPage',state.journalPage,d.journal.total):''}`)}`}
export async function inventoryView(){styles();const last=document.activeElement,focusName=last&&document.querySelector('.inventory')?.contains(last)?last.name:null,focusAction=last?.dataset?.action==='clear'?'q':null;const token=routeToken(),visit=++serial,current=()=>routeIsCurrent(token)&&visit===serial;setPage(T('title'),`<button class="btn ghost" id="inv-refresh">${icon('refresh')} ${H('refresh')}</button>`);$('#inv-refresh').onclick=inventoryView;$('#view').innerHTML=`<div class="inventory"><div role="status">${H('loading')}</div></div>`;try{const d=await load(token,visit);if(!current()||!d)return;$('#view').innerHTML=`<div class="inventory"><div class="inv-head"><h2>${H('title')}</h2><p>${H('intro')}</p><div class="inv-actions inv-primary"><a class="btn ghost" href="#/storage">${esc(t('storage.title','Storage locations'))}</a><a class="btn ghost" href="#/catalog">${esc(t('catalog.title','Catalog'))}</a>${d.manage?`<button class="btn ghost" type="button" data-action="balance-export">${esc(t('inventory.export.title','Export warehouse balances CSV'))}</button>`: ''}</div><details class="inv-tools"><summary>${H('moreTools')}</summary><div class="inv-actions"><a class="btn ghost" href="#/quarantine">${esc(t('quarantine.title','Defects & quarantine'))}</a><a class="btn ghost" href="#/warehouse-transfers">${esc(t('warehouse-transfers.title','Warehouse transfers'))}</a>${d.manage?`<button class="btn ghost" type="button" data-action="replenishment">${esc(t('inventory.replenish.title','Stock needs'))}</button> <button class="btn ghost" type="button" data-action="opening-import">${esc(t('inventory.openingImport.title','Import opening inventory counts'))}</button> <a class="btn ghost" href="#/production-demands/stock">${esc(t('production-demands.stock','Stock replenishment'))}</a> <a class="btn ghost" href="#/handling-units">${esc(t('handling.title','Handling units'))}</a>`:''}</div></details>${d.manage?'':`<div class="inv-readonly">${H('readonly')}</div>`}</div><div class="inv-tabs" role="tablist" aria-label="${H('title')}">${['balances','catalog','journal'].map(k=>`<button type="button" role="tab" aria-selected="${state.tab===k}" aria-controls="inv-panel" id="inv-tab-${k}" tabindex="${state.tab===k?0:-1}" data-action="tab" data-tab="${k}">${H(k)}</button>`).join('')}</div><div role="tabpanel" id="inv-panel" aria-labelledby="inv-tab-${state.tab}">${state.tab==='catalog'?catalogue(d):state.tab==='journal'?journal(d):balances(d)}</div></div>`;wire(d,current);const focus=focusAction||focusName;if(['q','item','variant','warehouse'].includes(focus))document.querySelector('.inventory [name='+focus+']')?.focus({preventScroll:true})}catch(e){if(current()){$('#view').innerHTML=`<div class="inventory"><p role="alert">${H(e.status===403?'noAccess':'failed')}</p><button class="btn" id="inv-retry">${H('retry')}</button></div>`;$('#inv-retry').onclick=inventoryView}}}
function resetFilters(){state.positionPage=state.journalPage=1}
function wire(d,current){const root=$('.inventory');root.querySelector('[role=tablist]')?.addEventListener('keydown',e=>{const tabs=[...root.querySelectorAll('[role=tab]')],i=tabs.indexOf(e.target);if(i<0)return;const next=e.key==='ArrowRight'?(i+1)%tabs.length:e.key==='ArrowLeft'?(i+tabs.length-1)%tabs.length:e.key==='Home'?0:e.key==='End'?tabs.length-1:null;if(next===null)return;e.preventDefault();const token=routeToken(),key=tabs[next].dataset.tab;state.tab=key;inventoryView().then(()=>{if(routeIsCurrent(token)&&state.tab===key)$('#inv-tab-'+key)?.focus({preventScroll:true})})});root.querySelector('#inv-search')?.addEventListener('submit',e=>{e.preventDefault();state.q=e.target.q.value.trim();state.item=state.variant=0;state.itemPage=state.variantPage=1;resetFilters();inventoryView()});root.addEventListener('change',e=>{const k=e.target.name;if(!['item','variant','warehouse'].includes(k))return;state[k]=id(e.target.value);if(k==='item'){state.variant=0;state.variantPage=1}resetFilters();inventoryView()});root.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b||b.disabled)return;const a=b.dataset.action;if(a==='clear'){state.q='';state.item=state.variant=state.warehouse=0;state.itemPage=state.variantPage=state.warehousePage=1;resetFilters();inventoryView();return}if(a==='tab'){state.tab=b.dataset.tab;inventoryView();return}if(a==='page'){const k=b.dataset.key;state[k]=n(b.dataset.page);if(k==='itemPage'){state.item=state.variant=0;state.variantPage=1}if(k==='variantPage')state.variant=0;if(k==='warehousePage')state.warehouse=0;if(!['positionPage','journalPage'].includes(k))resetFilters();inventoryView();return}if(a==='choose-item'){state.item=id(b.dataset.id);state.variant=0;state.variantPage=1;inventoryView();return}if(!d.manage||!current())return;const x=id(b.dataset.id);if(a==='balance-export')inventoryExportDialog(d.warehouse);else if(a==='replenishment')replenishmentDialog(current);else if(a==='opening-import')openingImportDialog(current,()=>{state.tab='journal';state.item=state.variant=state.warehouse=0;resetFilters();inventoryView()});else if(a==='movement')movement(d,current);else if(a==='row-movement'){const row=A(d.balances?.rows).find(v=>v.variant_id===id(b.dataset.variant)&&v.warehouse_id===id(b.dataset.warehouse));if(row&&positionActive(row))movement({...d,selected:row,item:{unit:row.unit,precision:row.precision,name:row.item_name},variant:{sku:row.sku},warehouse:{name:row.warehouse}},current)}else if(a==='receipt-placement'&&A(d.journal?.rows).some(v=>v.id===x&&v.kind==='receipt'&&!v.reversed_by))receiptPlacementDialog(x);else if(a==='reverse')reverse(A(d.journal?.rows).find(v=>v.id===x),current);else if(a==='add-item'||a==='edit-item')metadata('item',d.items.find(v=>v.id===x),d,current);else if(a==='add-warehouse'||a==='edit-warehouse')metadata('warehouse',d.warehouses.find(v=>v.id===x),d,current);else if(a==='add-variant'||a==='edit-variant')metadata('variant',d.variants.find(v=>v.id===x),d,current)})}
function formDialog(title,body,save,mount){
 const formId='inv-dialog-form';modal({title:T(title),body:`<form class="inv-form" id="${formId}">${body}<div class="inv-error" role="alert" hidden></div></form>`,footer:`<button class="btn ghost" data-close>${H('cancel')}</button><button class="btn" form="${formId}" type="submit">${H(save)}</button>`,onMount:bg=>{const f=bg.querySelector('form'),submit=bg.querySelector('[type=submit]'),err=f.querySelector('.inv-error');mount(f,submit,err,bg)}})
}
function showError(el,message){el.hidden=false;el.textContent=String(message)}
const errorKeys={inventory_allocated:'allocatedError',inventory_stale:'conflict',inventory_unknown:'notKnown',inventory_duplicate:'errorDuplicate',inventory_archived:'errorArchived',inventory_balance:'errorBalance',inventory_not_reversible:'errorReverse',inventory_quantity:'invalidQuantity',inventory_invalid:'errorInvalid',inventory_precision:'invalidQuantity',inventory_request_conflict:'conflict',inventory_not_found:'conflict'}
const userError=e=>e?.data?.code?T(errorKeys[e.data.code]||'errorInvalid'):e?.status?T(e.status===403?'noAccess':'failed'):e?.message||T('errorInvalid')
function ordinaryForm(f,submit,err,current,handler){f.addEventListener('submit',async e=>{e.preventDefault();if(!current()||submit.disabled)return;err.hidden=true;submit.disabled=true;try{await handler(new FormData(f));if(current()&&f.isConnected){closeModal();toast(T('saved'));inventoryView()}}catch(error){if(f.isConnected){showError(err,userError(error));submit.disabled=false}}})}
function metadata(kind,x,d,current){const editing=!!x;
 const archived=editing?field('archiveHint',selector('archived',option('false',T('active'),String(!!x.archived))+option('true',T('archived'),String(!!x.archived)))):'';
 let body='';if(kind==='item')body=field('article',input('article',x?.article,'required maxlength="80" '+(editing?'readonly':'')))+field('name',input('name',x?.name,'required maxlength="160"'))+field('kind',selector('kind',options(kinds,x?.kind||'product')))+field('source',selector('supply_mode',options(sources,x?.supply_mode||'unspecified')))+field('unit',selector('unit',options(units,x?.unit||'piece'),editing?'disabled':''))+field('precision',selector('precision',[0,1,2,3].map(p=>option(p,p,x?.precision||0)).join(''),editing?'disabled':''))
 else if(kind==='warehouse')body=field('code',input('code',x?.code,'required maxlength="80" '+(editing?'readonly':'')))+field('name',input('name',x?.name,'required maxlength="160"'))
 else body=field('sku',input('sku',x?.sku,'required maxlength="100" '+(editing?'readonly':'')))+(editing?params(x):`<div><strong>${H('params')}</strong><div id="inv-parameters"></div><button class="btn ghost" type="button" id="inv-param-add">${H('addParam')}</button></div>`)
 if(editing)body+=`<p class="inv-notice">${H('immutable')}</p>`+archived;
 formDialog(editing?'edit':kind==='item'?'addItem':kind==='warehouse'?'addWarehouse':'addVariant',body,'save',(f,submit,err)=>{
  if(kind==='item'&&!editing){const update=()=>{const fixed=['piece','pack','set'].includes(f.unit.value);f.precision.disabled=fixed;if(fixed)f.precision.value='0'};f.unit.onchange=update;update()}
  if(kind==='variant'&&!editing){const list=f.querySelector('#inv-parameters'),add=f.querySelector('#inv-param-add');add.onclick=()=>{if(list.children.length>=12)return;const row=document.createElement('div');row.className='inv-param-row';row.innerHTML=field('paramName',input('paramKey','','required maxlength="60"'))+field('paramValue',input('paramValue','','required maxlength="120"'))+`<button class="btn ghost" type="button">${H('remove')}</button>`;row.querySelector('button').onclick=()=>{row.remove();add.disabled=false};list.appendChild(row);add.disabled=list.children.length>=12;row.querySelector('input').focus()}}
  ordinaryForm(f,submit,err,current,async data=>{const get=k=>String(data.get(k)??'').trim();let payload,path;if(kind==='item'){path=P+'/items';payload={name:get('name'),kind:get('kind'),supply_mode:get('supply_mode')};if(!editing)Object.assign(payload,{article:get('article'),unit:get('unit'),precision:n(f.precision.value)})}else if(kind==='warehouse'){path=P+'/warehouses';payload={name:get('name')};if(!editing)payload.code=get('code')}else{path=editing?P+'/variants':P+'/items/'+id(d.item.id)+'/variants';payload={};if(!editing){const parameters=Object.create(null),keys=data.getAll('paramKey'),values=data.getAll('paramValue'),seen=new Set();for(let i=0;i<keys.length;i++){const k=keys[i].trim(),v=values[i].trim(),normal=k.normalize('NFKC').toLowerCase();if(!k||seen.has(normal)||['__proto__','constructor','prototype'].includes(normal))throw Error(T('duplicateParam'));if(!v)throw Error(T('noParamValue'));seen.add(normal);parameters[k]=v}Object.assign(payload,{sku:get('sku'),parameters})}}if(editing)await api.put(path+'/'+id(x.id),{...payload,revision:x.revision,archived:get('archived')==='true'});else await api.post(path,payload)})})}
function movement(d,current){const s=d.selected;if(!s||!d.manage)return;const kinds=s.known===true?['receipt','issue','transfer','stocktake']:['opening'];const fixed={warehouse_id:id(s.warehouse_id),variant_id:id(s.variant_id)};let dests=d.warehouses.filter(x=>active(x)&&id(x.id)!==fixed.warehouse_id);
 const body=`<section class="inv-move-context"><h3>${H('movementContext')}</h3><div><strong>${E(d.item.name??s.item_name)} · ${E(d.variant.sku)}</strong><span>${E(d.warehouse.name)}</span></div><dl><div><dt>${H('current')}</dt><dd>${qty(s.quantity_minor,d.item.precision,d.item.unit)}</dd></div>${s.known?`<div><dt>${H('movementAllocated')}</dt><dd>${qty(s.unassigned_minor,d.item.precision,d.item.unit)}</dd></div>`:''}</dl></section><section class="inv-move-fields">${field('movement',selector('kind',kinds.map(k=>option(k,k==='transfer'?t('warehouse-transfers.oldInstant','Ordinary confirmed movement'):label(k),kinds[0])).join('')))}<p class="inv-muted">${H(s.known?'movementTypeHelp':'knownHint')}</p><div id="inv-destination" hidden>${field('destination',selector('destination',option(0,T('select'),0)+dests.map(x=>option(x.id,x.code+' · '+x.name,0)).join('')))}<p class="inv-muted">${H('transferTargetHelp')}</p><div class="inv-pagination"><button class="btn ghost" type="button" id="inv-dest-prev">${H('previous')}</button><span id="inv-dest-page"></span><button class="btn ghost" type="button" id="inv-dest-next">${H('next')}</button></div><div id="inv-dest-balance" class="inv-muted" role="status"></div><p class="inv-notice">${esc(t('warehouse-transfers.instantWarning','Record the same consignment only once.'))}</p></div><label class="inv-field" for="inv-quantity"><span id="inv-quantity-label">${H(s.known?'quantityUnit':'actualUnit',{unit:label(d.item.unit)})}</span>${input('quantity','','id="inv-quantity" required inputmode="decimal" maxlength="18" autocomplete="off" aria-describedby="inv-precision inv-impact"')}</label><p class="inv-muted" id="inv-precision">${H('precision')}: ${d.item.precision}</p><div class="inv-move-impact" id="inv-impact" role="status">${H('movementInvalidQuantity')}</div>${field('reason','<textarea class="input" name="reason" required maxlength="500" rows="3" aria-describedby="inv-reason-help"></textarea>')}<p class="inv-muted" id="inv-reason-help">${H('movementReasonHelp')}</p></section><p class="inv-muted">${H('confirmHint')} ${H('movementEffect')}</p>`
 formDialog('newMovement',body,'record',(f,submit,err)=>{let dest=null,seq=0;const box=f.querySelector('#inv-destination'),destLabel=f.querySelector('#inv-dest-balance'),prev=f.querySelector('#inv-dest-prev'),next=f.querySelector('#inv-dest-next'),pageLabel=f.querySelector('#inv-dest-page');let destPage=state.warehousePage, destTotal=d.warehouseTotal, loadingPage=false;
 function pageButtons(){const max=Math.max(1,Math.ceil(destTotal/pageSize));pageLabel.textContent=T('page',{page:destPage,total:max});prev.disabled=loadingPage||destPage<=1;next.disabled=loadingPage||destPage>=max}
 async function changePage(step){if(loadingPage)return;loadingPage=true;pageButtons();dest=null;try{const result=await api.get(P+'/warehouses?'+qstr({page:destPage+step,page_size:pageSize}));if(!f.isConnected)return;destPage+=step;destTotal=result.total;dests=A(result.rows).filter(x=>active(x)&&id(x.id)!==fixed.warehouse_id);f.destination.innerHTML=option(0,T('select'),0)+dests.map(x=>option(x.id,x.code+' · '+x.name,0)).join('');await update()}catch(e){if(f.isConnected)destLabel.textContent=userError(e)}finally{loadingPage=false;pageButtons()}}
 prev.onclick=()=>changePage(-1);next.onclick=()=>changePage(1);pageButtons();
 async function update(){const v=++seq;dest=null;f.querySelector('#inv-quantity-label').textContent=T(['opening','stocktake'].includes(f.kind.value)?'actualUnit':'quantityUnit',{unit:label(d.item.unit)});box.hidden=f.kind.value!=='transfer';f.destination.disabled=box.hidden;f.destination.required=!box.hidden;if(box.hidden)return;destLabel.textContent='';if(!id(f.destination.value))return;destLabel.textContent=T('loading');try{const p=await position(id(f.destination.value),fixed.variant_id);if(v!==seq||!f.isConnected)return;dest=p;destLabel.textContent=p.known===true?T('current')+': '+minorText(p.quantity_minor,d.item.precision,shopLocale().startsWith('ru')?',':'.')+' '+label(d.item.unit):T('destinationUnknown')}catch(e){if(v===seq&&f.isConnected)destLabel.textContent=userError(e)}}
 const impact=f.querySelector('#inv-impact');const preview=()=>{const kind=f.kind.value,value=parseMinor(f.quantity.value,d.item.precision);if(value===null||(['receipt','issue','transfer'].includes(kind)&&!value)){impact.textContent=T('movementInvalidQuantity');return}if(['issue','transfer'].includes(kind)&&value>(s.unassigned_minor??s.unpacked_minor)||kind==='stocktake'&&s.known&&value<s.quantity_minor-(s.unassigned_minor??s.unpacked_minor)){impact.textContent=T(value>s.quantity_minor&&['issue','transfer'].includes(kind)?'tooMuch':'allocatedError');return}const change=kind==='receipt'?s.quantity_minor+value:['issue','transfer'].includes(kind)?s.quantity_minor-value:value;if(!Number.isSafeInteger(change)||change<0||change>MAX_MINOR){impact.textContent=T('invalidQuantity');return}const k={receipt:'progressReceipt',issue:'progressIssue',transfer:'progressTransfer',stocktake:'progressStocktake',opening:'progressOpening'}[kind];impact.innerHTML=`<strong>${H(k)}</strong><span>${qty(change,d.item.precision,d.item.unit)}</span>`};f.quantity.addEventListener('input',preview);f.kind.onchange=()=>{update();preview()};f.destination.onchange=update;update();preview();documentForm(f,submit,err,current,async()=>{const kind=f.kind.value,value=parseMinor(f.quantity.value,d.item.precision);if(value===null||(['receipt','issue','transfer'].includes(kind)&&value===0))throw Error(T('invalidQuantity'));if(['issue','transfer'].includes(kind)&&value>(s.unassigned_minor??s.unpacked_minor))throw Error(T(value>s.quantity_minor?'tooMuch':'allocatedError'));if(kind==='stocktake'&&s.known&&value<s.quantity_minor-(s.unassigned_minor??s.unpacked_minor))throw Error(T('allocatedError'));const reason=f.reason.value.trim();if(!reason)throw Error(T('invalid'));let line={...fixed,quantity_minor:value,revision:s.revision};if(kind==='transfer'){if(loadingPage||!dest||dest.known!==true||id(f.destination.value)!==id(dest.warehouse_id))throw Error(T('destinationUnknown'));if(id(f.destination.value)===fixed.warehouse_id)throw Error(T('transferSame'));line={from_warehouse_id:fixed.warehouse_id,to_warehouse_id:id(f.destination.value),variant_id:fixed.variant_id,quantity_minor:value,from_revision:s.revision,to_revision:dest.revision}}return {kind,reason,lines:[line]}} , P+'/documents')})}
function reverse(doc,current){if(!doc)return;formDialog('reverse',`<p class="inv-notice">${H('reverseHint')}</p><strong>${E(doc.number)} · ${E(label(doc.kind))}</strong>${field('reason','<textarea class="input" name="reason" required maxlength="500" rows="3"></textarea>')}`,'reverse',(f,submit,err)=>documentForm(f,submit,err,current,async()=>{const keys=new Map();for(const line of A(doc.lines))keys.set(id(line.warehouse_id)+':'+id(line.variant_id),line);const lines=await Promise.all([...keys.values()].map(async l=>{const p=await position(id(l.warehouse_id),id(l.variant_id));if(!p.known)throw Error(T('notKnown'));return {warehouse_id:id(l.warehouse_id),variant_id:id(l.variant_id),revision:p.revision}}));if(!f.reason.value.trim())throw Error(T('invalid'));return {reason:f.reason.value.trim(),lines}},P+'/documents/'+id(doc.id)+'/reverse'))}
// Freeze the body once sent. An ambiguous network/5xx outcome can only retry the same UUID/body.
function documentForm(f,submit,err,current,make,path){let pending=null;const freeze=()=>{for(const control of f.querySelectorAll('input,select,textarea,button'))control.disabled=true};f.addEventListener('submit',async e=>{e.preventDefault();if(!current()||submit.disabled)return;submit.disabled=true;err.hidden=true;try{if(!pending){const draft=await make();if(!current()||!f.isConnected)return;pending={...draft,request_id:requestId()};freeze()}const result=await api.post(path,pending);if(current()&&f.isConnected){closeModal();toast(T('documentExists'));state.tab='journal';state.journalPage=1;inventoryView();if(pending.kind==='receipt'&&result?.document?.kind==='receipt')receiptPlacementDialog(result.document.id,{justReceived:true})}}catch(error){if(!f.isConnected)return;if(!pending){showError(err,userError(error));submit.disabled=false}else if(error.status>=400&&error.status<500){showError(err,userError(error));submit.disabled=true}else{showError(err,T('uncertain'));submit.textContent=T('retry');submit.disabled=false}}})}
