import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { initLanguage } from '../public/js/i18n.js'
import { setShopFormat } from '../public/js/core.js'
import { draftFromRules,rulesFromDraft,requiredPreviewFacts,renderProductionRules,renderRoutePreview,productionRulesView } from '../public/js/views/production-rules.js'
import {validateProductionRuleset,buildProductionRoute,productionRouteReadiness} from '../lib/production-route-engine.mjs'
const fetcher=async path=>{try {const body=readFileSync(new URL('../public'+path,import.meta.url),'utf8');return{ok:true,text:async()=>body}}catch{return{ok:false,text:async()=>''}}}
const example=JSON.parse(readFileSync(new URL('../docs/examples/production-route.json',import.meta.url),'utf8'))
const pick=r=>({operations:r.operations,choice_groups:r.choice_groups})
test('graphical editor round trips every rule and group field, including dependency conditions and fixed quantities',()=>{
 const original=validateProductionRuleset(example.ruleset)
 const roundtrip=validateProductionRuleset({...pick(rulesFromDraft(draftFromRules(pick(original.ruleset)))),id:original.ruleset.id,revision:original.ruleset.revision})
 assert.equal(roundtrip.sha256,original.sha256)
 assert.deepEqual(roundtrip.ruleset,original.ruleset)
 assert.deepEqual(requiredPreviewFacts(original.ruleset),original.required_facts)
 const q={operations:[{id:'one',title:'Печать',department_id:'a',quantity:{unit:'kg',precision:3,quantity_minor:12345},when:[{fact:'mixed',values:['1',1,true,null,false]}],requires:[]}],choice_groups:[]}
 assert.deepEqual(rulesFromDraft(draftFromRules(q)),q)
})
test('unknown advanced configuration fields are rejected, invalid quantities and absent values cannot silently become zero/false',()=>{
 const rules=pick(example.ruleset)
 assert.throws(()=>draftFromRules({...rules,unknown:1}))
 assert.throws(()=>draftFromRules({...rules,operations:[{...rules.operations[0],unexpected:'field'}]}))
 const draft=draftFromRules(rules);draft.operations[0].quantity={mode:'fixed',unit:'kg',precision:'3',amount:'1.2345'}
 assert.throws(()=>rulesFromDraft(draft))
 const original=draftFromRules(rules);original.operations[0].when[0].values[0]={kind:'boolean',value:''}
 assert.throws(()=>rulesFromDraft(original))
})
test('preview renders dependency modes, quantity bound, safe labels, warnings and does not render active production controls',async()=>{
 await initLanguage({language:'ru',fetcher});setShopFormat({currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow'})
 const plan=buildProductionRoute(example), readiness=productionRouteReadiness(plan,{plan_sha256:plan.plan_sha256,completed:[]})
 plan.nodes[0].title='<script>no</script>'
 const out=renderRoutePreview({mode:'preview_only',approved_spec:false,ruleset_revision:1,plan,readiness})
 assert.match(out,/Предлагаемый маршрут \(не запущен\)/)
 assert.match(out,/Верхняя граница по зависимостям/)
 assert.match(out,/шт\./)
 const custom=structuredClone(plan);custom.nodes[0].quantity.unit='custom-fixture-unit'
 assert.match(renderRoutePreview({mode:'preview_only',approved_spec:false,ruleset_revision:1,plan:custom,readiness}),/custom-fixture-unit/)
 await initLanguage({language:'en',fetcher});assert.match(renderRoutePreview({mode:'preview_only',approved_spec:false,ruleset_revision:1,plan,readiness}),/pcs/)
 assert.match(out,/Допускается частичная передача/)
 assert.match(out,/Полностью завершить весь объём/)
 assert.match(out,/&lt;script&gt;no&lt;\/script&gt;/)
 assert.doesNotMatch(out,/<script>|data-rr-action="(activate|approve|start)"/)
 assert.doesNotMatch(renderRoutePreview({mode:'preview_only',approved_spec:true,plan,readiness}),/rr-node/)
})
test('rule screen escapes user strings, displays reserved facts separately, uses saved version, and includes advanced editor and change reason',async()=>{
 await initLanguage({language:'en',fetcher})
 const ruleset=structuredClone(example.ruleset)
 ruleset.operations[0].title='<img src=x onerror=alert(1)>'
 ruleset.operations[0].when.push({fact:'variant_id',values:[1]})
 const current={revision:1,reason:'<script>version</script>',actor:'Manager',created_at:'2026-12-30',ruleset}
 const state={draft:draftFromRules(pick(ruleset)),mode:'guided',demand:'12345678-9abc-4def-8abc-123456789abc',selectedRules:current,facts:[{kind:'',value:''},{kind:'',value:''}],reason:''}
 const out=renderProductionRules({current,history:[current]},state)
 assert.match(out,/Visual editor/)
 assert.match(out,/Advanced JSON/)
 assert.match(out,/Reason for new version/)
 assert.match(out,/Provided automatically by the demand: Variant identifier/)
 assert.match(out,/Calculates using the selected saved version, not unsaved edits/)
 assert.doesNotMatch(out,/<img src=x|<script>version/)
 assert.match(out,/&lt;img src=x onerror=alert\(1\)&gt;/)
 assert.match(out,/&lt;script&gt;version&lt;\/script&gt;/)
 assert.equal(requiredPreviewFacts(ruleset).length,3)
 const advanced=renderProductionRules({current,history:[current]},{...state,mode:'advanced',json:'</textarea><script>no</script>'})
 assert.match(advanced,/&lt;\/textarea&gt;&lt;script&gt;no&lt;\/script&gt;/)
 assert.doesNotMatch(advanced,/<script>no/)
})
test('direct URL for staff checks manager access before any fetch',async()=>{
 await initLanguage({language:'en',fetcher})
 const nodes=new Map(['#view','#page-title','#page-actions','#crumb'].map(k=>[k,{innerHTML:'',textContent:''}]))
 const oldDoc=globalThis.document,oldWin=globalThis.window,oldLocation=globalThis.location,oldFetch=globalThis.fetch
 let calls=0
 globalThis.window={__me:{can_manage:false}};globalThis.location={hash:'#/production-rules'}
 globalThis.document={querySelector:s=>nodes.get(s),getElementById:()=>({})}
 globalThis.fetch=async()=>{calls++;throw Error('Network not allowed')}
 try{await productionRulesView();assert.match(nodes.get('#view').innerHTML,/available to managers only/);assert.equal(calls,0)}
 finally{globalThis.document=oldDoc;globalThis.window=oldWin;globalThis.location=oldLocation;globalThis.fetch=oldFetch}
})

test('manager controller exercises visual editing, saves exact rule request, and previews saved rules only',async()=>{
 await initLanguage({language:'en',fetcher})
 const uid='12345678-9abc-4def-8abc-123456789abc'
 const view={innerHTML:'',querySelectorAll:()=>[],querySelector:()=>null}
 const nodes=new Map([['#view',view],...['#page-title','#page-actions','#crumb'].map(k=>[k,{innerHTML:'',textContent:''}])])
 const globals={document:globalThis.document,window:globalThis.window,location:globalThis.location,fetch:globalThis.fetch}
 globalThis.window={__me:{can_manage:true},confirm:()=>true};globalThis.location={hash:'#/production-rules?demand='+uid};globalThis.document={querySelector:s=>nodes.get(s),getElementById:()=>({})}
 let saved=null,requests=[]
 const respond=data=>({ok:true,status:200,text:async()=>JSON.stringify(data)})
 globalThis.fetch=async(url,opts)=>{
  requests.push([opts.method,url,opts.body&&JSON.parse(opts.body)])
  if(url==='/api/production/route-rules'&&opts.method==='GET')return respond({current:saved,history:saved?[saved]:[]})
  if(url==='/api/production/route-rules'&&opts.method==='POST'){
   const b=JSON.parse(opts.body),r=validateProductionRuleset({id:'organization-production',revision:b.expected_revision+1,operations:b.operations,choice_groups:b.choice_groups})
   saved={revision:1,sha256:r.sha256,ruleset:r.ruleset,reason:b.reason,actor:'Browser manager',created_at:'2026-12-30'}
   return respond({rules:saved,replayed:false})
  }
  if(url==='/api/production-demands/'+uid+'/route-preview'){
   const b=JSON.parse(opts.body),plan=buildProductionRoute({demand_kind:'customer_order',demand_ref:uid,spec_sha256:'a'.repeat(64),lines:[{id:uid,facts:b.facts,quantity:{unit:'piece',precision:0,quantity_minor:30}}],ruleset:saved.ruleset})
   return respond({mode:'preview_only',approved_spec:false,demand_uid:uid,ruleset_revision:1,plan,readiness:productionRouteReadiness(plan,{plan_sha256:plan.plan_sha256,completed:[]})})
  }
  throw Error('Unexpected request')
 }
 const click=(action,p='')=>view.onclick({target:{closest:()=>({dataset:{rrAction:action,rrTarget:p}})}})
 const input=(path,value)=>view.oninput({target:{id:'',tagName:'INPUT',dataset:{rrPath:path},value}})
 const change=(path,value)=>view.onchange({target:{id:'',tagName:'SELECT',dataset:{rrPath:path},value}})
 const until=async needle=>{for(let i=0;i<50;i++){if(view.innerHTML.includes(needle))return;await new Promise(r=>setTimeout(r,5))}throw Error('Missing content '+needle)}
 try{
  await productionRulesView();click('add-operation','operations');input('operations.0.title','Cut');input('operations.0.department_id','cutting')
  click('add-operation','operations');input('operations.1.title','Print');input('operations.1.department_id','print')
  click('add-condition','operations.1.when');input('operations.1.when.0.fact','method');input('operations.1.when.0.values.0.value','dtf')
  click('add-dependency','operations.1.requires');change('operations.1.requires.0.operation_id','operation-1');change('operations.1.requires.0.mode','quantity')
  view.oninput({target:{id:'rr-reason',dataset:{},value:'Created cut and print rules'}});click('save')
  await until('Rules saved; no production was started.')
  const write=requests.find(r=>r[0]==='POST')[2]
  assert.equal(write.operations.length,2);assert.equal(write.operations[1].requires[0].mode,'quantity')
  assert.deepEqual(write.operations[1].when,[{fact:'method',values:['dtf']}]);assert.equal(write.expected_revision,0);assert.ok(write.request_id)
  // Unsaved edits are not part of preview. User-provided facts are explicit.
  input('operations.1.title','Not saved')
  change('facts.0.kind','text');input('facts.0.value','dtf');click('preview')
  await until('Proposed route (not activated)')
  const previewReq=requests.find(r=>r[1].endsWith('/route-preview'))[2]
  assert.deepEqual(previewReq,{ruleset_revision:1,facts:{method:'dtf'}})
  assert.match(view.innerHTML,/<strong>Print<\/strong>/)
  assert.match(view.innerHTML,/Blocked by prerequisites/)
  assert.equal(requests.filter(r=>r[0]==='POST').length,2)
 }finally{Object.assign(globalThis,globals)}
})
