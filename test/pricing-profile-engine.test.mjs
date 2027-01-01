import test from 'node:test'
import assert from 'node:assert/strict'
import {calculatePricingProfile,validatePricingConfig,pricingSha,pricingCurrencyDigits} from '../lib/pricing-profile-engine.mjs'

const fmt=(id,w,h,name=id)=>({id,name,width_mm:w,height_mm:h})
const rate=(format_id,qty_min,qty_max,unit_minor,forms=null)=>({format_id,qty_min,qty_max,unit_minor,forms})
const effect=(id,unit_minor,percent_bps,extra_forms=0,tariff_forms=0)=>({id,name:id,unit_minor,percent_bps,extra_forms,tariff_forms})
const base=(extra={})=>({
 kind:'dtf',currency:'RUB',quantity_mode:'bands',allow_format_rotation:true,grouping:'same_plane',
 limits:{max_width_mm:500,max_height_mm:500,max_forms:null},setup_minor:0,minimum_total_minor:null,
 minimum_scope:'none',minimum_quantity_threshold:null,minimum_rate_multiplier_bps:null,material_factor_bps:null,
 formats:[fmt('small',100,100),fmt('medium',200,100),fmt('large',400,100)],
 tariffs:[rate('small',1,25,100),rate('medium',1,25,120),rate('large',1,25,500),rate('small',26,null,80),rate('medium',26,null,90),rate('large',26,null,400)],
 effects:[],...extra
})
const place=(id,w=100,h=100,extra={})=>({id,width_mm:w,height_mm:h,colors:null,underbase:null,effects:[],...extra})
const at=(id,x,y=0,plane_id='front-M',extra={})=>place(id,100,100,{plane_id,x_mm:x,y_mm:y,...extra})
const run=(config,placements,quantity=10,extra={})=>calculatePricingProfile({id:'profile-1',revision:2,archived:false,config,...extra},{expected_revision:2,quantity,placements},'RUB')
const unresolved=(r,code)=>{assert.equal(r.status,'unconfigured');assert.equal(r.total_minor,null);assert.equal(r.minimum_adjustment_minor,null);assert.deepEqual(r.lines,[]);assert(r.issues.some(x=>x.code===code),JSON.stringify(r.issues))}

test('empty configuration is explicit missing evidence, never assumed price, setup or limits',()=>{
 const cfg=base({limits:{max_width_mm:null,max_height_mm:null,max_forms:null},setup_minor:null,formats:[],tariffs:[]})
 const r=run(cfg,[place('a')]);unresolved(r,'config_limits_missing')
 assert.deepEqual(r.issues.map(x=>x.code),['config_limits_missing','config_setup_missing','config_formats_missing','config_tariffs_missing'])
 assert.equal(r.config_sha256,pricingSha(validatePricingConfig(cfg)))
 assert.equal(r.snapshot.input_sha256,pricingSha(r.snapshot.input))
 assert.equal(r.currency_digits,2)
 // Actual configured free service is distinguishable from a missing tariff.
 const free=run(base({formats:[fmt('small',100,100)],tariffs:[rate('small',1,null,0)],grouping:'none'}),[place('a')])
 assert.equal(free.status,'priced');assert.equal(free.total_minor,0);assert.equal(free.lines.length,1)
})

test('tier bounds, no fallback to defaults, exact format envelope and explicit rotation',()=>{
 const cfg=base()
 const lower=run(cfg,[place('a')],25),upper=run(cfg,[place('a')],26)
 assert.equal(lower.lines[0].unit_minor,100);assert.equal(upper.lines[0].unit_minor,80)
 assert.equal(lower.total_minor,2500);assert.equal(upper.total_minor,2080)
 const gap=base({formats:[fmt('small',100,100)],tariffs:[rate('small',1,9,100),rate('small',11,null,90)]})
 unresolved(run(gap,[place('a')],10),'tariff_missing')
 // A larger configured format cannot silently substitute a missing price for the exact smaller format.
 unresolved(run(base({tariffs:[rate('medium',1,null,700)]}),[place('a')]),'tariff_missing')
 const rotated=run(cfg,[place('a',90,180)])
 assert.equal(rotated.lines[0].format_id,'medium')
 unresolved(run({...cfg,allow_format_rotation:false},[place('a',90,180)]),'format_missing')
 // Tariff orientation does not rotate a physically incompatible application.
 unresolved(run({...cfg,limits:{max_width_mm:90,max_height_mm:500,max_forms:null}},[place('a',100,80)]),'physical_size_limit')
})

