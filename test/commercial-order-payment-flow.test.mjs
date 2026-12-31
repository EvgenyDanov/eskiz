import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('actual new order → direct invoice → Russian print form is one traceable commercial workflow',async()=>{
 const f=await makeStatsFixture()
 try{
  const {db,expect,manager,worker,foreign}=f, cookie=manager.cookie
  const count=table=>db.prepare('SELECT count(*) n FROM '+table).get().n
  const baseline=Object.fromEntries(['jobs','invoices','estimates','payments','inventory_documents','production_execution_plans','email_log'].map(t=>[t,count(t)]))
  db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
  const customer=Number(db.prepare("INSERT INTO contacts(name,company) VALUES('Тестовый покупатель','ООО Тест')").run().lastInsertRowid)
  const buyer={legal_name:'ООО «Тест покупатель»',legal_address:'Условный адрес',inn:'1234567890',kpp:'123456789'}
  db.prepare('INSERT INTO contact_counterparty_details(contact_id,inn,kpp,details,imported_at) VALUES(?,?,?,?,?)').run(customer,buyer.inn,buyer.kpp,JSON.stringify(buyer),new Date().toISOString())
  const orderBody={request_id:randomUUID(),contact_id:customer,title:'Партия тестовых изделий',line_sizes:[{description:'Футболка с печатью',sizes:{M:3,L:4},decoration:'Screen Print'},{description:'Кружка с нанесением',sizes:{OS:2},decoration:'Sublimation'}]}
  const order=await expect(201,'/jobs/create/structured',orderBody,cookie)
  assert.ok(order.job_number);assert.equal(count('jobs'),baseline.jobs+1)
  const src=await expect(200,'/invoices/new/order/'+order.id,undefined,cookie)
  assert.deepEqual(src.rows.map(r=>r.quantity),[7,2])
  const invoiceBody={request_id:randomUUID(),job_id:order.id,base:src.base,contact_id:customer,currency:'RUB',tax_mode:'exclusive',tax_rate:10,basis:'Согласованный тестовый заказ '+order.job_number,due_date:f.today,verified:true,prices:[100,200],descriptions:['Футболка с нанесением шелкографией','Кружка с сублимацией']}
  const i=await expect(201,'/invoices',invoiceBody,cookie)
  assert.deepEqual(await expect(201,'/invoices',invoiceBody,cookie),i)
  const snapshot=JSON.parse(db.prepare('SELECT direct_commercial FROM invoices WHERE id=?').get(i.id).direct_commercial)
  assert.equal(snapshot.total,1210);assert.equal(snapshot.subtotal,1100);assert.equal(snapshot.tax,110)
  assert.equal(db.prepare('SELECT invoice_id FROM jobs WHERE id=?').get(order.id).invoice_id,i.id)
  const seller={type:'company',tax_label:'vat',name:'ООО «Тест поставщик»',address:'Условный адрес',inn:'1111111111',kpp:'123456789',bank:'Пример банка',bik:'123456789',bank_account:'12345678901234567890',bank_corr:'09876543210987654321'}
  const profile=await expect(200,'/document-forms/sellers',{expected_version:0,value:seller},cookie)
  const path='/invoices/'+i.id+'/print-forms', printBody={seller_id:profile.id,seller_version:1,template_id:'ru-invoice',template_version:1}
  await expect(403,path,printBody,worker.cookie)
  await expect(404,path,printBody,foreign.cookie)
  const form=await expect(200,path,printBody,cookie)
  assert.equal((await expect(200,path,printBody,cookie)).id,form.id)
  const getPrint=async(c=cookie)=>fetch(f.server.base+'/api'+path+'/'+form.id+'/print',{headers:{Cookie:c}})
  const p=await getPrint();assert.equal(p.status,200);const html=await p.text()
  for(const s of ['Футболка с нанесением шелкографией','Кружка с сублимацией','ООО «Тест поставщик»','ООО «Тест покупатель»','Счёт на оплату','НДС 10%','1 210,00'])assert.ok(html.includes(s)||html.replaceAll(/\u00a0|\u202f/g,' ').includes(s),s)
  assert.equal((await getPrint(foreign.cookie)).status,404)
  await expect(200,'/document-forms/sellers',{id:profile.id,expected_version:1,value:{...seller,name:'Другой поставщик'}},cookie)
  await expect(409,path,{...printBody,seller_version:2},cookie)
  assert.equal(await (await getPrint()).text(),html)
  for(const [table,n] of Object.entries(baseline))assert.equal(count(table),n+(['jobs','invoices'].includes(table)?1:0),table)
  assert.equal(db.prepare('SELECT amount_paid FROM invoices WHERE id=?').get(i.id).amount_paid,0)
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0)
 }finally{await f.close()}
})
