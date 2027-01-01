import test from 'node:test'
import assert from 'node:assert/strict'
import {calculatePricingProfile} from '../lib/pricing-profile-engine.mjs'

// Synthetic independent fixtures: no Custom Merch prices or production data.
const fmt=(id,w,h)=>({id,name:id,width_mm:w,height_mm:h})
const rate=(format_id,qty_min,qty_max,unit_minor,forms=null)=>({format_id,qty_min,qty_max,unit_minor,forms})
const effect=(id,unit_minor,percent_bps,extra_forms=0,tariff_forms=0)=>({id,name:id,unit_minor,percent_bps,extra_forms,tariff_forms})
const base=extra=>({kind:'dtf',currency:'RUB',quantity_mode:'bands',allow_format_rotation:true,grouping:'same_plane',limits:{max_width_mm:64,max_height_mm:64,max_forms:null},setup_minor:3,minimum_total_minor:null,formats:[fmt('s',4,4),fmt('m',8,4),fmt('l',12,8),fmt('xl',16,16)],tariffs:[rate('s',1,null,7),rate('m',1,null,12),rate('l',1,null,18),rate('xl',1,null,29)],effects:[],...extra})
const p=(id,x,y,w=4,h=4,plane_id='common',extras={})=>({id,width_mm:w,height_mm:h,colors:null,underbase:null,effects:[],plane_id,x_mm:x,y_mm:y,...extras})
const quote=(config,placements,quantity=3,extras={})=>calculatePricingProfile({id:'independent',revision:4,archived:false,config},{expected_revision:4,quantity,placements,...extras},'RUB')
const reject=(result,code)=>{assert.equal(result.status,'unconfigured');assert.equal(result.total_minor,null);assert.deepEqual(result.lines,[]);assert.ok(result.issues.some(i=>i.code===code),JSON.stringify(result.issues))}

// Independent exhaustive set partitions, not the engine's bitmask DP.
function* partitions(xs){
 if(!xs.length){yield [];return}
 const [first,...rest]=xs
 for(const groups of partitions(rest)){
  yield [[first],...groups]
  for(let i=0;i<groups.length;i++)yield groups.map((g,j)=>i===j?[first,...g]:g)
 }
}
const intersects=(a,b)=>a.x_mm<b.x_mm+b.width_mm&&b.x_mm<a.x_mm+a.width_mm&&a.y_mm<b.y_mm+b.height_mm&&b.y_mm<a.y_mm+a.height_mm
function oracle(config,placements,quantity){
 let best=null
 for(const groups of partitions(placements)){
  const where=new Map(groups.flatMap((g,i)=>g.map(x=>[x.id,i])))
  if(placements.some(a=>placements.some(b=>a.plane_id===b.plane_id&&intersects(a,b)&&where.get(a.id)!==where.get(b.id))))continue
  let cost=0,valid=true
  for(const g of groups){
   if(g.some(p=>p.plane_id!==g[0].plane_id||JSON.stringify(p.effects)!==JSON.stringify(g[0].effects))){valid=false;break}
   const w=Math.max(...g.map(x=>x.x_mm+x.width_mm))-Math.min(...g.map(x=>x.x_mm)),h=Math.max(...g.map(x=>x.y_mm+x.height_mm))-Math.min(...g.map(x=>x.y_mm))
   const f=config.formats.find(f=>w<=f.width_mm&&h<=f.height_mm||config.allow_format_rotation&&h<=f.width_mm&&w<=f.height_mm)
   if(w>config.limits.max_width_mm||h>config.limits.max_height_mm||!f){valid=false;break}
   const rate=config.tariffs.find(t=>t.format_id===f.id&&quantity>=t.qty_min&&(t.qty_max===null||quantity<=t.qty_max))
   if(!rate){valid=false;break}
   const setup=f.setup_minor??config.setup_minor
   if(setup===null){valid=false;break}
   cost+=quantity*rate.unit_minor+setup
  }
  if(valid&&(best===null||cost<best.cost||cost===best.cost&&groups.length<best.n))best={cost,n:groups.length}
 }
 return best
}

