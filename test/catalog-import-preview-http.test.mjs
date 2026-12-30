import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'
import { sampleRows,xlsxFixture } from './helpers/catalog-xlsx-fixture.mjs'

test('real authenticated preview endpoint parses in memory, denies staff, preserves database and uploads, rejects malformed files',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-catalog-preview-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const tenant=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',tenant,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='catalog-preview-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token('staff','catalog-preview-staff'),manager=token('manager','catalog-preview-manager')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const tables=['inventory_items','inventory_variants','inventory_warehouses','inventory_positions','inventory_documents','inventory_movements','contacts','activities','jobs','estimates','invoices']
  const state=()=>JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=state(),beforeFiles=readdirSync(join(dest,'public/uploads'),{recursive:true}).sort()
  const post=async(cookie,bytes,name='test.xlsx',field='file')=>{const form=new FormData();form.append(field,new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),name);const res=await fetch(server.base+'/api/catalog/import-preview',{method:'POST',headers:cookie?{Cookie:cookie}:{},body:form,signal:AbortSignal.timeout(15000)});return {status:res.status,body:await res.json(),headers:res.headers}}
  const bytes=xlsxFixture(sampleRows)
  assert.equal((await post(null,bytes)).status,401);assert.equal((await post(staff,bytes)).status,403)
  const [a,b]=await Promise.all([post(owner,bytes),post(manager,bytes)]);for(const r of [a,b]){assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.read_only,true);assert.equal(r.body.summary.can_import,false);assert.equal(r.body.summary.parent_uuid_conflicts,1);assert.match(r.headers.get('cache-control'),/no-store/)}
  assert.deepEqual(a.body,b.body);assert.equal(JSON.stringify(a.body).includes('private-image'),false)
  const malformed=await post(manager,Buffer.from('bad'));assert.equal(malformed.status,400);assert.equal(malformed.body.code,'catalog_preview_format')
  const wrongExtension=await post(manager,bytes,'wrong.gif');assert.equal(wrongExtension.status,400);assert.equal(wrongExtension.body.code,'catalog_preview_bad_file')
  assert.equal((await post(manager,bytes,'good.xlsx','notfile')).status,400)
  const tooLarge=await post(manager,Buffer.alloc(8*1024*1024+1));assert.equal(tooLarge.status,413);assert.equal(tooLarge.body.code,'catalog_preview_limit')
  assert.equal((await post(manager,bytes)).status,200,'A rejected or completed request releases its slot')
  assert.equal(state(),before);assert.deepEqual(readdirSync(join(dest,'public/uploads'),{recursive:true}).sort(),beforeFiles)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
