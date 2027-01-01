import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {PNG} from 'pngjs'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

test('private catalog photos are atomic, revisioned and tenant-scoped',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-catalog-photo-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 const png=color=>{const out=new PNG({width:8,height:8});for(let i=0;i<out.data.length;i+=4){out.data[i]=color;out.data[i+1]=24;out.data[i+2]=180;out.data[i+3]=255}return PNG.sync.write(out)}
 const red=png(250),blue=png(20)
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='photo-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','photo-staff'),manager=token(member.tenant_id,'manager','photo-manager')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('photo-other','Other fixture','photo-other@example.test',member.password_hash,'photo-other-key').lastInsertRowid)
  const other=token(second,'owner','photo-other-owner');mkdirSync(join(dest,'data/tenants/photo-other'));db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/photo-other/eskiz.db'))
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=(path,body,method=body===undefined?'GET':'POST',cookie=owner)=>fetch(server.base+'/api/catalog'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  const j=async(code,...args)=>{const r=await req(...args);assert.equal(r.status,code,await r.clone().text());return r.json()}
  const data={article:'PHOTO-01',name:'Private sample',kind:'product',unit:'piece',precision:0,supply_mode:'purchased'}
  const count=()=>db.prepare('SELECT COUNT(*) n FROM inventory_items').get().n
  const n=count()
  await j(400,'/items',{...data,photo:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')})
  assert.equal(count(),n,'invalid photo cannot create item')
  await j(403,'/items',{...data,photo:red.toString('base64')},'POST',staff)
  let item=(await j(201,'/items',{...data,photo:red.toString('base64')},'POST',manager)).item
  const path='/items/'+item.id,photo=path+'/photo'
  assert.equal(item.photo.width,8);assert.equal(item.photo.mime,'image/png');assert.equal(item.photo.bytes,undefined)
  const image=await req(photo);assert.equal(image.status,200);assert.equal(image.headers.get('content-type'),'image/png');assert.equal(image.headers.get('cache-control'),'private, no-store');assert.equal(image.headers.get('x-content-type-options'),'nosniff');assert.deepEqual(Buffer.from(await image.arrayBuffer()),red)
  const fromStaff=await req(photo,undefined,'GET',staff);assert.equal(fromStaff.status,200);assert.deepEqual(Buffer.from(await fromStaff.arrayBuffer()),red)
  assert.equal((await req(photo,undefined,'GET',null)).status,401)
  assert.equal((await req(photo,undefined,'GET',other)).status,404)
  const otherItem=(await j(201,'/items',{...data,photo:blue.toString('base64')},'POST',other)).item
  assert.equal(otherItem.id,item.id,'fixture deliberately collides IDs')
  assert.deepEqual(Buffer.from(await (await req(photo,undefined,'GET',other)).arrayBuffer()),blue)
  assert.deepEqual(Buffer.from(await (await req(photo)).arrayBuffer()),red)
  assert.equal(JSON.stringify(await j(200,'?q=PHOTO-01')).includes(red.toString('base64')),false)
  const exported=await fetch(server.base+'/api/export/all.json',{headers:{Cookie:manager}})
  assert.equal(exported.status,200);const dump=await exported.json()
  assert.equal(dump.tables.catalog_photos,undefined);assert(dump.excluded.catalog_photos)

  const old=item
  await j(400,path,{revision:item.revision,metadata_revision:item.metadata_revision,name:'Must roll back',photo:'data:image/svg+xml;base64,abc'},'PUT')
  assert.equal((await j(200,path)).item.name,item.name)
  item=(await j(200,path,{revision:item.revision,metadata_revision:item.metadata_revision,photo:blue.toString('base64')},'PUT')).item
  assert.equal(item.metadata_revision,old.metadata_revision+1)
  await j(409,path,{revision:old.revision,metadata_revision:old.metadata_revision,photo:null},'PUT')
  assert.deepEqual(Buffer.from(await (await req(photo)).arrayBuffer()),blue)
  await j(403,path,{revision:item.revision,metadata_revision:item.metadata_revision,photo:null},'PUT',staff)
  const variant=(await j(201,path+'/variants',{sku:'PHOTO-SKU',parameters:{Color:'Red'},photo:red.toString('base64')})).variant
  const vp='/variants/'+variant.id
  assert.deepEqual(Buffer.from(await (await req(vp+'/photo')).arrayBuffer()),red)
  assert.equal((await j(200,path)).variants[0].photo.width,8)
  const v=(await j(200,vp,{revision:variant.revision,metadata_revision:variant.metadata_revision,photo:null},'PUT')).variant
  assert.equal(v.photo,undefined);assert.equal((await req(vp+'/photo')).status,404)
  assert.deepEqual(Buffer.from(await (await req(photo)).arrayBuffer()),blue)
  // Old photo removal doesn't affect stock or the separate tenant.
  item=(await j(200,path,{revision:item.revision,metadata_revision:item.metadata_revision,photo:null},'PUT')).item
  assert.equal(item.photo,undefined);assert.equal((await req(photo)).status,404)
  assert.deepEqual(Buffer.from(await (await req(photo,undefined,'GET',other)).arrayBuffer()),blue)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