test('seeded independent exhaustive geometry and cost oracle; permutations preserve money and application count',()=>{
 let state=0x93211514
 const next=n=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return (state>>>8)%n}
 for(let trial=0;trial<100;trial++){
  const config=base({setup_minor:next(8),allow_format_rotation:!!next(2)})
  config.tariffs.forEach(t=>t.unit_minor=next(50))
  if(trial%4===0)config.setup_minor=null
  config.formats.forEach(f=>{if(next(3)!==0)f.setup_minor=next(9)})
  const n=2+next(5),quantity=1+next(20),placements=Array.from({length:n},(_,i)=>p('p'+i,next(20)-6,next(16)-4,1+next(4),1+next(4),'plane'+next(2)))
  const expected=oracle(config,placements,quantity),actual=quote(config,placements,quantity)
  if(expected===null){assert.equal(actual.status,'unconfigured',`trial ${trial}`);assert.equal(actual.total_minor,null);continue}
  assert.equal(actual.status,'priced',`trial ${trial}: ${JSON.stringify(actual.issues)}`)
  assert.equal(actual.total_minor,expected.cost,`trial ${trial}`);assert.equal(actual.lines.length,expected.n,`trial ${trial}`)
  assert.deepEqual(actual.lines.flatMap(l=>l.placement_ids).sort(),placements.map(x=>x.id).sort())
  const reversed=quote(config,[...placements].reverse(),quantity)
  assert.equal(reversed.total_minor,expected.cost);assert.equal(reversed.lines.length,expected.n)
 }
})

test('touching edges need not merge; 1 mm overlap chain cannot split; disjoint effects cannot merge',()=>{
 const config=base({tariffs:[rate('s',1,null,1),rate('m',1,null,100),rate('l',1,null,200)],effects:[effect('x',0,0)]})
 const edge=quote(config,[p('a',0,0),p('b',4,0)])
 assert.equal(edge.lines.length,2)
 const overlap=quote(config,[p('a',0,0),p('b',3,0),p('c',6,0)])
 assert.equal(overlap.lines.length,1);assert.equal(overlap.lines[0].width_mm,10)
 reject(quote(config,[p('a',0,0),p('b',3,0,4,4,'common',{effects:['x']})]),'incompatible_overlap')
 const different=quote(base({effects:[effect('x',0,0)]}),[p('a',0,0),p('b',4,0,4,4,'common',{effects:['x']})])
 assert.equal(different.lines.length,2)
})

test('missing tier, physical axes, unknown effect and incomplete placement never produce partial total',()=>{
 const config=base({limits:{max_width_mm:12,max_height_mm:8,max_forms:null},tariffs:[rate('s',1,2,7),rate('m',1,2,12),rate('l',1,2,18)]})
 reject(quote(config,[p('good',0,0),p('too-wide',0,0,13,4,'other')],2),'physical_size_limit')
 reject(quote(config,[p('a',0,0)],3),'tariff_missing')
 reject(quote(config,[p('good',0,0),p('bad',0,0,4,4,'other',{effects:['unknown']})],2),'effect_missing')
 reject(quote(config,[p('wrong-axis',0,0,4,10)],2),'physical_size_limit')
 const atBound=quote(config,[p('edge',0,0,12,8)],2);assert.equal(atBound.status,'priced')
})

const screen=extra=>base({kind:'screenprint',grouping:'none',quantity_mode:'nearest',limits:{max_width_mm:12,max_height_mm:16,max_forms:5},formats:[fmt('s',4,4),fmt('m',8,12)],tariffs:[rate('s',1,1,7,3),rate('s',11,11,5,3),rate('m',1,1,12,3),rate('m',11,11,8,3)],...extra})
const sp=(id,colors=2,underbase=true,extras={})=>({id,width_mm:4,height_mm:4,colors,underbase,effects:[],...extras})

