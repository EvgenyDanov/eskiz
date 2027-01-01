/**
 * Isolated opt-in tariff calculation. Nothing here resolves a legacy price book,
 * supplies a default tariff, models material costs, or writes an invoice/order.
 * All geometry is in millimetres and all money is integer ISO minor units.
 */
import {createHash} from 'node:crypto'

export const PRICING_PROFILE_LIMITS=Object.freeze({
  maxDimension:100000,maxCoordinate:100000,maxQuantity:1000000,maxForms:1000,
  maxMinor:1000000000,maxPercentBps:100000,maxFormats:100,maxTariffs:5000,
  maxEffects:100,maxSelectedEffects:30,maxPlacements:80,maxGroupComponents:12,
  maxConfigBytes:512*1024,maxMaterialFactorBps:100000,maxMinimumRateMultiplierBps:10000000000,
})
const L=PRICING_PROFILE_LIMITS
export const pricingFail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalidProfile=()=>pricingFail(400,'pricing_profile_invalid','Invalid pricing profile configuration.')
const invalidQuote=()=>pricingFail(400,'pricing_quote_invalid','Invalid pricing preview input.')
const plain=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&(Object.getPrototypeOf(o)===Object.prototype||Object.getPrototypeOf(o)===null)
const keys=(o,required,optional,fail)=>{
 if(!plain(o)||Object.keys(o).some(k=>!required.includes(k)&&!optional.includes(k))||required.some(k=>!Object.hasOwn(o,k)))fail()
}
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const nullable=(n,min,max)=>n===null||integer(n,min,max)
const boolean=v=>typeof v==='boolean'
export const pricingId=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x)
export const pricingName=x=>typeof x==='string'&&x.length>=1&&x.length<=120&&x.trim()===x&&!/[\u0000-\u001f\u007f]/.test(x)
export const pricingRevision=(n,min=0)=>integer(n,min,100)
export const pricingRequestId=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(x)
const uniqueIds=a=>new Set(a.map(x=>x.id)).size===a.length
const sortedUnique=a=>[...new Set(a)].sort()
const sameArray=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i])
const currencies=new Set(Intl.supportedValuesOf('currency'))
export function pricingCurrencyDigits(v){
 if(typeof v!=='string'||!currencies.has(v))return null
 const digits=new Intl.NumberFormat('en',{style:'currency',currency:v}).resolvedOptions().maximumFractionDigits
 return integer(digits,0,3)?digits:null
}
export const pricingSha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Valid draft definitions may have empty lists or explicitly null unresolved numeric limits. */
export function validatePricingConfig(raw){
 keys(raw,['kind','currency','quantity_mode','allow_format_rotation','grouping','limits','setup_minor','minimum_total_minor','formats','tariffs','effects'],['minimum_scope','minimum_quantity_threshold','minimum_rate_multiplier_bps','material_factor_bps'],invalidProfile)
 const {kind,currency,quantity_mode,allow_format_rotation,grouping}=raw
 if(!['dtf','screenprint','custom'].includes(kind)||pricingCurrencyDigits(currency)===null||
    !['bands','nearest'].includes(quantity_mode)||!boolean(allow_format_rotation)||
    !['none','same_plane'].includes(grouping)||(grouping==='same_plane'&&kind!=='dtf')||
    !nullable(raw.setup_minor,0,L.maxMinor)||!nullable(raw.minimum_total_minor,0,L.maxMinor))invalidProfile()
 // Optional null is an explicit absence of a feature, not a monetary assumption.
 // In particular a positive floor must name its scope; it is never silently global.
 const minimum_scope=Object.hasOwn(raw,'minimum_scope')?raw.minimum_scope:(raw.minimum_total_minor===null?'none':null)
 const minimum_quantity_threshold=Object.hasOwn(raw,'minimum_quantity_threshold')?raw.minimum_quantity_threshold:null
 const minimum_rate_multiplier_bps=Object.hasOwn(raw,'minimum_rate_multiplier_bps')?raw.minimum_rate_multiplier_bps:null
 const material_factor_bps=Object.hasOwn(raw,'material_factor_bps')?raw.material_factor_bps:null
 if(!['none','application','quote'].includes(minimum_scope)||!nullable(minimum_quantity_threshold,1,L.maxQuantity)||
    !nullable(minimum_rate_multiplier_bps,0,L.maxMinimumRateMultiplierBps)||!nullable(material_factor_bps,10000,L.maxMaterialFactorBps)||
    (minimum_scope==='none'&&(raw.minimum_total_minor!==null||minimum_quantity_threshold!==null||minimum_rate_multiplier_bps!==null))||
    (minimum_scope==='quote'&&minimum_rate_multiplier_bps!==null))invalidProfile()
 keys(raw.limits,['max_width_mm','max_height_mm','max_forms'],[],invalidProfile)
 const {max_width_mm,max_height_mm,max_forms}=raw.limits
 if(!nullable(max_width_mm,1,L.maxDimension)||!nullable(max_height_mm,1,L.maxDimension)||
    (kind==='screenprint'?!nullable(max_forms,1,L.maxForms):max_forms!==null))invalidProfile()
 if(!Array.isArray(raw.formats)||raw.formats.length>L.maxFormats||!Array.isArray(raw.tariffs)||raw.tariffs.length>L.maxTariffs||
    !Array.isArray(raw.effects)||raw.effects.length>L.maxEffects)invalidProfile()
 const formats=raw.formats.map(f=>{
  keys(f,['id','name','width_mm','height_mm'],['setup_minor'],invalidProfile)
  const setup_minor=Object.hasOwn(f,'setup_minor')?f.setup_minor:null
  if(!pricingId(f.id)||!pricingName(f.name)||!integer(f.width_mm,1,L.maxDimension)||!integer(f.height_mm,1,L.maxDimension)||!nullable(setup_minor,0,L.maxMinor))invalidProfile()
  return {id:f.id,name:f.name,width_mm:f.width_mm,height_mm:f.height_mm,setup_minor}
 })
 if(!uniqueIds(formats))invalidProfile()
 // Duplicate physical envelopes become ambiguous price definitions, not an arbitrary tie.
 const geometryKeys=formats.map(f=>allow_format_rotation?[Math.min(f.width_mm,f.height_mm),Math.max(f.width_mm,f.height_mm)].join('x'):`${f.width_mm}x${f.height_mm}`)
 if(new Set(geometryKeys).size!==formats.length)invalidProfile()
 const formatIds=new Set(formats.map(f=>f.id))
 const tariffs=raw.tariffs.map(t=>{
  keys(t,['qty_min','qty_max','format_id','forms','unit_minor'],[],invalidProfile)
  if(!integer(t.qty_min,1,L.maxQuantity)||!formatIds.has(t.format_id)||
      (kind==='screenprint'?!integer(t.forms,1,L.maxForms):t.forms!==null)||
      !integer(t.unit_minor,0,L.maxMinor)||
      (quantity_mode==='nearest'?t.qty_max!==t.qty_min:!nullable(t.qty_max,t.qty_min,L.maxQuantity)))invalidProfile()
  return {qty_min:t.qty_min,qty_max:t.qty_max,format_id:t.format_id,forms:t.forms,unit_minor:t.unit_minor}
 })
 const buckets=new Map()
 for(const t of tariffs){
  // ID syntax includes ':' but not '|'. Thus the composite bucket key is injective.
  const key=`${t.format_id}|${t.forms??'none'}`
  const a=buckets.get(key)||[];a.push(t);buckets.set(key,a)
 }
 for(const a of buckets.values()){
  a.sort((x,y)=>x.qty_min-y.qty_min)
  for(let i=1;i<a.length;i++){
   const prev=a[i-1]
   if(quantity_mode==='nearest'?prev.qty_min===a[i].qty_min:prev.qty_max===null||prev.qty_max>=a[i].qty_min)invalidProfile()
  }
 }
 const effects=raw.effects.map(e=>{
  keys(e,['id','name','unit_minor','percent_bps','extra_forms','tariff_forms'],[],invalidProfile)
  if(!pricingId(e.id)||!pricingName(e.name)||!integer(e.unit_minor,0,L.maxMinor)||!integer(e.percent_bps,0,L.maxPercentBps)||
     !integer(e.extra_forms,0,L.maxForms)||!integer(e.tariff_forms,0,L.maxForms)||
     (kind!=='screenprint'&&(e.extra_forms!==0||e.tariff_forms!==0)))invalidProfile()
  return {id:e.id,name:e.name,unit_minor:e.unit_minor,percent_bps:e.percent_bps,extra_forms:e.extra_forms,tariff_forms:e.tariff_forms}
 })
 if(!uniqueIds(effects))invalidProfile()
 const config={kind,currency,quantity_mode,allow_format_rotation,grouping,
  limits:{max_width_mm,max_height_mm,max_forms},setup_minor:raw.setup_minor,minimum_total_minor:raw.minimum_total_minor,
  minimum_scope,minimum_quantity_threshold,minimum_rate_multiplier_bps,material_factor_bps,formats,tariffs,effects}
 if(Buffer.byteLength(JSON.stringify(config),'utf8')>L.maxConfigBytes)invalidProfile()
 return config
}

