// Pure, deterministic production-route planning. No database writes or authorization decisions.
// See docs/PRODUCTION-ROUTE-ENGINE.md before using this as an execution or inventory gate.
import { createHash } from 'node:crypto'

/** @typedef {string|boolean|number|null} FactValue */
/** @typedef {{unit:string, precision:number, quantity_minor:number}} Quantity */
/** @typedef {{fact:string, values:FactValue[]}} Predicate */
/** @typedef {{operation_id:string, mode:'full'|'quantity', when?:Predicate[]}} Prerequisite */
/** @typedef {{id:string,title:string,department_id:string,when?:Predicate[],choice_group?:string,quantity:'line'|Quantity,requires:Prerequisite[]}} Rule */
/** @typedef {{id:string,facts:Record<string,FactValue>,quantity:Quantity}} Line */
/** @typedef {{demand_kind:'customer_order'|'stock_replenishment',demand_ref:string,spec_sha256:string,lines:Line[],ruleset:{id:string,revision:number,choice_groups?:{id:string,when?:Predicate[]}[],operations:Rule[]}}} RouteInput */

export const ROUTE_LIMITS=Object.freeze({
  lines:100, rules:100, facts:128, conditions:32, values:32, dependencies:32, choiceGroups:32,
  nodes:2000, quantity:1_000_000_000_000, precision:3
})
const fail=(code,message)=>{throw Object.assign(new Error(message),{code,status:400,expose:true})}
const invalid=(message)=>fail('route_invalid',message)
const record=(v,label)=>{
  if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))invalid(label+' must be an object.')
  return v
}
const only=(v,keys,label)=>{
  record(v,label)
  if(Object.keys(v).some(k=>!keys.includes(k)))invalid(label+' has unsupported fields.')
  return v
}
const list=(v,min,max,label)=>{
  if(!Array.isArray(v)||v.length<min||v.length>max||Array.from({length:v.length},(_,i)=>Object.hasOwn(v,i)).includes(false))
    invalid(label+' has an invalid number of entries.')
  return v
}
const restricted=new Set(['__proto__','prototype','constructor'])
const key=(v,label)=>{if(typeof v!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(v)||restricted.has(v))invalid(label+' must be a stable identifier.');return v}
const label=(v,name,max=160)=>{
  if(typeof v!=='string'||!v.trim()||v!==v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))invalid(name+' is invalid.')
  return v
}
const integer=(v,min,max,name)=>{
  if(!Number.isSafeInteger(v)||v<min||v>max)invalid(name+' is invalid.')
  return Object.is(v,-0)?0:v
}
const sha256=(v,name)=>{
  if(typeof v!=='string'||! /^[0-9a-f]{64}$/.test(v))invalid(name+' must be a SHA-256 digest.')
  return v
}
const cmp=(a,b)=>a<b?-1:a>b?1:0
const canonical=v=>JSON.stringify(normal(v))
function normal(v){
  if(Array.isArray(v))return v.map(normal)
  if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort(cmp).map(k=>[k,normal(v[k])]))
  return v
}
const digest=v=>createHash('sha256').update(canonical(v)).digest('hex')
const factValue=v=>{
  if(v===null||typeof v==='boolean')return v
  if(typeof v==='number')return integer(v,-Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER,'Fact number')
  return label(v,'Fact value',120)
}
const quantity=v=>{
  only(v,['unit','precision','quantity_minor'],'Quantity')
  return {unit:key(v.unit,'Quantity unit'),precision:integer(v.precision,0,ROUTE_LIMITS.precision,'Quantity precision'),
    quantity_minor:integer(v.quantity_minor,1,ROUTE_LIMITS.quantity,'Quantity')}
}
const distinct=(items,id,message)=>{
  if(new Set(items.map(id)).size!==items.length)invalid(message)
  return items
}
function predicates(raw,referenced){
  const listOfPredicates=list(raw===undefined?[]:raw,0,ROUTE_LIMITS.conditions,'Conditions').map(p=>{
    only(p,['fact','values'],'Condition')
    const fact=key(p.fact,'Fact')
    referenced.add(fact)
    const values=distinct(list(p.values,1,ROUTE_LIMITS.values,'Condition values').map(factValue),canonical,'Repeated condition value.')
    return {fact,values:values.sort((a,b)=>cmp(canonical(a),canonical(b)))}
  })
  return distinct(listOfPredicates,p=>p.fact,'Repeat conditions for one fact are not allowed; use multiple values.').sort((a,b)=>cmp(a.fact,b.fact))
}
const matches=(conditions,facts)=>conditions.every(c=>c.values.some(v=>v===facts[c.fact]))
function normalizeRuleset(raw){
  only(raw,['id','revision','choice_groups','operations'],'Ruleset')
  const referenced=new Set()
  const choice_groups=distinct(list(raw.choice_groups===undefined?[]:raw.choice_groups,0,ROUTE_LIMITS.choiceGroups,'Choice groups').map(g=>{
    only(g,['id','when'],'Choice group')
    return {id:key(g.id,'Choice group'),when:predicates(g.when,referenced)}
  }),g=>g.id,'Repeated choice group identifier.').sort((a,b)=>cmp(a.id,b.id))
  const groups=new Set(choice_groups.map(g=>g.id))
  const operations=distinct(list(raw.operations,1,ROUTE_LIMITS.rules,'Operations').map(r=>{
    only(r,['id','title','department_id','when','choice_group','quantity','requires'],'Operation')
    const id=key(r.id,'Operation')
    const requires=distinct(list(r.requires,0,ROUTE_LIMITS.dependencies,'Dependencies').map(d=>{
      only(d,['operation_id','mode','when'],'Dependency')
      if(!['full','quantity'].includes(d.mode))invalid('Dependency mode must be full or quantity.')
      const operation_id=key(d.operation_id,'Required operation')
      if(operation_id===id)fail('route_cycle','An operation cannot depend on itself.')
      return {operation_id,mode:d.mode,when:predicates(d.when,referenced)}
    }),d=>d.operation_id,'Repeated prerequisite.').sort((a,b)=>cmp(a.operation_id,b.operation_id))
    const choice_group=r.choice_group===undefined?null:key(r.choice_group,'Choice group')
    if(choice_group&&!groups.has(choice_group))invalid('Unknown choice group.')
    return {id,title:label(r.title,'Operation title'),department_id:key(r.department_id,'Department'),...(choice_group?{choice_group}:{}),
      when:predicates(r.when,referenced),quantity:r.quantity==='line'?'line':quantity(r.quantity),requires}
  }),r=>r.id,'Repeated operation identifier.').sort((a,b)=>cmp(a.id,b.id))
  const ids=new Set(operations.map(r=>r.id))
  for(const r of operations)for(const d of r.requires)if(!ids.has(d.operation_id))fail('route_missing_dependency','Unknown prerequisite '+d.operation_id+'.')
  for(const group of choice_groups)if(!operations.some(r=>r.choice_group===group.id))invalid('Choice group has no members.')
  if(referenced.size>ROUTE_LIMITS.facts)invalid('Too many fact identifiers in the rules.')
  return {id:key(raw.id,'Ruleset'),revision:integer(raw.revision,1,Number.MAX_SAFE_INTEGER,'Ruleset revision'),
    choice_groups,operations,requiredFacts:[...referenced].sort(cmp)}
}
/**
 * Structural validation before persisting a ruleset. Conditions and selected dependencies
 * are evaluated only for actual fact sets in buildProductionRoute.
 * @param {RouteInput['ruleset']} raw
 */
