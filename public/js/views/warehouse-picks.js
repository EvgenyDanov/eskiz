import {api,$,esc,shopLocale,setPage,routeToken,routeIsCurrent,modal,closeModal,toast,fmtDate,fmtTime} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'

const en={
 title:'Warehouse picking',myTasks:'My warehouse tasks',intro:'Reserve recorded stock in a specific bin and assign the picking task. This is not a stock issue.',staffIntro:'Your assigned picking tasks. Open a task, go to the indicated bin and record the actual quantity picked.',back:'All picking tasks',toDemand:'Back to job demand',refresh:'Refresh',loading:'Loading…',failed:'Could not load. Refresh and retry.',none:'No picking tasks yet.',open:'Open',closed:'Closed',all:'All',status:'Status',order:'Order',sku:'SKU',warehouse:'Warehouse',assignee:'Assigned to',requested:'Requested',reserved:'Reserved remaining',picked:'Picked',shortage:'Shortage',released:'Released',packed:'Already in handling units',need:'Demand remaining to reserve',noFree:'No free stock in suggested bins. Unassigned warehouse stock cannot be reserved in a bin.',reserveTitle:'Reserve and assign',reserveHint:'Choose one warehouse, enter quantities against the specific bins, and assign an employee. Nothing changes until you confirm.',select:'Choose…',reason:'Comment / reason',quantity:'Quantity',available:'Free quantity in bin',confirmReserve:'Confirm reservation',partial:'Allow a partial reservation (requested quantity not fully covered)',partialWarning:'The remainder is not reserved. Review the shortage separately.',selected:'Total selected',previewUnavailable:'The demand is unavailable or closed. Existing tasks remain visible.',invalid:'Check the warehouse, employee, quantities, precision and reason.',conflict:'Stock, demand or task has changed. Close this form and refresh before retrying.',uncertain:'Result uncertain. Retry the identical request below; do not create another operation.',retry:'Retry identical request',saved:'Saved',previous:'Previous',next:'Next',page:'Page {page} of {total}',pick:'Confirm actual pick',pickHint:'This records the actual quantity removed from this bin and transferred into a handling unit. The physical warehouse total does not change.',actual:'Actual quantity picked',shortageHint:'If you picked less than requested, the remaining reservation on this line will be released as a shortage. Enter a reason.',release:'Release remaining reservation',releaseHint:'Only the remaining reservation is released. Already picked goods stay in their handling units.',reassign:'Reassign task',confirm:'Confirm',cancel:'Cancel',bin:'Storage bin',openBin:'Open bin',openUnit:'Open handling unit',unitCode:'Handling unit code',noUnit:'No handling unit created',done:'Line completed',task:'Picking task',lines:'Pick by bin',history:'History',emptyHistory:'No recorded history.',managerOnly:'Only managers create or reassign picking tasks.',pickOnlyAssigned:'Only the assigned employee can confirm picking.',noEmployees:'No eligible employees for this task.',requestLeft:'Unreserved balance of this demand',useSuggested:'Fill suggested quantities',details:'Open task',chooseWarehouse:'Choose a warehouse',confirmExact:'Review the selected bins and quantity before confirming.',allDemand:'Tasks for this demand',backJob:'Job workspace',history_pick:'Picked',history_release:'Released',history_reassign:'Reassigned',history_reserve:'Reserved',lineLimit:'Select no more than 100 distinct bins per task.',existingUnit:'Handling unit',newUnit:'Create a new handling unit',sourceClosed:'The source demand is closed. Picking is blocked; a manager can release the reservation.',binPage:'Bin page {page} of {total}'
}
Object.assign(en,{conflictPick:'Stock, demand or task has changed. Close this form and refresh. Do not pick goods again; verify the quantity already picked before confirming.',assignCustom:'Assign custom-workspace employee',reservationScope:'Where and how much',binsSection:'Choose stock locations',assignSection:'Assign the task',requestQtyUnit:'Quantity to reserve ({unit})',quantityUnit:'To pick ({unit})',actualQtyUnit:'Actual quantity picked ({unit})',missingQty:'Not reserved: {quantity}',selectedOf:'Selected {selected} of {requested}',reviewReady:'All requested quantity selected. Confirm the employee and reason.',pickShort:'Shortage after this pick: {quantity}',pickFull:'The whole reserved line will be picked.',pickInvalid:'Enter a quantity from zero to the reserved amount.',unitNone:'No handling unit is needed for zero quantity.'})
const T=(k,p)=>k==='replacementLinked'?t('quarantine.replacementOriginalLinked','All replacements for original requirement',p):t('warehouse-picks.'+k,en[k]??k,p),H=(k,p)=>esc(T(k,p)),E=x=>esc(x??'')
const BASE='/api/picking',ROUTE='#/warehouse-picks'
const uid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x)
const arr=x=>Array.isArray(x)?x:[]
const unit=x=>t('inventory.'+x,String(x??''))
const num=(n,p)=>minorText(n,p,shopLocale().startsWith('ru')?',':'.')??'—'
const qty=(n,d)=>num(n,d.precision)+' '+unit(d.unit)
const query=x=>new URLSearchParams(Object.entries(x).filter(([,v])=>v!==undefined&&v!==null&&v!=='')).toString()
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const option=(v,s,selected)=>`<option value="${E(v)}"${String(v)===String(selected)?' selected':''}>${E(s)}</option>`
const btn=(k,a,extra='',primary=false)=>`<button type="button" class="btn ${primary?'':'ghost'}" data-pk-action="${a}" ${extra}>${H(k)}</button>`
const link=x=>ROUTE+'/'+encodeURIComponent(x)
function styles(){if(!$('#warehouse-picks-css')){const el=document.createElement('link');el.id='warehouse-picks-css';el.rel='stylesheet';el.href='/css/warehouse-picks.css';document.head.append(el)}}
function metrics(d,pairs){return '<dl class="pk-metrics">'+pairs.map(([label,n])=>`<div><dt>${H(label)}</dt><dd>${E(qty(n,d))}</dd></div>`).join('')+'</dl>'}
function stats(d){return metrics(d,[['requested',d.requested_minor],['reserved',d.reserved_minor],['picked',d.picked_minor],['shortage',d.shortage_minor],['released',d.released_minor]])}
function pager(p){return p.pages>1?`<div class="pk-actions">${btn('previous','page','data-page="'+(p.page-1)+'" '+(p.page<=1?'disabled':''))}<small>${H('page',{page:p.page,total:p.pages})}</small>${btn('next','page','data-page="'+(p.page+1)+'" '+(p.page>=p.pages?'disabled':''))}</div>`:''}
function submitRequest(form,button,error,make,url,current,done,conflictKey='conflict'){
 let pending=null
 form.addEventListener('submit',async e=>{e.preventDefault();if(button.disabled||!current())return
  error.hidden=true
  if(!pending)try{pending={...make(),request_id:requestId()}}catch{error.textContent=T('invalid');error.hidden=false;return}
  button.disabled=true;form.querySelector('fieldset').disabled=true
  try{const answer=await api.post(url,pending);if(current()&&form.isConnected){toast(T('saved'));done(answer)}}catch(e){
   if(!current()||!form.isConnected)return
   if(!e.status||e.status>=500){error.textContent=T('uncertain');button.textContent=T('retry')}
   else{pending=null;error.textContent=T(e.status===409?conflictKey:'invalid');button.textContent=button.dataset.original;if(e.status===409){error.hidden=false;return}form.querySelector('fieldset').disabled=false}
   error.hidden=false;button.disabled=false
  }
 })
}
const taskLink=d=>`<a class="btn ghost" href="${link(d.uid)}">${H('details')}</a>`
const membersOptions=(members,selected)=>option('',T('select'))+arr(members).map(m=>option(m.id,m.name,selected)).join('')
const taskHeader=d=>`<div class="pk-title"><div><p class="pk-eyebrow">${H('order')}: ${E(d.job_number)}</p><h2>${E(d.item_name)}</h2><p>${E(d.sku)} · ${E(d.warehouse)} · ${E(d.assigned_name)}</p></div><span class="pk-status ${d.status==='open'?'is-open':''}">${H(d.status)}</span></div>`
let visit=0
export async function warehousePicksView(raw=''){
 styles();const tok=routeToken(),ticket=++visit,current=()=>routeIsCurrent(tok)&&ticket===visit,root=$('#view')
 const df=new URLSearchParams(location.hash.split('?')[1]||'').get('demand'),demand=uid(df)?df:''
 let page=1,loadSeq=0,status=''
 setPage(T('title'),`<a class="btn ghost" href="${ROUTE}">${H('back')}</a><button type="button" class="btn ghost" id="pk-refresh">${H('refresh')}</button>`)
 async function render(){
  const seq=++loadSeq;root.innerHTML=`<section class="pk"><p role="status">${H('loading')}</p></section>`
  try{
   if(raw){
    const data=await api.get(BASE+'/tasks/'+encodeURIComponent(raw));if(!current()||seq!==loadSeq)return
    detail(root,data,current,render)
   }else{
    const data=await api.get(BASE+'/tasks?'+query({demand_uid:demand,status,page,page_size:20}));if(!current()||seq!==loadSeq)return
    root.innerHTML=`<main class="pk"><header><h1>${H(data.can_manage?'title':'myTasks')}</h1><p>${H(data.can_manage?'intro':'staffIntro')}</p></header>${demand?'<section class="pk-card" id="pk-create"><p role="status">'+H('loading')+'</p></section>':''}<section class="pk-card"><div class="pk-title"><h2>${H(demand?'allDemand':data.can_manage?'title':'myTasks')}</h2><label>${H('status')} <select id="pk-status-filter">${option('',T('all'),status)+option('open',T('open'),status)+option('closed',T('closed'),status)}</select></label></div><div class="pk-list">${arr(data.rows).map(d=>'<article class="pk-task">'+taskHeader(d)+stats(d)+taskLink(d)+'</article>').join('')||'<p>'+H('none')+'</p>'}</div>${pager(data)}</section></main>`
    root.querySelector('#pk-status-filter').onchange=e=>{status=e.target.value;page=1;render()}
    root.querySelector('.pk').onclick=e=>{const b=e.target.closest('[data-pk-action="page"]');if(b&&!b.disabled){page=Number(b.dataset.page);render()}}
    if(demand){
     const slot=root.querySelector('#pk-create')
     if(data.can_manage)await createForm(slot,demand,current,render)
     else slot.innerHTML=`<p>${H('managerOnly')}</p>`
    }
   }
  }catch{if(current()&&seq===loadSeq)root.innerHTML=`<section class="pk pk-card"><p role="alert">${H('failed')}</p><a class="btn ghost" href="${ROUTE}">${H('back')}</a></section>`}
 }
 $('#pk-refresh').onclick=render
 await render()
}

