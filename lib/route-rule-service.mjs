// Organization-specific immutable planning configuration. This never enrolls a job,
// authorizes production, reserves inventory, or modifies a legacy workflow.
import { createHash } from 'node:crypto'
import { all,get,run,tx } from './db.mjs'
import { validateProductionRuleset,buildProductionRoute,productionRouteReadiness } from './production-route-engine.mjs'
import { getOpenDemand } from './production-demand.mjs'
const RULESET_ID='organization-production'
const MAX_BYTES=256*1024
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const isObject=v=>!!v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v))
const check=(v,allowed)=>{if(!isObject(v)||Object.keys(v).some(k=>!allowed.includes(k)))fail(400,'route_request_invalid','Invalid route configuration request.')}
const canonical=v=>JSON.stringify(normal(v))
function normal(v){if(Array.isArray(v))return v.map(normal);if(isObject(v))return Object.fromEntries(Object.keys(v).sort().map(k=>[k,normal(v[k])]));return v}
const hash=v=>createHash('sha256').update(canonical(v)).digest('hex')
const actorRecord=a=>({id:Number.isSafeInteger(a?.id)?a.id:null,name:typeof a?.name==='string'&&a.name.trim()?a.name.trim().slice(0,160):'Shop operator'})
const current=()=>get('SELECT * FROM route_rule_versions ORDER BY revision DESC LIMIT 1')
const summary=r=>r?{revision:r.revision,sha256:r.sha256,actor:r.actor,reason:r.reason,created_at:r.created_at}:null
const rules=r=>r?{...summary(r),ruleset:JSON.parse(r.rules)}:null
export function listRouteRules(){
  const rows=all('SELECT revision,sha256,actor,reason,created_at FROM route_rule_versions ORDER BY revision DESC LIMIT 101')
  return {current:rules(current()),history:rows.slice(0,100).map(summary),truncated:rows.length>100}
}
export function getRouteRules(revision){
  if(!Number.isSafeInteger(revision)||revision<1)fail(400,'route_revision_invalid','Invalid rules revision.')
  const r=get('SELECT * FROM route_rule_versions WHERE revision=?',revision)
  if(!r)fail(404,'route_revision_missing','Route rules not found.')
  return rules(r)
}
export function saveRouteRules(body,actor){
  check(body,['expected_revision','request_id','reason','operations','choice_groups'])
  const expected=body.expected_revision, requestId=body.request_id
  if(!Number.isSafeInteger(expected)||expected<0||expected>=Number.MAX_SAFE_INTEGER)fail(400,'route_revision_invalid','Invalid rules revision.')
  if(typeof requestId!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(requestId))fail(400,'route_request_invalid','Invalid request identifier.')
  const reason=typeof body.reason==='string'?body.reason.trim():''
  if(!reason||reason.length>500)fail(400,'route_request_invalid','A reason of 1–500 characters is required.')
  const raw={id:RULESET_ID,revision:expected+1,operations:body.operations,choice_groups:body.choice_groups??[]}
  if(Buffer.byteLength(JSON.stringify(raw))>MAX_BYTES)fail(400,'route_request_invalid','Route configuration is too large.')
  const validated=validateProductionRuleset(raw)
  // Store the canonical, roundtrippable form, not the raw caller's mutable JSON.
  const stored=validated.ruleset
  const createdBy=actorRecord(actor),fingerprint=hash({expected,reason,stored,actor:createdBy.id})
  return tx(()=>{
    const prior=get('SELECT * FROM route_rule_versions WHERE request_id=?',requestId)
    if(prior){
      if(prior.request_hash!==fingerprint)fail(409,'route_request_conflict','This request identifier was used for a different change.')
      return {rules:rules(prior),replayed:true}
    }
    const rev=current()?.revision??0
    if(rev!==expected)fail(409,'route_revision_conflict','The route rules changed. Reload before saving.')
    const time=new Date().toISOString()
    run('INSERT INTO route_rule_versions(revision,rules,sha256,actor_id,actor,reason,created_at,request_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?)',
      expected+1,canonical(stored),validated.sha256,createdBy.id,createdBy.name,reason,time,requestId,fingerprint)
    return {rules:getRouteRules(expected+1),replayed:false}
  })
}
export function previewDemandRoute(uid,body){
  check(body,['ruleset_revision','facts'])
  if(!isObject(body.facts)||Object.keys(body.facts).length>120)fail(400,'route_request_invalid','Supply explicit route facts.')
  const properties=body.facts
  const reserved=['supply_source','demand_kind','variant_id']
  if(Object.keys(properties).some(k=>reserved.includes(k)))fail(400,'route_request_invalid','System demand facts cannot be overridden.')
  return tx(()=>{
    const demand=getOpenDemand(uid)
    const saved=getRouteRules(body.ruleset_revision)
    // The demand is a planning input, not a signed/approved customer specification. Catalog/source
    // values below are known facts only; technology facts are explicit manager input for this preview.
    const kind=demand.kind==='job'?'customer_order':'stock_replenishment'
    const facts={...properties,supply_source:demand.source,demand_kind:kind,variant_id:demand.variant_id}
    const line={id:demand.uid,facts,quantity:{unit:demand.unit,precision:demand.precision,quantity_minor:demand.quantity_minor}}
    const inputHash=hash({scope:'unapproved_demand_preview',demand_uid:demand.uid,revision:demand.revision,variant_id:demand.variant_id,line})
    const plan=buildProductionRoute({demand_kind:kind,demand_ref:demand.uid,spec_sha256:inputHash,lines:[line],ruleset:saved.ruleset})
    if(plan.ruleset_sha256!==saved.sha256)fail(409,'route_rules_integrity','Stored rules failed integrity verification.')
    return {mode:'preview_only',approved_spec:false,demand_uid:demand.uid,demand_revision:demand.revision,ruleset_revision:saved.revision,input_sha256:inputHash,plan,
      readiness:productionRouteReadiness(plan,{plan_sha256:plan.plan_sha256,completed:[]})}
  })
}
