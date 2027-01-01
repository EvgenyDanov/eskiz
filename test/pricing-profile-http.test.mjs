import test from 'node:test'
import assert from 'node:assert/strict'
import {makeIdentityFixture} from './helpers/order-identity-fixture.mjs'
import {initPricingProfileSchema} from '../lib/pricing-profile-schema.mjs'
const path='/api/pricing/profiles'
const draft=currency=>({kind:'dtf',currency,quantity_mode:'bands',allow_format_rotation:true,grouping:'same_plane',
 limits:{max_width_mm:null,max_height_mm:null,max_forms:null},setup_minor:null,minimum_total_minor:null,minimum_scope:'none',minimum_quantity_threshold:null,minimum_rate_multiplier_bps:null,material_factor_bps:null,formats:[],tariffs:[],effects:[]})
const configured=currency=>({...draft(currency),limits:{max_width_mm:400,max_height_mm:500,max_forms:null},setup_minor:0,
 formats:[{id:'p',name:'Configured format',width_mm:200,height_mm:300}],tariffs:[{qty_min:1,qty_max:10,format_id:'p',forms:null,unit_minor:125},{qty_min:11,qty_max:null,format_id:'p',forms:null,unit_minor:90}]})
const input=revision=>({expected_revision:revision,quantity:12,placements:[
 {id:'front-a',width_mm:90,height_mm:100,colors:null,underbase:null,effects:[],plane_id:'front-M',x_mm:0,y_mm:0},
 {id:'front-b',width_mm:90,height_mm:100,colors:null,underbase:null,effects:[],plane_id:'front-M',x_mm:100,y_mm:0}
]})