async function createForm(slot,demand,current,refresh){
 let p,members
 const alive=()=>current()&&slot.isConnected
 try{[p,{members}]=await Promise.all([api.get('/api/storage/pick-preview?'+query({demand_uid:demand})),api.get(BASE+'/members')]);if(!alive())return}
 catch{if(alive())slot.innerHTML=`<p>${H('previewUnavailable')}</p>`;return}
 const d=p.demand,remaining=Math.max(0,p.requested_minor-p.in_handling_minor-(p.reserved_minor??0)-(p.replacement_linked_minor??0))
 slot.innerHTML=`<h2>${H('reserveTitle')}</h2><p>${H('reserveHint')}</p><p><strong>${E(d.item_name)} · ${E(d.sku)}</strong></p>${metrics(d,[['requested',p.requested_minor],['packed',p.in_handling_minor],['reserved',p.reserved_minor??0],['replacementLinked',p.replacement_linked_minor??0],['need',remaining]])}${remaining<=0?'':`<form class="pk-form"><fieldset><section class="pk-form-step"><h3>${H('reservationScope')}</h3><div class="pk-grid pk-reserve-scope"><label>${H('warehouse')}<select name="warehouse" required>${option('',T('select'))+arr(p.warehouses).map(w=>option(w.id,w.name+' · '+w.code)).join('')}</select></label><label>${H('requestQtyUnit',{unit:unit(d.unit)})}<input name="requested" value="${E(num(remaining,d.precision))}" inputmode="decimal" maxlength="18" required></label></div></section><section class="pk-form-step"><h3>${H('binsSection')}</h3><div class="pk-bin-list" id="pk-reserve-lines"><p>${H('chooseWarehouse')}</p></div><div class="pk-reserve-summary"><p id="pk-total" role="status">${H('selected')}: ${E(qty(0,d))}</p><p id="pk-shortage" hidden></p><label class="pk-check" id="pk-partial-box" hidden><input name="partial" type="checkbox" disabled>${H('partial')}</label></div></section><section class="pk-form-step"><h3>${H('assignSection')}</h3><div class="pk-grid"><label>${H('assignee')}<select name="assigned" required>${membersOptions(members)}</select></label><label>${H('reason')}<input name="reason" maxlength="500" required></label></div><p class="pk-note">${H('confirmExact')}</p></section></fieldset><p role="alert" hidden></p><button class="btn pk-reserve-submit" type="submit" data-original="${H('confirmReserve')}" disabled>${H('confirmReserve')}</button></form>`}`
 const f=slot.querySelector('form');if(!f)return
 const panel=f.querySelector('#pk-reserve-lines'),total=f.querySelector('#pk-total'),save=f.querySelector('[type=submit]')
 let lines=[],seq=0,busy=false,binPage=1,selectedValues=new Map()
 const selections=()=>arr(lines).flatMap((l,i)=>{const v=parseMinor(selectedValues.get(i)??'0',d.precision);if(v===null||v<0||v>l.available_minor)throw Error('invalid');return v>0?[{location_uid:l.location.uid,quantity_minor:v,stock_revision:l.stock_revision}]:[]})
 const state=()=>{const req=parseMinor(f.elements.requested.value,d.precision),chosen=selections(),sum=chosen.reduce((n,x)=>n+x.quantity_minor,0);if(!Number.isSafeInteger(sum))throw Error('invalid');return {req,chosen,sum}}
 const partial=f.elements.partial,partialBox=f.querySelector('#pk-partial-box'),shortage=f.querySelector('#pk-shortage');function update(){try{const {req,sum,chosen}=state(),isPartial=!!req&&sum>0&&sum<req;total.textContent=req?T('selectedOf',{selected:qty(sum,d),requested:qty(req,d)}):T('selected')+': '+qty(sum,d);shortage.hidden=!isPartial;shortage.textContent=isPartial?T('missingQty',{quantity:qty(req-sum,d)})+' · '+T('partialWarning'):'';partialBox.hidden=!isPartial;partial.disabled=!isPartial;if(!isPartial)partial.checked=false;save.disabled=busy||chosen.length>100||!f.elements.warehouse.value||!f.elements.assigned.value||!f.elements.reason.value.trim()||!req||req>remaining||sum<=0||sum>req||sum<req&&!partial.checked}catch{save.disabled=true;total.textContent=T('invalid');shortage.hidden=true;partialBox.hidden=true;partial.disabled=true;partial.checked=false}}
 f.addEventListener('input',e=>{if(e.target.hasAttribute('data-pk-qty')){selectedValues.set(Number(e.target.dataset.pkQty),e.target.value);partial.checked=false}if(e.target===f.elements.requested)partial.checked=false;update()});f.addEventListener('change',update)
 f.elements.warehouse.onchange=async()=>{const ticket=++seq,id=f.elements.warehouse.value;lines=[];selectedValues.clear();partial.checked=false;binPage=1;busy=true;update();panel.innerHTML=`<p>${H(id?'loading':'chooseWarehouse')}</p>`;if(!id){busy=false;update();return}
  try{const result=await api.get('/api/storage/pick-preview?'+query({demand_uid:demand,warehouse_id:id,include_all:1}));if(!alive()||ticket!==seq)return
   lines=arr(result.lines).filter(l=>String(l.location.warehouse_id)===id)
   renderBins()
  }catch{if(alive()&&ticket===seq)panel.innerHTML=`<p role="alert">${H('failed')}</p>`}
  finally{if(alive()&&ticket===seq){busy=false;update()}}
 }
 function renderBins(){const per=25,max=Math.max(1,Math.ceil(lines.length/per)),offset=(binPage-1)*per
  panel.innerHTML=lines.length?`<p>${H('lineLimit')}</p><div class="pk-actions">${btn('useSuggested','suggest')}</div>`+lines.slice(offset,offset+per).map((l,j)=>{const i=offset+j;return `<article class="pk-bin"><div><a href="#/storage/${E(l.location.uid)}">${E(l.location.path)}</a><small>${H('available')}: ${E(qty(l.available_minor,d))}</small></div><label>${H('quantityUnit',{unit:unit(d.unit)})}<input inputmode="decimal" maxlength="18" value="${E(selectedValues.get(i)??'0')}" data-pk-qty="${i}" aria-label="${H('quantityUnit',{unit:unit(d.unit)})} · ${E(l.location.path)}"></label></article>`}).join('')+(max>1?`<div class="pk-actions">${btn('previous','bin-page','data-page="'+(binPage-1)+'" '+(binPage<=1?'disabled':''))}<small>${H('binPage',{page:binPage,total:max})}</small>${btn('next','bin-page','data-page="'+(binPage+1)+'" '+(binPage>=max?'disabled':''))}</div>`:''):`<p>${H('noFree')}</p>`
  }
 panel.onclick=e=>{const b=e.target.closest('button[data-pk-action]');if(!b)return
  if(b.dataset.pkAction==='bin-page'){binPage=Number(b.dataset.page);renderBins();return}
  if(b.dataset.pkAction!=='suggest')return
  let left=parseMinor(f.elements.requested.value,d.precision);if(!left||left>remaining)return
  selectedValues.clear();partial.checked=false;lines.slice(0,100).forEach((l,i)=>{const n=Math.min(left,l.quantity_minor,l.available_minor);selectedValues.set(i,num(n,d.precision));left-=n});renderBins();update()
 }
 submitRequest(f,save,f.querySelector('[role=alert]'),()=>{const {req,chosen,sum}=state();if(!req||req>remaining||chosen.length>100||!sum||sum>req||sum<req&&!f.elements.partial.checked||busy)throw Error('invalid')
  return {demand_uid:demand,warehouse_id:Number(f.elements.warehouse.value),assigned_id:Number(f.elements.assigned.value),requested_minor:req,allow_partial:f.elements.partial.checked,reason:f.elements.reason.value.trim(),lines:chosen}
 },BASE+'/tasks',alive,a=>{if(uid(a.task?.uid))location.hash=link(a.task.uid);else refresh()})
}
function detail(root,data,current,refresh){
 const d=data.task,manage=data.can_manage===true,canPick=d.can_pick===true&&d.source_open!==false,open=d.status==='open',customOwner=manage&&open&&d.source_open===true&&window.__me?.authed===true&&window.__me?.is_owner===true&&window.__me?.custom_access_admin===true
 root.innerHTML=`<main class="pk"><section class="pk-card">${taskHeader(d)}${stats(d)}<div class="pk-actions">${manage&&uid(d.demand_uid)?`<a class="btn ghost" href="${ROUTE}?demand=${E(d.demand_uid)}">${H('allDemand')}</a>`:''}${manage&&open?btn('reassign','reassign')+btn('release','release'):''}${customOwner&&uid(d.uid)?`<a class="btn ghost" href="#/team/roles/picking/${E(d.uid)}" data-pk-custom-assignment>${H('assignCustom')}</a>`:''}</div>${open&&d.source_open===false?'<p class="pk-note">'+H('sourceClosed')+'</p>':''}${open&&d.source_open!==false&&!canPick?`<p class="pk-note">${H('pickOnlyAssigned')}</p>`:''}</section><section class="pk-card"><h2>${H('lines')}</h2><div class="pk-list">${arr(d.lines).map(l=>`<article class="pk-task"><div class="pk-title"><div><p class="pk-eyebrow">${H('bin')}</p><h3>${E(l.path)}</h3><p>${E(l.name)} · ${E(d.sku)}</p></div><a class="btn ghost" href="#/storage/${E(l.location_uid)}">${H('openBin')}</a></div>${metrics(d,[['requested',l.quantity_minor],['reserved',l.reserved_minor],['picked',l.picked_minor],['shortage',l.shortage_minor],['released',l.released_minor]])}${l.unit_code?`<p class="pk-unit"><strong>${H('unitCode')}: ${E(l.unit_code)}</strong> ${manage&&uid(l.unit_id)?`<a class="btn ghost" href="#/handling-units/${E(l.unit_id)}">${H('openUnit')}</a>`:''}</p>`:''}${open&&canPick&&l.reserved_minor>0?btn('pick','pick','data-line="'+E(l.uid)+'"',true):l.reserved_minor===0?`<small>${H('done')}</small>`:''}</article>`).join('')}</div></section><section class="pk-card"><h2>${H('history')}</h2><div class="pk-list">${arr(d.history).map(h=>`<article class="pk-history"><b>${H('history_'+h.kind)}</b><span>${E(h.actor??h.actor_name??'')}</span><span>${E(h.reason??'')}</span><small>${E(h.created_at?fmtDate(h.created_at)+' '+fmtTime(h.created_at):'')}</small></article>`).join('')||'<p>'+H('emptyHistory')+'</p>'}</div></section></main>`
 root.querySelector('.pk').onclick=async e=>{const b=e.target.closest('button[data-pk-action]');if(!b||!current())return
  const k=b.dataset.pkAction
  if(k==='pick'&&canPick&&open){const line=arr(d.lines).find(l=>l.uid===b.dataset.line);if(line&&line.reserved_minor>0){b.disabled=true;try{const u=await api.get(BASE+'/tasks/'+d.uid+'/units');if(current())commandDialog(d,line,k,arr(u.units),current,refresh)}catch{if(current())toast(T('failed'),true)}finally{b.disabled=false}}}
  else if(k==='release'&&manage&&open)commandDialog(d,null,k,[],current,refresh)
  else if(k==='reassign'&&manage&&open){b.disabled=true;try{const r=await api.get(BASE+'/members');if(current())commandDialog(d,null,k,r.members,current,refresh)}catch{if(current())toast(T('failed'),true)}finally{b.disabled=false}}
 }
}
function commandDialog(d,l,kind,members,current,refresh){
 const pick=kind==='pick',reassign=kind==='reassign'
 modal({title:T(kind),body:`<form id="pk-command" class="pk-form"><fieldset>${pick?`<p class="pk-note">${H('pickHint')}</p><p><b>${E(l.path)}</b> · ${E(d.sku)}</p><p>${H('reserved')}: ${E(qty(l.reserved_minor,d))}</p><label>${H('actualQtyUnit',{unit:unit(d.unit)})}<input name="actual" inputmode="decimal" required maxlength="18" aria-describedby="pk-actual-preview" value="${E(num(l.reserved_minor,d.precision))}"></label><p id="pk-actual-preview" class="pk-reserve-summary" role="status">${H('pickFull')}</p><label id="pk-unit-wrap">${H('existingUnit')}<select name="unit">${option('',T('newUnit'))+members.map(u=>option(u.id,u.display_code+' · '+qty(u.quantity_minor,d))).join('')}</select></label>`:reassign?`<label>${H('assignee')}<select name="assigned" required>${membersOptions(members,d.assigned_id)}</select></label>`:`<p class="pk-note">${H('releaseHint')}</p>`}<label>${H('reason')}<input name="reason" maxlength="500" required></label></fieldset><p role="alert" hidden></p></form>`,footer:`<button class="btn ghost" data-close>${H('cancel')}</button><button class="btn" type="submit" form="pk-command" data-original="${H('confirm')}">${H('confirm')}</button>`,onMount:bg=>{
  const f=bg.querySelector('form'),save=bg.querySelector('button[form="pk-command"]')
  if(pick){const actual=f.elements.actual,unitSelect=f.elements.unit,wrap=f.querySelector('#pk-unit-wrap'),preview=f.querySelector('#pk-actual-preview'),update=()=>{const q=parseMinor(actual.value,d.precision),valid=q!==null&&q<=l.reserved_minor;preview.textContent=!valid?T('pickInvalid'):q===l.reserved_minor?T('pickFull'):T('pickShort',{quantity:qty(l.reserved_minor-q,d)})+' · '+T('shortageHint');unitSelect.disabled=valid&&q===0;wrap.hidden=valid&&q===0;save.disabled=!valid};actual.addEventListener('input',update);update()}
  submitRequest(f,save,f.querySelector('[role=alert]'),()=>{const b={kind,revision:d.revision,reason:f.elements.reason.value.trim()};if(!b.reason)throw Error('invalid')
   if(pick){const n=parseMinor(f.elements.actual.value,d.precision);if(n===null||n>l.reserved_minor)throw Error('invalid');Object.assign(b,{line_uid:l.uid,line_revision:l.revision,stock_revision:l.stock_revision,quantity_minor:n});if(n>0&&f.elements.unit.value){const u=members.find(u=>String(u.id)===f.elements.unit.value);if(!u)throw Error('invalid');Object.assign(b,{unit_id:u.id,unit_revision:u.revision,custody_revision:u.custody_revision})}}
   if(reassign){if(!f.elements.assigned.value||Number(f.elements.assigned.value)===d.assigned_id)throw Error('invalid');b.assigned_id=Number(f.elements.assigned.value)}
   return b
  },BASE+'/tasks/'+d.uid+'/commands',()=>current()&&f.isConnected,()=>{closeModal();refresh()},pick?'conflictPick':'conflict')
 }})
}
