import test from 'node:test'
import assert from 'node:assert/strict'
import {makeBinReturnFixture} from './helpers/handling-bin-return-fixture.mjs'
import {initHandlingBinReturnSchema} from '../lib/handling-bin-return-schema.mjs'

test('actual returned stock from order handling unit: atomic allocation, reviewed physical/fit, retry, stale and role/tenant guards',{timeout:120000},async()=>{
 const f=await makeBinReturnFixture()
 try{
  const path='/handling-bin-returns',previewPath=path+'/preview',summaryPath='/handling-units/'+f.unitId+'/bin-returns'
  const table=(t)=>f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()
  const snapshot=(tables)=>JSON.stringify(tables.map(table))
  const physicalTables=['inventory_documents','inventory_movements','inventory_positions','picking_tasks','picking_commands','picking_line_results','production_demands','production_demand_events','invoices','payments','costing_jobs','costing_operations']
  const movementTables=['storage_commands','storage_events','handling_commands','handling_events','handling_bin_returns']
  const physical=snapshot(physicalTables),baseline=snapshot(movementTables)
  initHandlingBinReturnSchema(f.db);initHandlingBinReturnSchema(f.db)
  assert.equal(f.db.prepare("SELECT count(*) n FROM schema_migrations WHERE name='handling-bin-return-v1'").get().n,1)
  assert.equal((await f.summary()).can_return,true)
  const p=await f.preview(),body=f.body(p)
  assert.deepEqual([p.unit.quantity_minor,p.cell.quantity_minor,p.reserved_minor,p.can_apply],[6,4,2,true])
  await f.expect(401,summaryPath,undefined,null);await f.expect(403,summaryPath,undefined,f.worker.cookie);await f.expect(404,summaryPath,undefined,f.foreign.cookie)
  await f.expect(403,previewPath,p.input,f.worker.cookie);await f.expect(403,path,body,f.worker.cookie);await f.expect(404,previewPath,p.input,f.foreign.cookie)
  await f.run(409,previewPath,{...p.input,location_uid:f.foreignBin.uid})
  await f.run(400,path,{...body,physically_returned:false})
  await f.run(400,path,{...body,unused_and_fit:false})
  assert.equal((await f.preview(7)).can_apply,false)
  assert.equal(snapshot(movementTables),baseline)
  // Fail the second canonical operation. Neither first unpack nor linked history may survive.
  f.db.exec("CREATE TRIGGER fixture_fail_bin_return BEFORE INSERT ON storage_commands WHEN NEW.request_id LIKE 'bin-return-place:%' BEGIN SELECT RAISE(ABORT,'Synthetic failure'); END")
  await f.run(500,path,body)
  assert.equal(snapshot(movementTables),baseline);assert.equal(snapshot(physicalTables),physical)
  f.db.exec('DROP TRIGGER fixture_fail_bin_return')
  // An unrelated fresh cell allocation makes this preview stale, even if the quantity fits.
  await f.place(f.b,1,1)
  await f.run(409,path,body)
  const p2=await f.preview(),b2=f.body(p2)
  const rs=await Promise.all([f.req(path,b2,f.manager.cookie),f.req(path,b2,f.manager.cookie)])
  assert.deepEqual(rs.map(r=>r.status).sort(),[200,201]);assert.equal(rs[0].body.handling_command_id,rs[1].body.handling_command_id)
  assert.equal(rs[0].body.storage_command_id,rs[1].body.storage_command_id)
  assert.equal(rs[0].body.remaining_minor,4);assert.equal(rs[0].body.cell_after_minor,7)
  const conflict=await f.req(path,{...b2,reason:'Different'},f.manager.cookie);assert.equal(conflict.status,409)
  assert.equal(snapshot(physicalTables),physical)
  const position=await f.pos();assert.equal(position.reserved_minor,2);assert.equal(position.quantity_minor,20)
  // Different request IDs with one review: at most one applied.
  const p3=await f.preview(1),race=await Promise.all([f.req(path,f.body(p3),f.manager.cookie),f.req(path,f.body(p3),f.manager.cookie)])
  assert.deepEqual(race.map(r=>r.status).sort(),[201,409])
  const p4=await f.preview(3),full=await f.run(201,path,f.body(p4))
  assert.equal(full.remaining_minor,0);assert.equal((await f.summary()).can_return,false)
  assert.equal((await f.summary()).recent.length,3)
  assert.equal(snapshot(physicalTables),physical)
  assert.equal((await f.pos()).reserved_minor,2)
  assert.throws(()=>f.db.prepare('UPDATE handling_bin_returns SET quantity_minor=1').run(),/immutable/)
  const u=await f.createUnit(f.d,2),C='/handling-custody'
  const loc1=(await f.run(201,C+'/locations',{warehouse_id:f.w.id,code:'RET-L1',name:'Location one',request_id:f.key()})).location
  const loc2=(await f.run(201,C+'/locations',{warehouse_id:f.w.id,code:'RET-L2',name:'Location two',request_id:f.key()})).location
  await f.run(201,C+'/commands',{kind:'place',unit_id:u.id,stock_revision:u.revision,custody_revision:0,to_location_id:loc1.id,request_id:f.key(),reason:'Physical source'})
  await f.run(201,C+'/commands',{kind:'dispatch',unit_id:u.id,stock_revision:u.revision,custody_revision:1,to_location_id:loc2.id,receiver_id:f.worker.id,request_id:f.key(),reason:'Handoff'})
  await f.run(409,previewPath,{...p.input,unit_id:u.id,quantity_minor:1})
  const u2=await f.createUnit(f.d,1)
  await f.run(201,'/quarantine/reports',{request_id:f.key(),warehouse_id:f.w.id,variant_id:f.variant.id,quantity_minor:1,reason:'Possible defect',demand_uid:f.d.uid})
  assert.equal((await f.summary(u2.id)).blocked,'bin_return_defect')
  await f.run(409,previewPath,{...p.input,unit_id:u2.id,quantity_minor:1})
 }finally{await f.close()}
})
