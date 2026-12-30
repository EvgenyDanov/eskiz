import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {initInventorySchema} from '../lib/inventory-schema.mjs'
import {initCatalogSchema} from '../lib/catalog-schema.mjs'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

test('catalog migration is additive, repeatable and guards service identity',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY)')
  initInventorySchema(db)
  db.exec("INSERT INTO inventory_items(article,article_key,name,name_key,kind,supply_mode,unit,precision,created_at) VALUES('BASE','base','Original','original','product','purchased','piece',0,'2026-01-01')")
  const before=db.prepare('SELECT * FROM inventory_items').all()
  initCatalogSchema(db);initCatalogSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM inventory_items').all(),before)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM catalog_item_details').get().n,0)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_positions').get().n,0)
  assert.equal(db.prepare("SELECT COUNT(*) n FROM schema_migrations WHERE name='catalog-details-v1'").get().n,1)
  assert.throws(()=>db.exec("INSERT INTO catalog_item_details(item_id,product_type) VALUES(1,'service')"),/service/)
  db.exec("INSERT INTO inventory_items(article,article_key,name,name_key,kind,supply_mode,unit,precision,created_at) VALUES('SVC','svc','Service','service','other','unspecified','piece',0,'2026-01-01');INSERT INTO catalog_item_details(item_id,product_type) VALUES(2,'service')")
  assert.throws(()=>db.exec("INSERT INTO inventory_variants(item_id,sku,sku_key,parameters,parameter_key,created_at) VALUES(2,'SKU','sku','{}','[]','2026-01-01')"),/service/)
  assert.throws(()=>db.exec("UPDATE catalog_item_details SET product_type='stock' WHERE item_id=2"),/immutable/)
  assert.throws(()=>db.exec("DELETE FROM catalog_item_details WHERE item_id=2"),/cannot be removed/)
 }finally{db.close()}
})