export function validateProductionRuleset(raw){
  const {requiredFacts,...ruleset}=normalizeRuleset(raw)
  return {ruleset,sha256:digest(ruleset),required_facts:requiredFacts}
}
function normalizeLine(raw,requiredFacts){
  only(raw,['id','facts','quantity'],'Line')
  const id=key(raw.id,'Stable line ID'),facts=record(raw.facts,'Line facts')
  if(Object.keys(facts).length>ROUTE_LIMITS.facts)invalid('Too many line facts.')
  const validated=Object.fromEntries(Object.entries(facts).map(([k,v])=>[key(k,'Fact'),factValue(v)]).sort((a,b)=>cmp(a[0],b[0])))
  for(const f of requiredFacts)if(!Object.hasOwn(validated,f))fail('route_missing_fact','Line '+id+' is missing explicit fact '+f+'. Use null for not applicable.')
  return {id,quantity:quantity(raw.quantity),facts:validated}
}
const nodeId=(line,operation)=>line+'/'+operation
const compatible=(a,b)=>a.unit===b.unit&&a.precision===b.precision&&a.quantity_minor===b.quantity_minor
// Stable topological ordering of the selected graph. The selected graph (not the raw conditional rules)
// must be acyclic; mutually exclusive conditional edges may legitimately reverse the order.
function orderedNodes(nodes){
  const byId=new Map(nodes.map(n=>[n.id,n]))
  const indegree=new Map(nodes.map(n=>[n.id,n.requires.length]))
  const followers=new Map(nodes.map(n=>[n.id,[]]))
  for(const n of nodes)for(const dep of n.requires){
    const upstream=byId.get(dep.node_id)
    if(!upstream)fail('route_missing_dependency','Required operation '+dep.node_id+' is not selected.')
    if(dep.mode==='quantity'&&!compatible(n.quantity,upstream.quantity))fail('route_quantity_dependency','Quantity prerequisites need identical units, precision and total quantity.')
    followers.get(dep.node_id).push(n.id)
  }
  const available=[...nodes.filter(n=>!indegree.get(n.id)).map(n=>n.id)].sort(cmp),result=[]
  while(available.length){
    const id=available.shift();result.push(byId.get(id))
    for(const follower of followers.get(id)){
      const left=indegree.get(follower)-1;indegree.set(follower,left)
      if(!left){available.push(follower);available.sort(cmp)}
    }
  }
  if(result.length!==nodes.length)fail('route_cycle','Selected operations contain a dependency cycle.')
  return result
}
const demandKind=v=>{if(!['customer_order','stock_replenishment'].includes(v))invalid('Choose a supported demand kind.');return v}
function unsealedPlan(input){
  only(input,['demand_kind','demand_ref','spec_sha256','lines','ruleset'],'Route input')
  const rules=normalizeRuleset(input.ruleset)
  const lines=distinct(list(input.lines,1,ROUTE_LIMITS.lines,'Order lines').map(l=>normalizeLine(l,rules.requiredFacts)),l=>l.id,'Repeated line identifier.').sort((a,b)=>cmp(a.id,b.id))
  const nodes=[]
  for(const line of lines){
    const selected=rules.operations.filter(r=>matches(r.when,line.facts))
    for(const group of rules.choice_groups){
      const count=selected.filter(r=>r.choice_group===group.id).length
      if(count!==(matches(group.when,line.facts)?1:0))
        fail('route_choice_conflict','Line '+line.id+' has an invalid number of selected operations in group '+group.id+'.')
    }
    if(!selected.length)fail('route_no_operations','No rule matched line '+line.id+'. Review the rules and facts.')
    if(nodes.length+selected.length>ROUTE_LIMITS.nodes)invalid('Too many selected operations.')
    for(const rule of selected)nodes.push({
      id:nodeId(line.id,rule.id),line_id:line.id,operation_id:rule.id,title:rule.title,department_id:rule.department_id,
      quantity:rule.quantity==='line'?{...line.quantity}:{...rule.quantity},
      requires:rule.requires.filter(d=>matches(d.when,line.facts)).map(d=>({node_id:nodeId(line.id,d.operation_id),mode:d.mode}))
    })
  }
  return {schema_version:1,demand_kind:demandKind(input.demand_kind),demand_ref:key(input.demand_ref,'Demand reference'),spec_sha256:sha256(input.spec_sha256,'Specification hash'),
    ruleset_id:rules.id,ruleset_revision:rules.revision,ruleset_sha256:digest({id:rules.id,revision:rules.revision,choice_groups:rules.choice_groups,operations:rules.operations}),
    lines_sha256:digest(lines),nodes:orderedNodes(nodes)}
}
/** @param {RouteInput} input */
export function buildProductionRoute(input){
  const payload=unsealedPlan(input)
  return {...payload,plan_sha256:digest(payload)}
}
function validatePlan(raw){
  only(raw,['schema_version','demand_kind','demand_ref','spec_sha256','ruleset_id','ruleset_revision','ruleset_sha256','lines_sha256','nodes','plan_sha256'],'Plan')
  if(raw.schema_version!==1)invalid('Unsupported plan version.')
  demandKind(raw.demand_kind);key(raw.demand_ref,'Demand reference');sha256(raw.spec_sha256,'Specification hash');key(raw.ruleset_id,'Ruleset')
  integer(raw.ruleset_revision,1,Number.MAX_SAFE_INTEGER,'Ruleset revision');sha256(raw.ruleset_sha256,'Ruleset digest');sha256(raw.lines_sha256,'Lines digest');sha256(raw.plan_sha256,'Plan digest')
  const nodes=distinct(list(raw.nodes,1,ROUTE_LIMITS.nodes,'Plan nodes').map(n=>{
    only(n,['id','line_id','operation_id','title','department_id','quantity','requires'],'Plan node')
    const line=key(n.line_id,'Line'),op=key(n.operation_id,'Operation')
    if(n.id!==nodeId(line,op))invalid('Invalid node identifier.')
    label(n.title,'Operation title');key(n.department_id,'Department');quantity(n.quantity)
    distinct(list(n.requires,0,ROUTE_LIMITS.dependencies,'Plan dependencies').map(d=>{
      only(d,['node_id','mode'],'Plan dependency')
      if(!['full','quantity'].includes(d.mode)||typeof d.node_id!=='string')invalid('Invalid plan dependency.')
      const parts=d.node_id.split('/')
      if(parts.length!==2||parts[0]!==line)invalid('Cross-line prerequisites are not supported.')
      key(parts[1],'Prerequisite')
      return d
    }),d=>d.node_id,'Repeated plan prerequisite.')
    return n
  }),n=>n.id,'Repeated plan node.')
  const ordered=orderedNodes(nodes)
  if(ordered.some((n,i)=>n.id!==nodes[i].id))invalid('Plan nodes are not in canonical topological order.')
  const {plan_sha256,...payload}=raw
  if(digest(payload)!==plan_sha256)fail('route_plan_changed','Plan digest differs. Rebuild and review the plan.')
  return nodes
}
/**
 * Evaluate observed good output on a saved, reviewed plan. Missing entries mean zero reported output,
 * not zero inventory. Readiness is an upper bound from dependencies only (not authorization or allocation).
 * @param {ReturnType<typeof buildProductionRoute>} plan
 * @param {{plan_sha256:string, completed:{node_id:string, quantity_minor:number}[], held_line_ids?:string[]}} observation
 */
