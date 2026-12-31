/** Обычная синтетическая проверка: node test/custom-own-task-spec-upgrade-rehearsal.mjs [предыдущая ревизия].
 * Если передана предыдущая копия, используется настоящее обновление, откат и повторное обновление.
 */
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

export async function rehearse(old){
 const temp=mkdtempSync(join(tmpdir(),'eskiz-own-task-spec-')),candidate=join(temp,'candidate'),oldDemo=old?join(temp,'old'):candidate
 const server=await createHttpTestServer();let db
 try{
  for(const [cwd,dest] of [[process.cwd(),candidate],...(old?[[old,oldDemo]]:[])]){
   const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)
  }
  const env=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  const slug=readdirSync(join(oldDemo,'data/tenants'))[0]
  db=new DatabaseSync(join(oldDemo,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const start=dir=>server.start({cwd:dir,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const request=async(status,method,path,body,cookie='')=>{
   const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
   const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
   assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {data,headers:r.headers}
  }
  const login=async(email,password)=>(await request(200,'POST','/auth/login',{email,password})).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
  const email=readDemoEmail(oldDemo),password=readFileSync(join(oldDemo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()
  await start(oldDemo)
  const owner=await login(email,password)
  const get=(status,path,cookie=owner)=>request(status,'GET',path,undefined,cookie)
  const post=async(status,path,body)=>(await request(status,'POST',path,body,owner)).data
  const patch=async(path,body)=>(await request(200,'PATCH',path,body,owner)).data
  const put=async(path,body)=>(await request(200,'PUT',path,body,owner)).data
  const pass='Synthetic-Own-Task-Spec-58',work={id:'production.tasks.work',scope:'own'},spec={id:'production.tasks.specification.read',scope:'own'}
  const role=async(name,grants)=>(await post(201,'/custom-access/roles',{name,grants})).role
  const account=async(name,r)=>{
   const email=name+'@example.test',a=(await post(201,'/custom-access/accounts',{name,email,password:pass,role_id:r.id,department_codes:[]})).account
   return {...a,cookie:await login(email,pass)}
  }
  const ordinaryRole=await role('Исполнитель без ТЗ',[work])
  const ordinary=await account('own-task-ordinary',ordinaryRole)
  const buyer=await post(200,'/contacts',{name:'SECRET_BUYER'})
  const item=(await post(201,'/inventory/items',{article:'OWN-SPEC',name:'SECRET_ITEM',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
  const variant=async(sku,size)=>(await post(201,'/inventory/items/'+item.id+'/variants',{sku,parameters:{size}})).variant
  const shirt=await variant('OWN-SPEC-M','M'),hoodie=await variant('OWN-SPEC-L','L')
  const shirtLine={catalog_variant_id:shirt.id,sku:shirt.sku,sizes:{M:5},description:'SECRET_SHIRT',detail:'SECRET_DETAIL'}
  const hoodieLine={catalog_variant_id:hoodie.id,sku:hoodie.sku,sizes:{L:7},description:'SECRET_HOODIE'}
  const job=await post(201,'/jobs/create/structured',{request_id:randomUUID(),contact_id:buyer.id,title:'SECRET_JOB',notes:'SECRET_NOTES',line_sizes:[shirtLine,hoodieLine]})
  const legacy='/order-workspace/job/'+job.id+'/spec-revisions'
  const approve=async()=>{
   const preview=(await get(200,legacy)).data
   const r=(await post(200,legacy,{base_id:preview.latest_id,source_hash:preview.source_hash,request_id:randomUUID()})).revision
   await post(200,legacy+'/'+r.id+'/events',{action:'submit',expected_status:'draft',hash:r.hash,request_id:randomUUID()})
   return (await post(200,legacy+'/'+r.id+'/events',{action:'approve',expected_status:'submitted',hash:r.hash,request_id:randomUUID(),source:'email',client_name:'SECRET_CLIENT',client_at:new Date().toISOString(),evidence:'SECRET_APPROVAL'})).revision
  }
  const v1=await approve()
  assert.equal(v1.snapshot.schema_version,2)
  const op=id=>({id,title:id,department_id:'sewing',quantity:'line',requires:[]})
  await post(201,'/production/route-rules',{expected_revision:0,request_id:randomUUID(),reason:'Synthetic',operations:[op('cut'),op('sew')]})
  const release=async(variant,qty,index)=>{
   const d=(await post(201,index===undefined?'/production-demands/stock':'/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id:variant.id,quantity_minor:qty,source:'manufactured',purpose:'Synthetic'})).demand
   const path='/production-demands/'+d.uid+'/execution',inputs={ruleset_revision:1,facts:{},...(index===undefined?{}:{spec_revision_id:v1.id,position_index:index})}
   const preview=await post(200,path+'/preview',inputs)
   const e=(await post(201,path,{...inputs,review_sha256:preview.review_sha256,verified_release:true,release_note:'Synthetic',request_id:randomUUID()})).execution
   return {d,e,path}
  }
  const a=await release(shirt,5,0),b=await release(hoodie,7,1),stock=await release(shirt,3)
  const base=(r,t=0)=>'/custom-workspace/my-tasks/'+r.d.uid+'/'+r.e.tasks[t].task_id
  const assign=async(r,t,m)=>{
   const live=(await get(200,r.path)).data.tasks[t]
   return post(201,r.path+'/tasks/'+live.task_id,{action:'assign',assigned_id:m.id,revision:live.revision,request_id:randomUUID()})
  }
  await assign(a,0,ordinary)
  await get(200,'/custom-workspace/my-tasks/'+a.d.uid,ordinary.cookie)
  await get(403,base(a)+'/specification',ordinary.cookie)
  if(old){await server.stop();await start(candidate)}
  const r=await role('Исполнитель с ТЗ',[work,spec]),actor=await account('own-task-approved',r)
  const only=await account('own-task-no-work',await role('Только право просмотра',[spec]))
  assert(!(await get(200,'/auth/me',only.cookie)).data.capabilities.some(g=>g.id===spec.id))
  await assign(a,0,actor);await assign(a,1,ordinary);await assign(b,0,ordinary);await assign(stock,0,actor)
  const specPath=base(a)+'/specification'
  const tables=['jobs','spec_revisions','spec_revision_events','production_execution_plans','production_execution_rebindings','production_execution_tasks','production_execution_events','production_worker_assignment_proofs','inventory_movements','inventory_positions','invoices','payments']
  const take=()=>Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
  const before=take(),original=await get(200,specPath,actor.cookie)
  assert.deepEqual(original.data,{specification_number:1,job_number:job.job_number,sku:shirt.sku,quantity_minor:5,unit:'piece',precision:0,sizes:{M:5}})
  assert.equal(original.headers.get('cache-control'),'private, no-store');assert(!JSON.stringify(original.data).includes('SECRET'))
  await get(403,specPath,only.cookie);await get(403,specPath,ordinary.cookie)
  await get(404,base(a,1)+'/specification',actor.cookie);await get(404,base(b)+'/specification',actor.cookie)
  const unavailable=async(path=specPath,cookie=actor.cookie)=>assert.equal((await get(409,path,cookie)).data.code,'custom_task_spec_unavailable')
  await unavailable(base(stock)+'/specification')
  assert.deepEqual(take(),before)
  if(old){
   await server.stop();await start(oldDemo)
   await get(403,specPath,actor.cookie)
   await get(200,'/custom-workspace/my-tasks/'+a.d.uid,ordinary.cookie)
  }
  const editor=(await get(200,'/jobs/'+job.id+'/line-editor')).data
  await put('/jobs/'+job.id,{line_sizes_base:editor.base,line_sizes:[{...hoodieLine,source_index:1,sizes:{L:8}},{...shirtLine,source_index:0}]})
  const v2=await approve();assert.equal(v2.number,2)
  if(old){await server.stop();await start(candidate)}
  await unavailable()
  const p=(await get(200,a.path+'/rebind-preview')).data
  await post(201,a.path+'/rebind',{review_sha256:p.review_sha256,verified_rebind:true,reason:'Synthetic reviewed unchanged position',request_id:randomUUID()})
  const rebound=take()
  assert.deepEqual((await get(200,specPath,actor.cookie)).data,{...original.data,specification_number:2})
  assert.deepEqual(take(),rebound)
  await assign(a,0,ordinary);await get(404,specPath,actor.cookie)
  await assign(a,0,actor);await get(200,specPath,actor.cookie)
  // Обычное завершение снимает необходимость в технических данных операции.
  const actual=(await get(200,'/custom-workspace/my-tasks/'+a.d.uid,actor.cookie)).data.tasks.find(t=>t.task_id===a.e.tasks[0].task_id)
  const started=await request(201,'POST',base(a),{action:'start',revision:actual.revision,request_id:randomUUID()},actor.cookie)
  const running=started.data.execution.tasks.find(t=>t.task_id===actual.task_id)
  await request(201,'POST',base(a),{action:'finish',revision:running.revision,quantity_minor:5,request_id:randomUUID()},actor.cookie)
  await unavailable()
  // Имеющее назначение второй операции снова позволяет читать, а отзыв
  // права на ТЗ, в отличие от завершения первой, закрывает всё новое чтение.
  await assign(a,1,actor)
  await get(200,base(a,1)+'/specification',actor.cookie)
  await patch('/custom-access/roles/'+r.id,{revision:r.revision,name:r.name,grants:[work]})
  await get([401,403],base(a,1)+'/specification',actor.cookie)
  const restored=await login(actor.email,pass);await get(403,base(a,1)+'/specification',restored)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  console.log('PASS '+(old?'old→new→old→new: ':'')+'assigned current technical position, no writes, hold and explicit rebind, reassignment, revocation.')
 }finally{await server.close();db?.close();rmSync(temp,{recursive:true,force:true})}
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(new URL(import.meta.url).pathname))await rehearse(process.argv[2]&&resolve(process.argv[2]))
