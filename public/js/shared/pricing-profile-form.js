/** Only serializes explicitly entered rule values. No prices or machine limits are inferred. */
import {parseMinor,minorText} from './inventory-quantity.js'

export const PROFILE_BOUNDS=Object.freeze({quantity:1_000_000,dimension:100_000,forms:1000,amount:1_000_000_000,percent_bps:100_000,formats:100,tariffs:5000,effects:100,placements:80})
const ids=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/
const forbidden=new Set(['__proto__','constructor','prototype'])
const validId=value=>typeof value==='string'&&ids.test(value)&&!forbidden.has(value)
const syntax=(key,path)=>{throw Object.assign(Error(key),{key,path})}
const integer=(s,key,path,{min=0,max=PROFILE_BOUNDS.amount,nullable=false,signed=false}={})=>{
 const x=String(s??'').trim();if(nullable&&!x)return null
 if(!(signed?/^-?\d+$/:/^\d+$/).test(x))syntax(key,path)
 const n=Number(x);if(!Number.isSafeInteger(n)||n<min||n>max)syntax(key,path)
 return n
}
const txt=(s,path)=>{const a=String(s??'').trim();if(!a||a.length>120||/[\u0000-\u001f\u007f]/.test(a))syntax('requiredText',path);return a}
const money=(s,digits,path,nullable=false)=>{
 const x=String(s??'').trim();if(nullable&&!x)return null
 const v=parseMinor(x,digits);if(v===null||v>PROFILE_BOUNDS.amount)syntax('money',path)
 return v
}
const factorText=x=>{
 if(x===null||x===undefined)return ''
 const digits=String(x).padStart(5,'0'),fraction=digits.slice(-4).replace(/0+$/,'')
 return digits.slice(0,-4)+(fraction?'.'+fraction:'')
}
const factor=(s,path,{min=10000,max=100000}={})=>{
 const x=String(s??'').trim().replace(',','.')
 if(!x)return null
 if(!/^\d+(?:\.\d{1,4})?$/.test(x))syntax('factor',path)
 const [whole,fraction='']=x.split('.')
 if(whole.length>10)syntax('factor',path)
 const amount=BigInt(whole)*10000n+BigInt(fraction.padEnd(4,'0')||'0')
 if(amount<BigInt(min)||amount>BigInt(max))syntax('factor',path)
 return Number(amount)
}
const code=(x,path)=>{if(!validId(x))syntax('invalidReference',path);return x}
const str=x=>x===null||x===undefined?'':String(x)
const cash=(x,digits)=>minorText(x,digits)??''
export function makeProfileId(){
 if(crypto.randomUUID)return crypto.randomUUID()
 const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128
 return [...b].map((x,i)=>([4,6,8,10].includes(i)?'-':'')+x.toString(16).padStart(2,'0')).join('')
}
export function currencyPrecision(currency){
 try{const d=new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits;return d>=0&&d<=3?d:2}catch{return 2}
}
export function newProfileDraft({id,name,kind,currency}){
 return {id,name,revision:0,kind,currency,quantity_mode:'bands',allow_format_rotation:false,grouping:'none',limits:{max_width_mm:'',max_height_mm:'',max_forms:''},setup_minor:'',material_factor_bps:'',minimum_scope:'none',minimum_quantity_threshold:'',minimum_all:false,minimum_rate_multiplier_bps:'',minimum_total_minor:'',formats:[],tariffs:[],effects:[]}
}
export function profileDraft(profile){
 const c=profile.config,d=currencyPrecision(c.currency)
 return {id:profile.id,name:profile.name,revision:profile.revision,kind:c.kind,currency:c.currency,quantity_mode:c.quantity_mode,allow_format_rotation:c.allow_format_rotation,grouping:c.grouping,
  limits:{max_width_mm:str(c.limits.max_width_mm),max_height_mm:str(c.limits.max_height_mm),max_forms:str(c.limits.max_forms)},
  setup_minor:cash(c.setup_minor,d),material_factor_bps:factorText(c.material_factor_bps),minimum_scope:c.minimum_scope??(c.minimum_total_minor===null?'none':'quote'),minimum_quantity_threshold:str(c.minimum_quantity_threshold),minimum_all:!!c.minimum_scope&&c.minimum_scope!=='none'&&c.minimum_quantity_threshold===null,minimum_rate_multiplier_bps:factorText(c.minimum_rate_multiplier_bps),minimum_total_minor:cash(c.minimum_total_minor,d),
  formats:c.formats.map(f=>({...f,width_mm:str(f.width_mm),height_mm:str(f.height_mm),setup_minor:cash(f.setup_minor,d)})),
  tariffs:c.tariffs.map(r=>({...r,qty_min:str(r.qty_min),qty_max:str(r.qty_max),open:r.qty_max===null,forms:str(r.forms),unit_minor:cash(r.unit_minor,d)})),
  effects:c.effects.map(e=>({...e,unit_minor:cash(e.unit_minor,d),percent_bps:cash(e.percent_bps,2),extra_forms:str(e.extra_forms),tariff_forms:str(e.tariff_forms)}))}
}
export function profileConfig(d){
 if(!['dtf','screenprint','custom'].includes(d.kind))syntax('invalidMethod','kind')
 if(!/^[A-Z]{3}$/.test(d.currency)||!Intl.supportedValuesOf('currency').includes(d.currency))syntax('currency','currency')
 if(!['bands','nearest'].includes(d.quantity_mode)||typeof d.allow_format_rotation!=='boolean'||!['none','same_plane'].includes(d.grouping)||d.kind!=='dtf'&&d.grouping!=='none')syntax('invalidMethod','quantity_mode')
 if(d.formats.length>PROFILE_BOUNDS.formats||d.tariffs.length>PROFILE_BOUNDS.tariffs||d.effects.length>PROFILE_BOUNDS.effects)syntax('rowLimit','')
 const screen=d.kind==='screenprint',digits=currencyPrecision(d.currency),dim=(x,p,nullable=false)=>integer(x,'dimension',p,{min:1,max:PROFILE_BOUNDS.dimension,nullable})
 const fids=new Set(),formats=d.formats.map((f,i)=>{
  const p='formats.'+i+'.',id=code(f.id,p+'id');if(fids.has(id))syntax('invalidReference',p+'name');fids.add(id)
  return{id,name:txt(f.name,p+'name'),width_mm:dim(f.width_mm,p+'width_mm'),height_mm:dim(f.height_mm,p+'height_mm'),setup_minor:money(f.setup_minor,digits,p+'setup_minor',true)}
 })
 const geometry=new Set()
 formats.forEach((f,i)=>{
  const key=d.allow_format_rotation?[Math.min(f.width_mm,f.height_mm),Math.max(f.width_mm,f.height_mm)].join('x'):f.width_mm+'x'+f.height_mm
  if(geometry.has(key))syntax('duplicateFormat','formats.'+i+'.width_mm')
  geometry.add(key)
 })
 const tariffs=d.tariffs.map((r,i)=>{
  const p='tariffs.'+i+'.',qty_min=integer(r.qty_min,'quantity',p+'qty_min',{min:1,max:PROFILE_BOUNDS.quantity})
  const qty_max=d.quantity_mode==='nearest'?qty_min:r.open?null:integer(r.qty_max,'quantity',p+'qty_max',{min:qty_min,max:PROFILE_BOUNDS.quantity})
  if(!fids.has(r.format_id))syntax('invalidReference',p+'format_id')
  return{qty_min,qty_max,format_id:r.format_id,forms:screen?integer(r.forms,'forms',p+'forms',{min:1,max:PROFILE_BOUNDS.forms}):null,unit_minor:money(r.unit_minor,digits,p+'unit_minor')}
 })
 const buckets=new Map()
 tariffs.forEach((t,index)=>{
  const key=t.format_id+'|'+(t.forms??'none'),a=buckets.get(key)||[]
  a.push({t,index});buckets.set(key,a)
 })
 for(const a of buckets.values()){
  a.sort((x,y)=>x.t.qty_min-y.t.qty_min)
  for(let i=1;i<a.length;i++){
   const prev=a[i-1].t,next=a[i].t
   if(d.quantity_mode==='nearest'?prev.qty_min===next.qty_min:prev.qty_max===null||prev.qty_max>=next.qty_min)syntax('duplicateTariff','tariffs.'+a[i].index+'.qty_min')
  }
 }
 const eids=new Set(),effects=d.effects.map((e,i)=>{
  const p='effects.'+i+'.',id=code(e.id,p+'id');if(eids.has(id))syntax('invalidReference',p+'name');eids.add(id)
  const pct=money(e.percent_bps,2,p+'percent_bps');if(pct>PROFILE_BOUNDS.percent_bps)syntax('percent',p+'percent_bps')
  return{id,name:txt(e.name,p+'name'),unit_minor:money(e.unit_minor,digits,p+'unit_minor'),percent_bps:pct,
   extra_forms:screen?integer(e.extra_forms,'forms',p+'extra_forms',{max:PROFILE_BOUNDS.forms}):0,
   tariff_forms:screen?integer(e.tariff_forms,'forms',p+'tariff_forms',{max:PROFILE_BOUNDS.forms}):0}
 })
 if(!['none','application','quote'].includes(d.minimum_scope))syntax('invalidMethod','minimum_scope')
 const useMinimum=d.minimum_scope!=='none',minimum_quantity_threshold=useMinimum&&!d.minimum_all?integer(d.minimum_quantity_threshold,'quantity','minimum_quantity_threshold',{min:1,max:PROFILE_BOUNDS.quantity}):null
 return {kind:d.kind,currency:d.currency,quantity_mode:d.quantity_mode,allow_format_rotation:d.allow_format_rotation,grouping:d.grouping,
  limits:{max_width_mm:dim(d.limits.max_width_mm,'limits.max_width_mm',true),max_height_mm:dim(d.limits.max_height_mm,'limits.max_height_mm',true),max_forms:screen?integer(d.limits.max_forms,'forms','limits.max_forms',{min:1,max:PROFILE_BOUNDS.forms,nullable:true}):null},
  setup_minor:money(d.setup_minor,digits,'setup_minor',true),material_factor_bps:factor(d.material_factor_bps,'material_factor_bps'),minimum_scope:d.minimum_scope,minimum_quantity_threshold,minimum_rate_multiplier_bps:d.minimum_scope==='application'?factor(d.minimum_rate_multiplier_bps,'minimum_rate_multiplier_bps',{min:0,max:10000000000}):null,minimum_total_minor:useMinimum?money(d.minimum_total_minor,digits,'minimum_total_minor',true):null,formats,tariffs,effects}
}
export function serializeProfile(draft){return{id:code(draft.id,'id'),name:txt(draft.name,'name'),config:profileConfig(draft),expected_revision:draft.revision}}
export function newPlacement(id){return{id,width_mm:'',height_mm:'',colors:'',underbase:'',effects:[],plane_id:'',x_mm:'',y_mm:''}}
export function serializePreview(profile,quantity,placements){
 const c=profile.config,screen=c.kind==='screenprint',group=c.kind==='dtf'&&c.grouping==='same_plane'
 if(!placements.length||placements.length>PROFILE_BOUNDS.placements)syntax('rowLimit','')
 const planes=new Map()
 return {expected_revision:profile.revision,quantity:integer(quantity,'quantity','quantity',{min:1,max:PROFILE_BOUNDS.quantity}),placements:placements.map((r,i)=>{
  const p='placements.'+i+'.',out={id:code(r.id,p+'id'),width_mm:integer(r.width_mm,'dimension',p+'width_mm',{min:1,max:PROFILE_BOUNDS.dimension}),height_mm:integer(r.height_mm,'dimension',p+'height_mm',{min:1,max:PROFILE_BOUNDS.dimension}),colors:screen?integer(r.colors,'forms',p+'colors',{max:PROFILE_BOUNDS.forms}):null,underbase:screen?(r.underbase==='true'?true:r.underbase==='false'?false:null):null,effects:[...r.effects]}
  if(screen&&out.underbase===null)syntax('underbase',''+p+'underbase')
  if(screen&&out.colors+Number(out.underbase)<1)syntax('forms',p+'colors')
  if(out.effects.length>30||out.effects.some(id=>!c.effects.some(e=>e.id===id)))syntax('invalidReference',p+'effects')
  if(group&&(r.plane_id.trim()||r.x_mm.trim()||r.y_mm.trim())){
   const name=txt(r.plane_id,p+'plane_id');if(!planes.has(name))planes.set(name,'plane-'+(planes.size+1));out.plane_id=planes.get(name)
   out.x_mm=integer(r.x_mm,'coordinate',p+'x_mm',{min:-100000,max:100000,signed:true})
   out.y_mm=integer(r.y_mm,'coordinate',p+'y_mm',{min:-100000,max:100000,signed:true})
  }
  return out
 })}
}
export function configIncomplete(c){return c.limits.max_width_mm===null||c.limits.max_height_mm===null||c.kind==='screenprint'&&c.limits.max_forms===null||c.setup_minor===null&&c.formats.some(f=>f.setup_minor===null||f.setup_minor===undefined)||c.formats.length===0||c.tariffs.length===0||(c.minimum_scope==='application'||c.minimum_scope==='quote')&&c.minimum_total_minor===null&&(c.minimum_scope==='quote'||c.minimum_rate_multiplier_bps===null)}
