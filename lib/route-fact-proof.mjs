// Exact, source-qualified route input provenance. Not a new source of business facts.
import {SPEC_FACT_KEYS,variantFactName,suggestRouteFact} from '../public/js/shared/route-facts.js'
import {validateProductionRuleset} from './production-route-engine.mjs'
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=()=>fail(400,'execution_fact_override_invalid','Invalid route fact override. Only referenced, mismatched source facts may be overridden.')
const object=o=>!!o&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o))
const scalar=v=>v===null||typeof v==='boolean'||Number.isSafeInteger(v)||(typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=120&&!/[\u0000-\u001f\u007f]/.test(v))
const reason=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=500&&!/[\u0000-\u001f\u007f]/.test(v)
const actorName=a=>String(a.name||'Manager').slice(0,160)
export function routeFactProvenance({ruleset,facts,overrides,source,actor}){
 if(overrides!==undefined&&(!object(overrides)||Object.keys(overrides).length>120))invalid()
 const supplied=overrides??{},used=new Set(),rows=[]
 const {required_facts}=validateProductionRuleset(ruleset)
 for(const key of required_facts){
  const spec=SPEC_FACT_KEYS.includes(key),variant=variantFactName(key)
  if(!spec&&variant===null)continue // Custom/unqualified identifiers have no authoritative source here.
  if(!Object.hasOwn(facts,key))continue // The engine rejects an absent required input.
  const selected=facts[key];if(!scalar(selected))invalid()
  const field=spec?key.slice(5):variant,kind=spec?'spec':'variant'
  const known=suggestRouteFact(key,[],source)
  if(!known){rows.push({key,field,expected_source:kind,source:'manual',mode:'manual',selected_value:selected});continue}
  const row={key,field:known.field,source:known.source,source_value:known.value,selected_value:selected}
  if(known.value===selected){rows.push({...row,mode:'matched'});continue}
  if(!Object.hasOwn(supplied,key))fail(409,'execution_fact_override_required','A route value differs from its recorded source. Review it and give a separate reason for that field.')
  const proof=supplied[key]
  if(!object(proof)||Object.keys(proof).length!==3||!['source_value','selected_value','reason'].every(k=>Object.hasOwn(proof,k))||!scalar(proof.source_value)||!scalar(proof.selected_value)||!reason(proof.reason))invalid()
  if(proof.source_value!==known.value||proof.selected_value!==selected)fail(409,'execution_fact_override_stale','A recorded source or selected route value changed. Review the field and explain the override again.')
  if(!Number.isSafeInteger(actor?.id)||actor.id<1)fail(403,'execution_auth_required','Authenticated manager required.')
  used.add(key)
  rows.push({...row,mode:'override',actor_id:actor.id,actor:actorName(actor),reason:proof.reason.trim()})
 }
 if(Object.keys(supplied).some(k=>!used.has(k)))invalid()
 return rows
}
