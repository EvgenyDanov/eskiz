import test from 'node:test'
import assert from 'node:assert/strict'
import {pricingServiceTransfer as transfer} from '../public/js/shared/pricing-transfer.js'
const profile={id:'synthetic',revision:3,archived:false,config_sha256:'a'.repeat(64)}
const quote={profile_id:profile.id,revision:3,config_sha256:profile.config_sha256,status:'priced',currency:'RUB',currency_digits:2,total_minor:15155,minimum_adjustment_minor:154,material_adjustment_total_minor:0,application_minimum_total_minor:0,issues:[],lines:[{placement_ids:['front'],quantity:10,unit_minor:1200,run_minor:12000,setup_minor:3001,material_adjustment_minor:0,material_run_adjustment_minor:0,material_setup_adjustment_minor:0,minimum_adjustment_minor:0,minimum_floor_minor:0,total_minor:15001}],snapshot:{profile_id:profile.id,revision:3,config_sha256:profile.config_sha256,input_sha256:'b'.repeat(64),input:{expected_revision:3,quantity:10,placements:[{id:'front'}]}}}
const options={currency:'RUB',digits:2,taxMode:'exclusive',describe:(k,l,i,v)=>k+' '+i+' v'+v}
const apply=(change={},opts={},p=profile)=>transfer(p,{...quote,...change},{...options,...opts})
test('Preserve exact pre-tax total with separately priced run, setup and minimum adjustment',()=>{
 const r=apply();assert(r.ok);assert.deepEqual(r.rows,[{description:'run 0 v3',unit:'service',qty:'10',unit_price:'12.00'},{description:'setup 0 v3',unit:'service',qty:'1',unit_price:'30.01'},{description:'minimum 0 v3',unit:'service',qty:'1',unit_price:'1.54'}]);assert.equal(r.total_minor,quote.total_minor)
 assert(apply({}, {taxMode:'none'}).ok)
})
test('Fail closed for unknown values, currency/precision, included/unselected tax, changed revision or malformed amounts',()=>{
 assert.equal(apply({status:'unconfigured',total_minor:null}).code,'unpriced')
 for(const opts of [{currency:'USD'},{digits:3}])assert.equal(apply({},opts).code,'currency')
 for(const taxMode of ['included','',null])assert.equal(apply({},{taxMode}).code,'tax')
 assert.equal(apply({currency_digits:0}).code,'currency')
 for(const change of [{revision:4},{config_sha256:'0'.repeat(64)},{snapshot:null}])assert.equal(apply(change).code,'identity')
 for(const change of [{total_minor:0},{issues:[{code:'unconfigured'}]},{minimum_adjustment_minor:null},{lines:[{...quote.lines[0],run_minor:11999}]},{lines:[{...quote.lines[0],unit_minor:1200.1}]}])assert.equal(apply(change).code,'amount')
 assert.equal(apply({lines:[{...quote.lines[0],placement_ids:['wrong']}] }).code,'identity')
 assert.equal(apply({}, {},{...profile,archived:true}).code,'unpriced')
})

test('Material and per-application minimum adjustments are separate exact rows',()=>{
 const line={...quote.lines[0],material_run_adjustment_minor:200,material_setup_adjustment_minor:101,material_adjustment_minor:301,minimum_adjustment_minor:199,minimum_floor_minor:15501,total_minor:15501}
 const updated={lines:[line],material_adjustment_total_minor:301,application_minimum_total_minor:199,total_minor:15655}
 const exact=apply(updated);assert(exact.ok);assert.deepEqual(exact.rows.slice(2,4),[{description:'material 0 v3',unit:'service',qty:'1',unit_price:'3.01'},{description:'application-minimum 0 v3',unit:'service',qty:'1',unit_price:'1.99'}])
 assert.equal(apply({...updated,material_adjustment_total_minor:0}).code,'amount')
 assert.equal(apply({...updated,lines:[{...line,material_setup_adjustment_minor:100}]}).code,'amount')
})
