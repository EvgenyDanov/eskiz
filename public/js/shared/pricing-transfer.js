/** Browser-only transfer of a PRE-TAX decoration service quote into separately reviewable
 * standalone invoice lines. A service tariff is never a full garment/linked-order price.
 * Reject any result that cannot be represented losslessly in the existing invoice model. */
const integer=(n,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=0&&n<=max
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const validCurrency=v=>typeof v==='string'&&/^[A-Z]{3}$/.test(v)
const fail=code=>({ok:false,code})
const moneyString=n=>String(Math.floor(n/100))+'.'+String(n%100).padStart(2,'0')
const MAX_UNIT=10000000000 // existing direct invoice cap: 100 million major units
const MAX_TOTAL=100000000000 // existing direct invoice cap: 1 billion major units
export function pricingServiceTransfer(profile,result,{currency,digits,taxMode,describe}={}){
 if(!profile||profile.archived||!result||result.status!=='priced'||result.total_minor===null)return fail('unpriced')
 if(!validCurrency(currency)||result.currency!==currency||digits!==2||result.currency_digits!==2)return fail('currency')
 if(taxMode!=='none'&&taxMode!=='exclusive')return fail('tax')
 if(typeof describe!=='function')return fail('identity')
 if(result.profile_id!==profile.id||result.revision!==profile.revision||!integer(result.revision)||result.revision===0||!hash(profile.config_sha256)||result.config_sha256!==profile.config_sha256)return fail('identity')
 const snap=result.snapshot,input=snap?.input,quantity=input?.quantity
 if(!snap||snap.profile_id!==profile.id||snap.revision!==profile.revision||snap.config_sha256!==profile.config_sha256||!hash(snap.input_sha256)||input?.expected_revision!==profile.revision||!Number.isSafeInteger(quantity)||quantity<1||quantity>100000||!Array.isArray(input?.placements)||!input.placements.length)return fail('identity')
 const ids=input.placements.map(p=>p?.id)
 if(ids.some(id=>typeof id!=='string'||!id||id.length>120)||new Set(ids).size!==ids.length)return fail('identity')
 if(!Array.isArray(result.lines)||!result.lines.length||result.lines.length>50||!integer(result.total_minor,MAX_TOTAL)||!integer(result.minimum_adjustment_minor,MAX_TOTAL)||!integer(result.material_adjustment_total_minor,MAX_TOTAL)||!integer(result.application_minimum_total_minor,MAX_TOTAL)||!Array.isArray(result.issues)||result.issues.length)return fail('amount')
 const remaining=new Set(ids),rows=[]
 let sum=0,materialSum=0,applicationMinSum=0
 const add=(kind,line,index,qty,minor)=>{
  if(!integer(minor,MAX_UNIT)||!Number.isSafeInteger(qty)||qty<1||qty>100000)return false
  const description=describe(kind,line,index,result.revision)
  if(typeof description!=='string'||!description.trim()||description.length>300)return false
  rows.push({description,unit:'service',qty:String(qty),unit_price:moneyString(minor)})
  return true
 }
 for(const [index,line] of result.lines.entries()){
  if(!line||line.quantity!==quantity||!Array.isArray(line.placement_ids)||!line.placement_ids.length||!integer(line.unit_minor,MAX_UNIT)||!integer(line.run_minor,MAX_TOTAL)||!integer(line.setup_minor,MAX_TOTAL)||!integer(line.total_minor,MAX_TOTAL))return fail('amount')
  for(const id of line.placement_ids){if(!remaining.delete(id))return fail('identity')}
  // No division of a one-off charge over pieces, and no second rounding at the document.
  const adj=line.material_adjustment_minor,appMin=line.minimum_adjustment_minor
  if(![adj,appMin,line.minimum_floor_minor,line.material_run_adjustment_minor,line.material_setup_adjustment_minor].every(n=>integer(n,MAX_TOTAL))||line.material_run_adjustment_minor+line.material_setup_adjustment_minor!==adj)return fail('amount')
  if(BigInt(line.unit_minor)*BigInt(quantity)!==BigInt(line.run_minor)||Math.max(0,line.minimum_floor_minor-line.run_minor-line.setup_minor-adj)!==appMin||line.run_minor+line.setup_minor+adj+appMin!==line.total_minor)return fail('amount')
  if(!add('run',line,index,quantity,line.unit_minor))return fail('amount')
  if(line.setup_minor&&!add('setup',line,index,1,line.setup_minor))return fail('amount')
  if(adj&&!add('material',line,index,1,adj))return fail('amount')
  if(appMin&&!add('application-minimum',line,index,1,appMin))return fail('amount')
  materialSum+=adj;applicationMinSum+=appMin
  sum+=line.total_minor;if(!integer(sum,MAX_TOTAL))return fail('amount')
 }
 if(remaining.size)return fail('identity')
 const min=result.minimum_adjustment_minor
 if(min&&!add('minimum',null,0,1,min))return fail('amount')
 if(sum+min!==result.total_minor||materialSum!==result.material_adjustment_total_minor||applicationMinSum!==result.application_minimum_total_minor||rows.length>50)return fail('amount')
 return {ok:true,rows,total_minor:result.total_minor,profile_id:profile.id,revision:profile.revision,config_sha256:profile.config_sha256,input_sha256:snap.input_sha256}
}