test('tenant-local opt-in profiles, draft and exact preview, immutable history, no legacy or commercial writes',{timeout:120000},async()=>{
 const f=await makeIdentityFixture()
 try{
  // Existing work, settings and legacy price book are read before any configuration.
  const baseline=JSON.stringify(['jobs','invoices','estimates','payments','settings'].map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
  const legacy=await f.expect(200,'/api/pricebook',undefined,f.owner)
  const initial=await f.expect(200,path,undefined,f.owner)
  assert.deepEqual(initial.profiles,[],'no seeded service or example rate')
  const currency=initial.current_currency
  assert.equal(typeof currency,'string')
  assert(Number.isInteger(initial.currency_digits))
  const list=await f.req(path,undefined,f.manager)
  assert.equal(list.status,200);assert.equal(list.headers.get('cache-control'),'private, no-store')
  assert.equal((await f.req(path,undefined,f.staff)).status,403)
  assert.equal((await f.req(path,undefined,'')).status,401)
  const body={id:'summer-profile',name:'Private tenant A',config:draft(currency),expected_revision:0,request_id:'profile-create-0001'}
  assert.equal((await f.req(path,body,f.staff)).status,403)
  assert.equal((await f.req(path,body,f.owner,{'sec-fetch-site':'cross-site'})).status,403)
  const first=await f.expect(200,path,body,f.manager)
  assert.equal(first.profile.revision,1);assert.equal(first.replayed,false)
  assert.deepEqual(first.profile.config,draft(currency))
  const retry=await f.expect(200,path,body,f.manager)
  assert.equal(retry.replayed,true);assert.equal(retry.profile.revision,1)
  assert.equal(await (await f.req(path,{...body,name:'Different payload'},f.manager)).json().then(x=>x.code),'pricing_profile_request_conflict')
  const empty=await f.expect(200,path+'/summer-profile/quote',input(1),f.manager)
  assert.equal(empty.status,'unconfigured');assert.equal(empty.total_minor,null);assert.deepEqual(empty.lines,[])
  const secondBody={...body,config:configured(currency),expected_revision:1,request_id:'profile-save-0002'}
  const second=await f.expect(200,path,secondBody,f.manager);assert.equal(second.profile.revision,2)
  assert.notEqual(first.profile.config_sha256,second.profile.config_sha256)
  assert.equal((await f.req(path,{...secondBody,request_id:'profile-save-stale'},f.manager)).status,409)
  assert.equal((await f.req(path+'/summer-profile/quote',input(1),f.manager)).status,409)
  const preview=await f.expect(200,path+'/summer-profile/quote',input(2),f.manager)
  assert.equal(preview.status,'priced');assert.equal(preview.total_minor,1080)
  assert.equal(preview.lines.length,1);assert.deepEqual(preview.lines[0].placement_ids,['front-a','front-b'])
  assert.equal(preview.lines[0].unit_minor,90);assert.equal(preview.lines[0].quantity,12)
  assert.equal(preview.minimum_adjustment_minor,0);assert.equal(preview.snapshot.revision,2)
  assert.equal(preview.config_sha256,second.profile.config_sha256)
  assert.equal(preview.snapshot.input.quantity,12)
  assert.equal((await f.req(path+'/summer-profile/quote',{...input(2),total_minor:0},f.manager)).status,400,'preview does not take arbitrary client total')
  assert.equal((await f.req(path+'/summer-profile/quote',input(2),f.staff)).status,403)
  assert.equal((await f.req(path+'/summer-profile',undefined,f.staff)).status,403)
  const old=await f.expect(200,path+'/summer-profile?revision=1',undefined,f.owner)
  assert.equal(old.profile.config_sha256,first.profile.config_sha256)
  assert.deepEqual(old.profile.config,draft(currency));assert.equal(old.current_revision,2)
  assert.equal(old.history.length,2)
  const oldReplay=await f.expect(200,path,body,f.manager)
  assert.equal(oldReplay.profile.revision,1);assert(oldReplay.replayed,'replaying creation cannot roll current revision back')
  assert.equal((await f.expect(200,path,undefined,f.manager)).profiles[0].revision,2)
  // Foreign tenant can't read, quote, archive, or replay an identically named request ID.
  const signup=await fetch(f.server.base+'/api/auth/signup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({shop_name:'Synthetic pricing neighbor',owner_name:'Neighbor',owner_email:'pricing-neighbor@example.test',password:'fixture-password-123'})})
  assert.equal(signup.status,200,await signup.clone().text())
  const neighbor=signup.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  assert.deepEqual((await f.expect(200,path,undefined,neighbor)).profiles,[])
  assert.equal((await f.req(path+'/summer-profile',undefined,neighbor)).status,404)
  assert.equal((await f.req(path+'/summer-profile/quote',input(2),neighbor)).status,404)
  assert.equal((await f.req(path+'/summer-profile/archive',{expected_revision:2,request_id:'foreign-archive-1'},neighbor)).status,404)
  const neighborFirst=await f.expect(200,path,{...body,name:'Private tenant B'},neighbor)
  assert.equal(neighborFirst.profile.name,'Private tenant B')
  assert.equal((await f.expect(200,path,undefined,f.owner)).profiles[0].name,'Private tenant A')
  assert.equal((await f.expect(200,path,undefined,neighbor)).profiles[0].revision,1)
  // Explicit configuration in a different currency is not converted or guessed.
  const differentCurrency=currency==='USD'?'RUB':'USD'
  const mismatch=await f.expect(200,path,{...body,id:'foreign-currency',config:configured(differentCurrency),request_id:'profile-other-currency'},f.owner)
  const noMoney=await f.expect(200,path+'/foreign-currency/quote',input(mismatch.profile.revision),f.owner)
  assert.equal(noMoney.status,'unconfigured');assert.equal(noMoney.total_minor,null)
  assert.equal(noMoney.issues[0].code,'currency_mismatch')
  // An archived profile is read-only and its exact previous revision remains available.
  const archiveBody={expected_revision:2,request_id:'profile-archive-0003'}
  const archive=await f.expect(200,path+'/summer-profile/archive',archiveBody,f.manager)
  assert.equal(archive.profile.revision,3);assert.equal(archive.profile.archived,true)
  assert.equal((await f.expect(200,path+'/summer-profile/archive',archiveBody,f.manager)).replayed,true)
  assert.equal((await f.req(path+'/summer-profile/quote',input(3),f.manager)).status,409)
  assert.equal((await f.req(path,{...secondBody,expected_revision:3,request_id:'restore-archived-1'},f.manager)).status,409)
  assert.equal((await f.expect(200,path+'/summer-profile?revision=2',undefined,f.manager)).profile.config_sha256,preview.config_sha256)
  const rows=f.db.prepare('SELECT id,revision,archived,config_sha256 FROM pricing_profile_versions ORDER BY id,revision').all()
  assert.equal(rows.length,4)
  assert.throws(()=>f.db.prepare("UPDATE pricing_profile_versions SET name='tampered' WHERE id='summer-profile' AND revision=1").run(),/immutable/)
  assert.throws(()=>f.db.prepare("DELETE FROM pricing_profile_versions WHERE id='summer-profile' AND revision=1").run(),/immutable/)
  initPricingProfileSchema(f.db);initPricingProfileSchema(f.db)
  assert.deepEqual(f.db.prepare('SELECT id,revision,archived,config_sha256 FROM pricing_profile_versions ORDER BY id,revision').all(),rows)
  assert.equal(JSON.stringify(['jobs','invoices','estimates','payments','settings'].map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()])),baseline)
  assert.deepEqual(await f.expect(200,'/api/pricebook',undefined,f.owner),legacy,'existing price book was not changed')
 }finally{await f.close()}
})
