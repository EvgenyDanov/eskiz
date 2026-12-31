import { includedTaxTotals } from '../public/js/shared/included-tax.js'
import { get, computeTotals, lineAmount } from './db.mjs'
export const DIRECT_UNITS = ['piece','service','hour','meter','square_meter','kg','set']
const clean = (x,max) => typeof x === 'string' && x.trim().length <= max && !/[\x00-\x1f\x7f]/.test(x) ? x.trim() : null
const exact = (x,digits) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x * 10**digits - Math.round(x*10**digits)) < 0.00001
/** Validate explicit, itemized commercial terms. The caller supplies authoritative source rows for jobs. */
export function directCommercial({items, tax_mode, tax_rate, basis, currency, digits, taxExempt, job=null}) {
  if(digits!==2 || !['none','exclusive','included'].includes(tax_mode) || !exact(tax_rate,2) || tax_rate<0 || tax_rate>100 ||
    (tax_mode==='none' ? tax_rate!==0 : tax_rate===0 || taxExempt)) throw Error('Confirm a supported currency and an explicit tax treatment (no tax, tax added on top or tax included).')
  const reason=clean(basis,300)
  if(reason===null || !Array.isArray(items) || items.length<1 || items.length>50) throw Error('Enter a valid reference and 1–50 invoice lines.')
  const rows=items.map(it=>{
    const description=clean(it?.description,300)
    if(!description || !DIRECT_UNITS.includes(it.unit) || !exact(it.qty,3) || it.qty<=0 || it.qty>100000 ||
      (['piece','set'].includes(it.unit)&&!Number.isInteger(it.qty)) || !exact(it.unit_price,2) || it.unit_price<0 || it.unit_price>1e8) throw Error('Each line needs a description, unit, positive quantity and explicit unit price.')
    const row={description,qty:it.qty,unit:it.unit,unit_price:it.unit_price,taxable:tax_mode!=='none'}
    if(job && it.detail) row.detail=it.detail
    if(job && it.source_description)row.source_description=it.source_description
    if(job && it.decoration)row.decoration=it.decoration
    return row
  })
  if(tax_mode==='included'){
    const {subtotal,tax,total,lines}=includedTaxTotals(rows,tax_rate)
    return {version:2,items:rows.map((row,index)=>({...row,...lines[index]})),subtotal,tax,tax_rate,total,tax_mode,basis:reason,currency,job_id:job?.job_id??null,job_number:job?.job_number??null}
  }
  const {subtotal,tax,total}=computeTotals(rows,tax_rate,{})
  if(total<=0 || total>1e9 || !exact(total,2) || rows.some(r=>!exact(lineAmount(r,{}),2))) throw Error('Invoice total must be positive and representable.')
  return {version:1,items:rows,subtotal,tax,tax_rate,total,tax_mode,basis:reason,currency,job_id:job?.job_id??null,job_number:job?.job_number??null}
}
/** Legacy documents keep their existing estimate-based source; missing legacy detail stays unknown. */
export function invoiceCommercialSource(inv) {
  if(inv.direct_commercial) return JSON.parse(inv.direct_commercial)
  const est=inv.estimate_id ? get('SELECT * FROM estimates WHERE id=?',inv.estimate_id) : null
  if(!est) return null
  let items=[];try{items=JSON.parse(est.items)||[]}catch{}
  return {...est,items}
}