export function validatePricingInput(raw,kind){
 keys(raw,['expected_revision','quantity','placements'],[],invalidQuote)
 if(!pricingRevision(raw.expected_revision,1)||!integer(raw.quantity,1,L.maxQuantity)||!Array.isArray(raw.placements)||
    raw.placements.length<1||raw.placements.length>L.maxPlacements)invalidQuote()
 const placements=raw.placements.map(p=>{
  keys(p,['id','width_mm','height_mm','colors','underbase','effects'],['plane_id','x_mm','y_mm'],invalidQuote)
  if(!pricingId(p.id)||!integer(p.width_mm,1,L.maxDimension)||!integer(p.height_mm,1,L.maxDimension)||
    (kind==='screenprint'?(!nullable(p.colors,0,L.maxForms)||!(p.underbase===null||boolean(p.underbase))):(p.colors!==null||p.underbase!==null))||
    !Array.isArray(p.effects)||p.effects.length>L.maxSelectedEffects||!p.effects.every(pricingId)||new Set(p.effects).size!==p.effects.length)invalidQuote()
  const provided=['plane_id','x_mm','y_mm'].filter(k=>Object.hasOwn(p,k)).length
  if(provided!==0&&(provided!==3||!pricingId(p.plane_id)||!integer(p.x_mm,-L.maxCoordinate,L.maxCoordinate)||!integer(p.y_mm,-L.maxCoordinate,L.maxCoordinate)))invalidQuote()
  return {id:p.id,width_mm:p.width_mm,height_mm:p.height_mm,colors:p.colors,underbase:p.underbase,effects:sortedUnique(p.effects),
   ...(provided?{plane_id:p.plane_id,x_mm:p.x_mm,y_mm:p.y_mm}:{})}
 })
 if(!uniqueIds(placements))invalidQuote()
 return {expected_revision:raw.expected_revision,quantity:raw.quantity,placements}
}

