// Read-only bounded starter examples. The result is a draft, never an approved route.
import { createHash } from 'node:crypto'
import { listDepartments } from './department-registry.mjs'
import { validateProductionRuleset,buildProductionRoute,productionRouteReadiness } from './production-route-engine.mjs'
const fail=(code,message)=>{throw Object.assign(Error(message),{status:400,code,expose:true})}
const invalid=()=>fail('route_example_invalid','Choose a supported example, active work centers and exact condition values.')
const object=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k))
const string=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=120&&!/[\u0000-\u001f\u007f]/.test(v)
const sources=['manufactured','from_stock','purchased']
const titles={ru:{manufactured:'Изготовить',from_stock:'Подготовить со склада',purchased:'Получить от поставщика',finish:'Выполнить дополнительную обработку',final:'Проверить и подготовить к передаче'},en:{manufactured:'Manufacture',from_stock:'Prepare from stock',purchased:'Receive from supplier',finish:'Perform additional finishing',final:'Inspect and prepare for handover'}}
const condition=(fact,value)=>[{fact,values:[value]}]
export function previewRouteRuleExample(body){
 if(!object(body,['example','language','departments','finishing'])||!['supply','finishing'].includes(body.example)||!Object.hasOwn(titles,body.language))invalid()
 const finishing=body.example==='finishing',roles=[...sources,'final',...(finishing?['finish']:[])]
 if(!object(body.departments,roles))invalid()
 // Only explicit active registry links, not guessed legacy names or historical route IDs.
 const active=new Set(listDepartments().departments.filter(d=>!d.archived&&d.route_department_id).map(d=>d.route_department_id))
 if(!roles.every(k=>typeof body.departments[k]==='string'&&active.has(body.departments[k])))fail('route_example_department','Select currently active route-linked work centers for every operation.')
 if(finishing){const f=body.finishing;if(!object(f,['with','without','mode'])||!string(f.with)||!string(f.without)||f.with===f.without||!['full','quantity'].includes(f.mode))invalid()}
 else if(body.finishing!==null)invalid()
 const f=body.finishing,t=titles[body.language],dep=(op,mode,when=[])=>({operation_id:op,mode,when}),bySource=mode=>sources.map(source=>dep('starter-'+source,mode,condition('supply_source',source)))
 const op=(id,role,when,requires,group)=>({id:'starter-'+id,title:t[role],department_id:body.departments[role],quantity:'line',when,requires,...(group?{choice_group:group}:{})})
 const operations=sources.map(s=>op(s,s,condition('supply_source',s),[],'starter-supply'))
 const choice_groups=[{id:'starter-supply',when:[]}]
 if(finishing){
  const withFinish=condition('spec.decoration',f.with),withoutFinish=condition('spec.decoration',f.without)
  operations.push(op('finish','finish',withFinish,bySource(f.mode)),op('final-direct','final',withoutFinish,bySource('full'),'starter-completion'),op('final-finished','final',withFinish,[dep('starter-finish','full')],'starter-completion'))
  choice_groups.push({id:'starter-completion',when:[]})
 }else operations.push(op('final','final',[],bySource('full')))
 const {ruleset}=validateProductionRuleset({id:'starter-example',revision:1,operations,choice_groups})
 const scenarios=[]
 for(const source of sources)for(const finish of finishing?[false,true]:[false]){
  const facts={supply_source:source,...(finishing?{'spec.decoration':finish?f.with:f.without}:{})}
  const line={id:'synthetic-line',facts,quantity:{unit:'piece',precision:0,quantity_minor:12}}
  const plan=buildProductionRoute({demand_kind:'customer_order',demand_ref:'synthetic-example',spec_sha256:createHash('sha256').update(JSON.stringify(line)).digest('hex'),lines:[line],ruleset})
  const upstream=plan.nodes.find(n=>n.operation_id==='starter-'+source)
  const readiness=productionRouteReadiness(plan,{plan_sha256:plan.plan_sha256,completed:[{node_id:upstream.id,quantity_minor:6}]})
  // Deliberately omit the plan hash and any reusable plan object from the response.
  scenarios.push({source,finish,facts,operations:plan.nodes.map(n=>({id:n.operation_id,title:n.title,department_id:n.department_id,requires:n.requires.map(d=>({id:d.node_id.split('/')[1],mode:d.mode})),ceiling_minor:readiness.find(r=>r.node_id===n.id).dependency_ceiling_minor}))})
 }
 return {mode:'synthetic_preview_only',rules:{operations:ruleset.operations,choice_groups:ruleset.choice_groups},scenarios,quantity_minor:12,simulated_source_completed_minor:6}
}
