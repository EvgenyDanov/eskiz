import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeManufacturedReceiptFixture} from './helpers/manufactured-receipt-fixture.mjs'

test('manufactured stock receipt uses reviewed exact terminal output, atomic inventory ledger and manager permission',{timeout:120000},async()=>{
 const f=await makeManufacturedReceiptFixture()
 try{
  const {warehouse:w,destination:w2,unknown,route}=f,root='/production-demands/'+route.d.uid+'/execution/stock-receipts'
  const get=(p=root,c=f.manager.cookie)=>f.expect(200,p,undefined,c)
  const pos=(warehouse=w)=>get('/inventory/position?warehouse_id='+warehouse.id+'&variant_id='+f.variant.id)
  const body=(n=2,wh=w)=>({warehouse_id:wh.id,quantity_minor:n,reason:'Counted at receiving'})
  const preview=(b=body())=>f.expect(200,root+'/preview',b,f.manager.cookie)
  const confirm=(p,id=randomUUID())=>({...p.input,request_id:id,preview_sha256:p.preview_sha256,attested_not_received:true})
  const snapshot=()=>Object.fromEntries(['inventory_positions','inventory_documents','inventory_movements','manufactured_stock_receipts','production_execution_events','jobs','invoices','payments','production_demands'].map(t=>[t,f.db.prepare('SELECT * FROM '+t).all()]))
  const before=snapshot()
  assert.equal((await pos()).quantity_minor,7,'employee report never creates stock')
  const s=await get();assert.equal(s.proven_minor,3);assert.equal(s.remaining_minor,3);assert.equal(s.terminal.title,'Пошив');assert.equal(s.history_total,0)
  assert.equal((await f.req(root,undefined,null)).status,401)
  await f.expect(403,root,undefined,f.worker.cookie);await f.expect(403,root+'/preview',body(),f.worker.cookie)
  await f.expect(404,root,undefined,f.foreign.cookie);await f.expect(409,root+'/preview',body(4),f.manager.cookie)
  await f.expect(409,root+'/preview',body(1,unknown),f.manager.cookie)
  await f.expect(409,'/production-demands/'+f.db.prepare("SELECT uid FROM production_demands WHERE purpose='Private purpose' AND quantity_minor=5 ORDER BY id LIMIT 1").get().uid+'/execution/stock-receipts/preview',body(1),f.manager.cookie)
  const p=await preview();assert.equal(p.physical_after,9);assert.deepEqual(snapshot(),before)
  await f.expect(400,root,{...confirm(p),attested_not_received:false},f.manager.cookie)
  await f.expect(403,root,confirm(p),f.worker.cookie)
  // Manual receipt from another source appears in the review list, not counted as route output.
  const manual=(await f.post('/inventory/documents',{kind:'receipt',reason:'Independent manual stock',lines:[{warehouse_id:w.id,variant_id:f.variant.id,quantity_minor:5,revision:1}]})).document
  await f.expect(409,root,confirm(p),f.manager.cookie)
  const checked=await preview();assert.equal(checked.summary.unlinked_receipts[0].document_id,manual.id)
  const beforeFault=snapshot()
  f.db.exec("CREATE TRIGGER fixture_receipt_failure BEFORE INSERT ON manufactured_stock_receipts BEGIN SELECT RAISE(ABORT,'fixture atomic failure'); END")
  const failed=await f.req(root,confirm(checked),f.manager.cookie);assert.equal(failed.status,500)
  f.db.exec('DROP TRIGGER fixture_receipt_failure')
  assert.deepEqual(snapshot(),beforeFault,'failed link rolls back canonical receipt and balance')
  const request=confirm(checked),[a,b]=await Promise.all([f.req(root,request,f.manager.cookie),f.req(root,request,f.manager.cookie)])
  assert.deepEqual([a.status,b.status].sort(),[200,201]);assert.equal(a.body.receipt.document_id,b.body.receipt.document_id)
  assert.notEqual(a.body.replayed,b.body.replayed);const receipt=a.body.receipt
  await f.restart();const same=await f.expect(200,root,request,f.manager.cookie);assert(same.replayed);assert.equal(same.receipt.document_id,receipt.document_id)
  assert.equal((await pos()).quantity_minor,14);assert.equal((await get()).remaining_minor,1)
  await f.expect(409,root,{...request,reason:'Another physical count'},f.manager.cookie)
  assert.equal(f.db.prepare('SELECT count(*) n FROM manufactured_stock_receipts').get().n,1)
  const ledger=await get('/inventory/documents/'+receipt.document_id)
  assert.equal(ledger.document.kind,'receipt');assert.equal(ledger.document.lines[0].delta_minor,2)
  // Underlying ordinary guided placement sees the exact receipt, without creating physical stock.
  const guidance=await get('/storage/receipt-placement/'+receipt.document_id)
  assert.equal(guidance.lines[0].delta_minor,2)
  const original=await preview(body(1,w2))
  const other=await preview(body(1,w))
  const [x,y]=await Promise.all([f.req(root,confirm(original),f.manager.cookie),f.req(root,confirm(other),f.manager.cookie)])
  assert.deepEqual([x.status,y.status].sort(),[201,409]);assert.equal((await get()).accepted_minor,3)
  const latest=x.status===201?x.body.receipt:y.body.receipt,where=latest.warehouse_id===w.id?w:w2,stock=await pos(where)
  await f.post('/inventory/documents/'+latest.document_id+'/reverse',{reason:'Physical mismatch',lines:[{warehouse_id:where.id,variant_id:f.variant.id,revision:stock.revision}]})
  const reversed=await get();assert.equal(reversed.reason,'manufactured_receipt_reversed');assert.equal(reversed.accepted_minor,3);assert(reversed.history.some(r=>r.reversed_by))
  // Even additional completed output cannot create a direct receipt after reversal.
  await f.finish(route,'cut',1);await f.finish(route,'sew',2)
  assert.equal((await get()).proven_minor,5);await f.expect(409,root+'/preview',body(1),f.manager.cookie)
  const replay=await f.expect(200,root,request,f.manager.cookie);assert(replay.replayed)
  const held=await f.make(3);await f.assign(held);await f.finish(held,'cut',3);await f.finish(held,'sew',3)
  const heldPath='/production-demands/'+held.d.uid+'/execution/stock-receipts',hp=await f.expect(200,heldPath+'/preview',body(1),f.manager.cookie)
  await f.post('/production-demands/'+held.d.uid+'/cancel',{revision:1,reason:'Cancelled'})
  await f.expect(409,heldPath,confirm(hp),f.manager.cookie)
  assert.equal((await get(heldPath)).reason,'manufactured_receipt_held')
  // The same final count does not prove a mixed-unit or differently scaled route.
  await f.post('/production/route-rules',{expected_revision:2,reason:'Mixed unit test',operations:[{...f.op('cut'),quantity:{unit:'kg',precision:3,quantity_minor:1000}},{...f.op('sew'),requires:[{operation_id:'cut',mode:'full'}]}]})
  const mixed=await f.release(f.variant.id,3,3),mixedPath='/production-demands/'+mixed.d.uid+'/execution/stock-receipts'
  assert.equal((await get(mixedPath)).reason,'manufactured_receipt_terminal')
  await f.post('/production/route-rules',{expected_revision:3,reason:'Different terminal test',operations:[{...f.op('sew'),quantity:{unit:'piece',precision:0,quantity_minor:2}}]})
  const scaled=await f.release(f.variant.id,3,4),scaledPath='/production-demands/'+scaled.d.uid+'/execution/stock-receipts'
  assert.equal((await get(scaledPath)).reason,'manufactured_receipt_terminal')
  const purchased=(await f.post('/production-demands/stock',{variant_id:f.variant.id,quantity_minor:3,source:'purchased',purpose:'Purchased supply'})).demand
  const pp='/production-demands/'+purchased.uid+'/execution',inputs={ruleset_revision:2,facts:{}}
  const reviewed=await f.expect(200,pp+'/preview',inputs,f.manager.cookie)
  await f.post(pp,{...inputs,review_sha256:reviewed.review_sha256,verified_release:true,release_note:'Test purchased route'})
  const out=await f.expect(409,pp+'/stock-receipts',undefined,f.manager.cookie);assert.equal(out.code,'manufactured_receipt_scope')
  // An unrelated documented receipt cannot be attached to a manufactured demand by SQL.
  assert.throws(()=>f.db.prepare(`INSERT INTO manufactured_stock_receipts(demand_id,plan_id,terminal_task_id,terminal_revision,proven_minor,warehouse_id,quantity_minor,document_id,actor_id,actor,reason,attested_not_received,created_at,review_sha256,request_id,request_sha256)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(route.d.id, s.plan_id,s.terminal.task_id,s.terminal.revision,3,w.id,2,manual.id,f.manager.id,'Test','Wrong mapping',1,'2026-01-01','0'.repeat(64),randomUUID(),'0'.repeat(64)),/Manufactured receipt/)
 }finally{await f.close()}
})
