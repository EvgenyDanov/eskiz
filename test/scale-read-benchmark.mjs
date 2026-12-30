// Disposable synthetic HTTP benchmark. Not a CI timing assertion or production load test.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {performance} from 'node:perf_hooks'
import {makeWorkInboxFixture} from './helpers/work-inbox-fixture.mjs'
const f=await makeWorkInboxFixture()
try{
 const before=performance.now(),post=(p,b)=>f.expect(201,p,b,f.manager.cookie)
 const items=[],variants=[],cells=[],jobs=[]
 for(let i=0;i<500;i++){
  const item=(await post('/inventory/items',{article:'SCALE-I-'+String(i).padStart(4,'0'),name:'Scale synthetic item '+i,kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
  items.push(item)
  for(const size of ['M','L']) variants.push((await post('/inventory/items/'+item.id+'/variants',{sku:item.article+'-'+size,parameters:{size}})).variant)
 }
 const wh=f.w
 for(let i=0;i<200;i++)cells.push((await post('/storage/locations',{kind:'bin',name:'Scale bin '+i,code:'SCALE-BIN-'+i,warehouse_id:wh.id,parent_uid:null})).location)
 for(let i=0;i<variants.length;i+=100)await post('/inventory/documents',{kind:'opening',reason:'Synthetic benchmark',request_id:randomUUID(),lines:variants.slice(i,i+100).map(v=>({warehouse_id:wh.id,variant_id:v.id,quantity_minor:40,revision:0}))})
 for(const [i,v] of variants.entries())await post('/storage/commands',{kind:'place',request_id:randomUUID(),variant_id:v.id,quantity_minor:20,to_uid:cells[i%cells.length].uid,to_revision:0})
 const contact=f.db.prepare('SELECT id FROM contacts ORDER BY id LIMIT 1').get().id
 // Canonical simple active job records, with one contact and a real size grid.
 const insert=f.db.prepare("INSERT INTO jobs(job_number,title,contact_id,status,stage,sizes,due_date) VALUES(?,?,?,'active','new','{\"M\":10}','2027-01-20')")
 for(let i=0;i<500;i++){
  const job=Number(insert.run('SCALE-J-'+i,'Scale order '+i,contact).lastInsertRowid);jobs.push(job)
  const d=(await post('/production-demands/job/'+job,{request_id:randomUUID(),variant_id:variants[(i%100)*2].id,quantity_minor:10,source:'from_stock',purpose:'Synthetic benchmark'})).demand
  if(i<30){
    const v=variants[(i%100)*2],cell=cells[(i%100)*2%cells.length]
    await post('/picking/tasks',{request_id:randomUUID(),demand_uid:d.uid,warehouse_id:wh.id,assigned_id:i%2?f.worker.id:f.other.id,requested_minor:5,allow_partial:false,reason:'Synthetic benchmark',lines:[{location_uid:cell.uid,quantity_minor:5,stock_revision:1}]})
  }
 }
 for(let i=0;i<30;i++){
  const route=await f.release(variants[i].id,5,2)
  await post('/production-demands/'+route.d.uid+'/execution/tasks/'+route.e.tasks[0].task_id,{request_id:randomUUID(),action:'assign',assigned_id:i%2?f.worker.id:f.other.id,revision:0})
 }
 console.log('seed_ms',Math.round(performance.now()-before))
 const urls=[
  ['/catalog?page=1&page_size=25',f.manager.cookie],['/catalog?q=SCALE-I-0499&page=1&page_size=25',f.manager.cookie],
  ['/inventory/catalog?q=SCALE-I-0499',f.manager.cookie],['/inventory/positions?page=1&page_size=100',f.manager.cookie],
  ['/storage/locations',f.manager.cookie],['/storage/locations/'+cells[199].uid,f.manager.cookie],['/storage/lookup?q=SCALE-I-0499',f.manager.cookie],
  ['/board',f.manager.cookie],['/search?q=SCALE-J-499',f.manager.cookie],['/jobs/'+jobs.at(-1),f.manager.cookie],
  ['/order-workspace/job/'+jobs.at(-1),f.manager.cookie],['/run-next',f.manager.cookie],['/work-inbox',f.worker.cookie],
  ['/inventory/replenishment?page=1&page_size=20',f.manager.cookie]
 ]
 async function measure(label){
  for(const [url,cookie] of urls){
   const times=[]
   for(let i=0;i<13;i++){
    const start=performance.now(),r=await f.req(url,undefined,cookie),ms=performance.now()-start
    assert.equal(r.status,200,JSON.stringify(r.body).slice(0,200))
    if(i>=3)times.push(ms)
   }
   times.sort((a,b)=>a-b);console.log(label,url,'p50',times[4].toFixed(1),'p95',times[9].toFixed(1))
  }
 }
 console.log('query plans',f.db.prepare('EXPLAIN QUERY PLAN SELECT d.uid,d.quantity_minor FROM production_demands d WHERE d.variant_id=? ORDER BY d.id').all(variants[0].id),f.db.prepare('EXPLAIN QUERY PLAN SELECT coalesce(sum(reserved_minor),0) FROM picking_line_current WHERE warehouse_id=? AND variant_id=?').all(wh.id,variants[0].id))
 // Same-process paired aggregate benchmark, independent of HTTP/server contention.
 const sums=[
  ['allocated_minor','handling_current','warehouse_id','quantity_minor'],
  ['cell_allocated_minor','storage_current','warehouse_id','quantity_minor'],
  ['reserved_minor','picking_line_current','warehouse_id','reserved_minor'],
  ['quarantined_minor','quarantine_current','warehouse_id','quarantined_minor'],
  ['outbound_transit_minor','warehouse_transfer_current','from_warehouse_id','remaining_minor'],
  ['inbound_transit_minor','warehouse_transfer_current','to_warehouse_id','remaining_minor']
 ]
 const page='SELECT warehouse_id,variant_id,quantity_minor FROM inventory_positions ORDER BY warehouse_id,variant_id LIMIT 100'
 const individual=()=>f.db.prepare(page).all().map(row=>({...row,...Object.fromEntries(sums.map(([name,view,wh,qty])=>[name,f.db.prepare('SELECT coalesce(sum('+qty+'),0) n FROM '+view+' WHERE '+wh+'=? AND variant_id=?').get(row.warehouse_id,row.variant_id).n]))}))
 const combined=()=>f.db.prepare('WITH page AS MATERIALIZED ('+page+') SELECT p.*,'+sums.map(([name,view,wh,qty])=>'(SELECT coalesce(sum(s.'+qty+'),0) FROM '+view+' s WHERE s.'+wh+'=p.warehouse_id AND s.variant_id=p.variant_id) '+name).join(',')+' FROM page p ORDER BY p.warehouse_id,p.variant_id').all().map(row=>({...row}))
 const samples={individual:[],combined:[]}
 for(let i=0;i<13;i++){
  const result={}
  for(const name of i%2?['combined','individual']:['individual','combined']){
   const start=performance.now();result[name]=(name==='individual'?individual:combined)();if(i>=3)samples[name].push(performance.now()-start)
  }
  assert.deepEqual(result.individual,result.combined)
 }
 for(const [name,times] of Object.entries(samples)){times.sort((a,b)=>a-b);console.log('paired',name,'p50',times[4].toFixed(1),'p95',times[9].toFixed(1))}
 await measure(process.env.SCALE_LABEL||'current')
}finally{await f.close()}
