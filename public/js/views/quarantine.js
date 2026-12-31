import {api,$,esc,shopLocale,setPage,routeToken,routeIsCurrent,modal,closeModal,toast,fmtDate,fmtTime,copyText} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'

const en={
 title:'Defects & quarantine',my:'My defect reports',intro:'Review reported defects, isolate the confirmed quantity and decide whether to repair, return or write it off.',staffIntro:'Report a defect for recorded stock. This does not change stock until a manager confirms the source and quantity.',back:'All reports',refresh:'Refresh',loading:'Loading…',failed:'Could not load. Refresh and retry.',missing:'Report not available.',none:'No matching reports.',report:'Report a defect',reported:'Awaiting acceptance',quarantine:'In quarantine',repair:'Under repair',closed:'Closed',rejected:'Rejected',all:'All',status:'Status',item:'Item / SKU',warehouse:'Warehouse',search:'Search name, article, SKU or barcode',find:'Find',choose:'Choose this SKU',select:'Choose…',noItems:'No matching stock variants.',noWarehouses:'No recorded warehouse positions for this variant.',reason:'Reason / details',qty:'Quantity',reportedQty:'Reported',isolatedQty:'In quarantine',releasedQty:'Returned to available stock',scrappedQty:'Written off',physical:'Recorded physical total',free:'Unassigned',source:'Confirmed stock source',unassigned:'Unassigned warehouse stock',cell:'Storage bin',handling:'Handling unit',sourceHint:'Select the exact recorded stock source. Only quantities not reserved for other operations are eligible. If none contains the entire reported quantity, do not accept this report.',reportHint:'Describe the defect and where you found the goods. Reporting alone does not reserve or remove stock.',acceptHint:'Acceptance moves the reported quantity into quarantine. Physical warehouse stock does not change; the quarantined quantity cannot be issued or allocated.',repairHint:'Record the decision to repair the isolated quantity. It remains in quarantine and unavailable until released or written off.',releaseHint:'Return the confirmed good quantity to unassigned stock in the same warehouse. Physical stock does not change; there is no replacement or automatic return to its original bin/container.',scrapHint:'Write-off reduces the recorded physical stock by this quantity and removes it from quarantine. This is an irreversible stock operation in this screen; check the quantity and reason.',rejectHint:'Reject the unaccepted report only. No stock movement is recorded.',accept:'Accept into quarantine',reject:'Reject report',start_repair:'Mark for repair',release:'Return to available stock',scrap:'Write off',confirm:'Confirm',cancel:'Cancel',invalid:'Check the selected source, amount, precision and reason.',conflict:'Stock or report changed. Close this form and refresh before retrying.',uncertain:'Result uncertain. Retry the identical request below; do not enter another operation.',retry:'Retry identical request',saved:'Saved',previous:'Previous',next:'Next',page:'Page {page} of {total}',open:'Open report',order:'Order',reporter:'Reported by',history:'History',emptyHistory:'No recorded history.',sourceUnavailable:'No eligible source currently contains the full reported quantity.',details:'Report details',scanLabel:'Report code or QR link',scanHelp:'Enter the DEF code or report ID, or scan its QR label. Sign-in is required; opening a report never changes stock.',scanInvalid:'Enter a valid DEF code, report ID or link from this installation.',copy:'Copy report link',copied:'Link copied',id:'Report ID',noOrder:'Not linked to an order',noAuto:'No replacement is created automatically. The manager decides what to do next.',history_report:'Reported',history_accept:'Accepted into quarantine',history_reject:'Rejected',history_start_repair:'Repair decision recorded',history_release:'Released',history_scrap:'Written off',backToSource:'Open original source',notRecorded:'No confirmed warehouse count',qtyHint:'Use the unit and decimal precision of this SKU.',searchResults:'Stock variants',sourceRevision:'Recorded balance revision',writeOffConfirm:'I confirm this quantity must be written off',label:'QR label',downloadLabel:'Download QR label',journalScrap:'Defect write-off',filterSource:'Filter eligible sources by address or code',moreSources:'Showing the first 100 matching sources. Refine the filter to see other sources.',noSourcesMatch:'No sources match this filter.',replacementTitle:'Replacement requirements',replacementIntro:'Create a separate requirement for the same order and exact SKU, only after defective goods have been accepted from an eligible order handling unit. This creates no stock movement, reserve, payment or purchase order.',replacementCreate:'Create replacement requirement',replacementConfirmed:'Confirmed defect quantity',replacementLinked:'Already linked',replacementRemaining:'Not yet linked',replacementAvailable:'Can create now',replacementOriginal:'Original requirement',replacementOriginalLinked:'All replacements for original requirement',replacementOriginalHandling:'Original goods in handling units',replacementOriginalReserved:'Original open reserves',replacementCancelHint:'Cancelled replacement requirements remain counted until reconciliation. Do not create another replacement to bypass a cancelled or fulfilled requirement.',replacementNoRows:'No linked replacement requirements.',replacementOpenDemands:'Open order requirements',replacementReserve:'Reserve from warehouse',replacementSource:'Planned supply source',replacementInactive:'Inactive',replacementNone:'Not eligible for a replacement requirement.',replacementRepairHint:'A repair or return to available stock does not cancel a linked replacement. Reconcile the original order before proceeding.',replacementReason_not_accepted:'The defect has not been accepted into quarantine.',replacementReason_source:'The defect was not accepted from an eligible handling unit belonging to the original order.',replacementReason_original_inactive:'The original job or requirement is inactive, cancelled or unavailable.',replacementReason_chain:'A replacement requirement cannot generate another replacement in this pilot.',replacementReason_limit:'All confirmed defective quantity is already linked to replacements.',replacementReason_headroom:'There is no remaining room in the original requirement after existing handling, reservations and linked replacements.',replacementStaffHint:'Linked requirements only. A manager decides whether a replacement should be created.',replacementStatusOpen:'Open',replacementStatusCancelled:'Cancelled',replacementStatusDetached:'Detached',replacementStatusInactive:'Inactive',replacementReason_record_limit:'This report has reached the maximum linked replacement history. Review it before continuing.'
}
Object.assign(en,{pinnedSource:'Original received container',pinnedSourceHint:'This report is bound to the exact received container. No alternative source is allowed.',pinnedSourceBlocked:'The original container changed. Acceptance is unavailable until manually reconciled; do not choose another source.'})
const T=(k,p)=>t('quarantine.'+k,en[k]??k,p),H=(k,p)=>esc(T(k,p)),E=x=>esc(x??'')
const P='/api/quarantine/reports',R='#/quarantine'
const uid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x)
const posId=x=>/^[1-9]\d*$/.test(String(x))&&Number.isSafeInteger(Number(x))?Number(x):null
const arr=x=>Array.isArray(x)?x:[]
const unit=x=>t('inventory.'+x,String(x??''))
const num=(n,p)=>minorText(n,p,shopLocale().startsWith('ru')?',':'.')??'—'
const qty=(n,d)=>num(n,d.precision)+' '+unit(d.unit)
const query=x=>new URLSearchParams(Object.entries(x).filter(([,v])=>v!==undefined&&v!==null&&v!=='')).toString()
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const link=x=>R+'/'+encodeURIComponent(x)
const opt=(v,s,sel)=>`<option value="${E(v)}"${String(v)===String(sel)?' selected':''}>${E(s)}</option>`
const button=(k,a,extra='',primary=false)=>`<button type="button" class="btn ${primary?'':'ghost'}" data-q-action="${a}" ${extra}>${H(k)}</button>`
function styles(){if(!$('#quarantine-css')){const el=document.createElement('link');el.id='quarantine-css';el.rel='stylesheet';el.href='/css/quarantine.css';document.head.append(el)}}
const metrics=d=>`<dl class="q-metrics">${[['reportedQty',d.reported_minor],['isolatedQty',d.quarantined_minor],['releasedQty',d.released_minor],['scrappedQty',d.scrapped_minor]].map(([k,v])=>`<div><dt>${H(k)}</dt><dd>${E(qty(v,d))}</dd></div>`).join('')}</dl>`
const header=d=>`<div class="q-title"><div><p class="q-eyebrow">${E(d.display_code??'')} · ${d.job_number?H('order')+': '+E(d.job_number):H('noOrder')}</p><h2>${E(d.item_name)}</h2><p>${E(d.sku)} · ${E(d.warehouse)}</p></div><span class="q-status q-status-${E(d.status)}">${H(d.status)}</span></div>`
const pager=(p,key)=>p.pages>1?`<div class="q-actions">${button('previous','page','data-key="'+key+'" data-page="'+(p.page-1)+'" '+(p.page<=1?'disabled':''))}<small>${H('page',{page:p.page,total:p.pages})}</small>${button('next','page','data-key="'+key+'" data-page="'+(p.page+1)+'" '+(p.page>=p.pages?'disabled':''))}</div>`:''
function saveForm(form,save,error,make,url,current,done){
 let pending=null
 form.addEventListener('submit',async e=>{e.preventDefault();if(!current()||save.disabled)return;error.hidden=true
  if(!pending)try{pending={...make(),request_id:requestId()}}catch{error.hidden=false;error.textContent=T('invalid');return}
  save.disabled=true;form.querySelector('fieldset').disabled=true
  try{const response=await api.post(url,pending);if(current()&&form.isConnected){toast(T('saved'));done(response)}}catch(e){if(!current()||!form.isConnected)return
   if(!e.status||e.status>=500){error.textContent=T('uncertain');save.textContent=T('retry')}
   else{pending=null;error.textContent=T(e.status===409?'conflict':'invalid');save.textContent=save.dataset.original;if(e.status===409){error.hidden=false;return}form.querySelector('fieldset').disabled=false}
   error.hidden=false;save.disabled=false
  }
 })
}
const footer=(key)=>`<button class="btn ghost" data-close>${H('cancel')}</button><button type="submit" class="btn" form="q-form" data-original="${H(key)}">${H(key)}</button>`
let visit=0
export async function quarantineView(raw=''){
 styles();const ticket=++visit,token=routeToken(),current=()=>routeIsCurrent(token)&&ticket===visit,root=$('#view')
 const params=new URLSearchParams(location.hash.split('?')[1]||''),demand=uid(params.get('demand'))?params.get('demand'):''
 const prefill={warehouse_id:posId(params.get('warehouse')),variant_id:posId(params.get('variant')),demand_uid:demand||undefined}
 let page=1,seq=0,status='',openNew=params.get('new')==='1'
 setPage(T('title'),`<a class="btn ghost" href="${R}">${H('back')}</a><button type="button" class="btn ghost" id="q-refresh">${H('refresh')}</button>`)
 async function render(){const stamp=++seq;root.innerHTML=`<section class="q"><p role="status">${H('loading')}</p></section>`
  try{
   if(raw){const d=await api.get(P+'/'+encodeURIComponent(raw));if(!current()||stamp!==seq)return;detail(root,d,current,render)}
   else{
    const d=await api.get(P+'?'+query({page,page_size:20,status,demand_uid:demand}));if(!current()||stamp!==seq)return
    root.innerHTML=`<main class="q"><header><div class="q-title"><div><h1>${H(d.can_manage?'title':'my')}</h1><p>${H(d.can_manage?'intro':'staffIntro')}</p></div>${button('report','new','id="q-new"',true)}</div></header><section class="q-card"><form id="q-scan" class="q-search"><label>${H('scanLabel')}<input type="search" autocomplete="off" maxlength="240" required></label><button class="btn ghost" type="submit">${H('find')}</button><p class="q-scan-hint">${H('scanHelp')}</p><p role="alert" hidden></p></form><div class="q-title"><h2>${H('back')}</h2><label>${H('status')} <select id="q-status">${['','reported','quarantine','repair','closed','rejected'].map(x=>opt(x,T(x||'all'),status)).join('')}</select></label></div><div class="q-list">${arr(d.rows).map(r=>`<article class="q-row">${header(r)}${metrics(r)}<p>${E(r.reason)}</p><a class="btn ghost" href="${link(r.uid)}">${H('open')}</a></article>`).join('')||'<p>'+H('none')+'</p>'}</div>${pager(d,'reports')}</section></main>`
    root.querySelector('#q-new').onclick=()=>reportDialog(prefill,current,report=>{location.hash=link(report.uid)})
    root.querySelector('#q-status').onchange=e=>{status=e.target.value;page=1;render()}
    root.querySelector('.q').onclick=e=>{const b=e.target.closest('[data-q-action="page"]');if(b&&!b.disabled){page=Number(b.dataset.page);render()}}
    root.querySelector('#q-scan').onsubmit=async e=>{e.preventDefault();const f=e.currentTarget,raw=f.querySelector('input').value.trim(),error=f.querySelector('[role=alert]');let value=raw
     if(!uid(value))try{const u=new URL(raw,location.href);if(u.origin!==location.origin||!u.hash.startsWith(R+'/'))throw Error();value=u.hash.slice(R.length+1)}catch{}
     if(uid(value)){location.hash=link(value);return}
     if(/^DEF-[0-9]{6,16}$/.test(raw)){try{const result=await api.get(P+'/lookup?'+query({code:raw}));if(current()&&f.isConnected&&uid(result.report?.uid))location.hash=link(result.report.uid);return}catch{if(current()&&f.isConnected){error.hidden=false;error.textContent=T('missing')}return}}
     error.hidden=false;error.textContent=T('scanInvalid')
    }
    if(openNew){openNew=false;reportDialog(prefill,current,report=>{location.hash=link(report.uid)})}
   }
  }catch(e){if(current()&&stamp===seq)root.innerHTML=`<section class="q q-card"><p role="alert">${H(e.status===403||e.status===404?'missing':'failed')}</p><a href="${R}" class="btn ghost">${H('back')}</a></section>`}
 }
 $('#q-refresh').onclick=render;await render()
}

