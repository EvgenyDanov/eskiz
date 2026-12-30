import {api,esc,modal,closeModal,shopLocale,fmtDate,fmtTime,routeToken,routeIsCurrent} from '../core.js'
import {t} from '../i18n.js'
import {minorText} from '../shared/inventory-quantity.js'
import {downloadWarehouseCsv} from '../shared/warehouse-csv-download.js'
import {cycleCountHistory} from './storage-count-ui.js'
const ROOT='/api/storage/count-report',T=k=>t('storage.countReport.'+k,k),H=k=>esc(T(k)),E=x=>esc(x??'')
const option=(v,label,sel)=>'<option value="'+E(v)+'" '+(String(v)===String(sel)?'selected':'')+'>'+E(label)+'</option>'
const qty=(n,r)=>n==null?'—':E(minorText(n,r.precision,shopLocale().startsWith('ru')?',':'.'))+' '+E(t('inventory.'+r.unit,r.unit))
const stamp=x=>E(fmtDate(x)+' '+fmtTime(x))
const link=uid=>'#/storage/'+encodeURIComponent(uid)
const filters={observations:['all','unresolved','corrected','matched','zero','unknown','revised'],coverage:['all','observed','unobserved']}
const stat=(k,n)=>'<div><small>'+H(k)+'</small><strong>'+E(n)+'</strong></div>'
export function countReportDialog(warehouses,initialWarehouse,restore=null){
 const token=routeToken(),current=()=>routeIsCurrent(token)
 modal({title:T('title'),wide:true,body:'<div class="sl-form sl-count-report"><p class="sl-notice">'+H('intro')+'</p><form id="sl-cr-form"><fieldset><div class="sl-cr-filters"><label>'+H('warehouse')+'<select name="warehouse_id" required>'+warehouses.map(w=>option(w.id,w.code+' · '+w.name+(w.archived?' · '+T('archived'):''),restore?.warehouse_id??initialWarehouse)).join('')+'</select></label><label>'+H('from')+'<input type="date" name="from" value="'+E(restore?.from)+'"></label><label>'+H('to')+'<input type="date" name="to" value="'+E(restore?.to)+'"></label><label>'+H('mode')+'<select name="mode">'+['observations','coverage'].map(k=>option(k,T(k),restore?.mode??'observations')).join('')+'</select></label><label>'+H('filter')+'<select name="filter"></select></label></div><button class="btn" type="submit">'+H('show')+'</button></fieldset></form><p id="sl-cr-error" role="alert" hidden></p><div id="sl-cr-results" aria-live="polite"></div></div>',footer:'<button type="button" class="btn ghost" data-close>'+H('close')+'</button>',onMount:bg=>{
 const root=bg.querySelector('.sl-count-report'),form=root.querySelector('form'),panel=root.querySelector('#sl-cr-results'),err=root.querySelector('#sl-cr-error'),mode=form.elements.mode,filter=form.elements.filter
 let seq=0,loaded=null,page=1,exporting=false
 const alive=ticket=>root.isConnected&&current()&&ticket===seq
 const filterOptions=selected=>{filter.innerHTML=filters[mode.value].map(k=>option(k,T('filter_'+k),selected)).join('')}
 function clear(){seq++;loaded=null;panel.replaceChildren();err.hidden=true}
 filterOptions(restore?.filter??'all')
 mode.onchange=()=>{filterOptions('all');clear()}
 form.addEventListener('change',clear)
 function formQuery(){return {warehouse_id:form.elements.warehouse_id.value,from:form.elements.from.value,to:form.elements.to.value,mode:mode.value,filter:filter.value,page,page_size:25}}
 const pager=d=>d.pages>1?'<div class="sl-actions"><button type="button" class="btn ghost" data-cr-page="'+(d.page-1)+'" '+(d.page<=1?'disabled':'')+'>'+H('previous')+'</button><small>'+E(d.page)+' / '+E(d.pages)+'</small><button type="button" class="btn ghost" data-cr-page="'+(d.page+1)+'" '+(d.page>=d.pages?'disabled':'')+'>'+H('next')+'</button></div>':''
 function render(d){
  const c=d.coverage,s=d.summary
  panel.innerHTML='<p><b>'+E(d.warehouse.code)+' · '+E(d.warehouse.name)+'</b> · '+E(d.period.from)+' — '+E(d.period.to)+' · '+E(d.period.timezone)+'</p><h3>'+H('coverageTitle')+'</h3><div class="sl-cr-stats">'+[['activeCells',c.active_cells],['observedCells',c.observed_cells],['unobservedCells',c.unobserved_cells],['explicitObservations',c.explicit_observations]].map(([k,n])=>stat(k,n)).join('')+'</div><p>'+H('coverageHint')+'</p><h3>'+H('observationsTitle')+'</h3><div class="sl-cr-stats">'+[['pairs',s.latest_pairs],['unresolved',s.unresolved],['corrected',s.corrected],['matched',s.matched],['zero',s.zero],['unknown',s.unknown],['revised',s.revised]].map(([k,n])=>stat(k,n)).join('')+'</div><p class="sl-notice">'+H('historyHint')+'</p>'+
   '<div class="sl-actions"><h3>'+H(d.mode==='coverage'?'coverageList':'observationList')+' · '+E(d.total)+'</h3><button type="button" class="btn ghost" id="sl-cr-export">'+H('export')+'</button></div><p>'+H('exportHint')+'</p>'+
   (d.mode==='coverage'?d.rows.map(r=>'<article class="sl-cr-row"><div><a href="'+E(link(r.uid))+'" data-cr-link><b>'+E(r.path)+'</b></a><small>'+E(r.name)+'</small></div><div><span class="pill '+(r.observations?'green':'yellow')+'">'+H(r.observations?'observed':'unobserved')+'</span><small>'+H('entries')+': '+E(r.observations)+(r.last_observed?' · '+stamp(r.last_observed):'')+'</small></div></article>').join(''):d.rows.map(r=>'<article class="sl-cr-row observation"><div><a href="'+E(link(r.location_uid))+'" data-cr-link><b>'+E(r.path)+'</b></a><small>'+E(r.location_name)+(r.location_archived?' · '+H('archived'):'')+'</small><b>'+E(r.item_name)+' · '+E(r.sku)+'</b><small>'+stamp(r.created_at)+' · '+E(r.actor)+'</small></div><dl>'+[['recorded',r.recorded_minor],['observedQty',r.observed_minor],['difference',r.delta_minor],['physical',r.warehouse_minor]].map(([k,n])=>'<div><dt>'+H(k)+'</dt><dd>'+qty(n,r)+'</dd></div>').join('')+'</dl><div class="sl-cr-outcomes"><span class="pill '+(r.outcome==='unresolved'?'yellow':'green')+'">'+H('outcome_'+r.outcome)+'</span><small>'+H(r.resolution==='record'?'recordOnly':'reconcile')+'</small>'+(!r.warehouse_revision?'<small>'+H('unknownPhysical')+'</small>':'')+(!r.cell_record_before?'<small>'+H('noCellRecord')+'</small>':'')+(r.revised?'<small class="sl-cr-warning">'+H('laterChange')+'</small>':'')+(r.later_review?'<small class="sl-cr-warning">'+H('laterReview')+'</small>':'')+(r.variant_archived?'<small>'+H('variantArchived')+'</small>':'')+'<small>'+E(r.reason)+'</small><button class="btn ghost" type="button" data-cr-receipt="'+E(r.request_id)+'" data-cr-cell="'+E(r.location_uid)+'">'+H('openReceipt')+'</button></div></article>').join(''))+
   (d.rows.length?'':'<p>'+H('none')+'</p>')+pager(d)
 }
 async function load(next=1){
  page=next;const ticket=++seq,q=formQuery()
  if(!q.warehouse_id){err.hidden=false;err.textContent=T('noWarehouse');return}
  if((q.from&&!q.to)||(!q.from&&q.to)){err.hidden=false;err.textContent=T('periodError');return}
  err.hidden=true;panel.innerHTML='<p role="status">'+H('loading')+'</p>';loaded=null
  try{
   const query=Object.fromEntries(Object.entries(q).filter(([,v])=>v!=='')),data=await api.get(ROOT+'?'+new URLSearchParams(query))
   if(!alive(ticket))return;loaded=data;form.elements.from.value=data.period.from;form.elements.to.value=data.period.to;render(data)
  }catch(e){if(!alive(ticket))return;panel.replaceChildren();err.hidden=false;err.textContent=T(e?.data?.code==='storage_count_report_limit'?'limitError':e?.data?.code==='storage_count_report_period'?'periodError':'failed')}
 }
 form.onsubmit=e=>{e.preventDefault();load(1)}
 panel.addEventListener('click',e=>{
  if(e.target.closest('[data-cr-link]')){closeModal();return}
  const b=e.target.closest('button');if(!b||!loaded)return
  if(b.id==='sl-cr-export'){
   if(exporting)return;exporting=true;b.disabled=true;err.hidden=true
   const ticket=seq,d=loaded,q={warehouse_id:d.warehouse.id,from:d.period.from,to:d.period.to,mode:d.mode,filter:d.filter}
   downloadWarehouseCsv(ROOT+'.csv',q,'eskiz-count-report-'+d.warehouse.id+'.csv',()=>alive(ticket)&&loaded===d)
    .catch(e=>{if(alive(ticket)){err.hidden=false;err.textContent=T(e?.status===413||e?.code==='warehouse_export_limit'?'exportLimit':'exportFailed')}})
    .finally(()=>{exporting=false;if(b.isConnected)b.disabled=false})
   return
  }
  if(b.dataset.crPage){load(Number(b.dataset.crPage));return}
  if(b.dataset.crReceipt){const state={...formQuery(),page};cycleCountHistory({uid:b.dataset.crCell},current,b.dataset.crReceipt,()=>countReportDialog(warehouses,initialWarehouse,state))}
 })
 if(form.elements.warehouse_id.value)load(restore?.page??1)
 }})
}
