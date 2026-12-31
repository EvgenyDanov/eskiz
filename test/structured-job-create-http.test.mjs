import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('structured order creation is atomic, exact and tenant-local; authenticated manager controls it',async()=>{
 const f=await makeStatsFixture()
 try{
 const owner=f.owner,manager=f.manager.cookie,staff=f.worker.cookie
 const customer=Number(f.db.prepare('SELECT id FROM contacts ORDER BY id LIMIT 1').get().id)
 const count=()=>f.db.prepare('SELECT count(*) n FROM jobs').get().n
 const ledger=()=>f.db.prepare('SELECT count(*) n FROM structured_job_create_receipts').get().n
 const finance=()=>JSON.stringify(['invoices','payments','estimates','inventory_documents','inventory_movements','production_demands','production_execution_plans'].map(t=>[t,f.db.prepare(`SELECT count(*) n FROM ${t}`).get().n]))
 const before=count(),beforeLedger=ledger(),beforeFinance=finance(),path='/jobs/create/structured'
 const sample={request_id:randomUUID(),contact_id:customer,title:'Тестовый заказ с позициями',due_date:'2027-01-21',notes:'Инструкция для заказа',assigned_to:'Менеджер тест',rush:true,shipping_address:'Тестовый адрес',line_sizes:[
   {description:'Футболка',garment:'Футболка',sizes:{M:6,S:4},decoration:'DTF Transfer',sku:f.variant.sku,catalog_variant_id:f.variant.id,detail:'На крое'},
   {description:'Худи',garment:'Худи',sizes:{XL:3},decoration:'Screen Print',color:'Чёрный'}
 ]}
 const reject=async(body,status=400,cookie=manager)=>{const r=await f.req(path,body,cookie);assert.equal(r.status,status,JSON.stringify(r.body));assert.equal(count(),before);assert.equal(ledger(),beforeLedger)}
 await reject(sample,403,staff)
 await reject({...sample,request_id:'short'})
 await reject({...sample,due_date:'2027-02-31'})
 await reject({...sample,rush:'true'})
 await reject({...sample,amount_due:100})
 await reject({...sample,line_sizes:[{...sample.line_sizes[0],price:123}]})
 await reject({...sample,line_sizes:[{...sample.line_sizes[0],sizes:{M:3,m:2}}]})
 await reject({...sample,line_sizes:[{...sample.line_sizes[0],sizes:{M:1.5}}]})
 await reject({...sample,line_sizes:[{...sample.line_sizes[0],sizes:{M:1000000,S:1}}]})
 await reject({...sample,line_sizes:[{...sample.line_sizes[0],sizes:{M:0}}]})
 await reject({...sample,line_sizes:[{...sample.line_sizes[0],sku:'WRONG'}]})
 await reject({...sample,line_sizes:[{...sample.line_sizes[0],sku:f.kgVariant.sku,catalog_variant_id:f.kgVariant.id}]})
 await reject({...sample,line_sizes:[]})
 await reject({...sample,contact_id:999999999},404)
 const found=await f.expect(200,'/jobs/create/variants?q='+encodeURIComponent(f.variant.sku),undefined,manager)
 assert(found.rows.some(v=>v.id===f.variant.id&&v.sku===f.variant.sku));assert(!found.rows.some(v=>v.id===f.kgVariant.id));assert.equal((await f.req('/jobs/create/variants?q=x',undefined,staff)).status,403)
 // A failed receipt insert must roll back the job itself and its number/activity, not leave a draft.
 f.db.exec("CREATE TRIGGER fixture_abort_order_receipt BEFORE INSERT ON structured_job_create_receipts BEGIN SELECT RAISE(ABORT,'Synthetic receipt failure'); END;")
 await reject(sample,500);f.db.exec('DROP TRIGGER fixture_abort_order_receipt')
 const [a,b]=await Promise.all([f.req(path,sample,manager),f.req(path,sample,manager)])
 assert.deepEqual([a.status,b.status].sort(),[200,201]);assert.equal(a.body.id,b.body.id);assert.equal(count(),before+1);assert.equal(ledger(),beforeLedger+1)
 const saved=f.db.prepare('SELECT * FROM jobs WHERE id=?').get(a.body.id),lines=JSON.parse(saved.line_sizes)
 assert.equal(saved.contact_id,customer);assert.equal(saved.stage,'new');assert.equal(saved.estimate_id,null);assert.equal(saved.invoice_id,null);assert.equal(saved.decoration,'Смешанные технологии');assert.equal(saved.rush,1)
 assert.deepEqual(JSON.parse(saved.sizes),{M:6,S:4,XL:3});assert.equal(lines.length,2);assert.equal(lines[0].catalog_variant_id,f.variant.id);assert.equal(lines[0].sku,f.variant.sku);assert.equal(lines[0].decoration,'DTF Transfer');assert.equal(lines[0].detail,'На крое');assert.equal(lines[1].color,'Чёрный');assert.equal(lines[1].decoration,'Screen Print')
 assert.equal(finance(),beforeFinance)
 // A changed payload or another manager cannot reuse a receipt.
 assert.equal((await f.req(path,{...sample,title:'Другой заказ'},manager)).status,409)
 assert.equal((await f.req(path,sample,owner)).status,409)
 // Retry does not revalidate a previously accepted catalog record or rewrite the order.
 f.db.prepare('UPDATE inventory_variants SET archived=1 WHERE id=?').run(f.variant.id)
 const retry=await f.expect(200,path,sample,manager);assert.equal(retry.id,saved.id);assert.equal(retry.replayed,true)
 const invalidFresh=await f.req(path,{...sample,request_id:randomUUID()},manager);assert.equal(invalidFresh.status,400);assert.equal(count(),before+1)
 // Separate tenant may use the same request ID against its own fixture, never this receipt.
 const foreignVariant=await f.req(path,sample,f.foreign.cookie);assert.equal(foreignVariant.status,400,'A variant from one tenant is not valid in another tenant')
 const foreign=await f.req(path,{...sample,line_sizes:[{description:'Тестовая отдельная позиция',sizes:{M:2},decoration:'DTF Transfer'}]},f.foreign.cookie);assert.equal(foreign.status,201,JSON.stringify(foreign.body));assert.equal(count(),before+1);assert.equal(ledger(),beforeLedger+1)
 // Deletion keeps the receipt; even if a future order uses the same numeric job ID it cannot be replayed as this order.
 const del=await fetch(f.server.base+'/api/jobs/'+saved.id,{method:'DELETE',headers:{Cookie:manager}});assert.equal(del.status,200,await del.clone().text())
 assert.equal(count(),before);assert.equal(ledger(),beforeLedger+1)
 assert.equal(f.db.prepare('SELECT job_id FROM structured_job_create_receipts WHERE request_id=?').get(sample.request_id).job_id,null)
 assert.equal((await f.req(path,sample,manager)).status,409);assert.equal(count(),before)
 await f.restart();assert.equal((await f.req(path,sample,manager)).status,409);assert.equal(ledger(),beforeLedger+1)
 }finally{await f.close()}
})