function reportDialog(pre,current,done){
 modal({title:T('report'),wide:true,body:`<form id="q-form" class="q-form"><fieldset><p class="q-note">${H('reportHint')}</p><div id="q-search-block"><label>${H('search')}<input type="search" name="search" autocomplete="off" maxlength="120"></label><button class="btn ghost" type="button" id="q-find">${H('find')}</button><div id="q-results"></div></div><div id="q-position" aria-live="polite"></div><label>${H('warehouse')}<select name="warehouse" required>${opt('',T('select'))}</select></label><div id="q-wh-pages"></div><label>${H('qty')}<input name="quantity" inputmode="decimal" maxlength="18" required></label><p>${H('qtyHint')}</p><label>${H('reason')}<textarea name="reason" maxlength="500" required rows="3"></textarea></label></fieldset><p role="alert" hidden></p></form>`,footer:footer('report'),onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('button[form=q-form]'),results=f.querySelector('#q-results'),position=f.querySelector('#q-position'),whpages=f.querySelector('#q-wh-pages')
  let selected=null,warehouses=[],seq=0,search='',busy=false,known=false
  const alive=()=>current()&&f.isConnected
  function ready(){save.disabled=busy||!selected||!known||!f.elements.warehouse.value}
  function clear(){selected=null;known=false;warehouses=[];position.innerHTML='';f.elements.warehouse.innerHTML=opt('',T('select'));whpages.innerHTML='';ready()}
  async function loadSearch(page=1){
   const ticket=++seq;clear();busy=true;ready();results.innerHTML=`<p>${H('loading')}</p>`
   if(!search){results.innerHTML='';busy=false;ready();return}
   try{const p=await api.get('/api/storage/lookup?'+query({q:search,page,page_size:15}));if(!alive()||ticket!==seq)return
    results.innerHTML=p.rows.length?`<div class="q-list">${p.rows.map(v=>`<article class="q-result"><div><b>${E(v.item_name)}</b><small>${E(v.article)} · ${E(v.sku)}</small><small>${E(Object.entries(v.parameters??{}).map(([k,val])=>k+': '+val).join(', '))}</small></div>${button('choose','choose','data-variant="'+E(v.variant_id)+'"')}</article>`).join('')}</div>${pager(p,'products')}`:`<p>${H('noItems')}</p>`
   }catch{if(alive()&&ticket===seq)results.innerHTML=`<p role="alert">${H('failed')}</p>`}finally{if(alive()&&ticket===seq){busy=false;ready()}}
  }
  async function loadWarehouses(id,page=1){
   const ticket=++seq;busy=true;known=false;ready();f.elements.warehouse.innerHTML=opt('',T('select'));position.innerHTML=`<p>${H('loading')}</p>`
   try{const r=await api.get('/api/storage/lookup/'+id+'?'+query({warehouse_page:page,warehouse_page_size:25,page_size:1}));if(!alive()||ticket!==seq)return
    selected=r.variant;warehouses=r.warehouses.rows;position.innerHTML=`<div class="q-note"><b>${E(selected.item_name)} · ${E(selected.sku)}</b><p>${E(unit(selected.unit))}</p></div>`
    f.elements.warehouse.innerHTML=opt('',T('select'))+warehouses.map(w=>opt(w.warehouse_id,w.warehouse_name+' · '+w.warehouse_code)).join('')
    whpages.innerHTML=warehouses.length?pager(r.warehouses,'warehouses'):`<p>${H('noWarehouses')}</p>`
   }catch{if(alive()&&ticket===seq){clear();position.innerHTML=`<p role="alert">${H('failed')}</p>`}}finally{if(alive()&&ticket===seq){busy=false;ready()}}
  }
  async function loadPosition(variant,warehouse,lock=false){
   const ticket=++seq;busy=true;known=false;ready()
   try{const p=await api.get('/api/inventory/position?'+query({variant_id:variant,warehouse_id:warehouse}));if(!alive()||ticket!==seq)return
    if(p.known&&!p.item_archived&&!p.variant_archived&&!p.warehouse_archived){
     selected={variant_id:p.variant_id,item_name:p.item_name,sku:p.sku,unit:p.unit,precision:p.precision};known=true
     position.innerHTML=`<div class="q-note"><b>${E(p.item_name)} · ${E(p.sku)}</b><p>${H('physical')}: ${E(qty(p.quantity_minor,selected))}</p></div>`
     if(lock){f.elements.warehouse.innerHTML=opt(warehouse,p.warehouse,warehouse);results.replaceChildren();if(pre.demand_uid)f.querySelector('#q-search-block').hidden=true}
    }else position.innerHTML=`<p>${H('notRecorded')}</p>`
   }catch{if(alive()&&ticket===seq)position.innerHTML=`<p role="alert">${H('failed')}</p>`}
   finally{if(alive()&&ticket===seq){busy=false;ready()}}
  }
  f.querySelector('#q-find').onclick=()=>{search=f.elements.search.value.trim();loadSearch()}
  f.elements.search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();f.querySelector('#q-find').click()}}
  f.elements.search.oninput=()=>{seq++;busy=false;clear();results.replaceChildren()}
  f.addEventListener('click',e=>{const b=e.target.closest('button[data-q-action]');if(!b)return
   if(b.dataset.qAction==='choose'){results.replaceChildren();loadWarehouses(posId(b.dataset.variant))}
   else if(b.dataset.qAction==='page'){if(b.dataset.key==='products')loadSearch(Number(b.dataset.page));else if(selected)loadWarehouses(selected.variant_id,Number(b.dataset.page))}
  })
  f.elements.warehouse.onchange=()=>{known=false;ready();if(selected&&f.elements.warehouse.value)loadPosition(selected.variant_id,posId(f.elements.warehouse.value))}
  if(pre.demand_uid&&pre.variant_id)f.querySelector('#q-search-block').hidden=true;
  if(pre.variant_id&&pre.warehouse_id)loadPosition(pre.variant_id,pre.warehouse_id,true);else if(pre.variant_id){if(pre.demand_uid)f.querySelector('#q-search-block').hidden=true;loadWarehouses(pre.variant_id)}else ready()
  saveForm(f,save,f.querySelector('[role=alert]'),()=>{const q=parseMinor(f.elements.quantity.value,selected?.precision),reason=f.elements.reason.value.trim(),warehouse_id=posId(f.elements.warehouse.value)
    if(!known||!warehouse_id||!q||!reason||!selected)throw Error('invalid')
    return {variant_id:selected.variant_id,warehouse_id,quantity_minor:q,reason,...(pre.demand_uid?{demand_uid:pre.demand_uid}:{})}
  },P,alive,r=>{closeModal();done(r.report)})
 }})
}
function detail(root,data,current,refresh){
 const d=data.report,manage=data.can_manage===true,active=['quarantine','repair'].includes(d.status)&&d.quarantined_minor>0
 const sourceLink=d.source_uid&&uid(d.source_uid)?(d.source_kind==='cell'?'#/storage/':d.source_kind==='handling'?'#/handling-units/':null):null
 root.innerHTML=`<main class="q"><section class="q-card">${header(d)}${metrics(d)}<p><b>${H('reporter')}:</b> ${E(d.actor)} · ${E(d.created_at?fmtDate(d.created_at)+' '+fmtTime(d.created_at):'')}</p><p><b>${H('reason')}:</b> ${E(d.reason)}</p>${d.source_kind?`<p><b>${H('source')}:</b> ${H(d.source_kind)} ${sourceLink&&(manage||d.source_kind==='cell')?`<a href="${sourceLink+E(d.source_uid)}">${H('backToSource')}</a>`:''}</p>`:''}<div class="q-actions">${manage&&d.status==='reported'?button('accept','accept','',true)+button('reject','reject'):''}${manage&&active?(d.status==='quarantine'?button('start_repair','start_repair','',true):'')+button('release','release')+button('scrap','scrap'):''}</div><p class="q-note">${H('noAuto')}</p></section><section class="q-card" id="q-replacements"><p role="status">${H('loading')}</p></section><section class="q-card"><h2>${H('details')}</h2><p>${H('id')}: <code>${E(d.uid)}</code></p><div class="q-actions">${button('copy','copy')}</div>${uid(d.uid)?`<div class="q-label"><img src="${E(P+'/'+d.uid+'/label.svg')}" alt="${H('label')}"><a href="${E(P+'/'+d.uid+'/label.svg')}" class="btn ghost" download>${H('downloadLabel')}</a></div>`:''}<p>${H('scanHelp')}</p></section><section class="q-card"><h2>${H('history')}</h2><div class="q-list">${arr(d.history).map(h=>`<article class="q-history"><b>${H('history_'+h.kind)}</b><span>${E(h.actor??'')} · ${E(h.created_at?fmtDate(h.created_at)+' '+fmtTime(h.created_at):'')}</span>${h.quantity_minor!=null?`<strong>${E(qty(h.quantity_minor,d))}</strong>`:''}<p>${E(h.reason??'')}</p></article>`).join('')||'<p>'+H('emptyHistory')+'</p>'}</div></section></main>`
 root.querySelector('.q').onclick=async e=>{const b=e.target.closest('[data-q-action]');if(!b||!current())return;const k=b.dataset.qAction
  if(k==='copy'){await copyText(location.origin+'/'+link(d.uid),T('copied'));return}
  if(!manage)return
  if(k==='accept'&&d.status==='reported'){b.disabled=true;try{const sources=await api.get(P+'/'+d.uid+'/sources');if(current())commandDialog(d,k,sources,current,refresh)}catch{if(current())toast(T('failed'),true)}finally{b.disabled=false}}
  else if(k==='scrap'&&active){b.disabled=true;try{const pos=await api.get('/api/inventory/position?'+query({variant_id:d.variant_id,warehouse_id:d.warehouse_id}));if(current()&&pos.known)commandDialog(d,k,{position:pos},current,refresh)}catch{if(current())toast(T('failed'),true)}finally{b.disabled=false}}
  else if(k==='reject'&&d.status==='reported'||k==='start_repair'&&active&&d.status==='quarantine'||k==='release'&&active)commandDialog(d,k,null,current,refresh)
 }
 mountReplacements(root.querySelector('#q-replacements'),d,manage,current,refresh)
}
function commandDialog(d,kind,data,current,refresh){
 const accept=kind==='accept',scrap=kind==='scrap',release=kind==='release',quantity=scrap||release
 const pinned=accept&&data.received_source?data.received_source:null
 const sources=accept?[{kind:'unassigned',label:T('unassigned'),available:data.position?.unassigned_minor,revision:data.position?.revision},...arr(data.cells).map(c=>({kind:'cell',uid:c.uid,label:c.path,available:c.available_minor,revision:c.revision})),...arr(data.units).map(u=>({kind:'handling',uid:u.id,label:u.display_code+(u.location_name?' · '+u.location_name:''),available:u.quantity_minor,revision:u.revision,custody_revision:u.custody_revision}))].filter(x=>Number.isSafeInteger(x.available)&&x.available>=d.reported_minor&&(!pinned||pinned.eligible===true&&x.kind==='handling'&&x.uid===pinned.unit_id)):[]
 const hint=({accept:'acceptHint',reject:'rejectHint',start_repair:'repairHint',release:'releaseHint',scrap:'scrapHint'})[kind]
 modal({title:T(kind),body:`<form id="q-form" class="q-form"><fieldset><p class="q-note ${scrap?'q-warning':''}">${H(hint)}</p><p><b>${E(d.item_name)} · ${E(d.sku)}</b> · ${E(d.warehouse)}</p>${accept?`<p><b>${H('reportedQty')}: ${E(qty(d.reported_minor,d))}</b></p>${pinned?`<p><b>${H('pinnedSource')}:</b> ${E(pinned.display_code)}</p><p class="q-note">${H(pinned.eligible?'pinnedSourceHint':'pinnedSourceBlocked')}</p>`:`<p>${H('sourceHint')}</p>`}${sources.length?`<label>${H('filterSource')}<input type="search" name="sourceFilter" maxlength="160" autocomplete="off"></label><label>${H('source')}<select name="source" required></select></label><p id="q-source-filter-note"></p>`:`<p role="status">${H('sourceUnavailable')}</p>`}`:''}${quantity?`<p>${H('isolatedQty')}: ${E(qty(d.quarantined_minor,d))}</p>${scrap?`<p>${H('physical')}: ${E(qty(data.position.quantity_minor,d))}</p>`:''}<label>${H('qty')}<input name="quantity" inputmode="decimal" maxlength="18" required></label>`:''}<label>${H('reason')}<textarea name="reason" maxlength="500" rows="3" required></textarea></label>${scrap?`<label class="q-check"><input name="confirmScrap" type="checkbox" required>${H('writeOffConfirm')}</label>`:''}</fieldset><p role="alert" hidden></p></form>`,footer:footer('confirm'),onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('button[form=q-form]')
  if(accept&&!sources.length)save.disabled=true
  if(accept&&sources.length){const select=f.elements.source,input=f.elements.sourceFilter,note=f.querySelector('#q-source-filter-note')
   const renderSources=()=>{const q=input.value.normalize('NFKC').trim().toLowerCase(),chosen=select.value,matching=sources.map((x,i)=>({x,i})).filter(({x})=>!q||(T(x.kind)+' '+x.label).normalize('NFKC').toLowerCase().includes(q))
    select.innerHTML=opt('',T('select'))+matching.slice(0,100).map(({x,i})=>opt(i,T(x.kind)+' · '+x.label+' — '+qty(x.available,d),chosen)).join('')
    note.textContent=matching.length>100?T('moreSources'):matching.length?'':T('noSourcesMatch')
   }
   input.oninput=renderSources;renderSources()
  }
  saveForm(f,save,f.querySelector('[role=alert]'),()=>{const reason=f.elements.reason.value.trim();if(!reason)throw Error('invalid')
   const b={kind,revision:d.revision,reason}
   if(accept){const val=f.elements.source?.value,x=val==null||val===''?null:sources[Number(val)];if(!x)throw Error('invalid');Object.assign(b,{source_kind:x.kind,source_revision:x.revision});if(x.uid)b.source_uid=x.uid;if(x.kind==='handling')b.custody_revision=x.custody_revision}
   if(quantity){const q=parseMinor(f.elements.quantity.value,d.precision);if(!q||q>d.quarantined_minor)throw Error('invalid');b.quantity_minor=q;if(scrap){if(!f.elements.confirmScrap.checked)throw Error('invalid');b.position_revision=data.position.revision}}
   return b
  },P+'/'+d.uid+'/commands',()=>current()&&f.isConnected,()=>{closeModal();refresh()})
 }})
}

