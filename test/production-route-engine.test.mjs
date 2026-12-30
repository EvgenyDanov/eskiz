import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildProductionRoute, productionRouteReadiness, validateProductionRuleset, ROUTE_LIMITS } from '../lib/production-route-engine.mjs'

const sample=()=>JSON.parse(readFileSync(new URL('../docs/examples/production-route.json',import.meta.url),'utf8'))
const q=(quantity_minor,unit='piece',precision=0)=>({unit,precision,quantity_minor})
const op=(id,requires=[],extra={})=>({id,title:id,department_id:'workshop',quantity:'line',requires,...extra})
const edge=(operation_id,mode='full',when)=>({operation_id,mode,...(when===undefined?{}:{when})})
const fixture=(operations,lines=[{id:'p1',quantity:q(100),facts:{}}],opts={})=>({
  demand_kind:'customer_order',demand_ref:'d-1',spec_sha256:'a'.repeat(64),lines,
  ruleset:{id:'r-1',revision:1,operations},...opts
})
const code=(f,c)=>assert.throws(f,{code:c})
const inspect=(p,completed=[],held_line_ids=[])=>Object.fromEntries(productionRouteReadiness(p,{plan_sha256:p.plan_sha256,
  completed:completed.map(([node_id,quantity_minor])=>({node_id,quantity_minor})),held_line_ids}).map(r=>[r.node_id,r]))
const rule=(s,id)=>s.ruleset.operations.find(r=>r.id===id)
const selected=(p,line)=>p.nodes.filter(n=>n.line_id===line).map(n=>n.operation_id)