export function productionRouteReadiness(plan,observation){
  const nodes=validatePlan(plan)
  only(observation,['plan_sha256','completed','held_line_ids'],'Route observation')
  if(observation.plan_sha256!==plan.plan_sha256)fail('route_plan_changed','Observations belong to another plan.')
  const byId=new Map(nodes.map(n=>[n.id,n])),lineIds=new Set(nodes.map(n=>n.line_id))
  const completed=new Map(distinct(list(observation.completed,0,ROUTE_LIMITS.nodes,'Completed quantities').map(c=>{
    only(c,['node_id','quantity_minor'],'Completed quantity')
    if(!byId.has(c.node_id))fail('route_unknown_node','Unknown observed operation.')
    return {node_id:c.node_id,quantity_minor:integer(c.quantity_minor,0,byId.get(c.node_id).quantity.quantity_minor,'Completed quantity')}
  }),c=>c.node_id,'Repeated observed operation.').map(c=>[c.node_id,c.quantity_minor]))
  const held=new Set(distinct(list(observation.held_line_ids===undefined?[]:observation.held_line_ids,0,ROUTE_LIMITS.lines,'Held lines').map(id=>{
    if(!lineIds.has(id))invalid('Unknown held line.')
    return id
  }),id=>id,'Repeated held line.'))
  return nodes.map(n=>{
    const done=completed.get(n.id)??0
    const total=n.quantity.quantity_minor
    let limit=total
    const blockers=[]
    for(const d of n.requires){
      const before=completed.get(d.node_id)??0, required=byId.get(d.node_id).quantity.quantity_minor
      if(d.mode==='full'&&before<required){
        if(done>0)fail('route_progress_conflict','Output exists before a required full operation finished.')
        limit=0;blockers.push({node_id:d.node_id,mode:d.mode,completed_minor:before,required_minor:required})
      }
      if(d.mode==='quantity'){
        if(done>before)fail('route_progress_conflict','Output exceeds completed quantity of a prerequisite.')
        limit=Math.min(limit,before)
        if(before<total)blockers.push({node_id:d.node_id,mode:d.mode,completed_minor:before,required_minor:total})
      }
    }
    const remaining=total-done, hold=held.has(n.line_id)
    const ready=hold?0:Math.min(remaining,Math.max(0,limit-done))
    return {node_id:n.id,line_id:n.line_id,quantity:{...n.quantity},completed_minor:done,remaining_minor:remaining,
      dependency_ceiling_minor:ready,held:hold,status:!remaining?'complete':hold?'held':ready>0?'candidate':'blocked',blockers:remaining?blockers:[]}
  })
}