const issue=(code,placements=[])=>({code,placement_ids:placements.map(p=>p.id)})
const bounded=n=>n<=BigInt(Number.MAX_SAFE_INTEGER)
const toNumber=n=>Number(n)
const sumMinor=a=>a.reduce((total,x)=>total+BigInt(x),0n)
const roundRatio=(n,d)=>(n+d/2n)/d // positive, exact half-up
const minimumApplies=(cfg,quantity,scope)=>cfg.minimum_scope===scope&&
 (cfg.minimum_quantity_threshold===null||quantity<cfg.minimum_quantity_threshold)
const larger=(a,b)=>a>b?a:b


// Resolve each bucket for the requested quantity once. The DTF partition search
// then runs against a bounded direct lookup, never against thousands of tariff rows.
const tariffIndex=(cfg,n)=>{
 const index=new Map()
 // The configured nearest column is global to the profile. A missing cell in
 // that exact column must NOT silently choose a different quantity point.
 let nearest=null
 if(cfg.quantity_mode==='nearest'){
  let distance=Infinity
  const points=[...new Set(cfg.tariffs.map(t=>t.qty_min))].sort((a,b)=>a-b)
  for(const qty of points){const d=Math.abs(qty-n);if(d<distance){nearest=qty;distance=d}}
 }
 for(const t of cfg.tariffs){
  const selected=cfg.quantity_mode==='nearest'?t.qty_min===nearest:t.qty_min<=n&&(t.qty_max===null||t.qty_max>=n)
  if(selected)index.set(`${t.format_id}|${t.forms??'none'}`,t)
 }
 return index
}
const tariffFor=(index,format,forms)=>index.get(`${format}|${forms??'none'}`)||null
const fit=(f,w,h,rotate)=>w<=f.width_mm&&h<=f.height_mm||rotate&&h<=f.width_mm&&w<=f.height_mm
const rectangle=p=>({left:p.x_mm,top:p.y_mm,right:p.x_mm+p.width_mm,bottom:p.y_mm+p.height_mm})
const overlap=(a,b)=>{
 const x=rectangle(a),y=rectangle(b)
 return Math.min(x.right,y.right)>Math.max(x.left,y.left)&&Math.min(x.bottom,y.bottom)>Math.max(x.top,y.top)
}
const bounds=placements=>{
 if(placements.length===1)return {width:placements[0].width_mm,height:placements[0].height_mm}
 const r=placements.map(rectangle)
 return {width:Math.max(...r.map(x=>x.right))-Math.min(...r.map(x=>x.left)),
         height:Math.max(...r.map(x=>x.bottom))-Math.min(...r.map(x=>x.top))}
}
const componentize=placements=>{
 const seen=new Set(),components=[]
 for(let i=0;i<placements.length;i++){
  if(seen.has(i))continue
  const queue=[i],comp=[];seen.add(i)
  for(let k=0;k<queue.length;k++){
   const j=queue[k];comp.push(placements[j])
   for(let next=0;next<placements.length;next++){
    if(!seen.has(next)&&overlap(placements[j],placements[next])){seen.add(next);queue.push(next)}
   }
  }
  components.push(comp)
 }
 return components
}
const formatOrder=(a,b)=>a.width_mm*a.height_mm-b.width_mm*b.height_mm||a.width_mm+a.height_mm-b.width_mm-b.height_mm||
 (a.id<b.id?-1:a.id>b.id?1:0)

