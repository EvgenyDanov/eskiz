import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {xlsxFixture} from './helpers/catalog-xlsx-fixture.mjs'

const header=['UUID','Тип','Код','Наименование','Группы','Единица измерения','Внешний код','UUID товара модификации','Код товара модификации','Характеристика:Цвет','Штрихкод EAN13','Штрихкод GTIN','Архивный','Цена: Цена продажи','Валюта (Цена продажи)','Доп. поле: Состав','Изображение','Прочее']
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const ean=base=>base+String((10-[...base].reverse().reduce((s,c,i)=>s+Number(c)*(i%2===0?3:1),0)%10)%10)
const prod=(id,code,extra={})=>[u(id),'Товар',code,'Fixture '+id,'Fixtures/Subgroup','шт','EXT-'+id,'','','','','','нет','1 234,50','руб','Cotton','','Private source field'].map((v,i)=>Object.hasOwn(extra,i)?extra[i]:v)
const variant=(id,code,parent=1,pcode='P-001',color='Red',extra={})=>[u(id),'Модификация',code,'','','','EXT-'+id,u(parent),pcode,color,'','','нет','0,00','руб','','',''].map((v,i)=>Object.hasOwn(extra,i)?extra[i]:v)
const fixtures=[header,
 prod(1,'P-001',{10:ean('012345678901'),16:'https://invalid.example/private-reference.png'}),
 variant(2,'V-001',1,'P-001','Red'),
 variant(3,'V-002',99,'P-001','Blue'),
 variant(4,'V-003',99,'P-001','Green'),
 prod(5,'S-001',{1:'Услуга',5:'',15:''}),
 prod(6,'P-002',{5:'кг'}),
 variant(7,'P-001',1,'P-001','Archived',{12:'да'}),
 prod(8,'AMBIG'),prod(9,'AMBIG'),
 variant(10,'V-AMBIG',98,'AMBIG','Color'),
 prod(11,'GTIN-A',{10:ean('111111111111')}),
 prod(12,'GTIN-B',{11:'0'+ean('111111111111')}),
 prod(13,{t:'n',raw:'<v>123456</v>'}),
 prod(14,'FORMULA',{13:{raw:'<f>1+2</f><v>3</v>'}}),
 prod(15,'UNIT-UNKNOWN',{5:'unknown'}),
 prod(16,'EXISTING'),
 variant(17,'V-KNOWN-CONFLICT',5,'P-001','Known conflict'),
]
const workbook=xlsxFixture(fixtures)
test('manager-reviewed catalog XLSX import uses canonical groups, prices, parent identity, rollback and receipt', {timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-catalog-write-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  // The server always runs its first automation tick four seconds after boot, even
  // with a long PSC_TICK_MS. Disable only this disposable demo's timed rules before
  // startup so the strict business-ledger snapshot measures imports, not reminders.
  // Event-triggered rules remain enabled.
  db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec("PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000;UPDATE automations SET enabled=0 WHERE trigger IN ('estimate.stale','invoice.overdue','art.waiting','job.due_soon','job.at_risk')")
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const account=role=>{const token=randomUUID(),id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Import '+role,'import-'+role+'@example.test',member.password_hash,role,'active').lastInsertRowid);control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(token,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+token}
  const staff=account('staff'),manager=account('manager')
  const api=async(path,body,auth=owner)=>{const r=await fetch(server.base+'/api/catalog'+path,{method:body===undefined?'GET':'POST',headers:{Cookie:auth,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,...await r.json()}}
  async function importFile(buffer,fields=null,auth=owner){
   const f=new FormData();f.set('file',new Blob([buffer]),'fixture.xlsx');if(fields)for(const[k,v]of Object.entries(fields))f.set(k,v)
   const r=await fetch(server.base+'/api/catalog'+(fields?'/import':'/import-review'),{method:'POST',headers:{Cookie:auth},body:f})
   assert.match(r.headers.get('cache-control')||'',/no-store/);return {status:r.status,...await r.json()}
  }
  const count=t=>db.prepare('SELECT count(*) n FROM '+t).get().n
  const unchangedTables=['inventory_positions','inventory_documents','invoices','payments','purchase_orders','activities']
  const catalogTables=['inventory_items','inventory_variants','catalog_groups','catalog_item_details','catalog_variant_details','catalog_import_source','catalog_import_receipts']
  const snapshot=tables=>Object.fromEntries(tables.map(t=>[t,count(t)]))
  assert.equal((await api('/items',{article:'EXISTING',name:'Existing item',product_type:'stock',kind:'product',unit:'piece',precision:0})).status,201)
  const existingGroup=await api('/groups',{name:'Fixtures',parent_id:null});assert.equal(existingGroup.status,201)
  const ledger=()=>JSON.stringify(unchangedTables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const baseline=snapshot(catalogTables),noLedger=ledger()
  // Independent shop cloned before any synthetic source identities exist.
  const foreignTenant=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('catalog-import-other','Other import fixture','other-import@example.test',member.password_hash,'catalog-other-key').lastInsertRowid)
  const foreignDir=join(dest,'data/tenants/catalog-import-other');mkdirSync(foreignDir)
  db.prepare('VACUUM INTO ?').run(join(foreignDir,'eskiz.db'))
  const foreignMember=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(foreignTenant,'Other manager','other-manager@example.test',member.password_hash,'manager','active').lastInsertRowid),foreignToken=randomUUID()
  control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(foreignToken,foreignTenant,foreignMember,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
  const foreign='psc_session='+foreignToken
  assert.equal((await importFile(workbook,null,staff)).status,403)
  const p=await importFile(workbook);assert.equal(p.status,200,JSON.stringify(p));assert.equal(p.summary.ready,6);assert.equal(p.summary.blocked,11);assert.equal(p.summary.review_groups,1);assert.equal(p.summary.review_rows,2)
  assert.deepEqual(snapshot(catalogTables),baseline,'preview never writes')
  const by=n=>p.rows.find(r=>r.row===n)
  assert.equal(by(2).prices.sale_minor,123450);assert.equal(by(2).unit,'piece');assert.equal(by(2).precision,0)
  assert.equal(by(7).unit,'kg');assert.equal(by(7).precision,3)
  assert.ok(by(2).issues.some(i=>i.code==='archived_code_duplicate'));assert.ok(by(4).parent_review);assert.equal(by(4).parent_resolution,'review');assert.equal(by(3).parent_resolution,'uuid')
  assert.ok(by(12).issues.some(i=>i.code==='duplicate_gtin'));assert.ok(by(13).issues.some(i=>i.code==='duplicate_gtin'));assert.ok(by(14).issues.some(i=>i.code==='numeric_identifier'));assert.ok(by(15).issues.some(i=>i.code==='formula_cell'))
  assert.ok(by(16).issues.some(i=>i.code==='unknown_unit'));assert.ok(by(17).issues.some(i=>i.code==='existing_code'));assert.ok(by(18).issues.some(i=>i.code==='parent_conflict'))
  const req={review_hash:p.review_hash,selected:'[2,3,4,5,6,7]',parent_reviews:JSON.stringify([p.parent_reviews[0].key]),request_id:randomUUID(),confirmed:'true',ack_warnings:'true'}
  assert.equal((await importFile(workbook,{...req,confirmed:'false'})).status,400)
  assert.equal((await importFile(workbook,{...req,parent_reviews:'[]'})).code,'catalog_write_parent_review')
  assert.equal((await importFile(workbook,{...req,ack_warnings:'false'})).code,'catalog_write_warnings')
  assert.equal((await importFile(workbook,{...req,selected:'[3]',parent_reviews:'[]'})).code,'catalog_write_parent_selection')
  assert.equal((await importFile(workbook,{...req,selected:'[8]',parent_reviews:'[]'})).code,'catalog_write_selection')
  assert.equal((await importFile(workbook,req,staff)).status,403)
  assert.equal((await importFile(workbook,req,manager)).code,'catalog_write_stale')
  // Failure on last variant rolls back newly created groups, items, other variants and all source records.
  db.exec("CREATE TRIGGER catalog_import_failure BEFORE INSERT ON inventory_variants WHEN NEW.sku='V-003' BEGIN SELECT RAISE(ABORT,'Synthetic import failure'); END")
  assert.equal((await importFile(workbook,req)).status,500)
  assert.deepEqual(snapshot(catalogTables),baseline)
  db.exec('DROP TRIGGER catalog_import_failure')
  const committed=await importFile(workbook,req);assert.deepEqual(committed,{status:200,products:2,services:1,variants:3,groups:1,total:6,skipped:11,replayed:false})
  const parent=db.prepare("SELECT i.*,d.* FROM inventory_items i JOIN catalog_item_details d ON d.item_id=i.id WHERE i.article='P-001'").get();assert.equal(parent.sale_minor,123450);assert.equal(parent.currency,'RUB');assert.equal(parent.unit,'piece')
  const source=db.prepare('SELECT actor_id FROM catalog_import_source WHERE source_uuid=?').get(u(1));assert.equal(source.actor_id,member.id)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_variants WHERE item_id=?').get(parent.item_id).n,3)
  assert.equal(db.prepare("SELECT count(*) n FROM catalog_item_details WHERE product_type='service' AND item_id IN (SELECT id FROM inventory_items WHERE article='S-001')").get().n,1)
  assert.equal(ledger(),noLedger)
  let detail=await api('/import-source/item/'+parent.item_id);assert.equal(detail.source.source_payload['Изображение'],'https://invalid.example/private-reference.png');assert.equal(detail.source.source_payload['Прочее'],'Private source field')
  assert.equal((await api('/import-source/item/'+parent.item_id,undefined,staff)).status,403)
  assert.ok(!JSON.stringify(await api('/items/'+parent.item_id,undefined,staff)).includes('Private source field'))
  assert.deepEqual(await importFile(workbook,req),{...committed,replayed:true})
  const again=await importFile(workbook);assert.equal(again.summary.ready,0);assert.equal(again.summary.existing,6)
  assert.equal((await api('/import-source/item/'+parent.item_id,undefined,foreign)).source,null)
  assert.equal((await importFile(workbook,null,foreign)).summary.ready,6)
  assert.equal((await importFile(workbook,req,foreign)).code,'catalog_write_stale')
  const changed=await importFile(xlsxFixture([header,prod(1,'P-001',{3:'Changed name'})]))
  assert.ok(changed.rows[0].issues.some(i=>i.code==='source_changed'))
  const alias=await importFile(xlsxFixture([header,prod(25,'NEW-GTIN',{11:'0'+ean('012345678901')})]))
  assert.ok(alias.rows[0].issues.some(i=>i.code==='existing_gtin'))
  const unknownParent=await importFile(xlsxFixture([header,variant(26,'MANUAL-PARENT',97,'EXISTING','Test')]))
  assert.equal(unknownParent.summary.ready,0)
  assert.ok(unknownParent.rows[0].issues.some(i=>i.code==='parent_unresolved'))
  assert.equal((await importFile(workbook,{...req,selected:'[2]',parent_reviews:'[]'})).code,'catalog_write_request_conflict')
  // A later file can refer to an already imported exact parent UUID, not just a matching code.
  const next=xlsxFixture([header,variant(18,'V-004',1,'P-001','Yellow')]),pr=await importFile(next)
  assert.equal(pr.summary.ready,1);assert.equal(pr.rows[0].parent.id,parent.item_id)
  const nextReq={review_hash:pr.review_hash,selected:'[2]',parent_reviews:'[]',request_id:randomUUID(),confirmed:'true',ack_warnings:'true'}
  assert.deepEqual(await importFile(next,nextReq),{status:200,products:0,services:0,variants:1,groups:0,total:1,skipped:0,replayed:false})
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_variants WHERE item_id=?').get(parent.item_id).n,4)
  // Split with an unresolved source parent UUID: the exact unchanged source
  // parent row is repeated; no duplicate parent is created and explicit mapping remains required.
  const split=xlsxFixture([header,fixtures[1],variant(80,'V-SPLIT',999,'P-001','Orange')]),splitPreview=await importFile(split)
  assert.equal(splitPreview.summary.existing,1);assert.equal(splitPreview.summary.ready,1);assert.equal(splitPreview.rows[1].parent.id,parent.item_id);assert.equal(splitPreview.parent_reviews.length,1)
  const splitReq={review_hash:splitPreview.review_hash,selected:'[3]',parent_reviews:JSON.stringify([splitPreview.parent_reviews[0].key]),request_id:randomUUID(),confirmed:'true',ack_warnings:'true'}
  assert.equal((await importFile(split,{...splitReq,parent_reviews:'[]'})).code,'catalog_write_parent_review')
  assert.equal((await importFile(split,splitReq)).total,1)
  assert.equal(db.prepare('SELECT count(*) n FROM inventory_variants WHERE item_id=?').get(parent.item_id).n,5)
  const large=xlsxFixture([header,...Array.from({length:500},(_,i)=>prod(1000+i,'SCALE-'+i))]),scaled=await importFile(large)
  assert.equal(scaled.status,200);assert.equal(scaled.summary.rows,500);assert.equal(scaled.summary.ready,500)
  const over=xlsxFixture([header,...Array.from({length:501},(_,i)=>prod(3000+i,'OVER-'+i))]),denied=await importFile(over);assert.equal(denied.status,413);assert.equal(denied.code,'catalog_write_limit')
  assert.equal(ledger(),noLedger)

  const staleFile=xlsxFixture([header,prod(19,'STALE')]),sp=await importFile(staleFile)
  assert.equal((await api('/items',{article:'STALE',name:'Conflict',kind:'product',unit:'piece',precision:0})).status,201)
  assert.equal((await importFile(staleFile,{...nextReq,review_hash:sp.review_hash,request_id:randomUUID()})).code,'catalog_write_stale')
  await server.stop();await start()
  assert.deepEqual(await importFile(workbook,req),{...committed,replayed:true})
  assert.equal(ledger(),noLedger)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
})
