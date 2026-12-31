import {api,esc,routeIsCurrent,shopLocale,fmtDate} from '../core.js'
import {t} from '../i18n.js'
import {minorText} from '../shared/inventory-quantity.js'

const labels={
 title:'Purchase document evidence (review)',intro:'Individual reviewed supplier document declarations for the exact order. Receipt is not consumption or payment. Do not add these amounts to the modeled cost without checking the actual material used, taxes, and allocation.',unknown:'Actual order cost is not established. Stock consumption value, in-house production, wages, supplies, freight and overhead require separate evidence.',refresh:'Refresh evidence',loading:'Checking purchase documents…',failed:'Could not check the complete evidence history. No amount is assumed.',empty:'No exact material demands have been recorded for this order.',receiptCount:'Current receipts',documented:'With document declaration',missing:'Missing document',void:'Document voided',reversed:'Receipt reversed',cancelled:'Demand cancelled',stock:'From stock',manufactured:'Manufactured',purchased:'Purchased',required:'Required',received:'Received (not consumed)',outstanding:'Not received',noReceipts:'No related receipts. No cost is assumed.',supplier:'Supplier reference',receipt:'Receipt',revision:'Document revision',noTotal:'Document amounts are listed individually, never summed; one document may cover multiple receipts. No currency conversion.',document:'Document reference',openProcurement:'Open purchase requirement',noValuation:'No verified material valuation for this demand.'
}
const txt=k=>t('prod-extra.costEvidence.'+k,labels[k]),H=k=>esc(txt(k))
const num=n=>new Intl.NumberFormat(shopLocale()).format(n)
const sep=()=>new Intl.NumberFormat(shopLocale()).formatToParts(1.1).find(p=>p.type==='decimal')?.value??'.'
const qty=(n,d)=>{
 return esc(minorText(n,d.precision,sep()))+' '+esc(t('inventory.'+d.unit,d.unit))
}
export function actualCostEvidencePanel(){
 return `<details id="cost-actual-evidence" class="card card-b"><summary>${H('title')}</summary><p class="dim">${H('intro')}</p><p><strong>${H('unknown')}</strong></p><button type="button" class="btn ghost" data-evidence-refresh>${H('refresh')}</button><div data-cost-evidence role="status"></div></details>`
}
function render(r){
 return `<p><strong>${H('receiptCount')}: ${num(r.coverage.current_receipts)}</strong> · ${H('documented')}: ${num(r.coverage.documented_receipts)} · ${H('missing')}: ${num(r.coverage.missing_documents)} · ${H('void')}: ${num(r.coverage.void_documents)} · ${H('reversed')}: ${num(r.coverage.reversed_receipts)}</p><p class="dim">${H('noTotal')}</p>`+
 (r.demands.length?r.demands.map(d=>`<article class="card card-b" style="overflow-wrap:anywhere;margin-top:8px"><strong>${esc(d.item_name)} · ${esc(d.sku)}</strong><p>${H(d.source==='from_stock'?'stock':d.source)}${d.cancelled?' · '+H('cancelled'):''} · ${H('required')}: ${qty(d.quantity_minor,d)}${d.source==='purchased'?' · '+H('received')+': '+qty(d.received_minor,d)+' · '+H('outstanding')+': '+qty(d.quantity_minor-d.received_minor,d):''}</p>${d.source==='purchased'?'<p><a class="btn ghost" href="#/procurement/demand/'+encodeURIComponent(d.uid)+'">'+H('openProcurement')+'</a></p>':''}${d.receipts.length?d.receipts.map(x=>`<div class="prod-task"><div><strong>${H('receipt')} #${esc(x.receipt_event_id)} · ${qty(x.quantity_minor,d)}</strong><p class="dim">${H('supplier')}: ${esc(x.supplier_reference)}</p>${x.document?`<p><strong>${esc(minorText(x.document.amount_minor,x.document.precision,sep()))} ${esc(x.document.currency)}</strong> · ${H('document')}: ${esc(x.document.reference)} · ${esc(fmtDate(x.document.date))} · ${H('revision')}: ${esc(x.evidence_revision)}</p>`:`<p>${H(x.status)}</p>`}</div></div>`).join(''):'<p class="dim">'+H(d.source==='purchased'?'noReceipts':'noValuation')+'</p>'}</article>`).join(''): '<p>'+H('empty')+'</p>')
}
export function mountActualCostEvidence(id,token){
 const root=document.querySelector('#cost-actual-evidence');if(!root)return
 const btn=root.querySelector('[data-evidence-refresh]'),box=root.querySelector('[data-cost-evidence]')
 let seq=0,loaded=false
 const alive=()=>root.isConnected&&routeIsCurrent(token)
 async function load(){
  const turn=++seq;loaded=false;btn.disabled=true;box.textContent=txt('loading')
  try{
   const r=await api.get('/api/costing/jobs/'+encodeURIComponent(id)+'/actual-evidence')
   if(!alive()||turn!==seq)return
   if(Number(id)!==r.job_id||r.actual_cost!==null)throw Error('wrong order or unsupported response')
   box.innerHTML=render(r);loaded=true
  }catch{if(alive()&&turn===seq)box.innerHTML='<p role="alert">'+H('failed')+'</p>'}
  finally{if(alive()&&turn===seq)btn.disabled=false}
 }
 btn.onclick=load;root.addEventListener('toggle',()=>{if(root.open&&!loaded&&!btn.disabled)load()})
}