/**
 * The number of billed forms is distinct from the number of physical forms.
 * The manager supplies confirmed visible ink forms excluding the underbase and a
 * deliberate underbase flag. No pigment inference from RGB, no CMYK reconstruction.
 */
function formEvidence(cfg,p,selected){
 if(cfg.kind!=='screenprint')return {forms:null,tariff_forms:null}
 if(p.colors===null||p.underbase===null)return {error:'underbase_required'}
 const forms=p.colors+Number(p.underbase)+selected.reduce((sum,e)=>sum+e.extra_forms,0)
 if(forms<1||forms>cfg.limits.max_forms)return {error:'physical_form_limit'}
 return {forms,tariff_forms:forms+Math.max(0,...selected.map(e=>e.tariff_forms))}
}

function candidate(cfg,ctx,placements){
 const first=placements[0]
 if(!placements.every(p=>sameArray(p.effects,first.effects)))return {error:'incompatible_overlap'}
 const {width,height}=bounds(placements)
 if(width>cfg.limits.max_width_mm||height>cfg.limits.max_height_mm)return {error:'physical_size_limit'}
 const format=ctx.formats.find(f=>fit(f,width,height,cfg.allow_format_rotation))
 if(!format)return {error:'format_missing'}
 // The configured format explicitly overrides preparation; numeric zero is free,
 // not falsy fallback. A missing selected rate is unknown even if another
 // larger format has one. General preparation is a user-configured fallback only.
 const setupRate=format.setup_minor??cfg.setup_minor
 if(setupRate===null)return {error:'config_setup_missing'}
 const selected=first.effects.map(id=>ctx.effects.get(id))
 if(selected.some(x=>!x))return {error:'effect_missing'}
 const form=formEvidence(cfg,first,selected)
 if(form.error)return form
 const tariff=tariffFor(ctx.tariffs,format.id,form.tariff_forms)
 if(!tariff)return {error:'tariff_missing'}
 const pct=sumMinor(selected.map(e=>e.percent_bps)),flat=sumMinor(selected.map(e=>e.unit_minor))
 const base=BigInt(tariff.unit_minor),unit=roundRatio(base*(10000n+pct),10000n)+flat
 const run=unit*BigInt(ctx.quantity),setup=BigInt(setupRate)*BigInt(form.forms??1)
 // A profile-bound material surcharge is applied to the two monetary components
 // separately, preserving each exact rounding. It is not applied to the minimum.
 const factor=cfg.material_factor_bps===null?null:BigInt(cfg.material_factor_bps)
 const materialRun=factor===null?0n:roundRatio(run*factor,10000n)-run
 const materialSetup=factor===null?0n:roundRatio(setup*factor,10000n)-setup
 const material=materialRun+materialSetup,preMinimum=run+setup+material
 const minimumFloor=minimumApplies(cfg,ctx.quantity,'application')
  ? larger(BigInt(cfg.minimum_total_minor??0),cfg.minimum_rate_multiplier_bps===null?0n:roundRatio(unit*BigInt(cfg.minimum_rate_multiplier_bps),10000n))
  :0n
 const minimum=minimumFloor>preMinimum?minimumFloor-preMinimum:0n,total=preMinimum+minimum
 if(![unit,run,setup,materialRun,materialSetup,material,minimumFloor,minimum,total].every(bounded))return {error:'amount_limit'}
 return {line:{placement_ids:placements.map(p=>p.id),format_id:format.id,
   width_mm:width,height_mm:height,forms:form.forms,tariff_forms:form.tariff_forms,
   tariff_qty_min:tariff.qty_min,tariff_qty_max:tariff.qty_max,base_unit_minor:tariff.unit_minor,
   unit_minor:toNumber(unit),quantity:ctx.quantity,run_minor:toNumber(run),setup_minor:toNumber(setup),
   setup_rate_minor:setupRate,setup_source:format.setup_minor===null?'profile':'format',
   material_factor_bps:cfg.material_factor_bps,material_run_adjustment_minor:toNumber(materialRun),
   material_setup_adjustment_minor:toNumber(materialSetup),material_adjustment_minor:toNumber(material),
   minimum_floor_minor:toNumber(minimumFloor),minimum_adjustment_minor:toNumber(minimum),total_minor:toNumber(total)}}
}

