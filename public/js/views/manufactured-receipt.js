import {api,esc,modal,closeModal,shopLocale,fmtDate,fmtTime,routeToken,routeIsCurrent} from '../core.js'
import {t} from '../i18n.js'
import {parseMinor,minorText} from '../shared/inventory-quantity.js'
import {receiptPlacementDialog,placementButtonLabel} from './receipt-placement.js'

const T=k=>t('production-execution.stockReceipt.'+k,k),H=k=>esc(T(k)),E=x=>esc(x??'')
const qty=(n,d)=>E(minorText(n,d.precision,shopLocale().startsWith('ru')?',':'.'))+' '+E(t('inventory.'+d.unit,d.unit))
const id=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const error=e=>String(e?.data?.code||'').startsWith('manufactured_receipt_')?T(e.data.code):e?.status===404?T('missing'):e?.status===409?T('changed'):e?.status&&e.status<500?T('invalid'):T('uncertain')
const stats=(rows,d)=>'<dl class="made-stock-stats">'+rows.map(([k,n])=>'<div><dt>'+H(k)+'</dt><dd>'+qty(n,d)+'</dd></div>').join('')+'</dl>'
function style(){if(!document.querySelector('#made-stock-receipt-css')){const link=document.createElement('link');link.id='made-stock-receipt-css';link.rel='stylesheet';link.href='/css/manufactured-receipt.css';document.head.append(link)}}
export function manufacturedReceiptButton(){return T('title')}
export function manufacturedReceiptDialog(key,{after}={}){
 style();const token=routeToken(),current=()=>routeIsCurrent(token),path='/api/production-demands/'+key+'/execution/stock-receipts'
 modal({title:T('title'),wide:true,body:`<section class="made-stock"><p>${H('intro')}</p><div id="ms-summary" aria-live="polite"></div><fieldset id="ms-fields"><label>${H('warehouse')}<select id="ms-warehouse" class="input"></select></label><p class="dim">${H('knownOnly')} <a href="#/inventory" id="ms-inventory">${H('inventory')}</a></p><label>${H('quantity')}<input id="ms-quantity" class="input" required inputmode="decimal" maxlength="18"></label><label>${H('reason')}<textarea id="ms-reason" class="input" required rows="2" maxlength="300"></textarea></label></fieldset><p role="alert" hidden></p><div id="ms-review" aria-live="polite"></div><div id="ms-result" aria-live="polite"></div><details id="ms-history"><summary>${H('history')}</summary><div></div></details><details id="ms-manual"><summary>${H('manualHistory')}</summary><p>${H('manualCaveat')}</p><div></div></details></section>`,footer:`<button class="btn ghost" type="button" data-close>${H('close')}</button><button class="btn ghost" type="button" id="ms-preview">${H('preview')}</button><button class="btn primary" type="button" id="ms-confirm">${H('confirm')}</button>`,onMount:bg=>{
  const root=bg.querySelector('.made-stock'),summary=root.querySelector('#ms-summary'),fields=root.querySelector('fieldset'),warehouse=root.querySelector('#ms-warehouse'),quantity=root.querySelector('#ms-quantity'),reason=root.querySelector('#ms-reason'),err=root.querySelector('[role=alert]'),reviewEl=root.querySelector('#ms-review'),resultEl=root.querySelector('#ms-result'),history=root.querySelector('#ms-history'),manual=root.querySelector('#ms-manual'),previewBtn=bg.querySelector('#ms-preview'),confirmBtn=bg.querySelector('#ms-confirm')
  let state=null,review=null,request=null,busy=false,uncertain=false
  const alive=()=>root.isConnected&&current()
  const say=text=>{err.hidden=!text;err.textContent=text||''}
  const refresh=()=>{
   fields.disabled=busy||uncertain||!state?.can_receive
   previewBtn.disabled=busy||uncertain||!state?.can_receive||!warehouse.value
   confirmBtn.disabled=busy||!review||!root.querySelector('#ms-attest')?.checked
   confirmBtn.textContent=T(uncertain?'retry':'confirm')
  }
  const clear=()=>{if(uncertain)return;review=null;request=null;reviewEl.replaceChildren();say(null);refresh()}
  root.querySelector('#ms-inventory').onclick=()=>closeModal()
  fields.addEventListener('input',clear);fields.addEventListener('change',clear)
  const placement=(doc,justReceived=false)=>receiptPlacementDialog(doc,{justReceived,after})
  const historyRow=(r,d)=>`<article><strong>${E(r.number)} · ${qty(r.quantity_minor,d)}</strong><small>${E(r.warehouse)} · ${E(r.actor)} · ${E(fmtDate(r.created_at))} ${E(fmtTime(r.created_at))}</small><p>${E(r.reason)}</p>${r.reversed_by?'<p class="dim">'+H('reversed')+' INV-'+String(r.reversed_by).padStart(6,'0')+'</p>':`<button class="btn ghost" data-ms-placement="${r.document_id}">${E(placementButtonLabel())}</button>`}</article>`
  const draw=s=>{
   const d=s.demand
   summary.innerHTML='<strong>'+E(d.number)+' · '+E(d.item_name)+' · '+E(d.sku)+'</strong>'+(s.terminal?'<p>'+H('terminal')+': '+E(s.terminal.title)+'</p>':'')+stats([['reported',s.proven_minor],['accepted',s.accepted_minor],['available',s.remaining_minor]],d)+(s.reason?'<p role="status" class="dim">'+H(s.reason)+'</p>':'')
   history.querySelector('div').innerHTML=s.history.map(r=>historyRow(r,d)).join('')||'<p>'+H('noHistory')+'</p>'
   if(s.history_total>s.history.length)history.querySelector('div').insertAdjacentHTML('beforeend','<p class="dim">'+H('historyLimit')+'</p>')
   manual.querySelector('div').innerHTML=s.unlinked_receipts.map(r=>`<p>INV-${String(r.document_id).padStart(6,'0')} · ${qty(r.quantity_minor,d)} · ${E(r.warehouse)} · ${E(fmtDate(r.created_at))} ${r.reversed_by?H('reversed'):''}</p>`).join('')||'<p>'+H('noHistory')+'</p>'
   if(s.more_unlinked)manual.querySelector('div').insertAdjacentHTML('beforeend','<p>'+H('manualLimit')+'</p>')
   if(s.unlinked_receipts.length)manual.open=true
   history.querySelectorAll('[data-ms-placement]').forEach(b=>b.onclick=()=>placement(Number(b.dataset.msPlacement)))
  }
  async function load(){
   busy=true;refresh();summary.textContent=T('loading')
   try{
    const [s,w]=await Promise.all([api.get(path),api.get('/api/inventory/warehouses?page=1&page_size=100')]);if(!alive())return
    state=s;draw(s);warehouse.innerHTML='<option value="">'+H('choose')+'</option>'+w.rows.filter(x=>!x.archived).map(x=>'<option value="'+E(x.id)+'">'+E(x.code+' · '+x.name)+'</option>').join('')
    if(w.total>100)warehouse.insertAdjacentHTML('afterend','<p class="dim">'+H('warehouseLimit')+'</p>')
   }catch(e){if(alive()){summary.textContent=T('missing');say(error(e))}}
   finally{busy=false;if(alive())refresh()}
  }
  previewBtn.onclick=async()=>{
   if(previewBtn.disabled||!alive())return
   clear();resultEl.replaceChildren();const n=parseMinor(quantity.value,state.demand.precision),rs=reason.value.trim()
   if(!n||!rs||!Number(warehouse.value)){say(T('invalid'));return}
   busy=true;refresh()
   try{
    review=await api.post(path+'/preview',{warehouse_id:Number(warehouse.value),quantity_minor:n,reason:rs});if(!alive())return
    draw(review.summary)
    reviewEl.innerHTML='<section class="made-stock-review"><h3>'+H('review')+'</h3><b>'+E(review.position.warehouse)+'</b>'+stats([['before',review.position.quantity_minor],['quantity',review.input.quantity_minor],['after',review.physical_after]],state.demand)+'<p>'+H('noAuto')+'</p><label class="made-stock-check"><input id="ms-attest" type="checkbox"><span>'+H('attest')+'</span></label></section>'
    reviewEl.querySelector('#ms-attest').onchange=refresh;reviewEl.scrollIntoView({block:'nearest'})
   }catch(e){if(alive()){review=null;say(error(e))}}
   finally{busy=false;if(alive())refresh()}
  }
  confirmBtn.onclick=async()=>{
   if(confirmBtn.disabled||!alive())return
   request ||= id();busy=true;refresh();say(null)
   try{
    const r=await api.post(path,{...review.input,request_id:request,preview_sha256:review.preview_sha256,attested_not_received:true});if(!alive())return
    review=null;request=null;uncertain=false;reviewEl.replaceChildren();quantity.value='';reason.value=''
    const receipt=r.receipt
    await load();if(!alive())return
    resultEl.innerHTML='<p role="status"><strong>'+H(receipt.reversed_by?'alreadyReversed':'saved')+' '+E(receipt.number)+'</strong></p>'+(receipt.reversed_by?'':'<button id="ms-place-new" type="button" class="btn primary">'+E(placementButtonLabel())+'</button>')
    resultEl.querySelector('#ms-place-new')?.addEventListener('click',()=>placement(receipt.document_id,!r.replayed))
    after?.()
   }catch(e){if(alive()){if(e?.status&&e.status<500){uncertain=false;clear();say(error(e))}else{uncertain=true;say(T('uncertain'))}}}
   finally{busy=false;if(alive())refresh()}
  }
  refresh();load()
 }})
}
