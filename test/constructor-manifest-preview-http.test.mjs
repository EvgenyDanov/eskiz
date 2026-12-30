import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {previewConstructorManifest,CONSTRUCTOR_MANIFEST_LIMITS} from '../lib/constructor-manifest-preview.mjs'
const source=readFileSync(new URL('./fixtures/constructor-manifest-v1.synthetic.json',import.meta.url))
const label='labs-custom-merch-ru'

test('actual manager-only multipart endpoint previews source bytes, rejects anonymous/staff/cross-site and preserves business DB and uploads',{timeout:120000},async()=>{
  const temp=mkdtempSync(join(tmpdir(),'eskiz-constructor-preview-http-')),dest=join(temp,'instance'),server=await createHttpTestServer()
  let db,control
  try{
    const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
    const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
    control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
    db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
    const member=control.prepare('SELECT * FROM members LIMIT 1').get()
    const token=role=>{const uid=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'fixture '+role,role+'-constructor-preview@example.test',member.password_hash,role,'active').lastInsertRowid)
      const key='fixture-constructor-preview-'+role
      control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,uid,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
    const manager=token('manager'),staff=token('staff')
    await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
    const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()})});assert.equal(login.status,200)
    const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
    const tables=['jobs','contacts','estimates','invoices','activities','inventory_items','inventory_variants','inventory_documents','inventory_movements','production_jobs','production_tasks']
    const state=()=>JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
    const before=state(),beforeFiles=readdirSync(join(dest,'public/uploads'),{recursive:true}).sort()
    const post=async(cookie,bytes=source,name='manifest.json',field='file',extra={},instance=label)=>{
      const form=new FormData();form.append(field,new Blob([bytes],{type:'application/json'}),name)
      const res=await fetch(server.base+'/api/integrations/constructor/'+instance+'/manifest-preview',{method:'POST',headers:{...(cookie?{Cookie:cookie}:{}),...extra},body:form,signal:AbortSignal.timeout(15000)})
      return {status:res.status,body:await res.json(),headers:res.headers}
    }
    assert.equal((await post(null)).status,401)
    assert.equal((await post(staff)).status,403)
    assert.equal((await post(manager,source,'manifest.json','file',{'Sec-Fetch-Site':'cross-site'})).status,403)
    assert.equal((await post(manager,source,'manifest.json','file',{Authorization:'Bearer invalid'})).status,403)
    const [a,b]=await Promise.all([post(owner),post(manager)])
    for(const r of [a,b]){assert.equal(r.status,200,JSON.stringify(r.body));assert.deepEqual(r.body,previewConstructorManifest(source,label));assert.match(r.headers.get('cache-control'),/no-store/)}
    const different=await post(manager,source,'manifest.json','file',{},'maker-repost32-ru')
    assert.equal(different.status,200);assert.notEqual(different.body.source.identity_candidate,a.body.source.identity_candidate)
    const malformed=await post(manager,Buffer.from('PRIVATE_SENTINEL'))
    assert.equal(malformed.status,400);assert.equal(malformed.body.code,'constructor_manifest_invalid');assert(!JSON.stringify(malformed.body).includes('PRIVATE_SENTINEL'))
    assert.equal((await post(manager,source,'archive.zip')).body.code,'constructor_manifest_file')
    assert.equal((await post(manager,source,'manifest.json','wrong')).status,400)
    assert.equal((await post(manager,Buffer.alloc(CONSTRUCTOR_MANIFEST_LIMITS.file_bytes+1))).status,413)
    assert.equal((await post(manager)).status,200)
    assert.equal(state(),before);assert.deepEqual(readdirSync(join(dest,'public/uploads'),{recursive:true}).sort(),beforeFiles)
    await server.stop()
    // The feature never becomes an anonymous receiver in no-auth/single-shop mode.
    await server.start({cwd:dest,env:{...env,PSC_AUTH:'0'},args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
    const anon=await post(null)
    assert.equal(anon.status,403);assert.equal(anon.body.code,'constructor_manifest_auth_required')
  }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