/**
 * Only manager-declared common-plane coordinates support grouping. The bounding
 * rectangle is an exact conservative envelope of the supplied axis-aligned boxes.
 * Intersecting layers are one inseparable component. Enumerate bounded partitions
 * by tariff cost (including setup), then fewer applications; never pack unrelated
 * items by area or infer a shared print plane from dimensions alone.
 */
function optimizePlane(cfg,ctx,placements){
 const components=componentize(placements)
 for(const comp of components){
  if(comp.some(x=>!sameArray(x.effects,comp[0].effects)))return {issues:[issue('incompatible_overlap',comp)]}
 }
 if(components.length>L.maxGroupComponents)return {issues:[issue('group_limit',placements)]}
 const full=(1<<components.length)-1,candidates=new Array(full+1)
 for(let m=1;m<=full;m++){
  const group=[];for(let i=0;i<components.length;i++)if(m&(1<<i))group.push(...components[i])
  candidates[m]=candidate(cfg,ctx,group)
 }
 // Dynamic programming: partition the set and include the first uncovered component,
 // avoiding permutations of the same solution. Costs are BigInt until checked at end.
 const best=new Array(full+1);best[0]={cost:0n,count:0,mask:0}
 for(let m=1;m<=full;m++){
  const first=m&-m
  for(let sub=m;sub;sub=(sub-1)&m){
   if(!(sub&first)||!candidates[sub].line||!best[m^sub])continue
   const c=BigInt(candidates[sub].line.total_minor)+best[m^sub].cost,n=1+best[m^sub].count,b=best[m]
   if(!b||c<b.cost||c===b.cost&&(n<b.count||n===b.count&&sub<b.mask))best[m]={cost:c,count:n,mask:sub}
  }
 }
 if(!best[full]){
  // No complete exact pricing partition. Report the failed smallest mandatory
  // component's actual reason; do not emit separately priced partial totals.
  const failed=components.flatMap((comp,i)=>{const a=candidates[1<<i];return a.error?[issue(a.error,comp)]:[]})
  return {issues:failed.length?failed:[issue('tariff_missing',placements)]}
 }
 const lines=[]
 for(let m=full;m;){const sub=best[m].mask;lines.push(candidates[sub].line);m^=sub}
 return {lines}
}