test('nearest tie selects lower quantity point, not cheaper price; screen forms and physical axes are independent',()=>{
 const config=screen({setup_minor:2,effects:[effect('a',1,1250,1,2),effect('b',2,3750,0,1)],tariffs:[rate('s',1,1,7,6),rate('s',11,11,5,6)]})
 const tied=quote(config,[sp('a',2,true,{effects:['a','b']})],6)
 assert.equal(tied.lines[0].tariff_qty_min,1);assert.equal(tied.lines[0].forms,4);assert.equal(tied.lines[0].tariff_forms,6)
 // 7*1.50 rounds 10.5 to 11, +3 explicit effect fees; setup uses only 4 physical forms.
 assert.equal(tied.lines[0].unit_minor,14);assert.equal(tied.lines[0].setup_minor,8);assert.equal(tied.total_minor,92)
 const upper=quote(config,[sp('a',2,true,{effects:['a','b']})],7);assert.equal(upper.lines[0].tariff_qty_min,11)
 reject(quote(config,[sp('a',4,true,{effects:['a','b']})],6),'physical_form_limit')
 reject(quote(config,[sp('a',2,null,{effects:['a','b']})],6),'underbase_required')
 reject(quote(config,[sp('a',2,true,{width_mm:13,height_mm:8,effects:['a','b']})],6),'physical_size_limit')
 reject(quote({...config,tariffs:[rate('s',1,1,7,4)]},[sp('a',2,true,{effects:['a','b']})],6),'tariff_missing')
})

test('nearest column is common to the matrix; a hole cannot select a distant tier',()=>{
 const config=screen({tariffs:[rate('s',1,1,7,3),rate('m',11,11,8,3)]})
 reject(quote(config,[sp('a')],10),'tariff_missing')
 reject(quote(config,[sp('a',2,true,{width_mm:8,height_mm:12})],2),'tariff_missing')
 assert.equal(quote(config,[sp('a')],6).lines[0].tariff_qty_min,1)
})

test('threshold, separate preparation and run rounding, pre-material rate floor, per-application versus quote minimum',()=>{
 const cfg=screen({setup_minor:2,material_factor_bps:11250,minimum_scope:'application',minimum_quantity_threshold:4,minimum_total_minor:50,minimum_rate_multiplier_bps:85000})
 const result=quote(cfg,[sp('front'),sp('back')],3)
 assert.equal(result.status,'priced');assert.equal(result.lines.length,2)
 for(const row of result.lines){
  assert.equal(row.unit_minor,7);assert.equal(row.run_minor,21);assert.equal(row.setup_minor,6)
  assert.equal(row.material_run_adjustment_minor,3);assert.equal(row.material_setup_adjustment_minor,1)
  assert.equal(row.material_adjustment_minor,4);assert.equal(row.minimum_floor_minor,60)
  assert.equal(row.minimum_adjustment_minor,29);assert.equal(row.total_minor,60)
 }
 assert.equal(result.total_minor,120);assert.equal(result.minimum_adjustment_minor,0);assert.equal(result.application_minimum_total_minor,58);assert.equal(result.material_adjustment_total_minor,8)
 // Exact threshold excludes the minimum. At five pieces, whole-run rounding gives 39 rather than 40 (rounding per piece).
 const threshold=quote(cfg,[sp('front')],4);assert.equal(threshold.lines[0].minimum_floor_minor,0);assert.equal(threshold.total_minor,39)
 const above=quote(cfg,[sp('front')],5);assert.equal(above.lines[0].material_run_adjustment_minor,4);assert.equal(above.total_minor,46)
 const quoteFloor=quote({...cfg,minimum_scope:'quote',minimum_total_minor:100,minimum_rate_multiplier_bps:null},[sp('front'),sp('back')],3)
 assert.equal(quoteFloor.total_minor,100);assert.equal(quoteFloor.application_minimum_total_minor,0);assert.equal(quoteFloor.minimum_adjustment_minor,38)
 const floorDominates=quote({...cfg,minimum_total_minor:70},[sp('front')],3)
 assert.equal(floorDominates.total_minor,70,'material coefficient must not multiply fixed minimum')
 reject(quote({...cfg,minimum_total_minor:null,minimum_rate_multiplier_bps:null},[sp('front')],3),'config_minimum_missing')
})

