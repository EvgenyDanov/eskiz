import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makePaperFixture,bodyFor} from './helpers/issued-primary-document-fixture.mjs'
import {paperUpdRows} from '../lib/upd-paper-math.mjs'

// Arithmetic unit test uses arbitrary synthetic values. Invoice net unit price may
// round to two digits without multiplying back to line net; retain exact line totals.
test('Paper UPD arithmetic reconciles inclusive source and refuses unrepresentable tax',()=>{
 const p={tax_mode:'included',tax_rate:5,rows:[{position:1,description:'Печать',unit:'piece',planned_qty:120,price_minor:5120,amount_minor:614400,net_minor:585143,tax_minor:29257},{position:2,description:'Печать',unit:'piece',planned_qty:90,price_minor:3500,amount_minor:315000,net_minor:300000,tax_minor:15000}],subtotal_minor:885143,tax_minor:44257,total_minor:929400}
 const r=paperUpdRows(p);assert.ok(r);assert.equal(r[0].okei,'796');assert.equal(r[0].price_minor,4876);assert.notEqual(r[0].price_minor*r[0].qty,r[0].net_minor);assert.equal(r[1].price_minor,3333);assert.equal(r[0].total_minor,614400)
 assert.equal(paperUpdRows({...p,tax_rate:20}),null);assert.equal(paperUpdRows({...p,rows:[{...p.rows[0],tax_minor:29258,net_minor:585142},p.rows[1]],tax_minor:44258,subtotal_minor:885142}),null)
})
test('Scoped manager creates exact numbered unsigned paper UPD; tax, scope, dates, duplicates, archive and export',{timeout:150000},async()=>{
 const f=await makePaperFixture()
 try{
 const {req,a,other,legacyManager}=f,o=await f.create(),o2=await f.create('none',0),missing=await f.create('included',5,false),old=await f.create('exclusive',20)
 const r=(await req(200,'GET',o.path,undefined,a.cookie)).data,r2=(await req(200,'GET',o2.legacy,undefined,legacyManager)).data
 assert.ok(r.source,JSON.stringify(r));assert.equal(r.source.currency,'RUB');assert.equal(r.source.tax_rate,5);assert.equal(r.source.next_number,r2.source.next_number);assert.deepEqual(r.source.possible,['upd1','upd2']);assert.deepEqual(r2.source.possible,['upd2']);assert.equal(r.source.total_minor,929400)
 for(const val of ['PRIVATE-BANK','PRIVATE-BUYER','PRIVATE-DIRECTOR','12345678901234567890','private@example.test','source_hash','contact_id'])assert(!JSON.stringify(r).includes(val),val)
 assert.equal((await req(200,'GET',missing.path,undefined,a.cookie)).data.source,null);assert.equal((await req(200,'GET',old.path,undefined,a.cookie)).data.reason,'tax_or_rounding')
 await req(404,'GET',o.path,undefined,other.cookie);await req(403,'GET',o.path,undefined,f.noGrant.cookie);await req(403,'GET',o.path,undefined,f.noBuyer.cookie);await req(404,'GET',o.path,undefined,f.foreignUser.cookie);await req(403,'GET',o.legacy,undefined,a.cookie);await req(403,'GET',o.legacy,undefined,f.worker.cookie)
 const b=bodyFor(r),b2=bodyFor(r2,'upd2')
 for(const invalid of [{...b,confirmed:false},{...b,legal_confirmed:false},{...b,numbering_confirmed:false},{...b,no_special_items_confirmed:false},{...b,classification:'goods'},{...b,document_number:'1'},{...b,ip_registration:''},{...b,ip_registration:'325320000000019 2025-02-01'},{...b,ip_registration:'325320000000018 2024-02-01'},{...b,shipper:'seller'},{...b,buyer_acceptance_date:r.source.document_date},{...b,state_contract:'Other'},{...b,receipt_responsible:{name:'',position:'x'}}])await req(400,'POST',o.path,invalid,a.cookie)
 await req(409,'POST',o.path,{...b,quantities:[1,90]},a.cookie);await req(403,'POST',o.path,b,a.cookie,{'Sec-Fetch-Site':'cross-site'})
 const frozen=()=>['jobs','estimates','invoices','payments','inventory_documents','inventory_positions','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','order_code_identities','shipping_records','shipping_events','pickup_receipts','activities','email_log','messages','document_seller_versions','invoice_print_forms'].map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]),before=frozen()
 const attempts=await Promise.all([req([200,201],'POST',o.path,b,a.cookie),req([200,201],'POST',o.path,b,a.cookie)]);assert.deepEqual(attempts.map(x=>x.status).sort(),[200,201]);const d=attempts[0].data.document;assert.equal(attempts[1].data.document.document_uid,d.document_uid);assert.equal(d.status,'prepared_for_signing');assert.equal(d.number,r.source.next_number);assert.equal(d.signed,false);assert.equal(d.posted,false)
 assert.deepEqual(frozen(),before);const stored=f.db.prepare('SELECT * FROM issued_primary_documents WHERE document_uid=?').get(d.document_uid),s=JSON.parse(stored.snapshot)
 assert.equal(s.rows[0].classification,'services');assert.equal(s.rows[0].okei,'796');assert.equal(s.rows[0].price_minor,4876);assert.equal(s.rows[0].net_minor,585143);assert.equal(s.rows[0].tax_minor,29257);assert.equal(s.rows[0].total_minor,614400);assert.equal(s.buyer_acceptance_date,null);assert.equal(s.transfer_asserted,true);assert.equal(s.acceptance_asserted,false)
 assert.equal((await req(200,'GET',o.path,undefined,a.cookie)).data.source,null)
 await req(409,'POST',o.path,{...b,request_id:randomUUID()},a.cookie);await req(409,'POST',o.path,{...b,kind:'upd2',ip_registration:''},a.cookie);await req(409,'POST',o2.legacy,b2,legacyManager) // sequence was consumed by other order; reload before issue.
 const refreshed=(await req(200,'GET',o2.legacy,undefined,legacyManager)).data;assert.notEqual(refreshed.source.next_number,r2.source.next_number)
 const goods={...bodyFor(refreshed,'upd2'),classifications:['goods','goods'],shipper:'seller',consignee:'buyer',buyer_acceptance_date:refreshed.source.document_date,receipt_responsible:{name:'Получатель И.И.',position:'Кладовщик'},buyer_document_responsible:{name:'Ответственный И.И.',position:'Менеджер'}}
 const d2=(await req(201,'POST',o2.legacy,goods,legacyManager)).data.document;assert.equal(d2.number,refreshed.source.next_number)
 const goodsStored=JSON.parse(f.db.prepare('SELECT snapshot FROM issued_primary_documents WHERE document_uid=?').get(d2.document_uid).snapshot);assert.equal(goodsStored.acceptance_asserted,true);assert.equal(goodsStored.signed,false);assert.equal(goodsStored.tax_mode,'none');assert.equal(goodsStored.rows[0].classification,'goods');assert.equal(goodsStored.shipper,'seller');assert.equal(goodsStored.consignee,'buyer')
 const goodsPrint=(await req(200,'GET',o2.legacy+'/'+d2.document_uid+'/print',undefined,legacyManager)).data;assert.match(goodsPrint,/он же/);assert.match(goodsPrint,/Передаточный документ/);assert.match(goodsPrint,/Кладовщик/)

 const path=o.path+'/'+d.document_uid+'/print',html=await req(200,'GET',path,undefined,a.cookie)
 assert.match(html.data,/УПД/);assert.match(html.data,/подготовлен для подписания/i);assert.match(html.data,/5б/);assert.match(html.data,/ОГРНИП/);assert.match(html.data,/796/);assert.match(html.data,/48,76/);assert.match(html.data,/5851,43/);assert.match(html.data,/&lt;script&gt;/);assert.doesNotMatch(html.data,/<script>alert\(1\)|PRIVATE-BANK|12345678901234567890|private@example.test/)
 assert.match(html.headers.get('content-security-policy'),/script-src 'self'/)
 await req(404,'GET',path,undefined,other.cookie);await req(404,'GET',path,undefined,f.foreignUser.cookie)
 assert.deepEqual(frozen(),before)
 assert.throws(()=>f.db.prepare('UPDATE issued_primary_documents SET snapshot=? WHERE document_uid=?').run('{}',d.document_uid),/immutable/);assert.throws(()=>f.db.prepare('DELETE FROM issued_primary_documents').run(),/immutable/)
 const registry='/api/primary-documents/upd-register',ownerHistory=(await req(200,'GET',registry,undefined)).data;assert.equal(ownerHistory.total,2);assert.equal((await req(200,'GET',registry+'?q='+encodeURIComponent(d.number))).data.total,1);assert.equal((await req(200,'GET',registry+'/'+d.document_uid+'/print')).data,html.data)
 await req(403,'GET',registry,undefined,legacyManager);await req(403,'GET',registry,undefined,a.cookie);await req(404,'GET',registry+'/'+d.document_uid+'/print',undefined,f.foreign);await req(409,'DELETE','/api/jobs/'+o.j.id,undefined,legacyManager);assert.throws(()=>f.db.prepare('DELETE FROM jobs WHERE id=?').run(o.j.id),/UPD history/)
 const dump=(await req(200,'GET','/api/export/all.json',undefined,legacyManager)).data;assert.equal(dump.tables.issued_primary_documents.length,2);assert.equal(dump.tables.issued_primary_documents[0].snapshot_hash,stored.snapshot_hash);await req(403,'GET','/api/export/all.json',undefined,a.cookie)
 // Historic output does not silently rebind to updated invoice/seller values.
 f.db.prepare("UPDATE invoices SET status='void' WHERE id=?").run(o.inv.id);const history=(await req(200,'GET',o.path,undefined,a.cookie)).data;assert.equal(history.rows[0].source_current,false);assert.equal((await req(200,'GET',path,undefined,a.cookie)).data,html.data)
 await req(200,'PATCH','/api/custom-access/orders/'+o.uid+'/responsibility',{revision:1,member_id:other.id,department_code:null});await req(404,'GET',path,undefined,a.cookie);assert.equal((await req(200,'GET',path,undefined,other.cookie)).data,html.data)
 await req(200,'PATCH','/api/custom-access/roles/'+other.role.id,{revision:other.role.revision,name:other.role.name,grants:other.role.grants.filter(g=>g.id!=='finance.primary_documents.issue')});await req(401,'GET',path,undefined,other.cookie)
 // Another legal seller has its own chronological sequence, company status1 requires both signers.
 const company=await f.expect(200,'/document-forms/sellers',{expected_version:0,value:{...f.obj,type:'company',name:'ООО Исполнитель',inn:'9876543210',kpp:'987654321',director:'Директор И.И.'}},f.manager.cookie)
 await req(200,'PUT',f.policyPath,{...f.policy,revision:1,seller_id:company.id,seller_version:1})
 const corporate=await f.create('exclusive',22),corporateSource=(await req(200,'GET',corporate.path,undefined,a.cookie)).data,corpBody={...bodyFor(corporateSource),ip_registration:''}
 assert.equal(corporateSource.source.seller.type,'company');assert.equal(corporateSource.source.next_number,d.number);await req(400,'POST',corporate.path,corpBody,a.cookie)
 const corp=(await req(201,'POST',corporate.path,{...corpBody,accountant_signer:{name:'Бухгалтер И.И.',position:'Главный бухгалтер'}},a.cookie)).data.document,corpSaved=JSON.parse(f.db.prepare('SELECT snapshot FROM issued_primary_documents WHERE document_uid=?').get(corp.document_uid).snapshot)
 assert.equal(corpSaved.tax_rate,22);assert.equal(corpSaved.tax_minor,204468);assert.equal(corpSaved.total_minor,1133868);assert.equal(corpSaved.accountant_signer.name,'Бухгалтер И.И.');assert.equal(corpSaved.ip_registration,'')
 // A buyer identity change must not leak the old party through the current-order scope.
 const secondBuyer=(await req(200,'POST','/api/contacts',{name:'Another buyer'})).data;f.db.prepare('UPDATE jobs SET contact_id=? WHERE id=?').run(secondBuyer.id,o.j.id);await req(409,'GET',o.legacy+'/'+d.document_uid+'/print',undefined,legacyManager);assert.equal((await req(200,'GET',registry+'/'+d.document_uid+'/print')).data,html.data)
 }finally{await f.close()}
})
