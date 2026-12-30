import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeManufacturedReceiptFixture} from './helpers/manufactured-receipt-fixture.mjs'

test('manufactured receipt, guided cell placement, independent orders, custody, quarantine and interwarehouse stock conserve one SKU',{timeout:120000},async()=>{
 const f=await makeManufacturedReceiptFixture()
 try{
  const w=f.warehouse,w2=f.destination,v=f.variant,uid=f.cell.uid,root='/production-demands/'+f.route.d.uid+'/execution/stock-receipts'
  const get=(url,c=f.manager.cookie)=>f.expect(200,url,undefined,c)
  const post=(url,b,c=f.manager.cookie,status=201)=>f.expect(status,url,{request_id:randomUUID(),...b},c)
  const pos=(warehouse=w)=>get('/inventory/position?warehouse_id='+warehouse.id+'&variant_id='+v.id)
  const check=async(warehouse,expected)=>{
   const p=await pos(warehouse)
   assert.deepEqual([p.quantity_minor,p.cell_allocated_minor,p.allocated_minor,p.reserved_minor,p.quarantined_minor,p.outbound_transit_minor,p.inbound_transit_minor,p.unassigned_minor],expected)
   assert.equal(p.quantity_minor,p.cell_allocated_minor+p.allocated_minor+p.quarantined_minor+p.outbound_transit_minor+p.unassigned_minor)
   assert(p.reserved_minor<=p.cell_allocated_minor)
   const db=f.db,params=[warehouse.id,v.id],sum=(table,field,wh='warehouse_id')=>db.prepare('SELECT coalesce(sum('+field+'),0) n FROM '+table+' WHERE '+wh+'=? AND variant_id=?').get(...params).n
   assert.deepEqual([sum('storage_current','quantity_minor'),sum('handling_current','quantity_minor'),sum('picking_line_current','reserved_minor'),sum('quarantine_current','quarantined_minor'),sum('warehouse_transfer_current','remaining_minor','from_warehouse_id'),sum('warehouse_transfer_current','remaining_minor','to_warehouse_id')],expected.slice(1,7))
   return p
  }
  const state=(tables)=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const financial=['jobs','estimates','invoices','payments','procurement_orders'],physical=['inventory_positions','inventory_documents','inventory_movements','manufactured_stock_receipts','storage_commands','storage_events','receipt_placements','handling_units','handling_commands','handling_events','handling_custody_events','picking_tasks','picking_commands','picking_lines','picking_line_results','quarantine_reports','quarantine_commands','quarantine_replacements','warehouse_transfer_tasks','warehouse_transfer_commands','warehouse_transfer_materializations']
  await check(w,[7,0,0,0,0,0,0,7]);await check(w2,[0,0,0,0,0,0,0,0])
  const p=await f.expect(200,root+'/preview',{warehouse_id:w.id,quantity_minor:3,reason:'Actual manufactured blanks'},f.manager.cookie)
  const received=(await post(root,{...p.input,preview_sha256:p.preview_sha256,attested_not_received:true})).receipt
  await check(w,[10,0,0,0,0,0,0,10])
  const place={document_id:received.document_id,location_uid:uid,quantity_minor:3,warehouse_id:w.id,variant_id:v.id}
  const reviewed=await f.expect(200,'/storage/receipt-placement/preview',place,f.manager.cookie)
  const before=state(physical)
  assert(reviewed.can_apply);await get('/storage/receipt-placement/'+received.document_id);assert.deepEqual(state(physical),before)
  await post('/storage/receipt-placement',{...place,preview_sha256:reviewed.preview_sha256,confirmed:true})
  await check(w,[10,3,0,0,0,0,0,7])
  const demand=async(n,label)=>{
   const j=Number(f.db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES(?,?,'active','new')").run('QA-CONS-'+label,'Synthetic '+label).lastInsertRowid)
   return (await post('/production-demands/job/'+j,{variant_id:v.id,quantity_minor:n,source:'from_stock',purpose:'Independent order '+label})).demand
  }
  const a=await demand(2,'A'),b=await demand(1,'B')
  const financialBefore=state(financial)
  const reserve=async(d,n,cellRevision,member=f.worker)=>(await post('/picking/tasks',{demand_uid:d.uid,warehouse_id:w.id,assigned_id:member.id,requested_minor:n,allow_partial:false,reason:'Exact stock',lines:[{location_uid:uid,quantity_minor:n,stock_revision:cellRevision}]})).task
  const aTask=await reserve(a,2,1),line=aTask.lines[0]
  const picked=(await post('/picking/tasks/'+aTask.uid+'/commands',{kind:'pick',revision:aTask.revision,line_uid:line.uid,line_revision:line.revision,stock_revision:line.stock_revision,quantity_minor:2,reason:'Actual picked stock'},f.worker.cookie)).task
  const unitId=picked.lines[0].unit_id
  await reserve(b,1,2,f.other)
  await check(w,[10,1,2,1,0,0,0,7])
  const custody='/handling-custody/commands',loc1=(await post('/handling-custody/locations',{warehouse_id:w.id,code:'QA-START',name:'First stage'})).location,loc2=(await post('/handling-custody/locations',{warehouse_id:w.id,code:'QA-END',name:'Second stage'})).location
  let hu=(await get('/handling-units/'+unitId)).unit
  await post(custody,{kind:'place',unit_id:unitId,stock_revision:hu.revision,custody_revision:0,to_location_id:loc1.id,reason:'Physical location'})
  const handoff=(await post(custody,{kind:'dispatch',unit_id:unitId,stock_revision:hu.revision,custody_revision:1,to_location_id:loc2.id,receiver_id:f.other.id,reason:'Physical handoff'})).transfer
  const report=(await post('/quarantine/reports',{warehouse_id:w.id,variant_id:v.id,quantity_minor:1,demand_uid:a.uid,reason:'Defect discovered'},f.other.cookie)).report
  const q='/quarantine/reports/'+report.uid
  const acceptance={kind:'accept',revision:report.revision,reason:'Confirmed defect',source_kind:'handling',source_uid:unitId,source_revision:hu.revision,custody_revision:handoff.custody_revision}
  const blocked=state(physical);await post(q+'/commands',acceptance,f.manager.cookie,409);assert.deepEqual(state(physical),blocked)
  await post(custody,{kind:'receive',dispatch_id:handoff.id,custody_revision:handoff.custody_revision,quantity_minor:2,reason:'Received actual container'},f.other.cookie)
  hu=(await get('/handling-units/'+unitId)).unit
  const accepted=(await post(q+'/commands',{...acceptance,custody_revision:hu.custody_revision})).report
  const child=(await post(q+'/replacements',{quantity_minor:1,source:'from_stock',reason:'Confirmed required replacement'})).replacement
  const childDemand=(await get('/production-demands/job/'+a.job_id)).rows.find(r=>r.uid===child.uid);assert.equal(childDemand.variant_id,v.id);assert.equal(childDemand.job_id,a.job_id)
  await check(w,[10,1,1,1,1,0,0,7])
  const transfer=(await post('/warehouse-transfers',{from_warehouse_id:w.id,to_warehouse_id:w2.id,variant_id:v.id,quantity_minor:5,from_revision:2,to_revision:1,receiver_id:f.worker.id,reason:'Actual dispatch'})).transfer
  await check(w,[10,1,1,1,1,5,0,2]);await check(w2,[0,0,0,0,0,0,5,0])
  const noWrites=state([...physical,...financial])
  await get('/inventory/positions?variant_id='+v.id)
  const plan=await get('/inventory/replenishment?q='+encodeURIComponent(v.sku))
  const row=plan.rows.find(r=>r.variant_id===v.id),source=row.positions.find(x=>x.warehouse_id===w.id)
  assert.deepEqual([source.physical_minor,source.cell_minor,source.reserved_minor,source.handling_minor,source.quarantine_minor,source.outbound_minor,source.available_minor,source.unassigned_minor],[10,1,1,1,1,5,0,2])
  const pickPlan=await get('/storage/pick-preview?demand_uid='+child.uid+'&warehouse_id='+w.id)
  assert.equal(pickPlan.unassigned_stock_minor,2)
  await post('/inventory/documents',{kind:'issue',reason:'Would consume locked goods',lines:[{warehouse_id:w.id,variant_id:v.id,quantity_minor:3,revision:2}]},f.manager.cookie,409)
  await post('/storage/commands',{kind:'remove',variant_id:v.id,quantity_minor:1,from_uid:uid,from_revision:2},f.manager.cookie,409)
  await post('/inventory/documents/'+received.document_id+'/reverse',{reason:'Would reverse consumed manufactured stock',lines:[{warehouse_id:w.id,variant_id:v.id,revision:2}]},f.manager.cookie,409)
  assert.deepEqual(state([...physical,...financial]),noWrites)
  const receive={kind:'receive',revision:transfer.revision,reason:'Actual partial receipt',quantity_minor:2,from_revision:transfer.from_revision,to_revision:transfer.to_revision,request_id:randomUUID()}
  const trPath='/warehouse-transfers/'+transfer.uid+'/commands'
  f.db.exec(`CREATE TRIGGER qa_transfer_failure BEFORE UPDATE OF quantity_minor ON inventory_positions WHEN NEW.warehouse_id=${w2.id} BEGIN SELECT RAISE(ABORT,'QA injected transfer failure');END`)
  try{await post(trPath,receive,f.worker.cookie,500)}finally{f.db.exec('DROP TRIGGER qa_transfer_failure')}
  assert.deepEqual(state([...physical,...financial]),noWrites)
  const outcomes=await Promise.all([f.req(trPath,receive,f.worker.cookie),f.req(trPath,receive,f.worker.cookie)])
  assert.deepEqual(outcomes.map(x=>x.status).sort(),[200,201]);assert.equal(outcomes[0].body.transfer.uid,outcomes[1].body.transfer.uid)
  await check(w,[8,1,1,1,1,3,0,2]);await check(w2,[2,0,0,0,0,0,3,2])
  await post(q+'/commands',{kind:'scrap',revision:accepted.revision,quantity_minor:1,position_revision:3,reason:'Confirmed irreparable blank'})
  await check(w,[7,1,1,1,0,3,0,2]);await check(w2,[2,0,0,0,0,0,3,2])
  assert.deepEqual(state(financial),financialBefore)
  assert.equal(f.db.prepare('SELECT count(*) n FROM manufactured_stock_receipts WHERE demand_id=?').get(f.route.d.id).n,1)
  await f.restart()
  assert.equal((await f.expect(200,trPath,receive,f.worker.cookie)).replayed,true)
  await check(w,[7,1,1,1,0,3,0,2]);await check(w2,[2,0,0,0,0,0,3,2])
 }finally{await f.close()}
})