test('nearest quantity mode is opt-in, ties use smaller point and selects actual cell',()=>{
 const cfg=base({quantity_mode:'nearest',formats:[fmt('small',100,100)],tariffs:[rate('small',10,10,170),rate('small',100,100,80)]})
 const tie=run(cfg,[place('a')],55),next=run(cfg,[place('a')],56)
 assert.equal(tie.lines[0].tariff_qty_min,10);assert.equal(tie.lines[0].unit_minor,170)
 assert.equal(next.lines[0].tariff_qty_min,100);assert.equal(next.lines[0].unit_minor,80)
 const explicit=run(cfg,[place('a')],1000);assert.equal(explicit.lines[0].tariff_qty_min,100)
 // Column selection is global. If a smaller point exists in another bucket,
 // missing format/form price in the selected column cannot silently jump to the next.
 const sparse=base({quantity_mode:'nearest',formats:[fmt('small',100,100),fmt('large',200,200)],
  tariffs:[rate('small',100,100,80),rate('large',10,10,170),rate('large',100,100,90)]})
 unresolved(run(sparse,[place('small')],11),'tariff_missing')

 assert.throws(()=>validatePricingConfig({...cfg,tariffs:[rate('small',10,null,170)]}),{code:'pricing_profile_invalid'})
})

test('same-plane bounding boxes group only supported geometry and optimize actual tariffs, not packing area',()=>{
 const cfg=base()
 const grouped=run(cfg,[at('one',0),at('two',100),at('three',300)])
 assert.equal(grouped.total_minor,2200)
 assert.deepEqual(grouped.lines.map(l=>l.placement_ids),[['one','two'],['three']])
 assert.equal(grouped.lines[0].width_mm,200);assert.equal(grouped.lines[0].format_id,'medium')
 const different=run(cfg,[at('one',0,0,'front-M'),at('two',100,0,'back-M'),at('three',200,0,'front-L')])
 assert.equal(different.total_minor,3000)
 assert(different.lines.every(l=>l.placement_ids.length===1))
 const unknown=run(cfg,[place('one'),place('two')])
 assert.equal(unknown.total_minor,2000);assert.deepEqual(unknown.grouping.unpositioned_ids,['one','two'])
 const far=run(cfg,[at('one',0),at('two',450)])
 assert.equal(far.total_minor,2000)
 // Bundling is not forced when an explicit larger-format price is more expensive.
 const expensive=run(base({tariffs:[rate('small',1,null,100),rate('medium',1,null,300),rate('large',1,null,700)]}),[at('one',0),at('two',100)])
 assert.equal(expensive.total_minor,2000);assert.equal(expensive.lines.length,2)
 // Equivalent price prefers fewer applications.
 const equivalent=run(base({tariffs:[rate('small',1,null,100),rate('medium',1,null,200)]}),[at('one',0),at('two',100)])
 assert.equal(equivalent.lines.length,1)
})

test('overlapping components are indivisible and incompatible geometry/processing fails closed',()=>{
 const cfg=base({tariffs:[rate('small',1,null,100),rate('medium',1,null,300),rate('large',1,null,700)],effects:[effect('foil',50,0)]})
 const overlapping=run(cfg,[at('one',0),at('two',75)])
 assert.equal(overlapping.lines.length,1);assert.equal(overlapping.total_minor,3000)
 const transitive=run(cfg,[at('one',0),at('two',75),at('three',150)])
 assert.equal(transitive.lines.length,1);assert.equal(transitive.lines[0].placement_ids.length,3);assert.equal(transitive.total_minor,7000)
 unresolved(run(cfg,[at('one',0),at('two',75,0,'front-M',{effects:['foil']})]),'incompatible_overlap')
 unresolved(run({...cfg,grouping:'none'},[at('one',0),at('two',75)]),'incompatible_overlap')
 const separate=run(cfg,[at('one',0),at('two',100,0,'front-M',{effects:['foil']})])
 assert.equal(separate.lines.length,2)
 unresolved(run(cfg,Array.from({length:13},(_,i)=>at('p'+i,100*i))),'group_limit')
 unresolved(run(cfg,[place('one',100,100,{effects:['unknown']})]),'effect_missing')
 assert.throws(()=>run(cfg,[place('one',100,100,{plane_id:'front-M'})]),{code:'pricing_quote_invalid'})
})

