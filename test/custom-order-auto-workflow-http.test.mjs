import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('Оформление ограниченного заказа не запускает автоматический производственный шаблон',{timeout:150000},async()=>{
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'})
 try{
  const req=async(method,path,body,cookie=f.owner)=>{
   const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   return {status:r.status,data:await r.json(),headers:r.headers}
  }
  const expect=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.data));return r}
  const role=(await expect(201,'POST','/api/custom-access/roles',{name:'Создание черновика',grants:[{id:'sales.orders.read',scope:'own'},{id:'sales.orders.create',scope:'own'},{id:'sales.contacts.read',scope:'all'}]})).data.role
  const email='auto-workflow-fixture@example.test',password='Synthetic-Auto-Workflow-59'
  const a=(await expect(201,'POST','/api/custom-access/accounts',{name:'Автор черновика',email,password,role_id:role.id,department_codes:[]})).data.account
  const cookie=(await expect(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const buyer=(await expect(200,'POST','/api/contacts',{name:'Synthetic customer'})).data
  const contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(buyer.id).contact_uid
  await expect(200,'PUT','/api/production/auto',{enabled:true})
  const body={request_id:randomUUID(),contact_uid,title:'Автоматический DTF',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},decoration:'DTF'}]}
  const tables=['jobs','structured_job_create_receipts','custom_sales_order_creations','sales_order_responsibility','order_code_identities','production_jobs','production_tasks','production_demands','inventory_documents','invoices','estimates','payments','activities']
  const counts=()=>Object.fromEntries(tables.map(t=>[t,f.db.prepare('SELECT count(*) n FROM '+t).get().n]))
  const before=counts(),result=await req('POST','/api/custom-workspace/orders',body,cookie)
  if(result.status===201){
   const id=f.db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(result.data.order.order_uid).job_id
   const workflow=f.db.prepare('SELECT count(*) n FROM production_jobs WHERE job_id=?').get(id).n
   const tasks=f.db.prepare('SELECT count(*) n FROM production_tasks WHERE job_id=?').get(id).n
   console.log('Observed restricted create response 201; production_jobs='+workflow+', production_tasks='+tasks)
  }
  assert.equal(result.status,409,JSON.stringify(result.data))
  assert.equal(result.data.code,'custom_order_auto_workflow_conflict')
  assert.deepEqual(counts(),before)
  assert.equal(f.db.prepare("SELECT value FROM settings WHERE key='production_auto'").get().value,'1')
  // An ordinary administrator retains the exact legacy automatic behavior.
  const legacy=(await expect(200,'POST','/api/jobs',{contact_id:buyer.id,title:'Обычный DTF',decoration:'DTF'})).data
  assert.equal(f.db.prepare('SELECT count(*) n FROM production_jobs WHERE job_id=?').get(legacy.id).n,1)
  assert(f.db.prepare('SELECT count(*) n FROM production_tasks WHERE job_id=?').get(legacy.id).n>0)
  // An unmatched custom order remains safe, even while the setting is enabled.
  const harmless=(await expect(201,'POST','/api/custom-workspace/orders',{...body,request_id:randomUUID(),title:'Нет совпадения шаблона',line_sizes:[{...body.line_sizes[0],decoration:'Other unmatched technology'}]},cookie)).data.order
  const harmlessId=f.db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(harmless.order_uid).job_id
  assert.equal(f.db.prepare('SELECT count(*) n FROM production_jobs WHERE job_id=?').get(harmlessId).n,0)
  await expect(200,'PUT','/api/production/auto',{enabled:false})
  const fixed=(await expect(201,'POST','/api/custom-workspace/orders',body,cookie)).data.order
  assert.equal(f.db.prepare('SELECT count(*) n FROM production_jobs WHERE job_id=(SELECT job_id FROM sales_order_identities WHERE order_uid=?)').get(fixed.order_uid).n,0)
  assert.equal((await expect(200,'POST','/api/custom-workspace/orders',body,cookie)).data.replayed,true)
  assert(a.id)
 }finally{await f.close()}
})
