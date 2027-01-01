import test from 'node:test'
import assert from 'node:assert/strict'
import {newProfileDraft,profileDraft,profileConfig,serializeProfile,newPlacement,serializePreview,configIncomplete} from '../public/js/shared/pricing-profile-form.js'
const format={id:'a4',name:'A4',width_mm:'210',height_mm:'297'}
const tariff={format_id:'a4',qty_min:'10',qty_max:'25',open:false,forms:'',unit_minor:'12,30'}
function draft(kind='dtf',currency='RUB'){
 return newProfileDraft({id:'test-profile',name:'Тариф',kind,currency})
}
test('new calculation profile has no invented amounts, dimensions or tariffs; explicit zero stays zero',()=>{
 const d=draft(),b=serializeProfile(d)
 assert.equal(b.expected_revision,0);assert.equal(b.config.setup_minor,null);assert.equal(b.config.minimum_total_minor,null)
 assert.deepEqual(b.config.limits,{max_width_mm:null,max_height_mm:null,max_forms:null})
 assert.deepEqual(b.config.formats,[]);assert.deepEqual(b.config.tariffs,[]);assert.deepEqual(b.config.effects,[])
 assert.equal(configIncomplete(b.config),true)
 d.setup_minor='0';d.minimum_scope='quote';d.minimum_all=true;d.minimum_total_minor='0';assert.equal(profileConfig(d).setup_minor,0);assert.equal(profileConfig(d).minimum_total_minor,0)
})
test('formats and tariffs reject incomplete rows, duplicate geometry, ambiguous ranges; open-ended is deliberate',()=>{
 const d=draft();d.formats.push({...format,width_mm:''})
 assert.throws(()=>profileConfig(d),e=>e.path==='formats.0.width_mm')
 d.formats[0].width_mm='210';d.formats.push({...format,id:'a4-turn',width_mm:'297',height_mm:'210'})
 d.allow_format_rotation=true;assert.throws(()=>profileConfig(d),e=>e.key==='duplicateFormat')
 d.formats.pop();d.tariffs.push({...tariff,qty_max:''})
 assert.throws(()=>profileConfig(d),e=>e.path==='tariffs.0.qty_max')
 d.tariffs[0].open=true;assert.equal(profileConfig(d).tariffs[0].qty_max,null)
 d.tariffs.push({...tariff,qty_min:'11'});assert.throws(()=>profileConfig(d),e=>e.key==='duplicateTariff')
 d.quantity_mode='nearest';assert.deepEqual(profileConfig(d).tariffs.map(t=>t.qty_max),[10,11])
 d.tariffs[1].qty_min='10';assert.throws(()=>profileConfig(d),e=>e.key==='duplicateTariff')
})
test('minor units, fractional precision, explicit charges, and screen form settings round-trip',()=>{
 const d=draft('screenprint','BHD');d.formats.push({...format});d.tariffs.push({...tariff,forms:'3',unit_minor:'1,234'})
 d.effects.push({id:'effect',name:'Эффект',unit_minor:'0',percent_bps:'0',extra_forms:'1',tariff_forms:'2'})
 d.limits.max_forms='6';d.setup_minor='0';d.minimum_scope='quote';d.minimum_all=true;d.minimum_total_minor='2,345'
 const c=profileConfig(d);assert.equal(c.tariffs[0].unit_minor,1234);assert.equal(c.minimum_total_minor,2345);assert.equal(c.effects[0].percent_bps,0)
 assert.deepEqual(profileConfig(profileDraft({id:d.id,name:d.name,revision:1,config:c})),c)
 d.effects[0].percent_bps='';assert.throws(()=>profileConfig(d),e=>e.path==='effects.0.percent_bps')
 d.effects[0].percent_bps='0';d.tariffs[0].forms='';assert.throws(()=>profileConfig(d),e=>e.path==='tariffs.0.forms')
 const n=draft('dtf','JPY');n.formats.push({...format});n.tariffs.push({...tariff,unit_minor:'12,5'});assert.throws(()=>profileConfig(n),e=>e.path==='tariffs.0.unit_minor')
})
test('preview never invents dimensions, underbase or plane coordinates; real Unicode surface labels map stable IDs',()=>{
 const d=draft(),p={id:d.id,revision:1,config:profileConfig(d)},a=newPlacement('one'),b=newPlacement('two')
 assert.throws(()=>serializePreview(p,'',[a]),e=>e.path==='quantity')
 assert.throws(()=>serializePreview(p,'10',[a]),e=>e.path==='placements.0.width_mm')
 p.config.grouping='same_plane'
 Object.assign(a,{width_mm:'100',height_mm:'80',plane_id:'Перед',x_mm:'0',y_mm:'-1'})
 Object.assign(b,{width_mm:'100',height_mm:'80',plane_id:'Перед',x_mm:'101',y_mm:'-1'})
 const r=serializePreview(p,'10',[a,b]);assert.equal(r.placements[0].plane_id,r.placements[1].plane_id);assert.equal(r.placements[1].colors,null);assert.equal(r.placements[1].underbase,null)
 b.plane_id='Спинка';assert.notEqual(serializePreview(p,'10',[a,b]).placements[0].plane_id,serializePreview(p,'10',[a,b]).placements[1].plane_id)
 b.x_mm='';assert.throws(()=>serializePreview(p,'10',[a,b]),e=>e.path==='placements.1.x_mm')
 const c=newProfileDraft({id:'screen',name:'Screen',kind:'screenprint',currency:'RUB'}),screen={revision:1,config:profileConfig(c)},s=newPlacement('s')
 Object.assign(s,{width_mm:'100',height_mm:'100',colors:'0'})
 assert.throws(()=>serializePreview(screen,'1',[s]),e=>e.path==='placements.0.underbase')
 s.underbase='true';const x=serializePreview(screen,'1',[s]);assert.equal(x.placements[0].colors,0);assert.equal(x.placements[0].underbase,true)
})