test('catalog HTTP guards hierarchy, metadata revision, money, unique barcodes, nonstock services and tenant boundaries',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-extended-catalog-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='catalog-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','catalog-staff')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('catalog-other','Other fixture','catalog-other@example.test',member.password_hash,'catalog-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','catalog-other-owner');mkdirSync(join(dest,'data/tenants/catalog-other'));db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/catalog-other/eskiz.db'))
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=owner)=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,headers:r.headers,body:await r.json()}}
  const status=async(code,...args)=>{const r=await req(...args);assert.equal(r.status,code,JSON.stringify(r.body));return r.body}
  const c=(path,body,method,cookie)=>status(body===undefined?200:method==='PUT'?200:201,'/catalog'+path,body,method??(body===undefined?'GET':'POST'),cookie??owner)
  const legacy=async(path,body,method=body===undefined?'GET':'POST',cookie=owner)=>status(body===undefined?200:201,'/inventory'+path,body,method,cookie)
  // Obtain one genuine legacy stock identity before extending metadata.
  const original=(await legacy('/items',{article:'LEGACY-001',name:'Legacy stock',kind:'product',unit:'piece',precision:0,supply_mode:'purchased'})).item
  const originalVariant=(await legacy('/items/'+original.id+'/variants',{sku:'LEGACY-001-B',parameters:{}})).variant
  const warehouse=(await legacy('/warehouses',{code:'CAT-MAIN',name:'Catalog fixture'})).warehouse
  await legacy('/documents',{kind:'opening',request_id:'catalog-fixture-opening',reason:'Verified old stock',lines:[{warehouse_id:warehouse.id,variant_id:originalVariant.id,quantity_minor:7,revision:0}]})
  const ledger=()=>JSON.stringify(['inventory_documents','inventory_movements','inventory_positions','production_demands','jobs','estimates','invoices'].map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()))
  const before=ledger()
  const l=(await c('/items/'+original.id)).item
  assert.equal(l.id,original.id);assert.equal(l.article,original.article);assert.equal(l.metadata_revision,0);assert.equal(l.product_type,'stock');assert.equal(l.catalog_article,original.article);assert.equal(l.variant_count,1)
  await status(401,'/catalog',undefined,'GET',null)
  await status(403,'/catalog/groups',{name:'Staff cannot create'},'POST',staff)
  const parent=(await c('/groups',{name:'Ткани'})).group
  const child=(await c('/groups',{name:'Футер',parent_id:parent.id})).group
  assert.equal(child.path,'Ткани/Футер')
  await status(409,'/catalog/groups',{name:' футер ',parent_id:parent.id})
  await status(400,'/catalog/groups',{name:'bad/path'})
  await status(404,'/catalog/groups',{name:'Unknown parent',parent_id:999999})
  const next=(await c('/groups/'+parent.id,{revision:1,name:'Материалы'},'PUT')).group
  assert.equal(next.revision,2);assert.equal((await c('/groups')).groups.find(g=>g.id===child.id).path,'Материалы/Футер')
  await status(409,'/catalog/groups/'+parent.id,{revision:1,name:'Stale'},'PUT')
  await status(400,'/catalog/groups/'+parent.id,{revision:2,name:'Bad',parent_id:child.id},'PUT')
  const details={group_id:child.id,catalog_article:'Арт 001',external_code:'EXT-OLD',description:'Состав\n100% хлопок',country:'Китай',supplier:'Supplier secret fixture',vat:'5%',attributes:{'Состав':'Хлопок','Плотность':'200 г/м²'},barcodes:[{type:'EAN13',code:'0000000012348'}],prices:{currency:'RUB',sale_minor:12345,purchase_minor:6172,minimum_minor:11000}}
  const edited=(await c('/items/'+original.id,{revision:original.revision,metadata_revision:0,...details},'PUT')).item
  assert.equal(edited.id,original.id);assert.equal(edited.article,original.article);assert.equal(edited.metadata_revision,1);assert.equal(edited.revision,original.revision)
  assert.equal(edited.group_path,'Материалы/Футер');assert.deepEqual(edited.prices,details.prices);assert.equal(edited.barcodes[0].code,'0000000012348')
  assert.deepEqual(edited.attributes,details.attributes)
  assert.equal((await c('?group_id='+parent.id)).rows[0].id,original.id)
  assert.equal((await c('?group_id='+child.id+'&q='+encodeURIComponent('АРТ 001'))).rows[0].id,original.id)
  assert.equal((await c('?q=0000000012348')).rows[0].id,original.id)
  await status(409,'/catalog/items/'+original.id,{revision:original.revision,metadata_revision:0,description:'Stale'},'PUT')
  await status(400,'/catalog/items/'+original.id,{revision:original.revision,metadata_revision:1,article:'new-code'},'PUT')
  await status(400,'/catalog/items/'+original.id,{revision:original.revision,metadata_revision:1,unit:'m'},'PUT')
  await status(400,'/catalog/items/'+original.id,{revision:original.revision,metadata_revision:1,prices:{currency:'RUB',sale_minor:12.34}},'PUT')
  await status(400,'/catalog/items/'+original.id,{revision:original.revision,metadata_revision:1,attributes:{'Вес':'x','вес':'y'}},'PUT')
  await status(400,'/catalog/items/'+original.id,{revision:original.revision,metadata_revision:1,barcodes:[{type:'EAN13',code:'123'}]},'PUT')
  await status(400,'/catalog/items/'+original.id,{revision:original.revision,metadata_revision:1,barcodes:[{type:'EAN13',code:'0000000012345'}]},'PUT') // valid length, wrong checksum
  await status(400,'/catalog/items/'+original.id,{revision:original.revision,metadata_revision:1,barcodes:[{type:'UPC',code:'00123457'}]},'PUT') // UPC-A only, not UPC-E

  const vv=(await c('/items/'+original.id)).variants[0]
  assert.equal(vv.id,originalVariant.id);assert.equal(vv.metadata_revision,0)
  const vm=(await c('/variants/'+vv.id,{revision:vv.revision,metadata_revision:0,catalog_article:'Артикул варианта',external_code:'VAR-EXT',barcodes:[{type:'CODE128',code:'SKU-BARCODE'}],prices:{currency:'RUB',sale_minor:12500}},'PUT')).variant
  assert.equal(vm.id,vv.id);assert.equal(vm.sku,vv.sku);assert.equal(vm.metadata_revision,1);assert.equal(vm.prices.purchase_minor,null)
  assert.equal((await c('?q=var-ext')).rows[0].id,original.id)
  assert.equal((await c('?q=sku-barcode')).rows[0].id,original.id)
  assert.equal((await legacy('/catalog?q=0000000012348')).items[0].id,original.id)
  assert.equal((await legacy('/catalog?q='+encodeURIComponent('АРТ 001'))).items[0].id,original.id)
  assert.equal((await legacy('/catalog?q=VAR-EXT')).items[0].variants[0].id,originalVariant.id)
  // Matching a deep variant must put that SKU first in the stock/production picker.
  for(let n=0;n<21;n++)await legacy('/items/'+original.id+'/variants',{sku:'LEGACY-EXT-'+String(n),parameters:{'Номер':String(n)}})
  const deep=(await c('/items/'+original.id+'/variants',{sku:'БЛАНК-23',parameters:{'Номер':'22'},barcodes:[{type:'EAN13',code:'4006381333931'}]})).variant
  const picker=await legacy('/catalog?q=4006381333931')
  assert.equal(picker.items.length,1);assert.equal(picker.items[0].id,original.id);assert.equal(picker.items[0].variants[0].id,deep.id);assert.equal(picker.items[0].variant_total,23)
  assert.equal((await legacy('/items/'+original.id+'/variants?q=4006381333931&page_size=1')).rows[0].id,deep.id)
  assert.equal((await legacy('/catalog?q='+encodeURIComponent('бланк-23'))).items[0].variants[0].id,deep.id)

  const iBody={article:'TEST-CAT-001',name:'Новый материал',kind:'raw_material',unit:'kg',precision:3,supply_mode:'mixed',group_id:parent.id,attributes:{'Материал':'Хлопок'}}
  const other=(await c('/items',iBody)).item
  assert.equal(other.product_type,'stock');assert.equal(other.metadata_revision,1);assert.equal(other.variant_count,0)
  // Duplicate barcode must roll back a new core identity, as well as a concurrent metadata edit.
  await status(409,'/catalog/items',{...iBody,article:'ROLLBACK-CODE',barcodes:details.barcodes})
  assert.equal((await c('?q=ROLLBACK-CODE')).total,0)
  await status(409,'/catalog/items/'+other.id,{revision:other.revision,metadata_revision:1,name:'Must rollback',barcodes:vm.barcodes},'PUT')
  assert.equal((await c('/items/'+other.id)).item.name,other.name)
  const a=(await c('/items/'+other.id+'/variants',{sku:'TEST-CAT-SIZE-S',parameters:{'Размер':'S'},barcodes:[{type:'EAN8',code:'00123457'}]})).variant
  const b=(await c('/items/'+other.id+'/variants',{sku:'TEST-CAT-SIZE-M',parameters:{'Размер':'M'}})).variant
  const page=await c('/items/'+other.id+'?variant_page=2&variant_page_size=1');assert.equal(page.variant_total,2);assert.equal(page.variant_pages,2);assert.equal(page.variants.length,1)
  await status(409,'/catalog/items/'+other.id+'/variants',{sku:'ANOTHER-CODE',parameters:{'размер':'m'}})
  await status(409,'/catalog/variants/'+b.id,{revision:b.revision,metadata_revision:1,barcodes:[{type:'EAN8',code:'00123457'}]},'PUT')
  const archived=(await c('/variants/'+a.id,{revision:a.revision,metadata_revision:1,archived:true},'PUT')).variant
  assert.equal(archived.archived,true)
  await status(409,'/catalog/variants/'+b.id,{revision:b.revision,metadata_revision:1,barcodes:[{type:'EAN8',code:'00123457'}]},'PUT')
  await status(409,'/catalog/items/'+other.id,{revision:other.revision,metadata_revision:1,archived:true},'PUT')
  await status(409,'/catalog/variants/'+vv.id,{revision:vv.revision,metadata_revision:1,archived:true},'PUT') // existing physical stock
  const currencyPrice=(await c('/items',{article:'PRICE-JPY',name:'JPY example',kind:'product',unit:'piece',precision:0,prices:{currency:'JPY',sale_minor:123}})).item
  assert.deepEqual(currencyPrice.prices,{currency:'JPY',sale_minor:123,purchase_minor:null,minimum_minor:null})
  const currencyThree=(await c('/items/'+currencyPrice.id,{revision:currencyPrice.revision,metadata_revision:1,prices:{currency:'KWD',sale_minor:12345}},'PUT')).item
  assert.equal(currencyThree.prices.sale_minor,12345);assert.equal(currencyThree.prices.currency,'KWD')
  const upc=(await c('/items/'+currencyPrice.id,{revision:currencyThree.revision,metadata_revision:2,barcodes:[{type:'UPC',code:'036000291452'},{type:'GTIN',code:'10614141000019'}]},'PUT')).item
  assert.equal(upc.barcodes.length,2)
  const svc=(await c('/items',{article:'SERVICE-CAT-1',name:'Печать на заказ',product_type:'service',prices:{currency:'RUB',sale_minor:40000},description:'Работа'})).item
  assert.equal(svc.kind,'other');assert.equal(svc.product_type,'service');assert.equal(svc.variant_count,0)
  assert.equal((await legacy('/catalog?q=SERVICE-CAT-1')).total,0)
  await status(409,'/catalog/items/'+svc.id+'/variants',{sku:'SERVICE-STOCK',parameters:{}})
  await status(409,'/inventory/items/'+svc.id+'/variants',{sku:'SERVICE-STOCK',parameters:{}})
  await status(409,'/catalog/items/'+svc.id,{revision:svc.revision,metadata_revision:1,product_type:'stock'},'PUT')
  await status(409,'/inventory/items/'+svc.id,{revision:svc.revision,kind:'product'},'PUT')
  const staffView=await c('/items/'+original.id,undefined,'GET',staff)
  assert.equal(staffView.can_manage,false);assert.equal(staffView.item.prices,undefined);assert.equal(staffView.item.supplier,undefined);assert.equal(staffView.variants[0].prices,undefined)
  const staffList=await c('?q=LEGACY',undefined,'GET',staff);assert(!JSON.stringify(staffList).includes('Supplier secret fixture'));assert.equal(staffList.rows[0].prices,undefined)
  await status(403,'/catalog/items/'+original.id,{revision:original.revision,metadata_revision:1,description:'Unauthorized'},'PUT',staff)
  assert.equal((await c('',undefined,'GET',otherCookie)).total,0)
  assert.equal((await c('/groups',undefined,'GET',otherCookie)).groups.length,0)
  await status(404,'/catalog/items/'+original.id,undefined,'GET',otherCookie)
  const independent=(await c('/items',{...iBody,article:original.article,group_id:null,barcodes:details.barcodes},'POST',otherCookie)).item
  assert.equal(independent.id,original.id);assert.equal(independent.barcodes[0].code,details.barcodes[0].code)
  assert.equal(ledger(),before,'Metadata, groups, variants and services do not alter any posted documents, quantities, order or demand.')
  await server.stop();await start()
  const persisted=await c('/items/'+original.id);assert.equal(persisted.item.description,details.description);assert.equal(persisted.variants[0].external_code,'VAR-EXT');assert.equal(persisted.item.group_path,'Материалы/Футер')
  assert.equal(ledger(),before)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
