import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {variantFactKey} from '../public/js/shared/route-facts.js'

test('recognized source facts require exact per-field manager override proof, preserved privately in immutable release binding',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-route-proof-')),dest=join(temp,'instance'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const actor=(role,name)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='proof-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return {id,name,cookie:'psc_session='+key}}
  const manager=actor('manager','proof-manager'),other=actor('manager','proof-manager-other'),staff=actor('staff','proof-staff')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=manager.cookie)=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const rejected=async(status,code,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));if(code)assert.equal(r.body.code,code);return r.body}
  const contact=await ok('/contacts',{name:'Synthetic proof contact'}),job=await ok('/jobs',{title:'Fictional proof job',contact_id:contact.id})
  const item=(await ok('/inventory/items',{article:'PROOF-ITEM',name:'Synthetic material',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
  const variant=(await ok('/inventory/items/'+item.id+'/variants',{sku:'PROOF-M',parameters:{size:'5','Цвет':'Синий'}})).variant
  const edit=async(decoration,existing=false)=>{const ed=await ok('/jobs/'+job.id+'/line-editor');await ok('/jobs/'+job.id,{line_sizes_base:ed.base,line_sizes:[{source_index:existing?0:null,description:'Synthetic',sku:variant.sku,catalog_variant_id:variant.id,sizes:{M:5},decoration}]},'PUT')}
  await edit('DTF')
  const sp='/order-workspace/job/'+job.id+'/spec-revisions'
  const approve=async()=>{const l=await ok(sp),r=(await ok(sp,{base_id:l.latest_id,source_hash:l.source_hash,request_id:randomUUID()})).revision;await ok(sp+'/'+r.id+'/events',{action:'submit',expected_status:'draft',hash:r.hash,request_id:randomUUID()});return (await ok(sp+'/'+r.id+'/events',{action:'approve',expected_status:'submitted',hash:r.hash,request_id:randomUUID(),source:'email',client_name:'Synthetic client',client_at:new Date().toISOString(),evidence:'Fixture only'})).revision}
  let rev=await approve();const d=(await ok('/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id:variant.id,source:'manufactured',quantity_minor:5,purpose:'Fixture'})).demand
  const color=variantFactKey('Цвет'),cond=(fact,...values)=>({fact,values}),op=(id,when=[])=>({id,title:id,department_id:'production',quantity:'line',when,requires:[]})
  await ok('/production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Fictional exact fact test',operations:[op('cut'),op('print',[cond('spec.decoration','DTF','Screen')]),op('size',[cond('variant.size',5,'5')]),op('source',[cond('spec.qty',5),cond(color,'Синий'),cond('spec.style','manual-style'),cond('variant.missing',true),cond('method','manual')])]})
  const endpoint='/production-demands/'+d.uid+'/execution',preview=endpoint+'/preview'
  const facts={'spec.decoration':'Screen','variant.size':5,'spec.qty':5,[color]:'Синий','spec.style':'manual-style','variant.missing':true,method:'manual'}
  const input={ruleset_revision:1,spec_revision_id:rev.id,position_index:0,facts}
  const overrides={'spec.decoration':{source_value:'DTF',selected_value:'Screen',reason:'PRIVATE method correction example'},'variant.size':{source_value:'5',selected_value:5,reason:'PRIVATE typed dimension review'}}
  await rejected(403,null,preview,input,'POST',staff.cookie)
  await rejected(409,'execution_fact_override_required',preview,input)
  await rejected(409,'execution_fact_override_required',preview,{...input,fact_overrides:{'spec.decoration':overrides['spec.decoration']}})
  await rejected(400,'execution_fact_override_invalid',preview,{...input,fact_overrides:{...overrides,'variant.size':{...overrides['variant.size'],reason:'   '}}})
  await rejected(409,'execution_fact_override_stale',preview,{...input,fact_overrides:{...overrides,'variant.size':{...overrides['variant.size'],source_value:5}}})
  await rejected(409,'execution_fact_override_stale',preview,{...input,fact_overrides:{...overrides,'spec.decoration':{...overrides['spec.decoration'],selected_value:'DTF'}}})
  for(const key of ['spec.qty','variant.missing','method','unrelated'])await rejected(400,'execution_fact_override_invalid',preview,{...input,fact_overrides:{...overrides,[key]:{source_value:5,selected_value:5,reason:'unnecessary'}}})
  const exact=await ok(preview,{...input,facts:{...facts,'spec.decoration':'DTF','variant.size':'5'}})
  assert.equal(exact.binding.fact_provenance.filter(r=>r.mode==='override').length,0)
  assert.equal(exact.binding.fact_provenance.find(r=>r.key==='variant.size').source_value,'5')
  assert.deepEqual(exact.binding.fact_provenance.find(r=>r.key==='spec.style'),{key:'spec.style',source:'manual',expected_source:'spec',field:'style',mode:'manual',selected_value:'manual-style'})
  assert.equal(exact.binding.fact_provenance.find(r=>r.key==='variant.missing').mode,'manual');assert(!exact.binding.fact_provenance.some(r=>r.key==='method'))
  assert.equal(exact.binding.fact_provenance.find(r=>r.key===color).source_value,'Синий')
  const reviewed=await ok(preview,{...input,fact_overrides:overrides})
  assert.deepEqual(reviewed.binding.fact_provenance.find(r=>r.key==='spec.decoration'),{key:'spec.decoration',field:'decoration',source:'spec',source_value:'DTF',selected_value:'Screen',mode:'override',actor_id:manager.id,actor:manager.name,reason:overrides['spec.decoration'].reason})
  assert.deepEqual(reviewed.binding.fact_provenance.find(r=>r.key==='variant.size').selected_value,5)
  const release={...input,fact_overrides:overrides,review_sha256:reviewed.review_sha256,request_id:randomUUID(),verified_release:true,release_note:'Generic release note is not proof'}
  await rejected(409,'execution_fact_override_required',endpoint,{...release,fact_overrides:undefined})
  await rejected(409,'execution_review_changed',endpoint,{...release,fact_overrides:{...overrides,'variant.size':{...overrides['variant.size'],reason:'Changed after review'}}})
  await rejected(409,'execution_review_changed',endpoint,release,'POST',other.cookie)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM production_execution_plans').get().n,0)
  // New recorded spec has a different exact known value; old proof cannot authorize it.
  await edit('Vinyl',true);rev=await approve()
  await rejected(409,'execution_fact_override_stale',preview,{...input,spec_revision_id:rev.id,fact_overrides:overrides})
  const next={...input,spec_revision_id:rev.id,fact_overrides:{...overrides,'spec.decoration':{source_value:'Vinyl',selected_value:'Screen',reason:'PRIVATE supervisor confirmed revised source'}}}
  const pv=await ok(preview,next),actual={...next,review_sha256:pv.review_sha256,request_id:randomUUID(),verified_release:true,release_note:'Reviewed exact revised conditions'}
  const before=JSON.stringify(['jobs','invoices','payments','inventory_documents','inventory_positions'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const activated=(await ok(endpoint,actual)).execution
  assert.deepEqual(activated.binding.fact_provenance,pv.binding.fact_provenance)
  assert.equal((await ok(endpoint,actual)).replayed,true)
  assert.throws(()=>db.prepare('UPDATE production_execution_plans SET binding=?').run('{}'),/immutable/)
  assert.equal(JSON.stringify(['jobs','invoices','payments','inventory_documents','inventory_positions'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())),before)
  const t=activated.tasks.find(t=>t.operation_id==='cut')
  await ok(endpoint+'/tasks/'+t.task_id,{request_id:randomUUID(),action:'assign',assigned_id:staff.id,revision:t.revision})
  const worker=await ok(endpoint,undefined,'GET',staff.cookie),queue=await ok('/production/executions/mine',undefined,'GET',staff.cookie)
  assert(!Object.hasOwn(worker,'binding'));assert(!JSON.stringify({worker,queue}).includes('PRIVATE'));assert(!JSON.stringify({worker,queue}).includes('fact_provenance'))
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