const sourcesForReplacement=['from_stock','manufactured','purchased']
const supplyLabel=s=>t('production-demands.'+s,s)
const replacementReason={
 quarantine_not_accepted:'replacementReason_not_accepted',replacement_source:'replacementReason_source',replacement_original_inactive:'replacementReason_original_inactive',replacement_chain:'replacementReason_chain',replacement_limit:'replacementReason_limit',replacement_headroom:'replacementReason_headroom',replacement_record_limit:'replacementReason_record_limit'
}
async function mountReplacements(slot,d,manage,current,refresh){
 const alive=()=>current()&&slot.isConnected
 try{
  const data=await api.get(P+'/'+d.uid+'/replacements');if(!alive())return
  const canCreate=manage&&data.can_manage===true&&data.eligible===true&&Number.isSafeInteger(data.available_minor)&&data.available_minor>0
  const rows=arr(data.rows)
  const reason=H(replacementReason[data.reason_code]??'replacementNone')
  // An unrelated defect does not require the employee to see a nonexistent
  // order replacement workflow. Managers see why the action is unavailable.
  if(!manage&&!rows.length&&!data.eligible){slot.remove();return}
  const stats=(pairs)=>`<dl class="q-metrics">${pairs.map(([k,n])=>`<div><dt>${H(k)}</dt><dd>${E(qty(n,d))}</dd></div>`).join('')}</dl>`
  slot.innerHTML=`<h2>${H('replacementTitle')}</h2><p>${H(manage?'replacementIntro':'replacementStaffHint')}</p>${manage||data.eligible?stats([['replacementConfirmed',data.confirmed_minor],['replacementLinked',data.replaced_minor],['replacementRemaining',data.remaining_minor],['replacementAvailable',data.available_minor]]):''}${manage&&posId(data.job_id)?`<details class="q-replacement-original"><summary>${H('replacementOriginal')}</summary>${stats([['replacementOriginal',data.original_requested_minor],['replacementOriginalHandling',data.original_in_handling_minor],['replacementOriginalReserved',data.original_reserved_minor],['replacementOriginalLinked',data.original_linked_minor]])}<a class="btn ghost" href="#/production-demands/job/${posId(data.job_id)}">${H('replacementOpenDemands')}</a></details>`:''}${canCreate?button('replacementCreate','replacement-create','id="q-replacement-create"',true):manage?`<p class="q-note">${reason}</p>`:''}<div class="q-list">${rows.map(r=>`<article class="q-row"><div class="q-title"><div><b>${E(r.number)} · ${E(qty(r.quantity_minor,d))}</b><p>${E(supplyLabel(r.source))}</p></div><span class="q-status q-status-${E(r.status)}">${H(({open:'replacementStatusOpen',cancelled:'replacementStatusCancelled',detached:'replacementStatusDetached',inactive:'replacementStatusInactive'})[r.status]??'replacementStatusInactive')}</span></div>${manage?`<p>${E(r.reason)} · ${E(r.actor??'')} · ${E(r.created_at?fmtDate(r.created_at)+' '+fmtTime(r.created_at):'')}</p><div class="q-actions">${posId(r.job_id??data.job_id)?`<a class="btn ghost" href="#/production-demands/job/${posId(r.job_id??data.job_id)}">${H('replacementOpenDemands')}</a>`:''}${r.status==='open'&&r.source==='from_stock'&&uid(r.uid)?`<a class="btn ghost" href="#/warehouse-picks?demand=${E(r.uid)}">${H('replacementReserve')}</a>`:''}</div>`:''}</article>`).join('')||'<p>'+H('replacementNoRows')+'</p>'}</div>${manage&&rows.length?`<p class="q-note">${H('replacementCancelHint')} ${H('replacementRepairHint')}</p>`:''}`
  if(canCreate)slot.querySelector('#q-replacement-create').onclick=()=>replacementDialog(d,data,current,refresh)
 }catch{if(alive())slot.innerHTML=`<h2>${H('replacementTitle')}</h2><p role="alert">${H('failed')}</p>`}
}
function replacementDialog(d,summary,current,refresh){
 modal({title:T('replacementCreate'),body:`<form id="q-form" class="q-form"><fieldset><p class="q-note">${H('replacementIntro')}</p><p><strong>${E(d.item_name)} · ${E(d.sku)} · ${E(d.job_number)}</strong></p><p>${H('replacementAvailable')}: <b>${E(qty(summary.available_minor,d))}</b></p><label>${H('qty')}<input name="quantity" maxlength="18" inputmode="decimal" required></label><label>${H('replacementSource')}<select name="source" required>${opt('',T('select'))+sourcesForReplacement.map(s=>opt(s,supplyLabel(s))).join('')}</select></label><label>${H('reason')}<textarea name="reason" maxlength="500" rows="3" required></textarea></label><p>${H('replacementRepairHint')}</p></fieldset><p role="alert" hidden></p></form>`,footer:footer('replacementCreate'),onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('button[form=q-form]')
  saveForm(f,save,f.querySelector('[role=alert]'),()=>{const quantity_minor=parseMinor(f.elements.quantity.value,d.precision),source=f.elements.source.value,reason=f.elements.reason.value.trim()
   if(!quantity_minor||quantity_minor>summary.available_minor||!sourcesForReplacement.includes(source)||!reason)throw Error('invalid')
   return {quantity_minor,source,reason}
  },P+'/'+d.uid+'/replacements',()=>current()&&f.isConnected,()=>{closeModal();refresh()})
 }})
}
