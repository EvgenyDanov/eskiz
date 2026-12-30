import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

test('manager count report is bounded by exact warehouse and local period, tracks latest explicit observations and actual address coverage',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-storage-batch-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000')
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const account=(role,tenant=member.tenant_id)=>{const token=randomUUID(),id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,'Batch '+role,'batch-'+token+'@example.test',member.password_hash,role,'active').lastInsertRowid);control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(token,tenant,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+token}
  const staff=account('staff'),manager=account('manager')
  const api=async(path,body,auth=owner,method=body===undefined?'GET':'POST')=>{const r=await fetch(server.base+'/api'+path,{method,headers:{...(auth?{Cookie:auth}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,...await r.json()}}
  const post=async(path,b,auth=owner,status=201)=>{const r=await api(path,b,auth);assert.equal(r.status,status,JSON.stringify(r));return r}
  const w=(await post('/inventory/warehouses',{name:'Count fixture',code:'COUNT'})).warehouse,w2=(await post('/inventory/warehouses',{name:'Count target',code:'COUNT2'})).warehouse
  const cell=(await post('/storage/locations',{kind:'bin',code:'A',name:'A',parent_uid:null,warehouse_id:w.id})).location
  const item=(await post('/catalog/items',{article:'COUNT-I',name:'Count product',kind:'product',unit:'kg',precision:3})).item
  const variant=async(sku)=>(await post('/catalog/items/'+item.id+'/variants',{sku,parameters:{variant:sku}})).variant
  const a=await variant('COUNT-A'),b=await variant('COUNT-B'),u=await variant('COUNT-U'),evil=await variant('=2+3'),leading=await variant('000123'),archivedSku=await variant('COUNT-ARCHIVED')
  let serial=0;const key=()=> 'count-test-'+(++serial)
  const doc=(kind,lines)=>post('/inventory/documents',{kind,request_id:key(),reason:'Test',lines})
  await doc('opening',[{warehouse_id:w.id,variant_id:a.id,quantity_minor:100,revision:0},{warehouse_id:w.id,variant_id:b.id,quantity_minor:0,revision:0},{warehouse_id:w2.id,variant_id:a.id,quantity_minor:0,revision:0},{warehouse_id:w.id,variant_id:archivedSku.id,quantity_minor:0,revision:0}])
  assert.equal((await api('/inventory/variants/'+archivedSku.id,{revision:1,archived:true},owner,'PUT')).status,201)
  await post('/storage/commands',{kind:'place',request_id:key(),variant_id:a.id,quantity_minor:40,to_uid:cell.uid,to_revision:0})
  const job=Number(db.prepare("INSERT INTO jobs(job_number,title,status,stage) VALUES('COUNT-J','Count fixture','active','new')").run().lastInsertRowid)
  const demand=(await post('/production-demands/job/'+job,{request_id:key(),variant_id:a.id,quantity_minor:80,source:'from_stock',purpose:'Count fixture'})).demand
  const hu=(await post('/handling-commands',{request_id:key(),kind:'create',reason:'Count fixture',demand_uid:demand.uid,warehouse_id:w.id})).units[0]
  await post('/handling-commands',{request_id:key(),kind:'pack',reason:'Count fixture',unit_id:hu.id,revision:hu.revision,quantity_minor:10})
  const staffId=control.prepare("SELECT id FROM members WHERE role='staff' AND tenant_id=? ORDER BY id DESC LIMIT 1").get(member.tenant_id).id
  await post('/picking/tasks',{request_id:key(),demand_uid:demand.uid,warehouse_id:w.id,assigned_id:staffId,requested_minor:20,allow_partial:false,reason:'Count fixture',lines:[{location_uid:cell.uid,quantity_minor:20,stock_revision:1}]})
  const defect=(await post('/quarantine/reports',{request_id:key(),warehouse_id:w.id,variant_id:a.id,quantity_minor:10,reason:'Count fixture'},staff)).report
  await post('/quarantine/reports/'+defect.uid+'/commands',{request_id:key(),kind:'accept',revision:defect.revision,reason:'Count fixture',source_kind:'unassigned',source_revision:1})
  await post('/warehouse-transfers',{request_id:key(),from_warehouse_id:w.id,to_warehouse_id:w2.id,variant_id:a.id,quantity_minor:10,from_revision:1,to_revision:1,receiver_id:staffId,reason:'Count fixture'})
  const rows=(...rows)=>({location_uid:cell.uid,reason:'Verified fixture observation',rows})
  const row=(v,observed_minor,resolution='record',cell_revision=v===a?1:0)=>({variant_id:v.id,observed_minor,resolution,cell_revision})
  const preview=body=>api('/storage/counts/preview',body)
  const apply=(body,p)=>({...body,request_id:randomUUID(),preview_sha256:p.preview_sha256,confirmed:true})
  const physicalTables=['inventory_positions','inventory_documents','inventory_movements','picking_tasks','picking_lines','handling_units','handling_commands','handling_events','invoices','payments','production_demands',...db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'quarantine_%' OR name LIKE 'warehouse_transfer_%')").all().map(r=>r.name).filter(n=>/^[a-z_]+$/.test(n))]
  const snapshot=tables=>JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const physical=snapshot(physicalTables),full=()=>snapshot([...physicalTables,'storage_commands','storage_events','storage_counts','storage_count_observations'])
  const exportCsv=async(path,q,auth=owner)=>{const r=await fetch(server.base+'/api'+path+'?'+new URLSearchParams(q),{headers:auth?{Cookie:auth}:{}});const buffer=Buffer.from(await r.arrayBuffer());return {status:r.status,headers:r.headers,buffer,text:buffer.toString('utf8')}}
  const parse=(text,delimiter)=>{const rows=[];let row=[],field='',quoted=false;const s=text.replace(/^\ufeff/,'');for(let i=0;i<s.length;i++){const ch=s[i];if(quoted){if(ch==='"'&&s[i+1]==='"'){field+='"';i++}else if(ch==='"')quoted=false;else field+=ch}else if(ch==='"')quoted=true;else if(ch===delimiter){row.push(field);field=''}else if(ch==='\r'&&s[i+1]==='\n'){row.push(field);rows.push(row);row=[];field='';i++}else field+=ch}return rows}
  const objects=(text,delimiter)=>{const [h,...r]=parse(text,delimiter);return r.map(x=>Object.fromEntries(h.map((k,i)=>[k,x[i]])))}
  const exportBefore=full(),csv=await exportCsv('/inventory/balances.csv',{warehouse_id:w.id,lang:'ru'})
  assert.equal(csv.status,200);assert.deepEqual([...csv.buffer.subarray(0,3)],[239,187,191]);assert.match(csv.headers.get('content-disposition'),/attachment; filename="eskiz-warehouse-/);assert.match(csv.headers.get('cache-control'),/no-store/)
  const csvRows=objects(csv.text,';'),rowA=csvRows.find(r=>r.SKU===a.sku),rowB=csvRows.find(r=>r.SKU===b.sku),rowU=csvRows.find(r=>r.SKU===u.sku)
  assert.deepEqual(['Физический остаток','В ячейках','Свободно в ячейках','Резерв в ячейках','В таре','Карантин','Исходящее перемещение','Ожидается приёмка','Без адреса'].map(k=>rowA[k]),['0,100','0,040','0,020','0,020','0,010','0,010','0,010','0,000','0,030'])
  assert.equal(rowB['Физический остаток'],'0,000');assert.equal(rowB['Статус остатка'],'Учтён')
  assert.equal(rowU['Статус остатка'],'Неизвестен');assert.equal(rowU['Физический остаток'],'');assert.equal(rowU['Без адреса'],'')
  assert(csvRows.some(r=>r.SKU==="'=2+3"));assert(csvRows.some(r=>r.SKU==='000123'))
  assert.equal(csvRows.find(r=>r.SKU===archivedSku.sku)['Архив товара/SKU'],'Да')
  const known=await exportCsv('/inventory/balances.csv',{warehouse_id:w.id,scope:'known',q:'COUNT',lang:'en'})
  assert.equal(known.status,200);assert.deepEqual(objects(known.text,',').map(r=>r.SKU),[a.sku,archivedSku.sku,b.sku]);assert.equal(objects(known.text,',').find(r=>r.SKU===a.sku)['Recorded physical'],'0.100')
  const target=objects((await exportCsv('/inventory/balances.csv',{warehouse_id:w2.id,scope:'known',lang:'en'})).text,',')
  assert.equal(target.length,1);assert.equal(target[0]['Recorded physical'],'0.000');assert.equal(target[0]['Expected inbound'],'0.010')
  const staffCsv=await exportCsv('/inventory/balances.csv',{warehouse_id:w.id},staff);assert.equal(staffCsv.status,403);assert.equal(staffCsv.headers.get('content-disposition'),null)
  assert.equal((await exportCsv('/inventory/balances.csv',{warehouse_id:999999})).status,404)
  assert.equal((await exportCsv('/inventory/balances.csv',{warehouse_id:w.id,lang:'unsupported'})).status,400)
  assert.equal(full(),exportBefore)
  const before=full(),bad=await preview(rows(row(a,19,'reconcile'),row(b,0)));assert.equal(bad.status,200);assert.equal(bad.can_apply,false)
  assert.equal(bad.rows[0].block,'reserved');assert.deepEqual([bad.rows[0].reserved_minor,bad.rows[0].handling_minor,bad.rows[0].quarantined_minor,bad.rows[0].outbound_minor,bad.rows[0].unassigned_minor],[20,10,10,10,30])
  assert.equal((await preview(rows(row(a,71,'reconcile')))).rows[0].block,'unassigned')
  assert.equal((await preview(rows(row(u,0,'reconcile')))).rows[0].block,'unknown')
  assert.equal((await preview(rows(row(u,0)))).rows[0].outcome,'unresolved')
  assert.equal((await preview(rows(row(b,0)))).rows[0].outcome,'recorded')
  assert.equal((await preview(rows(row(a,0),row(a,0)))).status,400)
  assert.equal((await preview(rows(row(a,1.1)))).status,400)
  assert.equal((await preview(rows(row(a,0,'record',0)))).code,'storage_count_stale')
  assert.equal((await api('/storage/counts/preview',rows(row(a,0)),staff)).status,403)
  assert.equal((await api('/storage/counts/'+cell.uid,undefined,staff)).status,403)
  assert.equal((await api('/storage/counts',apply(rows(row(a,19,'reconcile'),row(b,0)),bad))).code,'storage_count_blocked')
  assert.equal(full(),before)
  const body=rows(row(a,50,'reconcile'),row(b,0),row(u,0)),p=await preview(body);assert.equal(p.can_apply,true)
  const request=apply(body,p)
  assert.equal((await api('/storage/counts',{...request,confirmed:false})).status,400)
  assert.equal((await api('/storage/counts',request,manager)).code,'storage_count_stale')
  const otherTenant=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('count-other','Other fixture','count-other@example.test',member.password_hash,'count-key').lastInsertRowid)
  mkdirSync(join(dest,'data/tenants/count-other'));db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/count-other/eskiz.db'))
  const foreign=account('manager',otherTenant)
  const privateWarehouse=(await post('/inventory/warehouses',{name:'Only first tenant',code:'COUNT-PRIVATE'})).warehouse
  assert.equal((await exportCsv('/inventory/balances.csv',{warehouse_id:privateWarehouse.id},foreign)).status,404)
  assert.equal((await api('/storage/counts',request,foreign)).code,'storage_count_stale')
  db.exec("CREATE TRIGGER count_fixture_failure BEFORE INSERT ON storage_counts BEGIN SELECT RAISE(ABORT,'receipt failure');END")
  assert.equal((await api('/storage/counts',request)).status,500);assert.equal(full(),before);db.exec('DROP TRIGGER count_fixture_failure')
  const saved=await api('/storage/counts',request);assert.equal(saved.status,201,JSON.stringify(saved))
  assert.equal(saved.rows[0].outcome,'reconciled');assert(saved.rows[0].command_id);assert.equal(saved.rows[1].command_id,null);assert.equal(saved.rows[2].outcome,'unresolved')
  assert.equal(db.prepare('SELECT quantity_minor FROM storage_current WHERE location_uid=? AND variant_id=?').get(cell.uid,a.id).quantity_minor,50)
  assert.equal(snapshot(physicalTables),physical)
  assert.equal((await api('/storage/counts',request)).replayed,true)
  assert.equal((await api('/storage/counts',{...request,reason:'Changed'})).code,'storage_count_request_conflict')
  const h=await api('/storage/counts/'+cell.uid);assert.equal(h.rows.length,1);assert.equal(h.rows[0].request_id,request.request_id)
  assert.throws(()=>db.prepare('DELETE FROM storage_counts WHERE request_id=?').run(request.request_id),/immutable/)
  const later=rows(row(a,25,'reconcile',2)),lp=await preview(later)
  await post('/storage/commands',{kind:'remove',request_id:key(),variant_id:a.id,quantity_minor:1,from_uid:cell.uid,from_revision:2})
  assert.equal((await api('/storage/counts',apply(later,lp))).code,'storage_count_stale')
  const remove=rows(row(a,25,'reconcile',3)),rp=await preview(remove),result=await api('/storage/counts',apply(remove,rp));assert.equal(result.status,201);assert.equal(result.rows[0].delta_minor,-24)
  assert.equal(snapshot(physicalTables),physical)
  const newCell=(await post('/storage/locations',{kind:'bin',code:'B',name:'Uncounted B',parent_uid:null,warehouse_id:w.id})).location
  const archived=(await post('/storage/locations',{kind:'bin',code:'C',name:'Archived C',parent_uid:null,warehouse_id:w.id})).location
  const archiveBody={...rows(row(b,0)),location_uid:archived.uid,reason:'=1+1'},ar=await preview(archiveBody),savedArchive=await api('/storage/counts',apply(archiveBody,ar));assert.equal(savedArchive.status,201)
  await api('/storage/locations/'+archived.uid,{revision:1,archived:true},owner,'PUT')
  const reportPath='/storage/count-report',report=(q={},auth=owner)=>api(reportPath+'?'+new URLSearchParams({warehouse_id:w.id,...q}),undefined,auth)
  const beforeReport=full(),reportAll=await report()
  assert.equal(reportAll.status,200,JSON.stringify(reportAll))
  assert.deepEqual(reportAll.coverage,{active_cells:2,observed_cells:1,unobserved_cells:1,explicit_observations:5})
  assert.deepEqual([reportAll.summary.latest_pairs,reportAll.summary.unresolved,reportAll.summary.corrected,reportAll.summary.matched,reportAll.summary.zero,reportAll.summary.unknown],[4,1,1,2,3,1])
  assert.equal(reportAll.summary.revised,0)
  assert.equal(reportAll.rows.find(x=>x.variant_id===a.id).observed_minor,25)
  assert.equal(reportAll.rows.find(x=>x.variant_id===u.id).warehouse_minor,null)
  assert.equal(reportAll.rows.find(x=>x.variant_id===b.id&&x.location_uid===cell.uid).warehouse_minor,0)
  assert.equal(reportAll.rows.find(x=>x.location_uid===archived.uid).location_archived,1)
  assert.equal((await report({filter:'unresolved'})).rows[0].variant_id,u.id)
  assert.equal((await report({filter:'zero',page_size:1,page:2})).rows.length,1)
  assert.equal((await report({mode:'coverage',filter:'unobserved'})).rows[0].uid,newCell.uid)
  assert.equal((await report({mode:'coverage',filter:'observed'})).rows[0].uid,cell.uid)
  assert.equal((await report({warehouse_id:w2.id})).summary.latest_pairs,0)
  assert.equal((await report({warehouse_id:999999})).status,404)
  assert.equal((await report({from:'2026-01-01',to:'2026-04-01'})).code,'storage_count_report_period')
  assert.equal((await report({from:'2026-02-30',to:'2026-03-01'})).status,400)
  assert.equal((await report({filter:'anything'})).status,400)
  assert.equal((await report({mode:'coverage',filter:'unresolved'})).status,400)
  assert.equal((await report({},staff)).status,403)
  const foreignReport=await report({},foreign);assert.equal(foreignReport.status,200);assert.equal(foreignReport.summary.latest_pairs,0)
  assert.equal((await api('/storage/counts/'+cell.uid+'/receipts/'+request.request_id,undefined,foreign)).status,404)
  const detail=await api('/storage/counts/'+cell.uid+'/receipts/'+request.request_id);assert.equal(detail.receipt.request_id,request.request_id);assert.equal(detail.receipt.rows.length,3)
  assert.equal((await api('/storage/counts/'+archived.uid+'/receipts/'+request.request_id)).status,404)
  assert.equal((await api('/storage/counts/'+cell.uid+'/receipts/'+request.request_id,undefined,staff)).status,403)
  const exportedReport=await exportCsv('/storage/count-report.csv',{warehouse_id:w.id,from:reportAll.period.from,to:reportAll.period.to,mode:'observations',filter:'zero',lang:'en'})
  assert.equal(exportedReport.status,200);const reportRows=objects(exportedReport.text,',');assert.equal(reportRows.length,3);assert.equal(reportRows.find(r=>r['Bin ID']===archived.uid).Reason,"'=1+1");assert.equal(reportRows.find(r=>r.SKU===u.sku)['Warehouse balance then'],'');assert.equal(reportRows.find(r=>r.SKU===u.sku)['Observed then'],'0.000')
  const exportedCoverage=await exportCsv('/storage/count-report.csv',{warehouse_id:w.id,mode:'coverage',filter:'unobserved',lang:'ru'})
  assert.equal(exportedCoverage.status,200);const coverageRows=objects(exportedCoverage.text,';');assert.equal(coverageRows.length,1);assert.equal(coverageRows[0]['ID ячейки'],newCell.uid)
  assert.equal((await exportCsv('/storage/count-report.csv',{warehouse_id:w.id},staff)).status,403)
  assert.equal((await exportCsv('/storage/count-report.csv',{warehouse_id:w.id,page:1})).status,400)
  assert.equal(full(),beforeReport,'report and exports are read-only')
  await post('/storage/commands',{kind:'place',request_id:key(),variant_id:a.id,quantity_minor:1,to_uid:cell.uid,to_revision:4})
  const revised=await report({filter:'revised'});assert.equal(revised.rows.length,1);assert.equal(revised.rows[0].observed_minor,25);assert.equal(revised.rows[0].revised,1)
  assert.equal(snapshot(physicalTables),physical)
  // Older immutable source receipts at opposite sides of a local midnight.
  // Synthetic history only, derived rows must follow exact source values.
  db.prepare("INSERT INTO settings(key,value) VALUES('timezone','Europe/Moscow') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
  const old=detail.receipt.rows.find(x=>x.variant_id===u.id)
  for(const stamp of ['2026-01-01 20:59:59','2026-01-01 21:00:00']){
   const id=randomUUID(),r={...detail.receipt,request_id:id,created_at:stamp,rows:[old],reason:'Historical synthetic',actor:'Synthetic'}
   db.prepare('INSERT INTO storage_counts(request_id,location_uid,fingerprint,preview_sha256,actor_id,actor,created_at,result) VALUES(?,?,?,?,?,?,?,?)').run(id,cell.uid,'a'.repeat(64),'b'.repeat(64),member.id,r.actor,stamp,JSON.stringify(r))
  }
  const midnight=await report({from:'2026-01-02',to:'2026-01-02'})
  assert.equal(midnight.status,200,JSON.stringify(midnight));assert.equal(midnight.period.timezone,'Europe/Moscow');assert.equal(midnight.coverage.explicit_observations,1);assert.equal(midnight.rows[0].created_at,'2026-01-01 21:00:00');assert.equal(midnight.rows[0].later_review,1)
  const projected=db.prepare('SELECT count(*) n FROM storage_count_observations').get().n
  assert.throws(()=>db.prepare('UPDATE storage_count_observations SET observed_minor=1').run(),/immutable/)
  // Simulate upgrade from pre-report schema. Backfill once, exactly.
  await server.stop();db.exec("DROP TRIGGER storage_count_observation_project;DROP TABLE storage_count_observations;DELETE FROM schema_migrations WHERE name='storage-count-report-v1'")
  await start()
  assert.equal((await report()).status,200)
  assert.equal(db.prepare('SELECT count(*) n FROM storage_count_observations').get().n,projected)
  assert.deepEqual((await report({from:'2026-01-02',to:'2026-01-02'})).rows.map(x=>[x.request_id,x.observed_minor,x.later_review]),midnight.rows.map(x=>[x.request_id,x.observed_minor,x.later_review]))
  assert.equal((await api('/storage/counts',request)).replayed,true)
  await server.stop();await start();assert.equal((await report()).status,200);assert.equal(db.prepare('SELECT count(*) n FROM storage_count_observations').get().n,projected)
  db.exec('BEGIN IMMEDIATE')
  try{const add=db.prepare('INSERT INTO inventory_variants(item_id,sku,sku_key,parameters,parameter_key,created_at) VALUES(?,?,?,?,?,?)');for(let i=0;i<5001;i++)add.run(item.id,'LIMIT-'+i,'limit-'+i,JSON.stringify({number:i}),'limit-'+i,'2026-01-01');db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
  const tooBig=await exportCsv('/inventory/balances.csv',{warehouse_id:w.id,scope:'all',lang:'en'})
  assert.equal(tooBig.status,413);assert.equal(tooBig.headers.get('content-disposition'),null);assert.equal(JSON.parse(tooBig.text).code,'warehouse_export_limit')
  assert.equal((await exportCsv('/inventory/balances.csv',{warehouse_id:w.id,scope:'known',lang:'en'})).status,200)
  const bulk=db.prepare("SELECT id,sku FROM inventory_variants WHERE item_id=? AND sku_key LIKE 'limit-%'").all(item.id),at=new Date().toISOString().replace('T',' ').slice(0,19)
  db.exec('BEGIN IMMEDIATE')
  try{const add=db.prepare('INSERT INTO storage_counts(request_id,location_uid,fingerprint,preview_sha256,actor_id,actor,created_at,result) VALUES(?,?,?,?,?,?,?,?)')
   for(const v of bulk){const id=randomUUID(),r={...detail.receipt,request_id:id,created_at:at,actor:'Synthetic limit fixture',rows:[{...old,variant_id:v.id,sku:v.sku,observed_minor:0,resolution:'record',cell_revision:0,recorded_minor:0,delta_minor:0,outcome:'unresolved',position:null,cell:null,command_id:null}]}
    add.run(id,cell.uid,'a'.repeat(64),'b'.repeat(64),member.id,r.actor,at,JSON.stringify(r))}
   db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
  const largeReport=await report();assert.equal(largeReport.status,200);assert(largeReport.total>5000);assert.equal(largeReport.rows.length,25)
  const reportLimit=await exportCsv('/storage/count-report.csv',{warehouse_id:w.id,mode:'observations',filter:'all',lang:'en'})
  assert.equal(reportLimit.status,413);assert.equal(reportLimit.headers.get('content-disposition'),null);assert.equal(JSON.parse(reportLimit.text).code,'warehouse_export_limit')
  assert.equal((await exportCsv('/storage/count-report.csv',{warehouse_id:w.id,mode:'coverage',lang:'en'})).status,200)
  assert.equal(snapshot(physicalTables),physical)

 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
})
