/** Suggestions only, not a release authority. Rule keys deliberately name their source.
 * Never infer an unqualified key, map human labels, convert types, or guess from item names.
 */
const specFields=['sku','style','color','garment_color','decoration','size','qty']
export const SPEC_FACT_KEYS=Object.freeze(specFields.map(k=>'spec.'+k))
const stable=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/
const own=(o,k)=>!!o&&Object.hasOwn(o,k)
const plain=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=120&&!/[\u0000-\u001f\u007f]/.test(v)
export function variantFactKey(name){
 if(typeof name!=='string'||!name||name.length>60||name.trim()!==name||/[\u0000-\u001f\u007f]/.test(name))return null
 const literal='variant.'+name
 if(stable.test(literal))return literal
 const code='variant64:'+btoa(String.fromCharCode(...new TextEncoder().encode(name))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
 return stable.test(code)?code:null
}
export function variantFactName(key){
 if(typeof key!=='string')return null
 if(key.startsWith('variant.'))return variantFactKey(key.slice(8))===key?key.slice(8):null
 if(!key.startsWith('variant64:'))return null
 try{
  const value=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(key.slice(10).replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)))
  return variantFactKey(value)===key?value:null
 }catch{return null}
}
function sourceValue(key,{variantParameters,position,positionEligible}){
 const variant=variantFactName(key)
 if(variant!==null&&own(variantParameters,variant)&&plain(variantParameters[variant]))return {source:'variant',field:variant,value:variantParameters[variant]}
 if(positionEligible===true&&position&&SPEC_FACT_KEYS.includes(key)){
  const field=key.slice(5)
  let value
  if(field==='size'){
   const positive=Object.entries(position.sizes||{}).filter(([,n])=>Number.isSafeInteger(n)&&n>0)
   if(positive.length===1)value=positive[0][0]
  }else if(own(position,field))value=position[field]
  if(field==='qty'?Number.isSafeInteger(value)&&value>0:plain(value))return {source:'spec',field,value}
 }
 return null
}
/** Returns candidate source even if outside the explicitly declared values. In that case the
 * form must leave it unselected, requiring manager review/custom input. Strings stay strings.
 */
export function suggestRouteFact(key,declared,source){
 const known=sourceValue(key,source)
 return known?{...known,matched:Array.isArray(declared)&&declared.some(value=>value===known.value)}:null
}