test('physical screen forms count confirmed underbase exactly once, tariff forms and effect fees are separate',()=>{
 const cfg=base({kind:'screenprint',grouping:'none',quantity_mode:'nearest',
   limits:{max_width_mm:380,max_height_mm:480,max_forms:6},setup_minor:37,minimum_total_minor:25000,minimum_scope:'quote',
   formats:[fmt('a',280,410)],
   tariffs:[rate('a',50,50,420,7)],effects:[effect('foil',15,1000,0,1)]})
 const p=place('front',220,250,{colors:5,underbase:true,effects:['foil']})
 const r=run(cfg,[p],50)
 assert.equal(r.status,'priced');assert.equal(r.lines[0].forms,6);assert.equal(r.lines[0].tariff_forms,7)
 assert.equal(r.lines[0].unit_minor,477);assert.equal(r.lines[0].run_minor,23850);assert.equal(r.lines[0].setup_minor,222)
 assert.equal(r.minimum_adjustment_minor,928);assert.equal(r.total_minor,25000)
 unresolved(run(cfg,[{...p,colors:6}],50),'physical_form_limit')
 unresolved(run(cfg,[{...p,underbase:null}],50),'underbase_required')
 unresolved(run(cfg,[{...p,colors:null}],50),'underbase_required')
 unresolved(run(cfg,[{...p,width_mm:390,height_mm:200}],50),'physical_size_limit')
 const cfg2={...cfg,minimum_total_minor:null,minimum_scope:'none',tariffs:[rate('a',50,50,420,8)],effects:[effect('foil',15,1000,1,1),effect('puff',20,2000,0,2)]}
 const combined=run(cfg2,[{...p,colors:4,effects:['foil','puff']}],50)
 assert.equal(combined.lines[0].forms,6)
 assert.equal(combined.lines[0].tariff_forms,8,'maximum tariff effect addition; no silent clamp')
 assert.equal(combined.lines[0].unit_minor,581,'sum percentages and fixed addends')
 unresolved(run({...cfg2,tariffs:[rate('a',50,50,420,6)]},[{...p,colors:4,effects:['foil','puff']}],50),'tariff_missing')
 const white=run({...cfg,minimum_total_minor:null,minimum_scope:'none',tariffs:[rate('a',50,50,100,1)],effects:[]},[place('white',100,100,{colors:1,underbase:false})],50)
 assert.equal(white.lines[0].forms,1);assert.equal(white.lines[0].setup_minor,37)
})

test('fixed-point money, currency identity and safe bounds',()=>{
 assert.equal(pricingCurrencyDigits('JPY'),0);assert.equal(pricingCurrencyDigits('KWD'),3);assert.equal(pricingCurrencyDigits('ZZZ'),null)
 const cfg=base({formats:[fmt('small',100,100)],tariffs:[rate('small',1,null,5)],effects:[effect('ink',0,1000)],minimum_total_minor:null})
 const r=run(cfg,[place('one',100,100,{effects:['ink']})],3)
 assert.equal(r.lines[0].unit_minor,6,'5.5 minor rounds half-up per application before quantity')
 assert.equal(r.total_minor,18)
 unresolved(calculatePricingProfile({id:'p',revision:2,config:cfg},{expected_revision:2,quantity:3,placements:[place('one')]},'USD'),'currency_mismatch')
 const effects=Array.from({length:30},(_,i)=>effect('effect-'+i,1000000000,100000))
 const high=base({formats:[fmt('small',100,100)],tariffs:[rate('small',1,null,1000000000)],effects})
 unresolved(run(high,[place('one',100,100,{effects:effects.map(e=>e.id)})],1000000),'amount_limit')
 assert.throws(()=>run(cfg,[place('one')],3,{config_sha256:'0'.repeat(64)}),{code:'pricing_profile_corrupt'})
 assert.throws(()=>calculatePricingProfile({id:'p',revision:3,config:cfg},{expected_revision:2,quantity:1,placements:[place('one')]},'RUB'),{code:'pricing_profile_stale'})
})

test('ambiguous and malformed configs, duplicate IDs and invalid evidence rejected structurally',()=>{
 for(const bad of [
  base({tariffs:[rate('small',1,20,1),rate('small',20,30,2)]}),
  base({tariffs:[rate('unknown',1,null,2)]}),
  base({formats:[fmt('x',10,20),fmt('y',20,10)],tariffs:[]}),
  base({formats:[fmt('constructor',10,20)],tariffs:[]}),
  base({tariffs:[rate('small',1,null,-1)]}),
  base({tariffs:[rate('small',1,null,1.5)]}),
  base({effects:[effect('illegal',1,0,1,0)]}),
  base({currency:'ZZZ'}),
  base({unknown:true}),
 ])assert.throws(()=>validatePricingConfig(bad),{code:'pricing_profile_invalid'})
 const cfg=base()
 for(const bad of [
  [place('a'),place('a')],
  [place('a',1.5,100)],
  [place('a',100,100,{colors:1})],
  [place('a',100,100,{effects:['foil','foil']})],
  [place('a',100,100,{plane_id:'front',x_mm:'0',y_mm:0})],
 ])assert.throws(()=>run(cfg,bad),{code:'pricing_quote_invalid'})
})

