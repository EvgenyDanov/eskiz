import test from 'node:test'
import assert from 'node:assert/strict'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('payment invoice templates are tenant-scoped immutable snapshots with exact recorded money', {timeout:180000}, async()=>{
 const f=await makeStatsFixture()
 try{
  const c=Number(f.db.prepare("INSERT INTO contacts(name,company) VALUES('Synthetic Buyer','Покупатель из карточки')").run().lastInsertRowid)
  const details={legal_name:'ООО «Покупатель»',legal_address:'Адрес покупателя',inn:'1234567890',kpp:'123456789'}
  f.db.prepare('INSERT INTO contact_counterparty_details(contact_id,inn,kpp,details,imported_at) VALUES(?,?,?,?,?)').run(c,details.inn,details.kpp,JSON.stringify(details),new Date().toISOString())
  const est=Number(f.db.prepare("INSERT INTO estimates(contact_id,estimate_number,items,subtotal,tax,total,tax_rate) VALUES(?,'FORM-EST',?,1000,200,1200,20)").run(c,JSON.stringify([{description:'Печать <script>alert(1)</script>',qty:10,unit_price:100}])).lastInsertRowid)
  const id=Number(f.db.prepare("INSERT INTO invoices(contact_id,estimate_id,invoice_number,amount_due,due_date) VALUES(?,?,'FORM-INV',1200,'2027-01-01')").run(c,est).lastInsertRowid)
  f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
  const seller={type:'company',tax_label:'vat',name:'ООО «Поставщик»',address:'Адрес',inn:'1111111111',kpp:'123456789',bank:'Пример банка',bik:'123456789',bank_account:'12345678901234567890',bank_corr:'09876543210987654321',director:'И. И. Иванов'}
  const built=(await f.expect(200,'/document-forms',undefined,f.manager.cookie)).templates[0]
  assert.equal(built.value.name,'Счёт на оплату')
  await f.expect(403,'/document-forms',undefined,f.worker.cookie)
  await f.expect(400,'/document-forms/sellers',{expected_version:0,value:{...seller,logo_data:'https://example.test/x'}},f.manager.cookie)
  const sv=await f.expect(200,'/document-forms/sellers',{expected_version:0,value:seller},f.manager.cookie)
  assert.equal(sv.version,1)
  const template={name:'Мой шаблон',columns:['number','description','qty','unit','price','amount'],logo:false,bank:true,address:true,signatures:true,note:'{{invoice.number}} — {{buyer.name}} <svg onload=alert(1)>'}
  await f.expect(400,'/document-forms/templates',{expected_version:0,value:{...template,note:'{{process.env}}'}},f.manager.cookie)
  const tv=await f.expect(200,'/document-forms/templates',{expected_version:0,value:template},f.manager.cookie)
  const path='/invoices/'+id+'/print-forms',body={seller_id:sv.id,seller_version:1,template_id:tv.id,template_version:1}
  assert.equal((await f.expect(200,path,undefined,f.manager.cookie)).buyer.name,details.legal_name)
  await f.expect(403,path,body,f.worker.cookie)
  const saved=await f.expect(200,path,body,f.manager.cookie)
  const print=async(cookie=f.manager.cookie,id=saved.id)=>fetch(f.server.base+'/api'+path+'/'+id+'/print',{headers:{Cookie:cookie}})
  const p=await print()
  assert.equal(p.status,200);assert.equal(p.headers.get('cache-control'),'private, no-store');assert.match(p.headers.get('content-security-policy'),/default-src 'none'/)
  const html=await p.text();assert.match(html,/Счёт на оплату/);assert.match(html,/ООО «Покупатель»/);assert.match(html,/НДС 20%/);assert.match(html,/1\s200,00/);assert.doesNotMatch(html,/<script>|<svg onload/);assert.match(html,/&lt;script&gt;/)
  assert.equal((await print(f.worker.cookie)).status,403)
  assert.equal((await print(f.foreign.cookie)).status,404)
  const demo=await fetch(f.server.base+'/api/document-forms/templates/'+tv.id+'/1/preview',{headers:{Cookie:f.manager.cookie}})
  assert.equal(demo.status,200);const demoHtml=await demo.text();assert.match(demoHtml,/ДЕМО/);assert.doesNotMatch(demoHtml,/ООО «Покупатель»|ООО «Поставщик»/)
  assert.equal((await f.expect(200,path,body,f.manager.cookie)).id,saved.id)
  await f.expect(200,'/document-forms/templates',{id:tv.id,expected_version:1,value:{...template,name:'Новая версия'}},f.manager.cookie)
  await f.expect(409,'/document-forms/templates',{id:tv.id,expected_version:1,value:template},f.manager.cookie)
  await f.expect(200,'/document-forms/sellers',{id:sv.id,expected_version:1,value:{...seller,name:'Новые реквизиты'}},f.manager.cookie)
  f.db.prepare('UPDATE contact_counterparty_details SET details=? WHERE contact_id=?').run(JSON.stringify({...details,legal_name:'Другой покупатель'}),c)
  assert.equal(await (await print()).text(),html)
  await f.expect(409,path,{...body,seller_version:2,template_version:2},f.manager.cookie)
  const updated=await f.expect(200,path,{...body,template_version:2},f.manager.cookie)
  const updateHtml=await (await print(f.manager.cookie,updated.id)).text()
  assert.match(updateHtml,/ООО «Покупатель»/);assert.match(updateHtml,/ООО «Поставщик»/);assert.doesNotMatch(updateHtml,/Другой покупатель|Новые реквизиты/)
  const lock=await f.expect(200,path,undefined,f.manager.cookie);assert.deepEqual(lock.issuer,{id:sv.id,version:1,name:seller.name})
  await f.restart();assert.equal(await (await print()).text(),html)
  assert.equal(f.db.prepare('SELECT amount_due,amount_paid FROM invoices WHERE id=?').get(id).amount_due,1200)
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM payments WHERE invoice_id=?').get(id).n,0)
  assert.throws(()=>f.db.prepare('UPDATE invoice_print_forms SET snapshot=? WHERE id=?').run('{}',saved.id),/immutable/)
  // The direct-invoice branch defines this field. In the isolated forms-only checkout
  // exercise the identical agreed v1 contract via a fixture-only additive column.
  if(!f.db.prepare("PRAGMA table_info(invoices)").all().some(c=>c.name==='direct_commercial'))f.db.exec('ALTER TABLE invoices ADD COLUMN direct_commercial TEXT')
  const direct={version:1,items:[{description:'Ткань',qty:1.5,unit:'meter',unit_price:200}],subtotal:300,tax:0,total:300,tax_rate:0,tax_mode:'none',currency:'RUB',basis:'Заказ 123'}
  const did=Number(f.db.prepare("INSERT INTO invoices(contact_id,invoice_number,amount_due,direct_commercial) VALUES(?,'FORM-DIRECT',300,?)").run(c,JSON.stringify(direct)).lastInsertRowid)
  const directPath='/invoices/'+did+'/print-forms'
  const df=await f.expect(200,directPath,body,f.manager.cookie)
  const dr=await fetch(f.server.base+'/api'+directPath+'/'+df.id+'/print',{headers:{Cookie:f.manager.cookie}})
  const dh=await dr.text();assert.equal(dr.status,200);assert.match(dh,/1,5<\/td><td>м<\/td>/);assert.match(dh,/Без НДС/);assert.match(dh,/300,00/)
  f.db.prepare('UPDATE estimates SET total=1300 WHERE id=?').run(est)
  await f.expect(409,path,body,f.manager.cookie)
  f.db.prepare("UPDATE invoices SET status='void' WHERE id=?").run(id)
  assert.match(await (await print()).text(),/Не оплачивать/)
 }finally{await f.close()}
})