test('material factor and scoped minimum remain explicitly configured, no hidden global threshold',()=>{
 const d=draft()
 assert.equal(profileConfig(d).minimum_scope,'none');assert.equal(profileConfig(d).material_factor_bps,null)
 d.minimum_scope='application';assert.throws(()=>profileConfig(d),e=>e.path==='minimum_quantity_threshold')
 d.minimum_quantity_threshold='50';d.minimum_rate_multiplier_bps='1,2345';d.minimum_total_minor='200';d.material_factor_bps='1,2'
 const c=profileConfig(d);assert.equal(c.minimum_quantity_threshold,50);assert.equal(c.minimum_rate_multiplier_bps,12345);assert.equal(c.material_factor_bps,12000);assert.equal(c.minimum_total_minor,20000)
 assert.deepEqual(profileConfig(profileDraft({id:d.id,name:d.name,revision:1,config:c})),c)
 d.minimum_all=true;assert.equal(profileConfig(d).minimum_quantity_threshold,null)
 d.material_factor_bps='0';assert.throws(()=>profileConfig(d),e=>e.path==='material_factor_bps')
 d.material_factor_bps='';d.minimum_scope='none';assert.equal(profileConfig(d).minimum_total_minor,null);assert.equal(profileConfig(d).minimum_rate_multiplier_bps,null)
})
test('format setup can explicitly be zero and does not invent a common charge',()=>{
 const d=draft();d.formats.push({...format,setup_minor:'0'});d.tariffs.push({...tariff});Object.assign(d.limits,{max_width_mm:'380',max_height_mm:'480'})
 const c=profileConfig(d);assert.equal(c.setup_minor,null);assert.equal(c.formats[0].setup_minor,0);assert.equal(configIncomplete(c),false)
 d.formats[0].setup_minor='';assert.equal(profileConfig(d).formats[0].setup_minor,null);assert.equal(configIncomplete(profileConfig(d)),true)
})
