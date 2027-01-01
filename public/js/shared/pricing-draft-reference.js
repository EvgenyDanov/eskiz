import {t,th} from '../i18n.js'
import {esc} from '../core.js'
export const draftPricingText=(key,fallback,params)=>t('pricing.transfer.'+key,fallback,params)
const H=(key,fallback,params)=>th('pricing.transfer.'+key,fallback,params)
/** Lazy optional calculation panel. The existing document stays mounted and fully manual
 * when no configured profile/manager endpoint is available. */
export function draftPricingMarkup(id,{readOnly=false}={}){
 return `<details class="draft-pricing" id="${esc(id)}" data-draft-pricing><summary>${readOnly?H('reference','Decoration estimate (reference only)'):H('title','Calculate decoration services')}</summary>
 <p class="dim draft-pricing-hint">${readOnly?H('reference-hint','This tariff is only for decoration services before tax, not the full product price. The saved order has fixed positions; calculate here for reference and enter the full unit prices manually.'):H('hint','Only decoration services before tax are calculated here. The actual cost of materials and the product is not calculated. Reviewing the result does not change or issue this invoice.')}</p>
 <div data-draft-calculator></div>
 ${readOnly?'':`<div class="draft-pricing-actions"><button type="button" class="btn ghost" data-draft-apply disabled>${H('append','Add calculated service lines to the draft')}</button><p class="dim" data-draft-transfer-status role="status" aria-live="polite">${H('no-result','Calculate a configured profile first.')}</p></div>`}
 </details>`
}
function style(){
 if(document.getElementById('draft-pricing-css'))return
 const link=document.createElement('link');link.rel='stylesheet';link.id='draft-pricing-css';link.href='/css/pricing-draft.css';document.head.append(link)
}
export function mountDraftPricing(root,{current=()=>root.isConnected,onResult,initialQuantity='',readOnly=false}={}){
 if(!root)return
 style()
 let mounted=false
 const host=root.querySelector('[data-draft-calculator]'),alive=()=>root.isConnected&&current()
 async function open(){
  if(!root.open||mounted||!alive())return
  mounted=true;host.textContent=draftPricingText('loading','Loading configured pricing profiles…')
  try{
   const {mountPricingCalculator}=await import('../views/pricing-profiles.js')
   if(!alive())return
   if(typeof mountPricingCalculator!=='function')throw Error('Missing calculator')
   await mountPricingCalculator(host,{current:alive,onResult,initialQuantity,readOnly})
  }catch{
   if(alive()){onResult?.(null);host.textContent=draftPricingText('unavailable','Calculation is unavailable. You can still enter prices manually.')}
   mounted=false
  }
 }
 root.addEventListener('toggle',open)
 // Do not let a number/search field submit the outer invoice or order draft.
 root.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('input:not([type=button]),select,textarea')&&!e.defaultPrevented)e.preventDefault()})
 root.addEventListener('submit',e=>{e.preventDefault();e.stopPropagation()})
 open()
}