test('automatic rules choose distinct paths, build independent lines, and preserve parallel branches',()=>{
  const p=buildProductionRoute(sample())
  assert.deepEqual(selected(p,'shirt-line'),['cut','prepare-dtf','sew','apply-dtf','pack'])
  assert.deepEqual(selected(p,'hoodie-line'),['pick','prepare-screen','apply-screen','pack'])
  const r=inspect(p)
  assert.equal(r['shirt-line/prepare-dtf'].status,'candidate')
  assert.equal(r['shirt-line/cut'].dependency_ceiling_minor,100)
  assert.equal(r['shirt-line/sew'].status,'blocked')
  assert.equal(r['hoodie-line/pick'].status,'candidate')
  assert.equal(r['hoodie-line/apply-screen'].status,'blocked')
  assert.equal(r['hoodie-line/prepare-screen'].quantity.unit,'set')
  for(const n of p.nodes)for(const d of n.requires)assert(p.nodes.findIndex(x=>x.id===d.node_id)<p.nodes.indexOf(n))
})
test('partial dependencies expose only the bottleneck good output less prior downstream output',()=>{
  const p=buildProductionRoute(sample())
  let r=inspect(p,[['shirt-line/cut',30],['shirt-line/prepare-dtf',40]])
  assert.equal(r['shirt-line/sew'].dependency_ceiling_minor,30)
  assert.equal(r['shirt-line/apply-dtf'].dependency_ceiling_minor,0)
  r=inspect(p,[['shirt-line/cut',30],['shirt-line/prepare-dtf',40],['shirt-line/sew',25],['shirt-line/apply-dtf',20]])
  assert.equal(r['shirt-line/sew'].dependency_ceiling_minor,5)
  assert.equal(r['shirt-line/apply-dtf'].dependency_ceiling_minor,5)
  assert.equal(r['shirt-line/apply-dtf'].remaining_minor,80)
  assert.equal(r['shirt-line/pack'].dependency_ceiling_minor,20)
})
test('full dependency waits for the entire lot, and allows a different unit (setup)',()=>{
  const p=buildProductionRoute(sample())
  assert.equal(inspect(p,[['hoodie-line/pick',49],['hoodie-line/prepare-screen',1]])['hoodie-line/apply-screen'].dependency_ceiling_minor,0)
  assert.equal(inspect(p,[['hoodie-line/pick',50]])['hoodie-line/apply-screen'].status,'blocked')
  assert.equal(inspect(p,[['hoodie-line/pick',50],['hoodie-line/prepare-screen',1]])['hoodie-line/apply-screen'].dependency_ceiling_minor,50)
})
test('hold on one line leaves other ready operations untouched; completed quantities remain visible',()=>{
  const p=buildProductionRoute(sample())
  const r=inspect(p,[['shirt-line/cut',100]],['shirt-line'])
  assert.equal(r['shirt-line/cut'].status,'complete')
  assert.equal(r['shirt-line/cut'].held,true)
  assert.equal(r['shirt-line/sew'].status,'held')
  assert.equal(r['shirt-line/sew'].dependency_ceiling_minor,0)
  assert.equal(r['hoodie-line/pick'].status,'candidate')
})
test('a stock-replenishment demand can use the same general engine without customer/order metadata',()=>{
  const s=fixture([op('mix'),op('filter',[edge('mix','quantity')])],[{id:'v-1',facts:{},quantity:q(12500,'liter',3)}],
    {demand_kind:'stock_replenishment',demand_ref:'batch-A'})
  const p=buildProductionRoute(s)
  assert.equal(p.demand_kind,'stock_replenishment')
  assert.equal(p.demand_ref,'batch-A')
  const r=inspect(p,[['v-1/mix',3500]])
  assert.deepEqual(r['v-1/filter'].quantity,q(12500,'liter',3))
  assert.equal(r['v-1/filter'].dependency_ceiling_minor,3500)
})
test('reordering input, conditions, alternatives and dependencies is deterministic; input never mutated',()=>{
  const s=sample()
  rule(s,'pack').when=[{fact:'method',values:['dtf','screen']},{fact:'supply',values:['stock','sew']}]
  const before=JSON.stringify(s)
  const p=buildProductionRoute(s)
  assert.equal(JSON.stringify(s),before)
  s.lines.reverse();s.ruleset.operations.reverse();s.ruleset.choice_groups.reverse()
  for(const r of s.ruleset.operations){
    r.requires.reverse();r.when?.reverse()
    for(const c of r.when??[])c.values.reverse()
  }
  assert.deepEqual(buildProductionRoute(s),p)
  assert.equal(JSON.stringify(buildProductionRoute(s)),JSON.stringify(p))
})
test('conditional prerequisites may reverse the order for mutually exclusive routes; selected cycles fail',()=>{
  const a=edge('b','full',[{fact:'order',values:['b-first']}]),b=edge('a','full',[{fact:'order',values:['a-first']}])
  const s=fixture([op('a',[a]),op('b',[b])],[{id:'p1',quantity:q(1),facts:{order:'a-first'}}])
  assert.deepEqual(selected(buildProductionRoute(s),'p1'),['a','b'])
  s.lines[0].facts.order='b-first'
  assert.deepEqual(selected(buildProductionRoute(s),'p1'),['b','a'])
  s.ruleset.operations[1].requires[0].when=undefined
  code(()=>buildProductionRoute(s),'route_cycle')
})
test('route explicitly rejects absent facts, including ones only in conditionally used rules',()=>{
  const s=sample();delete s.lines[0].facts.supply
  code(()=>buildProductionRoute(s),'route_missing_fact')
  s.lines[0].facts.supply=null
  code(()=>buildProductionRoute(s),'route_choice_conflict')
  const f=fixture([op('a',[],{when:[{fact:'optional',values:[null]}]})],[{id:'p1',facts:{optional:null},quantity:q(1)}])
  assert.equal(buildProductionRoute(f).nodes.length,1)
  delete f.lines[0].facts.optional
  code(()=>buildProductionRoute(f),'route_missing_fact')
})
test('choice groups enforce exactly one applicable rule, zero when inactive',()=>{
  const s=sample();s.lines[0].facts.method='unknown'
  code(()=>buildProductionRoute(s),'route_choice_conflict')
  s.lines[0].facts.method='dtf';rule(s,'apply-screen').when=undefined
  code(()=>buildProductionRoute(s),'route_choice_conflict')
  const f=fixture([op('a'),op('b',[],{choice_group:'work',when:[{fact:'x',values:[true]}]})],[{id:'p1',facts:{x:false},quantity:q(1)}])
  f.ruleset.choice_groups=[{id:'work',when:[{fact:'x',values:[true]}]}]
  assert.deepEqual(selected(buildProductionRoute(f),'p1'),['a'])
  f.lines[0].facts.x=true;assert.deepEqual(selected(buildProductionRoute(f),'p1'),['a','b'])
  f.lines[0].facts.x=false;f.ruleset.operations[1].when=[]
  code(()=>buildProductionRoute(f),'route_choice_conflict')
})
test('missing dependencies (including typos in unselected rules), empty route and duplicate IDs fail closed',()=>{
  code(()=>buildProductionRoute(fixture([op('a',[],{when:[{fact:'x',values:[true]}]})],[{id:'p1',facts:{x:false},quantity:q(10)}])),'route_no_operations')
  code(()=>buildProductionRoute(fixture([op('a',[edge('missing')])])),'route_missing_dependency')
  const s=fixture([op('a',[],{when:[{fact:'x',values:[false]}]}),op('b',[edge('a')])],[{id:'p1',facts:{x:true},quantity:q(10)}])
  code(()=>buildProductionRoute(s),'route_missing_dependency')
  code(()=>buildProductionRoute(fixture([op('a'),op('a')])),'route_invalid')
  code(()=>buildProductionRoute(fixture([op('a')],[{id:'p1',facts:{},quantity:q(1)},{id:'p1',facts:{},quantity:q(1)}])),'route_invalid')
  code(()=>buildProductionRoute(fixture([op('a'),op('b',[edge('a'),edge('a')])])),'route_invalid')
})
test('all self and selected multi-operation cycles fail; unused choice rules are not selected',()=>{
  code(()=>buildProductionRoute(fixture([op('a',[edge('a')])])),'route_cycle')
  code(()=>buildProductionRoute(fixture([op('a',[edge('b')]),op('b',[edge('c')]),op('c',[edge('a')])])),'route_cycle')
})
test('partial dependency will not guess unit conversion, count ratios, or precision mapping',()=>{
  for(const other of [q(100,'meter'),q(100,'piece',1),q(99)]){
    code(()=>buildProductionRoute(fixture([op('a',[],{quantity:other}),op('b',[edge('a','quantity')])])),'route_quantity_dependency')
    assert.equal(buildProductionRoute(fixture([op('a',[],{quantity:other}),op('b',[edge('a','full')])])).nodes.length,2)
  }
})
test('line ID, positive integer units, rule fields, condition types and array bounds are validated',()=>{
  for(const invalid of [-1,0,0.5,NaN,Infinity,ROUTE_LIMITS.quantity+1]){
    code(()=>buildProductionRoute(fixture([op('a')],[{id:'p1',quantity:q(invalid),facts:{}}])),'route_invalid')
  }
  for(const invalid of ['constructor','a/b','',99]){
    code(()=>buildProductionRoute(fixture([op('a')],[{id:invalid,quantity:q(1),facts:{}}])),'route_invalid')
  }
  for(const invalid of [null,42,{},[null]]){
    code(()=>buildProductionRoute(fixture([op('a',[],{when:invalid})])),'route_invalid')
  }
  code(()=>buildProductionRoute(fixture([op('a',[],{typo:true})])),'route_invalid')
  code(()=>buildProductionRoute(fixture([op('a',[],{when:[{fact:'x',values:[1,1]}]})])),'route_invalid')
  code(()=>buildProductionRoute(fixture([op('a',[],{when:[{fact:'x',values:[1]},{fact:'x',values:[2]}]})])),'route_invalid')
  code(()=>buildProductionRoute(fixture([op('a')],Array.from({length:ROUTE_LIMITS.lines+1},(_,i)=>({id:'i'+i,quantity:q(1),facts:{}})))),'route_invalid')
  code(()=>buildProductionRoute(fixture([op('a')],[{id:'p1',quantity:q(1),facts:JSON.parse('{"__proto__":"x"}')}])),'route_invalid')
  const sparse=[];sparse[1]=op('x');code(()=>buildProductionRoute(fixture(sparse)),'route_invalid')
})
test('route digest binds specification, facts, rules, version, demand kind and operation quantities',()=>{
  const s=sample(),p=buildProductionRoute(s)
  for(const mutate of [
    x=>x.spec_sha256='b'.repeat(64),x=>x.ruleset.revision++,x=>x.lines[0].quantity.quantity_minor++,
    x=>x.lines[0].facts.unused='v',x=>rule(x,'pack').title='Новая упаковка',x=>x.demand_kind='stock_replenishment'
  ]){
    const t=sample();mutate(t);assert.notEqual(buildProductionRoute(t).plan_sha256,p.plan_sha256)
  }
})
test('readiness rejects changed plan, stale plan acknowledgement and observations that exceed good output',()=>{
  const p=buildProductionRoute(sample())
  const badPlan=structuredClone(p);badPlan.nodes[0].title='changed'
  code(()=>inspect(badPlan),'route_plan_changed')
  code(()=>productionRouteReadiness(p,{plan_sha256:'f'.repeat(64),completed:[]}),'route_plan_changed')
  code(()=>inspect(p,[['shirt-line/sew',1]]),'route_progress_conflict')
  code(()=>inspect(p,[['hoodie-line/pick',49],['hoodie-line/prepare-screen',1],['hoodie-line/apply-screen',1]]),'route_progress_conflict')
  code(()=>inspect(p,[['shirt-line/cut',101]]),'route_invalid')
  code(()=>inspect(p,[['shirt-line/cut',0.5]]),'route_invalid')
  code(()=>inspect(p,[['ghost',1]]),'route_unknown_node')
  code(()=>inspect(p,[['shirt-line/cut',1],['shirt-line/cut',1]]),'route_invalid')
  code(()=>inspect(p,[],['ghost']),'route_invalid')
})
test('offline CLI emits deterministic preview and does not emit a partial plan when rejected',()=>{
  const script=fileURLToPath(new URL('../bin/production-route-preview.mjs',import.meta.url))
  const p=spawnSync(process.execPath,[script],{input:JSON.stringify(sample()),encoding:'utf8'})
  assert.equal(p.status,0,p.stderr);assert.deepEqual(JSON.parse(p.stdout),buildProductionRoute(sample()))
  const bad=sample();delete bad.lines[0].facts.method
  const result=spawnSync(process.execPath,[script],{input:JSON.stringify(bad),encoding:'utf8'})
  assert.equal(result.status,1);assert.equal(result.stdout,'')
  assert.equal(JSON.parse(result.stderr).code,'route_missing_fact')
})