test('maximum supported tariff matrix and grouping partition use exact configured lookups',()=>{
 const formats=Array.from({length:100},(_,i)=>fmt('fmt-'+i,100*(i+1),100))
 const tariffs=formats.flatMap((f,i)=>Array.from({length:50},(_,q)=>rate(f.id,q+1,q+1,100+50*i)))
 const cfg=base({limits:{max_width_mm:11000,max_height_mm:100,max_forms:null},allow_format_rotation:false,formats,tariffs})
 const placements=Array.from({length:12},(_,i)=>at('n'+i,100*i))
 const quoted=run(cfg,placements,25)
 assert.equal(quoted.status,'priced');assert.equal(quoted.lines.length,1)
 assert.equal(quoted.lines[0].format_id,'fmt-11');assert.equal(quoted.lines[0].unit_minor,650)
 assert.equal(quoted.total_minor,16250)
})

test('material factor adjusts whole run and preparation independently; per-application small-run floor stays unscaled',()=>{
 const cfg=base({kind:'screenprint',grouping:'none',quantity_mode:'nearest',
  limits:{max_width_mm:400,max_height_mm:500,max_forms:6},setup_minor:5,
  formats:[fmt('small',100,100)],tariffs:[rate('small',10,10,101,2)],
  material_factor_bps:12500,minimum_scope:'application',minimum_quantity_threshold:4,
  minimum_total_minor:300,minimum_rate_multiplier_bps:50000})
 const placements=['front','back'].map(id=>place(id,100,100,{colors:2,underbase:false}))
 const r=run(cfg,placements,3)
 assert.equal(r.status,'priced');assert.equal(r.lines.length,2)
 for(const line of r.lines){
  assert.equal(line.unit_minor,101);assert.equal(line.run_minor,303);assert.equal(line.setup_minor,10)
  assert.equal(line.material_run_adjustment_minor,76,'303 × 1.25 rounds to 379; no per-piece intermediate round')
  assert.equal(line.material_setup_adjustment_minor,3,'10 × 1.25 rounds to 13')
  assert.equal(line.material_adjustment_minor,79)
  assert.equal(line.minimum_floor_minor,505,'maximum of 300 and 101×5, not multiplied by material factor')
  assert.equal(line.minimum_adjustment_minor,113,'505 - 303 - 10 - 79')
  assert.equal(line.total_minor,505)
 }
 assert.equal(r.material_adjustment_total_minor,158)
 assert.equal(r.application_minimum_total_minor,226)
 assert.equal(r.minimum_adjustment_minor,0,'no hidden whole-quote floor')
 assert.equal(r.total_minor,1010)
 const atThreshold=run(cfg,placements,4)
 assert.equal(atThreshold.lines[0].minimum_floor_minor,0)
 assert.equal(atThreshold.lines[0].minimum_adjustment_minor,0,'small-run threshold is exclusive')
 assert.equal(atThreshold.lines[0].total_minor,518);assert.equal(atThreshold.total_minor,1036)
 // Optional floor components are independent; null means that component is not enabled.
 const monetary=run({...cfg,minimum_total_minor:600,minimum_rate_multiplier_bps:null},placements,3)
 assert.equal(monetary.lines[0].minimum_floor_minor,600)
 const multiplier=run({...cfg,minimum_total_minor:null},placements,3)
 assert.equal(multiplier.lines[0].minimum_floor_minor,505)
 unresolved(run({...cfg,minimum_total_minor:null,minimum_rate_multiplier_bps:null},placements,3),'config_minimum_missing')
 // No effect at all on a profile explicitly configured without the surcharge.
 const noMaterial=run({...cfg,material_factor_bps:null},placements,4)
 assert.equal(noMaterial.material_adjustment_total_minor,0)
 assert.equal(noMaterial.lines[0].total_minor,414)
})

