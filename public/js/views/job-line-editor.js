import {api,$,esc,modal,closeModal,toast,routeToken,routeIsCurrent,shopNumber} from '../core.js'
import {t} from '../i18n.js'
import {enumText} from '../shared/display-labels.js'
import {withoutJobHeaderFields} from '../shared/job-edit-delta.js'
import {showJobHeaderConflict} from './job-header-conflict.js'
import {lineIssues,mountOrderFeedback,orderFeedbackT,orderLineCount} from './order-form-feedback.js'
const en={guided:'Your order has been created. Enter the items now, or close this window and return later. After saving, prepare the specification for client review.',skip:'Later',edit:'Edit order lines',title:'Order items and quantities',intro:'Edit the current production order. Quote prices, invoices, payments and stock are not changed. Record a new specification and approval after changing the order.',legacy:'These lines are from the existing size breakdown or estimate reference. Review them before saving a structured production order.',add:'Add item',remove:'Remove item',line:'Item {n}',description:'Item description',garment:'Garment / supplier model',sku:'SKU (explicit value)',select:'Find in catalog',query:'SKU, item or internal code',find:'Find',noResults:'No matching active stock variants in pieces.',many:'First 25 matches. Refine the search.',selectVariant:'Select this SKU',linked:'Catalog variant selected · ID {id}',manual:'No catalog association',unlink:'Remove catalog association',catalogHint:'Select a specific SKU. Description and supplier model stay separate; a catalog association does not place a supplier order.',more:'Technical details',style:'Style',color:'Color',garmentColor:'Garment color',decoration:'Decoration method',detail:'Technical notes',sizes:'Size and quantity',size:'Size',quantity:'Quantity',addSize:'Add size',removeSize:'Remove size',total:'Total: {count} pcs.',cancel:'Cancel',save:'Save order lines',saved:'Order lines saved. Review the current specification.',loading:'Loading order lines…',error:'Could not load order lines.',invalid:'Each item needs a description and positive whole-piece counts with distinct valid sizes.',stale:'Another editor changed these lines. Your draft is preserved. Close and reopen the editor to review current values.',supplier:'This row has saved supplier identifiers. To change its model, description, color or SKU, explicitly replace the line after reviewing purchasing.',protected:'Existing additional metadata is retained for this source line.',removed:'Existing lines to remove: {count}. Review before saving.',failed:'Could not save order lines. Check values and review current data.',forbidden:'Only a manager can edit structured order lines.'}
export const jobLineT=(k,v)=>t('order-workspace.lineEditor.'+k,en[k]??k,v)
const T=jobLineT,H=(k,v)=>esc(T(k,v)),E=x=>esc(x??'')
const techKeys=['sku','style','color','garment_color','decoration','detail']
const labels={sku:'sku',style:'style',color:'color',garment_color:'garmentColor',decoration:'decoration',detail:'detail'}
const limits={sku:100,style:200,color:120,garment_color:120,decoration:120,detail:2000}
const F=(k,f,v)=>orderFeedbackT(k,f,v)
const fromSource=r=>({source_index:r.source_index,description:r.description??'',garment:r.garment??'',sku:r.sku??'',style:r.style??'',color:r.color??'',garment_color:r.garment_color??'',decoration:r.decoration??'',detail:r.detail??'',catalog_variant_id:r.catalog_variant_id??null,supplier_metadata:r.supplier_metadata,protected_metadata:r.protected_metadata,counts:Object.entries(r.sizes||{}).map(([size,n])=>({size,quantity:String(n)})),original:r})
const makeRow=()=>({...fromSource({source_index:null,sizes:{}}),counts:[{size:'',quantity:''}]})
// Loaded on demand, separate from the catalog and existing board styles.
function style(){if(!document.getElementById('job-line-editor-css')){const link=document.createElement('link');link.id='job-line-editor-css';link.rel='stylesheet';link.href='/css/job-line-editor.css';document.head.append(link)}}
function helperInput(i,k,value){
 const id='jle-'+i+'-'+k,title=labels[k]||k,max=limits[k]||(k==='description'?300:200)
 return `<label class="jle-field" for="${id}"><span>${H(title)}</span>${k==='detail'?`<textarea class="input" id="${id}" data-jle-field="${k}" maxlength="${max}" rows="2">${E(value)}</textarea>`:`<input class="input" id="${id}" data-jle-field="${k}" maxlength="${max}" value="${E(value)}">`}</label>`
}
export async function openJobLineEditor(id,{after,rest={},guided=false}={}){
 if(window.__me?.can_manage!==true){toast(T('forbidden'),true);return}
 const token=routeToken();style()
 let data
 try{data=await api.get('/api/jobs/'+id+'/line-editor')}catch(e){if(routeIsCurrent(token))toast(e.status===403?T('forbidden'):T('error'),true);return}
 if(!routeIsCurrent(token))return
 const draft=data.rows.map(fromSource);if(!draft.length)draft.push(makeRow())
 modal({title:T('title'),wide:true,body:`<section class="jle">${guided?`<p class="jle-notice">${H('guided')}</p>`:''}<p class="jle-intro">${H('intro')}</p><p class="dim">${H('catalogHint')}</p><section id="jle-error" class="order-form-feedback" role="alert" tabindex="-1" hidden></section><section id="jle-header-conflict" class="order-form-feedback" role="alert" hidden></section>${data.source!=='stored'?`<p class="jle-notice">${H('legacy')}</p>`:''}<div id="jle-rows"></div><div class="jle-toolbar"><button type="button" class="btn ghost" id="jle-add">+ ${H('add')}</button><strong id="jle-total" role="status"></strong></div><p id="jle-removed" class="jle-notice" hidden></p></section>`,footer:`<div id="jle-undo" class="jle-toolbar" hidden><span id="jle-undo-note" class="dim"></span><button type="button" class="btn ghost" id="jle-restore">${esc(F('restoreLine','Restore last removed item'))}</button></div><button class="btn ghost" data-close>${H(guided?'skip':'cancel')}</button><button type="button" class="btn primary" id="jle-save">${H('save')}</button>`,onMount:bg=>{
  bg.querySelector('.modal')?.classList.add('order-lines-edit')
  const hash=location.hash,alive=()=>bg.isConnected&&location.hash===hash,root=$('#jle-rows',bg),save=$('#jle-save',bg),error=$('#jle-error',bg)
  let busy=false,validationActive=false,lastRemoved=null
  const keep=withoutJobHeaderFields(rest,['quantities','garment']),headerConflict=$('#jle-header-conflict',bg)
  const feedback=mountOrderFeedback(bg,error)
  const validate=()=>lineIssues(draft,{prefix:'jle',maxSizes:100,maxTotal:Infinity})
  const tell=(text='',focus=false)=>{validationActive=false;feedback.show(text?[{message:text}]:[],{focus,headingText:F('saveProblem','Saving was not completed')})}
  const check=focus=>{const issues=validate();validationActive=true;feedback.show(issues,{focus});return issues.length===0}
  function sync(){
   root.querySelectorAll('[data-jle-row]').forEach(card=>{
    const row=draft[Number(card.dataset.jleRow)];if(!row)return
    row.open=card.querySelector('details').open
    card.querySelectorAll('[data-jle-field]').forEach(input=>{row[input.dataset.jleField]=input.value})
    row.counts=Array.from(card.querySelectorAll('[data-jle-size]'),pair=>({size:pair.querySelector('[data-size-name]').value,quantity:pair.querySelector('[data-size-count]').value}))
   })
  }
  function totals(){
   const count=draft.reduce((sum,row)=>sum+orderLineCount(row),0)
   $('#jle-total',bg).textContent=T('total',{count:shopNumber(count)})
   const removed=data.rows.length-draft.filter(r=>r.source_index!==null).length,n=$('#jle-removed',bg)
   n.hidden=!removed;n.textContent=removed?T('removed',{count:removed}):''
   root.querySelectorAll('[data-jle-row]').forEach(card=>{const r=draft[Number(card.dataset.jleRow)],sum=orderLineCount(r);card.querySelector('[data-jle-total]').textContent=F('lineTotal','Item total: {count} pcs.',{count:shopNumber(sum)})})
   $('#jle-undo',bg).hidden=!lastRemoved;$('#jle-restore',bg).disabled=draft.length>=50;$('#jle-add',bg).disabled=draft.length>=50
   if(lastRemoved)$('#jle-undo-note',bg).textContent=F('removedDraftLine','Removed from this draft: {item}',{item:lastRemoved.row.description||T('line',{n:lastRemoved.index+1})})
  }
  function render(){
   root.innerHTML=draft.map((r,i)=>{
    const summary=[r.style,r.color,r.garment_color!==r.color?r.garment_color:'',r.decoration?enumText('decoration',r.decoration):''].filter(Boolean).join(' · '),counts=r.counts.length?r.counts:[{size:'',quantity:''}]
    return `<article class="jle-row" data-jle-row="${i}"><div class="jle-row-head"><strong>${H('line',{n:i+1})}</strong><small class="dim" data-jle-total></small><button type="button" class="btn ghost sm" data-action="remove-line" ${draft.length===1?'disabled':''}>${H('remove')}</button></div>
     <div class="jle-fields">${helperInput(i,'description',r.description)}${helperInput(i,'garment',r.garment)}</div>
     <div class="jle-sku"><label class="jle-field" for="jle-${i}-sku"><span>${H('sku')}</span><input id="jle-${i}-sku" class="input" maxlength="100" data-jle-field="sku" value="${E(r.sku)}" ${r.catalog_variant_id?'readonly':''}></label>
     <div class="jle-toolbar"><span class="dim">${r.catalog_variant_id?H('linked',{id:r.catalog_variant_id}):H('manual')}</span>${r.catalog_variant_id?`<button type="button" class="btn ghost sm" data-action="unlink">${H('unlink')}</button>`:''}<button class="btn ghost sm" type="button" data-action="lookup" aria-expanded="false">${H('select')}</button></div>
     <div data-picker hidden><label class="jle-field" for="jle-query-${i}"><span>${H('query')}</span><input id="jle-query-${i}" class="input" maxlength="120" type="search" value="${E(r.sku)}"></label><button class="btn ghost" type="button" data-action="search">${H('find')}</button><div class="jle-results" aria-live="polite"></div></div></div>
     <fieldset class="jle-sizes"><legend>${H('sizes')}</legend><small class="dim">${esc(t('board.createPage.sizeHelp','Enter distinct Latin sizes, e.g. M, 2XL or OS (one size), and a whole number of pieces.'))}</small>${counts.map((x,j)=>`<div class="jle-size-row" data-jle-size="${j}"><label for="jle-size-${i}-${j}"><span>${H('size')}</span><input class="input" data-size-name id="jle-size-${i}-${j}" maxlength="16" value="${E(x.size)}" placeholder="M"></label><label for="jle-qty-${i}-${j}"><span>${H('quantity')}</span><input class="input" type="number" min="1" max="1000000" step="1" inputmode="numeric" id="jle-qty-${i}-${j}" data-size-count value="${E(x.quantity)}"></label><button type="button" class="btn ghost sm" data-action="remove-size" ${counts.length===1?'disabled':''} aria-label="${H('removeSize')}">×</button></div>`).join('')}<button type="button" class="btn ghost sm" data-action="add-size" id="jle-${i}-add-size" ${counts.length>=100?'disabled':''}>+ ${H('addSize')}</button></fieldset>
     <details ${r.open?'open':''}><summary>${H('more')}${summary?`<span class="jle-technical-summary">${E(summary)}</span>`:''}</summary><div class="jle-fields">${techKeys.slice(1).map(k=>helperInput(i,k,r[k])).join('')}</div></details>
     ${r.supplier_metadata?`<p class="jle-notice">${H('supplier')}</p>`:r.protected_metadata?`<p class="dim">${H('protected')}</p>`:''}</article>`
   }).join('')
   totals();if(validationActive)check(false)
  }
  root.addEventListener('input',event=>{const picker=event.target.closest('[data-picker]');if(picker){picker.querySelector('.jle-results').textContent='';return}sync();totals();if(validationActive)check(false);else tell('')})
  root.addEventListener('change',event=>{if(event.target.closest('[data-picker]'))return;sync();totals();if(validationActive)check(false)})
  root.addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.closest('[data-picker] input')){event.preventDefault();event.target.closest('[data-picker]').querySelector('[data-action=search]').click()}})
  root.addEventListener('click',async e=>{
   const button=e.target.closest('button[data-action]'),card=button?.closest('[data-jle-row]')
   if(!card||busy)return
   const i=Number(card.dataset.jleRow),action=button.dataset.action,row=draft[i]
   sync();if(!validationActive)tell('')
   if(action==='remove-line'&&draft.length>1){lastRemoved={row:draft.splice(i,1)[0],index:i};render();root.querySelector('[data-jle-row="'+Math.min(i,draft.length-1)+'"] input')?.focus();return}
   if(action==='add-size'&&row.counts.length<100){row.counts.push({size:'',quantity:''});render();root.querySelector('#jle-size-'+i+'-'+(row.counts.length-1))?.focus();return}
   if(action==='remove-size'&&row.counts.length>1){const j=Number(button.closest('[data-jle-size]').dataset.jleSize);row.counts.splice(j,1);render();root.querySelector('#jle-size-'+i+'-'+Math.min(j,row.counts.length-1))?.focus();return}
   if(action==='unlink'){row.catalog_variant_id=null;row.sku='';render();root.querySelector('#jle-'+i+'-sku')?.focus();return}
   const picker=card.querySelector('[data-picker]'),results=picker.querySelector('.jle-results'),query=picker.querySelector('input')
   if(action==='lookup'){picker.hidden=!picker.hidden;button.setAttribute('aria-expanded',String(!picker.hidden));if(!picker.hidden)query.focus();return}
   if(action!=='search')return
   if(!query.value.trim()){results.textContent=t('board.createPage.catalogQueryNeeded','Enter an item name, SKU or code.');query.focus();return}
   const searchValue=query.value.trim();button.disabled=true;results.textContent=T('loading')
   try{
    const found=await api.get('/api/jobs/'+id+'/line-editor/variants?q='+encodeURIComponent(query.value.trim()))
    if(!alive()||!card.isConnected||query.value.trim()!==searchValue){if(card.isConnected)results.textContent=t('board.createPage.catalogQueryChanged','Search again for the current text.');return}
    results.innerHTML=found.rows.length?found.rows.map((v,n)=>`<button class="jle-option" type="button" data-pick="${n}"><strong>${E(v.sku)} · ${E(v.item_name)}</strong><span>${E(Object.entries(v.parameters||{}).map(([k,x])=>k+': '+x).join(' · ')||v.article)}</span><small>${H('selectVariant')} →</small></button>`).join(''):`<p>${H('noResults')}</p>`
    if(found.truncated)results.insertAdjacentHTML('beforeend',`<p class="dim">${H('many')}</p>`)
    results.querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>{if(!alive()||busy||!card.isConnected||query.value.trim()!==searchValue)return;sync();const v=found.rows[Number(b.dataset.pick)];row.catalog_variant_id=v.id;row.sku=v.sku;render();root.querySelector('#jle-size-'+i+'-0')?.focus()})
   }catch(e){if(alive()&&card.isConnected&&query.value.trim()===searchValue)results.textContent=T('error')}
   finally{button.disabled=false}
  })
  $('#jle-add',bg).onclick=()=>{if(busy||draft.length>=50)return;sync();draft.push(makeRow());render();root.querySelector('[data-jle-row="'+(draft.length-1)+'"] input')?.focus()}
  $('#jle-restore',bg).onclick=()=>{if(busy||!lastRemoved||draft.length>=50)return;sync();const {row,index}=lastRemoved;lastRemoved=null;draft.splice(Math.min(index,draft.length),0,row);render();root.querySelector('[data-jle-row="'+index+'"] input')?.focus()}
  save.onclick=async()=>{
   if(busy||!alive()||!headerConflict.hidden)return
   sync()
   if(!check(true))return
   const line_sizes=draft.map(r=>{
    const sizes=Object.fromEntries(r.counts.map(x=>[x.size.trim().toUpperCase(),Number(x.quantity)]))
    const result={description:r.description,garment:r.garment,sizes,source_index:r.source_index}
    for(const k of techKeys)if((r.original[k]??'')!==r[k])result[k]=r[k]
    if(r.catalog_variant_id!==(r.original.catalog_variant_id??null))result.catalog_variant_id=r.catalog_variant_id
    return result
   })
   const controls=Array.from(bg.querySelectorAll('.jle input,.jle textarea,.jle button,#jle-restore')).filter(node=>!node.disabled)
   busy=true;save.disabled=true;save.textContent=t('board.saveBusy','Saving…');controls.forEach(node=>node.disabled=true);tell('')
   try{
    const saved=await api.put('/api/jobs/'+id,{...keep,line_sizes,line_sizes_base:data.base})
    if(!alive())return
    closeModal();toast(T('saved'));after?.(saved)
   }catch(e){
    if(alive()&&e.data?.code==='job_header_conflict'){showJobHeaderConflict(headerConflict,e.data,keep,(mine,current,fields)=>{
      keep.header_base={...keep.header_base,...current}
      if(!mine)for(const key of fields){delete keep[key];delete keep.header_base[key]}
    });return}
    if(alive())tell(e.data?.code==='line_editor_stale'?T('stale'):e.data?.code==='line_supplier_review'?T('supplier'):e.status===403?T('forbidden'):e.data?.code==='bad_line_sizes'||e.data?.code==='bad_line_metadata'?T('invalid'):T('failed'),true)
   }finally{busy=false;save.disabled=false;save.textContent=T('save');controls.forEach(node=>node.disabled=false)}
  }
  render()
 }})
}
