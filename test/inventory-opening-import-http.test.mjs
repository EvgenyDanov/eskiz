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
import {xlsxFixture} from './helpers/catalog-xlsx-fixture.mjs'
import {readXlsxRows} from '../lib/catalog-xlsx-package.mjs'
const header=['warehouse_code','sku','unit','quantity','state']
const csv=rows=>Buffer.from('\uFEFF'+[header,...rows].map(r=>r.join(';')).join('\r\n')+'\r\n')
test('reviewed opening counts preserve unknown versus zero, exact identity and atomic ledger chunks', {timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-opening-import-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000')
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const account=(role,tenant=member.tenant_id)=>{const token=randomUUID(),id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,'Opening '+role,'open-'+token+'@example.test',member.password_hash,role,'active').lastInsertRowid);control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(token,tenant,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+token}
  const staff=account('staff'),manager=account('manager')
  const api=async(path,body,auth=owner)=>{const r=await fetch(server.base+'/api/inventory'+path,{method:body===undefined?'GET':'POST',headers:{Cookie:auth,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,...await r.json()}}
  async function send(file,fields=null,auth=owner,format='csv'){
   const f=new FormData();f.set('file',new Blob([file]),'count.'+format);if(fields)for(const[k,v]of Object.entries(fields))f.set(k,v)
   const r=await fetch(server.base+'/api/inventory/opening-import'+(fields?'/commit':'/review'),{method:'POST',headers:{Cookie:auth},body:f})
   assert.match(r.headers.get('cache-control')||'',/no-store/);return {status:r.status,...await r.json()}
  }
  const addWh=(code,archived=0)=>Number(db.prepare("INSERT INTO inventory_warehouses(code,code_key,name,archived,created_at) VALUES(?,?,?,?,CURRENT_TIMESTAMP)").run(code,code.toLowerCase(),'Fixture '+code,archived).lastInsertRowid)
  const wh=addWh('001-WH'),wh2=addWh('002-WH'),archivedWh=addWh('ARCH-WH',1)
  const addItem=(code,unit,precision)=>Number(db.prepare("INSERT INTO inventory_items(article,article_key,name,name_key,kind,supply_mode,unit,precision,created_at) VALUES(?,?,?,?,?,?,?, ?,CURRENT_TIMESTAMP)").run(code,code.toLowerCase(),code,code.toLowerCase(),'product','unspecified',unit,precision).lastInsertRowid)
  const piece=addItem('PRODUCT-ONLY','piece',0),kg=addItem('MATERIAL-ONLY','kg',3)
  const ids=new Map()
  const addSku=(sku,item=piece,archived=0)=>{const id=Number(db.prepare("INSERT INTO inventory_variants(item_id,sku,sku_key,parameters,parameter_key,archived,created_at) VALUES(?,?,?,?,?,?,CURRENT_TIMESTAMP)").run(item,sku,sku.toLowerCase(),JSON.stringify({Fixture:sku}),JSON.stringify([['fixture',sku.toLowerCase()]]),archived).lastInsertRowid);ids.set(sku,id);return id}
  for(const s of ['ZERO','UNKNOWN','KNOWN-ZERO','KNOWN-POS','NEGATIVE','PRECISION','UNIT','CASE','BADUNKNOWN','DUP','ARCH-SKU','MISSING','EXPONENT','STATE','STALE','XLSX-FORMULA','XLSX-ERROR','XLSX-DATE','001','1','ORPHAN'])addSku(s,piece,s==='ARCH-SKU'?1:0)
  addSku('MAT',kg);addSku('MAT-XLSX',kg)
  for(let i=0;i<102;i++)addSku('BULK-'+String(i).padStart(3,'0'))
  const opening=(sku,quantity)=>api('/documents',{kind:'opening',request_id:randomUUID(),reason:'Fixture verified count',lines:[{warehouse_id:wh,variant_id:ids.get(sku),quantity_minor:quantity,revision:0}]})
  assert.equal((await opening('KNOWN-ZERO',0)).status,201);assert.equal((await opening('KNOWN-POS',17)).status,201)
  const orphanDoc=Number(db.prepare("INSERT INTO inventory_documents(kind,request_id,fingerprint,actor,reason,created_at) VALUES('opening',?,?,'Fixture','Orphan synthetic ledger',CURRENT_TIMESTAMP)").run('orphan-synthetic-1','a'.repeat(64)).lastInsertRowid)
  db.prepare("INSERT INTO inventory_movements(document_id,seq,warehouse_id,variant_id,delta_minor,quantity_after_minor,revision_after,sku,item_name,warehouse,unit,precision) VALUES(?,0,?,?,1,1,1,'ORPHAN','Synthetic orphan','Fixture','piece',0)").run(orphanDoc,wh,ids.get('ORPHAN'))
  const pos=(sku,w=wh)=>db.prepare('SELECT * FROM inventory_positions WHERE warehouse_id=? AND variant_id=?').get(w,ids.get(sku))||null
  const known0=pos('KNOWN-ZERO'),known17=pos('KNOWN-POS')
  const tables=['inventory_documents','inventory_movements','inventory_positions','inventory_opening_imports'],counts=()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT count(*) n FROM '+t).get().n]))
  const unrelated=['inventory_items','inventory_variants','inventory_warehouses','storage_commands','storage_events','picking_tasks','picking_lines','picking_commands','picking_line_results','picking_receipts','handling_units','handling_commands','handling_events','invoices','payments','purchase_orders','production_demands',...db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'quarantine_%'").all().map(r=>r.name).filter(n=>/^[a-z_]+$/.test(n))]
  const snapshot=()=>JSON.stringify(unrelated.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const noOther=snapshot(),initial=counts()
  const foreignTenant=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('opening-other','Other fixture','opening-other@example.test',member.password_hash,'opening-other-key').lastInsertRowid)
  const otherDir=join(dest,'data/tenants/opening-other');mkdirSync(otherDir);db.prepare('VACUUM INTO ?').run(join(otherDir,'eskiz.db'));const foreign=account('manager',foreignTenant)
  const file=csv([
   ['001-WH','ZERO','шт','0','counted'],
   ['001-WH','MAT','kg','1,250','counted'],
   ['001-WH','UNKNOWN','piece','','unknown'],
   ['001-WH','KNOWN-ZERO','piece','4','counted'],
   ['001-WH','KNOWN-POS','piece','5','counted'],
   ['001-WH','NEGATIVE','piece','-1','counted'],
   ['001-WH','PRECISION','piece','0.5','counted'],
   ['001-WH','UNIT','kg','1','counted'],
   ['001-wh','CASE','piece','1','counted'],
   ['001-WH','case','piece','1','counted'],
   ['001-WH','PRODUCT-ONLY','piece','1','counted'],
   ['001-WH','BADUNKNOWN','piece','0','unknown'],
   ['001-WH','DUP','piece','3','counted'],
   ['001-WH','DUP','kg','','unknown'],
   ['ARCH-WH','CASE','piece','1','counted'],
   ['001-WH','ARCH-SKU','piece','1','counted'],
   ['001-WH','MISSING','piece','','counted'],
   ['001-WH','EXPONENT','piece','1e3','counted'],
   ['001-WH','STATE','piece','1','estimate']
  ])
  const template=await fetch(server.base+'/api/inventory/opening-import/template.xlsx',{headers:{Cookie:owner}});assert.equal(template.status,200);assert.deepEqual(readXlsxRows(Buffer.from(await template.arrayBuffer())).rows[0].values,header)
  const csvTpl=await fetch(server.base+'/api/inventory/opening-import/template.csv',{headers:{Cookie:owner}});assert.equal(csvTpl.status,200);assert.equal(await csvTpl.text(),header.join(';')+'\r\n')
  assert.equal((await fetch(server.base+'/api/inventory/opening-import/template.xlsx',{headers:{Cookie:staff}})).status,403)
  assert.equal((await send(file,null,staff)).status,403)
  assert.equal((await send(Buffer.from('UUID;Код;Тип\nfoo;bar;товар'))).code,'opening_import_header')
  assert.equal((await send(Buffer.from(header.join(';')+'\n"unmatched;abc'))).code,'opening_import_format')
  const orphan=await send(csv([['001-WH','ORPHAN','piece','1','counted']]))
  assert.ok(orphan.rows[0].issues.some(i=>i.code==='orphan_allocation'))
  assert.equal(orphan.summary.ready,0)
  assert.equal(pos('ORPHAN'),null)
  const p=await send(file);assert.equal(p.status,200,JSON.stringify(p));assert.deepEqual(p.summary,{rows:19,ready:2,zero:1,unknown:1,known:2,blocked:16});assert.deepEqual(counts(),initial);assert.equal(snapshot(),noOther)
  const by=n=>p.rows.find(r=>r.row===n)
  assert.equal(by(2).quantity_minor,0);assert.equal(by(3).quantity_minor,1250)
  assert.ok(by(4).issues.some(i=>i.code==='count_unknown'));assert.ok(by(5).issues.some(i=>i.code==='position_known'));assert.ok(by(7).issues.some(i=>i.code==='quantity_invalid'));assert.ok(by(9).issues.some(i=>i.code==='unit_conflict'));assert.ok(by(10).issues.some(i=>i.code==='warehouse_not_found'));assert.ok(by(11).issues.some(i=>i.code==='sku_not_found'));assert.ok(by(13).issues.some(i=>i.code==='unknown_has_quantity'));assert.ok(by(14).issues.some(i=>i.code==='duplicate_position'))
  const req={review_sha256:p.review_sha256,request_id:randomUUID(),selected:'[2,3]',confirmed:'true',reason:'Verified physical fixture count'}
  assert.equal((await send(file,{...req,confirmed:'false'})).status,400)
  assert.equal((await send(file,{...req,reason:''})).code,'opening_import_reason')
  assert.equal((await send(file,{...req,selected:'[4]'})).code,'opening_import_selection')
  assert.equal((await send(file,req,staff)).status,403)
  assert.equal((await send(file,req,manager)).code,'opening_import_stale')
  const committed=await send(file,req);assert.equal(committed.status,200,JSON.stringify(committed));assert.equal(committed.opened,2);assert.equal(committed.zero,1);assert.equal(committed.documents.length,1);assert.equal(committed.documents[0].lines,2)
  assert.equal(pos('ZERO').quantity_minor,0);assert.equal(pos('ZERO').revision,1);assert.equal(pos('MAT').quantity_minor,1250);assert.equal(pos('UNKNOWN'),null)
  assert.deepEqual(pos('KNOWN-ZERO'),known0);assert.deepEqual(pos('KNOWN-POS'),known17)
  const receipt=await api('/opening-import/receipt/'+req.request_id);assert.equal(receipt.status,200);assert.equal(receipt.actor_id,member.id);assert.equal(receipt.audit_rows.length,2);assert.equal(receipt.audit_rows[0].quantity_minor,0)
  assert.equal((await api('/opening-import/receipt/'+req.request_id,undefined,staff)).status,403)
  assert.equal((await api('/opening-import/receipt/'+req.request_id,undefined,foreign)).status,404)
  assert.equal((await send(file,null,foreign)).summary.ready,2)
  assert.equal((await send(file,req,foreign)).code,'opening_import_stale')
  assert.deepEqual(await send(file,req),{...committed,replayed:true})
  assert.equal((await send(file,{...req,reason:'Different reason'})).code,'opening_import_request_conflict')
  assert.equal((await send(file)).summary.ready,0)
  assert.throws(()=>db.prepare('UPDATE inventory_opening_imports SET reason=? WHERE request_id=?').run('Changed',req.request_id),/immutable/)
  const staleFile=csv([['001-WH','STALE','piece','5','counted']]),stale=await send(staleFile)
  assert.equal((await opening('STALE',2)).status,201)
  assert.equal((await send(staleFile,{...req,review_sha256:stale.review_sha256,request_id:randomUUID(),selected:'[2]'})).code,'opening_import_stale');assert.equal(pos('STALE').quantity_minor,2)
  const book=xlsxFixture([header,
   ['001-WH','MAT-XLSX','kg',{t:'n',raw:'<v>1.250</v>'},'counted'],
   ['001-WH',{t:'n',raw:'<v>1</v>'},'piece','1','counted'],
   ['001-WH','XLSX-FORMULA','piece',{raw:'<f>1+2</f><v>3</v>'},'counted'],
   ['001-WH','XLSX-ERROR','piece',{t:'e',raw:'<v>#REF!</v>'},'counted'],
   ['001-WH','XLSX-DATE','piece',{t:'d',raw:'<v>2026-12-30</v>'},'counted']
  ]),xp=await send(book,null,owner,'xlsx')
  assert.equal(xp.status,200);assert.equal(xp.summary.ready,1);assert.ok(xp.rows[1].issues.some(i=>i.code==='numeric_identifier'));assert.ok(xp.rows[2].issues.some(i=>i.code==='formula'));assert.ok(xp.rows[3].issues.some(i=>i.code==='excel_error'));assert.ok(xp.rows[4].issues.some(i=>i.code==='quantity_invalid'))
  const xr=await send(book,{...req,review_sha256:xp.review_sha256,request_id:randomUUID(),selected:'[2]'},owner,'xlsx');assert.equal(xr.opened,1);assert.equal(pos('MAT-XLSX').quantity_minor,1250);assert.equal(pos('1'),null)
  const leading=csv([['001-WH','001','piece','3','counted']]),leadingReview=await send(leading)
  assert.equal(leadingReview.summary.ready,1)
  assert.equal((await send(leading,{...req,review_sha256:leadingReview.review_sha256,request_id:randomUUID(),selected:'[2]'})).opened,1)
  assert.equal(pos('001').quantity_minor,3);assert.equal(pos('1'),null)
  // 102 opening positions, second document fails. Both documents, movements and positions roll back.
  const large=csv(Array.from({length:102},(_,i)=>['002-WH','BULK-'+String(i).padStart(3,'0'),'piece',String(i),'counted'])),lp=await send(large);assert.equal(lp.summary.ready,102)
  const largeReq={...req,review_sha256:lp.review_sha256,request_id:randomUUID(),selected:JSON.stringify(lp.rows.map(r=>r.row))}
  const before=counts()
  db.exec("CREATE TRIGGER opening_import_failure BEFORE INSERT ON inventory_movements WHEN NEW.sku='BULK-101' BEGIN SELECT RAISE(ABORT,'Synthetic second chunk failure'); END")
  assert.equal((await send(large,largeReq)).status,500);assert.deepEqual(counts(),before);assert.equal(pos('BULK-000',wh2),null)
  db.exec('DROP TRIGGER opening_import_failure')
  const largeResult=await send(large,largeReq);assert.equal(largeResult.opened,102);assert.deepEqual(largeResult.documents.map(d=>d.lines),[100,2]);assert.equal(pos('BULK-000',wh2).quantity_minor,0);assert.equal(pos('BULK-101',wh2).quantity_minor,101)
  assert.equal(snapshot(),noOther,'catalog, demand, reservation, handling, storage and finance data unchanged')
  await server.stop();await start();assert.deepEqual(await send(large,largeReq),{...largeResult,replayed:true})
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
})