test('example route may allow DTF on cut pieces while requiring all cut pieces before screen printing',()=>{
  const plan=buildProductionRoute(fixture([
    op('cut'),
    op('dtf-on-cut',[edge('cut','quantity')],{when:[{fact:'method',values:['dtf']}]}),
    op('screen-on-cut',[edge('cut','full')],{when:[{fact:'method',values:['screen']}]}),
    op('sew',[edge('cut','quantity')],{when:[{fact:'method',values:[null]}]})
  ],[
    {id:'dtf-line',quantity:q(100),facts:{method:'dtf'}},
    {id:'screen-line',quantity:q(100),facts:{method:'screen'}},
    {id:'sew-line',quantity:q(100),facts:{method:null}}
  ]))
  const r=inspect(plan,[['dtf-line/cut',30],['screen-line/cut',30],['sew-line/cut',30]])
  assert.equal(r['dtf-line/dtf-on-cut'].dependency_ceiling_minor,30)
  assert.equal(r['screen-line/screen-on-cut'].dependency_ceiling_minor,0)
  assert.equal(r['sew-line/sew'].dependency_ceiling_minor,30)
})

test('ruleset structural validation is roundtrippable and yields same digest as actual plan',()=>{
  const s=sample(),validated=validateProductionRuleset(s.ruleset)
  const saved=JSON.parse(JSON.stringify(validated.ruleset))
  assert.deepEqual(validateProductionRuleset(saved),validated)
  assert.deepEqual(validated.required_facts,['method','supply'])
  assert.equal(validated.sha256,buildProductionRoute(s).ruleset_sha256)
  assert.deepEqual(buildProductionRoute({...s,ruleset:saved}),buildProductionRoute(s))
  s.ruleset.operations.reverse()
  assert.deepEqual(validateProductionRuleset(s.ruleset),validated)
  s.ruleset.operations[0].requires.push(edge('unknown'))
  code(()=>validateProductionRuleset(s.ruleset),'route_missing_dependency')
})
