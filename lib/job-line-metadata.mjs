/** Exact, non-financial production-line metadata. Never infer a variant from a name. */
import {createHash} from 'node:crypto'
export const TECH_FIELDS=Object.freeze({sku:100,style:200,color:120,garment_color:120,decoration:120,detail:2000})
const baseKeys=new Set(['description','garment','sizes'])
const own=(o,k)=>!!o&&Object.hasOwn(o,k)
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x))
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=message=>fail(400,'bad_line_metadata',message)
const protectedKeys=row=>Object.keys(row||{}).filter(k=>!baseKeys.has(k)&&!own(TECH_FIELDS,k)&&k!=='catalog_variant_id')
const extraKeys=row=>Object.keys(row||{}).filter(k=>!baseKeys.has(k))
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const goodText=(k,v)=>v===null||typeof v==='string'&&v.length<=TECH_FIELDS[k]&&!(k==='detail'?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/:/[\u0000-\u001f\u007f]/).test(v)
export function lineEditToken(job,rows,source){
 return createHash('sha256').update(JSON.stringify([job.id,job.line_sizes,job.sizes,job.garment,job.quantities,job.estimate_id,source,rows])).digest('hex')
}
export function lineEditorProjection(job,rows,source){
 return {base:lineEditToken(job,rows,source),source,rows:rows.map((r,i)=>{
  const out={source_index:i,description:typeof r.description==='string'?r.description:'',garment:typeof r.garment==='string'?r.garment:'',sizes:r.sizes,protected_metadata:protectedKeys(r).length>0,supplier_metadata:own(r,'skus')}
  for(const k of Object.keys(TECH_FIELDS))if(own(r,k)&&goodText(k,r[k]))out[k]=r[k]
  if(Number.isSafeInteger(r.catalog_variant_id)&&r.catalog_variant_id>0)out.catalog_variant_id=r.catalog_variant_id
  return out
 })}
}
/** New quote conversion copies explicit technical text only. Never copy prices, matrices,
 * inferred supplier association, quote detail (may contain pricing breakdown), or a proposed catalog_variant_id from commercial input. */
export function technicalLineFields(item){
 return Object.fromEntries(Object.keys(TECH_FIELDS).filter(k=>k!=='detail'&&own(item,k)&&typeof item[k]==='string'&&item[k].trim()!==''&&goodText(k,item[k])).map(k=>[k,item[k]]))
}
/** Preserve old source row fields through an explicit source index + current fingerprint.
 * Old clients without a fingerprint can still replace plain size grids; if metadata would be
 * lost, fail closed. Explicit complete technical fields can be accepted by managers without a
 * fingerprint, but neither an unknown protected field nor a guessed source row is imported. */
export function prepareLineMetadata(rawRows,baseRows,{job,rows,source,base,manager,lookupVariant}){
 if(!Array.isArray(rawRows)||!Array.isArray(baseRows)||baseRows.length!==rawRows.length)invalid('Invalid line editor data.')
 const structured=base!==undefined
 const structuredKeys=rawRows.some(row=>own(row,'source_index')||own(row,'catalog_variant_id')||Object.keys(TECH_FIELDS).some(k=>own(row,k)))
 if((structured||structuredKeys)&&!manager)fail(403,'line_manager_required','Only a manager can edit structured order line metadata.')
 if(structured&&base!==lineEditToken(job,rows,source))fail(409,'line_editor_stale','Order lines changed. Open the line editor again before saving.')
 if(!structured&&rawRows.some(r=>own(r,'source_index')))invalid('A source index requires the current line editor version.')
 // No metadata transfer by name, array position or size. Old callers that omit recorded
 // metadata must use the exact source editor, not silently convert a technical order to a grid.
 if(!structured){
  const retained=source==='stored'?rows:[]
  const keys=[...new Set(retained.flatMap(extraKeys))]
  if(retained.some(r=>protectedKeys(r).length)||keys.some(k=>!rawRows.every(r=>own(r,k))))
   fail(409,'line_metadata_review','This order has recorded line metadata. Use the structured line editor to preserve it.')
 }
 const used=new Set()
 return baseRows.map((clean,i)=>{
  const raw=rawRows[i],idx=raw.source_index
  let old=null
  if(structured){
   if(!own(raw,'source_index'))invalid('Specify source_index for every line, or null for a new line.')
   if(idx!==null){
    if(!Number.isSafeInteger(idx)||idx<0||idx>=rows.length||used.has(idx)||!record(rows[idx]))invalid('Invalid or repeated source line reference.')
    used.add(idx);old=rows[idx]
   }
  }
  const out={...(old||{}),...clean}
  for(const key of ['description','garment'])if(old&&raw[key]===old[key]&&own(old,key))out[key]=old[key]
  for(const key of Object.keys(TECH_FIELDS))if(own(raw,key)){
    if(!goodText(key,raw[key]))invalid('Invalid technical line field: '+key)
    out[key]=raw[key]
  }
  if(own(raw,'catalog_variant_id')){
   const id=raw.catalog_variant_id
   if(id===null){
    if(old?.catalog_variant_id!=null)delete out.catalog_variant_id
   }else{
    if(!Number.isSafeInteger(id)||id<1)invalid('Invalid catalog variant identifier.')
    const v=lookupVariant(id)
    const unchanged=old?.catalog_variant_id===id&&old.sku===out.sku
    if(!v||v.sku!==out.sku||v.unit!=='piece'||v.precision!==0||v.product_type==='service'||(!unchanged&&(v.variant_archived||v.item_archived)))
     invalid('Catalog association requires the exact selected active stock SKU in pieces.')
    out.catalog_variant_id=id
   }
  }else if(old?.catalog_variant_id!=null&&out.sku!==old.sku)invalid('Clear or reselect the catalog variant before changing its SKU.')
  if(old?.skus&&['description','garment','sku','style','color','garment_color','catalog_variant_id'].some(k=>!same(old[k],out[k])))
   fail(409,'line_supplier_review','The retained row has supplier stock identifiers. To change its model, SKU or color, replace the row explicitly after reviewing purchasing.')
  // source_index is a compare-and-edit transport field, never persisted. Unknown incoming
  // properties are not copied; only previously stored data can survive via explicit source.
  return out
 })
}
