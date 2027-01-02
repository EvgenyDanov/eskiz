import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {makeStatsFixture} from './production-stats-fixture.mjs'

const source=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144"><rect width="144" height="144" fill="navy"/></svg>')
const eps=n=>Buffer.from('%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 144 144\n% synthetic '+n+'\nshowpage\n%%EOF\n')
export async function makeArtworkFixture(previousRuntime=null,{productionSize=0,oversize=false,dependencyMode=null,extraEnv={},extraPreloads=[]}={}){
 const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1',...extraEnv},previousRuntime,extraPreloads)
 try{
 const request=async(status,method,path,body,cookie=f.owner)=>{
  const response=await fetch(f.server.base+'/api'+path,{method,headers:{Cookie:cookie,...(body instanceof FormData?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:body instanceof FormData?body:JSON.stringify(body)}),redirect:'manual',signal:AbortSignal.timeout(10000)})
  const raw=await response.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
  assert.ok([status].flat().includes(response.status),method+' '+path+' returned '+response.status+' '+raw.slice(0,200))
  return {data,headers:response.headers,status:response.status}
 }
 const post=async(status,path,body,cookie)=> (await request(status,'POST',path,body,cookie)).data
 const get=async(path,cookie)=>(await request(200,'GET',path,undefined,cookie)).data
 const upload=async(path,bytes,name,mime,fields={})=>{
  const form=new FormData();for(const [k,v] of Object.entries(fields))form.append(k,String(v));form.append('file',new Blob([bytes],{type:mime}),name)
  return post(200,path,form)
 }
 const pass='Synthetic-Task-Artwork-58',work={id:'production.tasks.work',scope:'own'},spec={id:'production.tasks.specification.read',scope:'own'}
 const loginMember=async(email,password=pass)=>{const login=await request(200,'POST','/auth/login',{email,password},'');return login.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
 const role=(await post(201,'/custom-access/roles',{name:'Synthetic Artwork Worker',grants:[work,spec]})).role
 const makeMember=async name=>{
  const email=name+'@example.test',account=(await post(201,'/custom-access/accounts',{name,email,password:pass,role_id:role.id,department_codes:[]})).account
  return {...account,cookie:await loginMember(email)}
 }
 const actor=await makeMember('task-artworker'),otherActor=await makeMember('task-artworker-two')
 const buyer=await post(200,'/contacts',{name:'Synthetic Buyer'})
 const item=(await post(201,'/inventory/items',{article:'ARTTASK',name:'Synthetic item',kind:'product',unit:'piece',precision:0,supply_mode:'mixed'})).item
 const variant=(await post(201,'/inventory/items/'+item.id+'/variants',{sku:'ARTTASK-M',parameters:{size:'M'}})).variant
 const line={catalog_variant_id:variant.id,sku:variant.sku,sizes:{M:5},description:'Synthetic art T-shirt'}
 const job=await post(201,'/jobs/create/structured',{request_id:randomUUID(),contact_id:buyer.id,title:'Synthetic art job',line_sizes:[line]})
 const proof=await upload('/jobs/'+job.id+'/art',source,'proof.svg','image/svg+xml')
 await post(200,'/art/'+proof.id+'/decide',{decision:'approved',by:'Synthetic customer'})
 let state=await get('/jobs/'+job.id+'/art-production')
 state=await upload('/jobs/'+job.id+'/art-assets',source,'original.svg','image/svg+xml',{revision:state.revision,role:'source'})
 const cut=productionSize?Buffer.concat([eps('cut'),Buffer.alloc(productionSize-eps('cut').length,32)]):eps('cut')
 state=await upload('/jobs/'+job.id+'/art-assets',cut,'cut.eps','application/postscript',{revision:state.revision,role:'production'})
 state=await upload('/jobs/'+job.id+'/art-assets',eps('sew'),'sew.eps','application/postscript',{revision:state.revision,role:'production'})
 state=await upload('/jobs/'+job.id+'/art-assets',eps('unreleased'),'unreleased.eps','application/postscript',{revision:state.revision,role:'production'})
 if(oversize)state=await upload('/jobs/'+job.id+'/art-assets',Buffer.concat([eps('oversize'),Buffer.alloc(16*1024*1024,32)]),'oversize.eps','application/postscript',{revision:state.revision,role:'production'})
 const [file1,file2,file3,bigFile]=state.production_files,src=state.source_files[0]
 const releaseBody={revision:state.revision,proof_id:proof.id,production_asset_ids:[file1.id,file2.id,...(bigFile?[bigFile.id]:[])],source_asset_ids:[src.id],reviewed_confirmed:true,specs:{method:'Screen print',print_width:30,print_height:40,units:'cm'}}
 state=await post(200,'/jobs/'+job.id+'/art-release',releaseBody)
 const legacy='/order-workspace/job/'+job.id+'/spec-revisions'
 const approve=async()=>{
  const preview=await get(legacy)
  const r=(await post(200,legacy,{base_id:preview.latest_id,source_hash:preview.source_hash,request_id:randomUUID()})).revision
  await post(200,legacy+'/'+r.id+'/events',{action:'submit',expected_status:'draft',hash:r.hash,request_id:randomUUID()})
  return (await post(200,legacy+'/'+r.id+'/events',{action:'approve',expected_status:'submitted',hash:r.hash,request_id:randomUUID(),source:'email',client_name:'Synthetic client',client_at:new Date().toISOString(),evidence:'Synthetic approval'})).revision
 }
 const v=await approve()
 assert.equal(v.snapshot.schema_version,2)
 const d=(await post(201,'/production-demands/job/'+job.id,{request_id:randomUUID(),variant_id:variant.id,quantity_minor:5,source:'manufactured',purpose:'Synthetic'})).demand
 if(dependencyMode)await f.expect(201,'/production/route-rules',{expected_revision:1,request_id:randomUUID(),reason:'Synthetic artwork workflow dependency',operations:[f.op('cut'),{...f.op('sew'),requires:[{operation_id:'cut',mode:dependencyMode}]}]})
 const executionPath='/production-demands/'+d.uid+'/execution',inputs={ruleset_revision:dependencyMode?2:1,facts:{},spec_revision_id:v.id,position_index:0}
 const preview=await post(200,executionPath+'/preview',inputs)
 const e=(await post(201,executionPath,{...inputs,review_sha256:preview.review_sha256,verified_release:true,release_note:'Synthetic reviewed',request_id:randomUUID()})).execution
 const assign=async(t,m)=>{const live=(await get(executionPath)).tasks[t];return post(201,executionPath+'/tasks/'+live.task_id,{action:'assign',assigned_id:m?.id??null,revision:live.revision,request_id:randomUUID()})}
 await assign(0,actor);await assign(1,otherActor)
 // The serving proof rejects the current coarse ctime tick. The fixture has
 // just uploaded files, unlike an operator reviewing a real finalized release.
 await new Promise(r=>setTimeout(r,2100))
 const reviewPath=t=>'/custom-access/production-task-artwork/'+d.uid+'/'+e.tasks[t].task_id
 const body=(review,ids=[file1.id])=>({action:'bind',revision:review.revision,review_sha256:review.review_sha256,file_ids:ids,reviewed_confirmed:true,reason:'Synthetic review',request_id:randomUUID()})
 return {...f,request,post,get,actor,otherActor,pass,role,work,spec,loginMember,cut,bigFile,proof,job,d,e,assign,executionPath,reviewPath,body,file1,file2,file3,src,releaseBody,approve}
 }catch(e){await f.close();throw e}
}
