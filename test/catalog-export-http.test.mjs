import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {readCells} from './helpers/catalog-export-xlsx.mjs'

test('actual catalog XLSX HTTP: manager-only tenant snapshot, selected groups/query/status, literal user text and no ledger writes',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-catalog-xlsx-http-')),dest=join(temp,'demo'),server=await createHttpTestServer()
 let db,control,other
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='catalog-export-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','catalog-export-staff'),manager=token(member.tenant_id,'manager','catalog-export-manager')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('catalog-export-other','Other fixture','catalog-export-other@example.test',member.password_hash,'catalog-export-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','catalog-export-other-owner');mkdirSync(join(dest,'data/tenants/catalog-export-other'))
  const otherPath=join(dest,'data/tenants/catalog-export-other/eskiz.db');db.prepare('VACUUM INTO ?').run(otherPath);other=new DatabaseSync(otherPath)
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=owner)=>fetch(server.base+'/api/catalog'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  const ok=async(...args)=>{const r=await req(...args),body=await r.json();assert([200,201].includes(r.status),JSON.stringify(body));return body}
  const file=async(params='',cookie=manager)=>{
   const r=await req('/export.xlsx'+params,undefined,'GET',cookie)
   assert.equal(r.status,200,await (r.status===200?Promise.resolve(''):r.text()))
   assert.match(r.headers.get('content-type'),/^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/)
   assert.match(r.headers.get('content-disposition'),/^attachment;/)
   assert.match(r.headers.get('cache-control'),/no-store/)
   return readCells(Buffer.from(await r.arrayBuffer()))
  }
  assert.equal((await req('/export.xlsx',undefined,'GET',staff)).status,403)
  assert.equal((await req('/export.xlsx',undefined,'GET',null)).status,401)
  const group=(await ok('/groups',{name:'Synthetic parent',parent_id:null})).group
  const child=(await ok('/groups',{name:'Synthetic child',parent_id:group.id})).group
  const item=(await ok('/items',{article:'0000001',name:'Synthetic widget',kind:'product',unit:'piece',precision:0,supply_mode:'mixed',group_id:child.id,product_type:'stock',catalog_article:'',description:'=1+1',external_code:'000099',supplier:'Synthetic confidential supplier',vat:'5%',attributes:{Material:'Cardboard'},barcodes:[{type:'EAN13',code:'0000000000017'}],prices:{currency:'RUB',sale_minor:12345,purchase_minor:0,minimum_minor:null}})).item
  const active=(await ok('/items/'+item.id+'/variants',{sku:'0000002',parameters:{Color:'=@literal'},barcodes:[{type:'EAN8',code:'00000017'}]})).variant
  const archived=(await ok('/items/'+item.id+'/variants',{sku:'0000003',parameters:{Color:'Green'}})).variant
  await ok('/variants/'+archived.id,{revision:archived.revision,metadata_revision:archived.metadata_revision,archived:true},'PUT')
  const service=(await ok('/items',{article:'0000004',name:'Synthetic service',kind:'other',unit:'piece',precision:0,supply_mode:'unspecified',product_type:'service'})).item
  const archivedItem=(await ok('/items',{article:'0000005',name:'Archived item',kind:'other',unit:'piece',precision:0,supply_mode:'unspecified',product_type:'stock'})).item
  await ok('/items/'+archivedItem.id,{revision:archivedItem.revision,metadata_revision:archivedItem.metadata_revision,archived:true},'PUT')
  await ok('/items',{article:'0000001',name:'OTHER TENANT SECRET',kind:'product',unit:'piece',precision:0,supply_mode:'mixed',product_type:'stock'},'POST',otherCookie)
  const tables=['inventory_items','inventory_variants','catalog_groups','catalog_item_details','catalog_variant_details','catalog_barcodes','inventory_positions','inventory_documents','inventory_movements','jobs','invoices','production_demands']
  const before=JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const rows=await file('?group_id='+group.id)
  assert.equal(rows.length,2)
  assert.equal(rows[0]['Код'],'0000001')
  assert.equal(rows[0]['Группы'],'Synthetic parent/Synthetic child')
  assert.equal(rows[0]['Наименование'],'Synthetic widget')
  assert.equal(rows[0]['Поставщик'],'Synthetic confidential supplier')
  assert.equal(rows[0]['Описание'],'=1+1')
  assert.equal(rows[0]['Цена продажи'],123.45)
  assert.equal(rows[0]['Закупочная цена'],0)
  assert.equal(rows[0]['Штрихкод EAN13'],'0000000000017')
  assert.equal(rows[1]['Код'],'0000002')
  assert.equal(rows[1]['Характеристика: Color'],'=@literal')
  assert.equal(rows[1]['ID родителя (ЭСКИЗ)'],rows[0]['ID ЭСКИЗ'])
  const all=await file('?status=all');assert.equal(all.length,5);assert(all.some(r=>r['Код']==='0000003'&&r['Архивный']==='да'))
  assert.equal((await file('?status=archived'))[0]['Код'],'0000005')
  assert.equal((await file('?status=active&product_type=service'))[0]['Код'],'0000004')
  assert.equal((await file('?q=00000017')).length,2)
  assert.equal((await req('/export.xlsx?status=wrong')).status,400)
  const otherRows=await file('?status=all',otherCookie);assert.equal(otherRows.length,1);assert.equal(otherRows[0]['Наименование'],'OTHER TENANT SECRET')
  assert(!JSON.stringify(all).includes('OTHER TENANT SECRET'))
  assert.equal(JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())),before)
 }finally{other?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
