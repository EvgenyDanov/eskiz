import {api,$,esc,modal,closeModal,toast,routeToken,routeIsCurrent,shopLocale,shopNumber} from '../core.js'
import {t} from '../i18n.js'
import {computeTotals} from '../shared/pricing.js'
import {draftPricingMarkup,mountDraftPricing} from '../shared/pricing-draft-reference.js'
export const draftT=(k,f)=>t('order-workspace.estimateDraft.'+k,f)
const H=(k,f)=>esc(draftT(k,f))
const errorText=e=>{
 const code=e?.data?.code||e?.body?.code||e?.code
 const options={job_draft_rows:['rows','Review the structured order lines and select exact active catalog SKUs first.'],job_draft_linked:['linked','The order already has a linked commercial document. Refresh the order.'],job_draft_stale:['stale','The order or settings changed. Close and reopen this review.'],job_draft_customer:['customerRequired','Select a customer on the order first.'],job_draft_inactive:['inactive','Only an active order can receive a new draft.'],job_draft_price:['invalid','Enter valid unit prices, a discount and tax.'],job_draft_spec_review:['specWarning','Linking a draft changes the specification source. Review it again before using the previous approval.']}
 return options[code]?draftT(...options[code]):draftT('error','Could not save or load the draft. Refresh the order and review the current documents.')
}
export async function openOrderEstimateDraft(id,{after}={}){
 const token=routeToken()
 let d
 try{d=await api.get('/api/jobs/'+id+'/estimate-draft')}catch(e){if(routeIsCurrent(token))toast(errorText(e),true);return}
 if(!routeIsCurrent(token))return
 const fmt=n=>new Intl.NumberFormat(shopLocale(),{style:'currency',currency:d.currency}).format(n)
 const moneyLabel=H('unitPrice','Full unit price')
 const fields=d.rows.map(r=>`<article class="card card-b" style="margin-bottom:8px;display:grid;gap:8px"><div><strong>${esc(r.description)}</strong><p class="dim">${esc([r.sku,r.style,r.color,r.garment_color!==r.color?r.garment_color:'',r.decoration].filter(Boolean).join(' · '))}</p><p>${esc(Object.entries(r.sizes).map(([k,n])=>k+': '+shopNumber(n)).join(' · '))} · ${esc(shopNumber(r.quantity))}</p></div><label>${moneyLabel} (${esc(d.currency)})<input data-draft-price class="input" type="text" inputmode="decimal" autocomplete="off" placeholder="0" aria-label="${moneyLabel}: ${esc(r.description)}"></label></article>`).join('')
 const body=`<section class="ow"><p><strong>${esc(d.job_number)} · ${esc(d.contact_name)}</strong></p><p>${H('intro','Set prices for the exact saved items. A draft will be attached to this order; nothing is sent, invoiced or paid.')}</p><p class="dim">${H('inclusive','Unit prices include all size surcharges, if any. Technical notes are not copied.')}</p>${draftPricingMarkup('od-pricing-reference',{readOnly:true})}${fields}<div class="ow-grid"><label>${H('discount','Total discount')} (${esc(d.currency)})<input class="input" id="od-discount" type="text" inputmode="decimal" value="0"></label><label>${H('tax','Tax rate (%)')}<input class="input" id="od-tax" type="text" inputmode="decimal" value="${d.tax_exempt?'0':''}" ${d.tax_exempt?'readonly':''}></label></div>${d.tax_exempt?`<p class="dim">${H('taxExempt','This customer is tax-exempt; tax is zero.')}</p>`:''}<div class="card card-b" id="od-totals" role="status" style="margin-top:12px"></div>${d.has_saved_spec?`<label class="ow-notice" style="display:block;margin-top:12px"><input type="checkbox" id="od-spec"> ${H('specWarning','Linking a draft changes the specification source. Review it again before using the previous approval.')}</label>`:''}<p id="od-error" role="alert" hidden></p></section>`
 const requestId=globalThis.crypto?.randomUUID?.()||'draft-'+Date.now()+'-'+Math.random().toString(36).slice(2)
 modal({title:draftT('title','Prepare draft estimate'),wide:true,body,footer:`<button class="btn ghost" data-close>${H('cancel','Cancel')}</button><button type="button" class="btn primary" id="od-save" disabled>${H('save','Create linked draft')}</button>`,onMount:bg=>{
 const inputs=[...bg.querySelectorAll('[data-draft-price]')],discount=$('#od-discount',bg),tax=$('#od-tax',bg),spec=$('#od-spec',bg),save=$('#od-save',bg),totals=$('#od-totals',bg),error=$('#od-error',bg)
 let busy=false,submitted=null
 const number=(input,digits)=>{const s=input.value.trim().replace(',','.');return /^\d+(?:\.\d+)?$/.test(s)&&(s.split('.')[1]?.length||0)<=digits?Number(s):NaN}
 function values(){
  const prices=inputs.map(i=>number(i,d.digits)),disc=number(discount,d.digits),rate=number(tax,6)
  if(prices.some(n=>!Number.isFinite(n)||n>100000000)||!Number.isFinite(disc)||disc>100000000||!Number.isFinite(rate)||rate>100)return null
  const items=d.rows.map((r,i)=>({sizes:r.sizes,unit_price:prices[i],size_upcharges:{},taxable:true}))
  if(disc)items.push({qty:1,unit_price:-disc,taxable:true})
  const sum=computeTotals(items,rate,{})
  if(sum.subtotal<0)return null
  return {prices,discount:disc,tax_rate:rate,sum}
 }
 function draw(){
  const v=values();save.disabled=busy||!v||!!spec&&!spec.checked
  totals.textContent=v?`${draftT('subtotal','Subtotal')}: ${fmt(v.sum.subtotal)} · ${draftT('taxAmount','Tax')}: ${fmt(v.sum.tax)} · ${draftT('total','Total')}: ${fmt(v.sum.total)}`:draftT('enter','Enter every unit price and tax rate to review totals.')
 }
 bg.querySelectorAll('input').forEach(input=>input.addEventListener('input',draw));draw()
 mountDraftPricing($('#od-pricing-reference',bg),{current:()=>bg.isConnected&&routeIsCurrent(token),readOnly:true,initialQuantity:d.rows.length===1?String(d.rows[0].quantity):''})
 save.onclick=async()=>{
  const v=values();if(busy||!v||spec&&!spec.checked)return
  const {sum,...amounts}=v,payload={...amounts,request_id:requestId,base:d.base,verified:true,review_spec:!!spec?.checked,discount_label:draftT('discountLabel','Discount')}
  if(submitted&&JSON.stringify(submitted)!==JSON.stringify(payload)){error.hidden=false;error.textContent=draftT('reopen','Review the current order before changing a previously submitted request.');return}
  submitted=payload;busy=true;draw();error.hidden=true
  try{const r=await api.post('/api/jobs/'+id+'/estimate-draft',payload);if(bg.isConnected&&routeIsCurrent(token)){closeModal();toast(draftT('saved','Draft created and linked to this order.'));after?.(r)}}
  catch(e){if(bg.isConnected){error.hidden=false;error.textContent=errorText(e)}}
  finally{busy=false;if(bg.isConnected)draw()}
 }
 }})
}