export function calculatePricingProfile(profile,raw,currentCurrency){
 const cfg=validatePricingConfig(profile.config)
 if(profile.archived)pricingFail(409,'pricing_profile_archived','The pricing profile is archived.')
 const input=validatePricingInput(raw,cfg.kind)
 if(input.expected_revision!==profile.revision)pricingFail(409,'pricing_profile_stale','The pricing profile changed. Reload before calculating.')
 const config_sha256=pricingSha(cfg)
 if(profile.config_sha256&&profile.config_sha256!==config_sha256)pricingFail(409,'pricing_profile_corrupt','The saved pricing profile did not pass integrity verification.')
 const snapshot={profile_id:profile.id,revision:profile.revision,config_sha256,input_sha256:pricingSha(input),input}
 const base={currency:cfg.currency,currency_digits:pricingCurrencyDigits(cfg.currency),profile_id:profile.id,revision:profile.revision,config_sha256,snapshot}
 const unconfigured=issues=>({...base,status:'unconfigured',total_minor:null,minimum_adjustment_minor:null,application_minimum_total_minor:null,material_adjustment_total_minor:null,lines:[],issues})
 const issues=[]
 if(currentCurrency!==cfg.currency)issues.push(issue('currency_mismatch'))
 if(cfg.limits.max_width_mm===null||cfg.limits.max_height_mm===null||cfg.kind==='screenprint'&&cfg.limits.max_forms===null)issues.push(issue('config_limits_missing'))
 if(cfg.setup_minor===null&&cfg.formats.every(f=>f.setup_minor===null))issues.push(issue('config_setup_missing'))
 if(cfg.formats.length===0)issues.push(issue('config_formats_missing'))
 if(cfg.tariffs.length===0)issues.push(issue('config_tariffs_missing'))
 if(cfg.minimum_scope==='application'&&cfg.minimum_total_minor===null&&cfg.minimum_rate_multiplier_bps===null||cfg.minimum_scope==='quote'&&cfg.minimum_total_minor===null)issues.push(issue('config_minimum_missing'))
 if(issues.length)return unconfigured(issues)
 const ctx={formats:[...cfg.formats].sort(formatOrder),effects:new Map(cfg.effects.map(e=>[e.id,e])),tariffs:tariffIndex(cfg,input.quantity),quantity:input.quantity}
 const lines=[],planes=new Map(),unpositioned_ids=[]
 for(const p of input.placements){
  if(p.effects.some(id=>!ctx.effects.has(id)))issues.push(issue('effect_missing',[p]))
  if(p.width_mm>cfg.limits.max_width_mm||p.height_mm>cfg.limits.max_height_mm)issues.push(issue('physical_size_limit',[p]))
  if(cfg.kind==='screenprint'){
   const form=formEvidence(cfg,p,p.effects.map(id=>ctx.effects.get(id)).filter(Boolean))
   if(form.error)issues.push(issue(form.error,[p]))
  }
  if(Object.hasOwn(p,'plane_id')){
   const group=planes.get(p.plane_id)||[];group.push(p);planes.set(p.plane_id,group)
  }else unpositioned_ids.push(p.id)
 }
 if(issues.length)return unconfigured(issues)
 const single=p=>{const c=candidate(cfg,ctx,[p]);if(c.error)issues.push(issue(c.error,[p]));else lines.push(c.line)}
 for(const p of input.placements)if(!Object.hasOwn(p,'plane_id'))single(p)
 for(const group of planes.values()){
  if(cfg.grouping==='same_plane'){
   const r=optimizePlane(cfg,ctx,group)
   if(r.issues)issues.push(...r.issues);else lines.push(...r.lines)
  }else{
   // Coordinates explicitly declaring intersecting layers cannot be priced as
   // independent prints in a non-grouping profile. No unsupported composition.
   for(const comp of componentize(group)){
    if(comp.length>1)issues.push(issue('incompatible_overlap',comp));else single(comp[0])
   }
  }
 }
 if(issues.length)return unconfigured(issues)
 const subtotal=sumMinor(lines.map(l=>l.total_minor))
 // A whole-quote floor is distinct from a per-application floor and is only
 // evaluated when the manager expressly chose quote scope.
 const minimum=minimumApplies(cfg,input.quantity,'quote')?BigInt(cfg.minimum_total_minor):0n
 const adjustment=minimum>subtotal?minimum-subtotal:0n,total=subtotal+adjustment
 const applicationMinimum=sumMinor(lines.map(l=>l.minimum_adjustment_minor)),materialTotal=sumMinor(lines.map(l=>l.material_adjustment_minor))
 if(![total,applicationMinimum,materialTotal].every(bounded))return unconfigured([issue('amount_limit')])
 return {...base,status:'priced',total_minor:toNumber(total),minimum_adjustment_minor:toNumber(adjustment),
  application_minimum_total_minor:toNumber(applicationMinimum),material_adjustment_total_minor:toNumber(materialTotal),lines,issues:[],
  grouping:{mode:cfg.grouping,evidence:'declared_axis_aligned_mm',unpositioned_ids,grouped_applications:lines.filter(l=>l.placement_ids.length>1).length}}
}