test('quote minimum requires explicit scope and threshold, not an implicit global floor',()=>{
 const cfg=base({minimum_scope:'quote',minimum_total_minor:1000,minimum_quantity_threshold:4,minimum_rate_multiplier_bps:null,material_factor_bps:11000,setup_minor:1})
 const p=[place('front'),place('back')]
 const r=run(cfg,p,3)
 assert.equal(r.lines[0].minimum_adjustment_minor,0)
 assert.equal(r.lines[0].minimum_floor_minor,0)
 assert.equal(r.lines[0].run_minor,300)
 assert.equal(r.lines[0].material_run_adjustment_minor,30)
 assert.equal(r.lines[0].total_minor,331)
 assert.equal(r.application_minimum_total_minor,0)
 assert.equal(r.minimum_adjustment_minor,338)
 assert.equal(r.total_minor,1000)
 const notSmall=run(cfg,p,4)
 assert.equal(notSmall.minimum_adjustment_minor,0);assert.equal(notSmall.total_minor,882)
 const unconditional=run({...cfg,minimum_quantity_threshold:null},p,4)
 assert.equal(unconditional.total_minor,1000)
 unresolved(run({...cfg,minimum_total_minor:null},p,3),'config_minimum_missing')
 const absent={...cfg};delete absent.minimum_scope
 assert.throws(()=>validatePricingConfig(absent),{code:'pricing_profile_invalid'})
 assert.throws(()=>validatePricingConfig({...cfg,minimum_scope:'none'}),{code:'pricing_profile_invalid'})
 assert.throws(()=>validatePricingConfig({...cfg,minimum_rate_multiplier_bps:10000}),{code:'pricing_profile_invalid'})
 assert.throws(()=>validatePricingConfig({...cfg,material_factor_bps:9000}),{code:'pricing_profile_invalid'})
})

test('per-application minimum participates in real DTF grouping optimization',()=>{
 const cfg=base({formats:[fmt('small',100,100),fmt('medium',200,100)],tariffs:[rate('small',1,null,100),rate('medium',1,null,250)],
  minimum_scope:'application',minimum_total_minor:200,minimum_quantity_threshold:2,minimum_rate_multiplier_bps:null})
 const p=[at('left',0),at('right',100)]
 const low=run(cfg,p,1)
 assert.equal(low.lines.length,1,'a grouping costs 250, but two distinct minimums would cost 400')
 assert.equal(low.total_minor,250)
 const separate=run(cfg,p,2)
 assert.equal(separate.lines.length,2,'minimum inactive at threshold; two rates cost less')
 assert.equal(separate.total_minor,400)
})

test('selected format preparation override is explicit, zero is free, missing selected rate is not borrowed',()=>{
 const cfg=base({setup_minor:null,formats:[{...fmt('small',100,100),setup_minor:0},{...fmt('medium',200,100),setup_minor:7},fmt('large',400,100)]})
 const free=run(cfg,[place('small')])
 assert.equal(free.status,'priced');assert.equal(free.lines[0].setup_minor,0);assert.equal(free.lines[0].setup_source,'format')
 const medium=run(cfg,[place('medium',180,100)])
 assert.equal(medium.lines[0].setup_minor,7);assert.equal(medium.lines[0].setup_rate_minor,7)
 const unknown=run(cfg,[place('big',350,100)])
 unresolved(unknown,'config_setup_missing')
 assert.deepEqual(unknown.issues[0].placement_ids,['big'])
 const general=run({...cfg,setup_minor:5},[place('big',350,100),place('small')])
 assert.equal(general.lines.find(l=>l.placement_ids[0]==='big').setup_minor,5)
 assert.equal(general.lines.find(l=>l.placement_ids[0]==='big').setup_source,'profile')
 assert.equal(general.lines.find(l=>l.placement_ids[0]==='small').setup_minor,0)
 const screen=base({kind:'screenprint',grouping:'none',setup_minor:null,limits:{max_width_mm:400,max_height_mm:500,max_forms:6},
  formats:[{...fmt('small',100,100),setup_minor:19}],tariffs:[rate('small',1,null,100,3)]})
 const r=run(screen,[place('three-forms',100,100,{colors:2,underbase:true})])
 assert.equal(r.lines[0].forms,3);assert.equal(r.lines[0].setup_rate_minor,19);assert.equal(r.lines[0].setup_minor,57)
 assert.throws(()=>validatePricingConfig({...screen,formats:[{...screen.formats[0],setup_minor:-1}]}),{code:'pricing_profile_invalid'})
 assert.throws(()=>validatePricingConfig({...screen,formats:[{...screen.formats[0],setup_minor:1.5}]}),{code:'pricing_profile_invalid'})
})