test('per-application minimum participates in DTF partition optimization; quote floor is not multiplied',()=>{
 const cfg=base({setup_minor:0,tariffs:[rate('s',1,null,7),rate('m',1,null,20)],minimum_scope:'application',minimum_total_minor:30})
 const result=quote(cfg,[p('a',0,0),p('b',4,0)],1)
 assert.equal(result.lines.length,1);assert.equal(result.total_minor,30)
 const separated=quote(cfg,[p('a',0,0),p('b',4,0,4,4,'another')],1)
 assert.equal(separated.lines.length,2);assert.equal(separated.total_minor,60)
 const quoteOnly=quote({...cfg,minimum_scope:'quote'},[p('a',0,0),p('b',4,0,4,4,'another')],1)
 assert.equal(quoteOnly.total_minor,30);assert.equal(quoteOnly.minimum_adjustment_minor,16)
})

test('near safe-integer monetary limit: exact cents and explicit overflow, never an approximate amount',()=>{
 const cfg=screen({setup_minor:999999999,material_factor_bps:12345,tariffs:[rate('s',1,1,999999999,3)]})
 const count=1000000,raw=999999999n*BigInt(count),setup=999999999n*3n
 const halfUp=(n,d)=>(n*2n+d)/(2n*d)
 const expected=halfUp(raw*12345n,10000n)+halfUp(setup*12345n,10000n)
 const result=quote(cfg,[sp('a')],count)
 assert.equal(result.status,'priced');assert.equal(BigInt(result.total_minor),expected)
 assert.equal(BigInt(result.lines[0].material_run_adjustment_minor),halfUp(raw*12345n,10000n)-raw)
 assert.equal(BigInt(result.lines[0].material_setup_adjustment_minor),halfUp(setup*12345n,10000n)-setup)
 assert.ok(Number.isSafeInteger(result.total_minor))
 reject(quote({...cfg,material_factor_bps:100000},[sp('a')],count),'amount_limit')
})

test('selected format supplies its setup; explicit free, inherited and missing setup are distinct',()=>{
 const cfg=screen({setup_minor:null,formats:[{...fmt('s',4,4),setup_minor:3},{...fmt('m',8,12),setup_minor:0}],tariffs:[rate('s',1,1,7,3),rate('m',1,1,9,3)]})
 const explicit=quote(cfg,[sp('a')],1);assert.equal(explicit.lines[0].setup_minor,9);assert.equal(explicit.lines[0].setup_source,'format');assert.equal(explicit.total_minor,16)
 const free=quote(cfg,[sp('a',2,true,{width_mm:8,height_mm:12})],1);assert.equal(free.lines[0].setup_minor,0);assert.equal(free.lines[0].setup_source,'format');assert.equal(free.total_minor,9)
 const inherits={...cfg,setup_minor:2,formats:[{...cfg.formats[0],setup_minor:null},cfg.formats[1]]}
 const inherited=quote(inherits,[sp('a')],1);assert.equal(inherited.lines[0].setup_minor,6);assert.equal(inherited.lines[0].setup_source,'profile')
 reject(quote({...inherits,setup_minor:null},[sp('a')],1),'config_setup_missing')
 reject(quote({...inherits,setup_minor:null},[sp('a'),sp('b',2,true,{width_mm:8,height_mm:12})],1),'config_setup_missing')
 // The larger application price is not the cheaper choice after its actual format-specific setup.
 const dtf=base({setup_minor:0,formats:[{...fmt('s',4,4),setup_minor:0},{...fmt('m',8,4),setup_minor:100}],tariffs:[rate('s',1,null,7),rate('m',1,null,1)]})
 const separate=quote(dtf,[p('a',0,0),p('b',4,0)],1);assert.equal(separate.lines.length,2);assert.equal(separate.total_minor,14)
 const shared=quote({...dtf,formats:[{...dtf.formats[0],setup_minor:100},{...dtf.formats[1],setup_minor:0}]},[p('a',0,0),p('b',4,0)],1)
 assert.equal(shared.lines.length,1);assert.equal(shared.total_minor,1)
})
