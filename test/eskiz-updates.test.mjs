import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, existsSync, writeFileSync, readFileSync, readdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { request } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import express from 'express'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'
import {
  UPDATE_PATHS, updateConfiguration, fetchUpdateHead, fetchFastForward, fetchUpdateBranches, isUpdateOperator, createUpdateService,
  installedUpdates, updateMaintenanceMiddleware, updateErrorResponse,
} from '../lib/updates.mjs'

const A='a'.repeat(40), B='b'.repeat(40), C='c'.repeat(40)
const ID='ad1d8f41-7733-4f90-bd7f-4f47ed1e3cc4'
const OTHER='ad1d8f41-7733-4f90-bd7f-4f47ed1e3cc5'
const NOW='2026-12-30T12:00:00.000Z'
const config=updateConfiguration({})
const root=new URL('..',import.meta.url)

function fixture(latest=async()=>B,options={}) {
  const temp=mkdtempSync(join(tmpdir(),'eskiz-update-fixture-'))
  const requests=join(temp,'requests'); mkdirSync(requests)
  const paths={requests,pending:join(requests,'pending.json'),status:join(temp,'status.json'),maintenance:join(temp,'maintenance')}
  const service=createUpdateService({paths,config,currentSha:A,latest,clock:()=>new Date(NOW),uuid:()=>ID,...options})
  return {paths,service,temp}
}
const write=(file,value)=>writeFileSync(file,JSON.stringify(value)+'\n')
const rejectsCode=(promise,code,status)=>assert.rejects(promise,e=>e.code===code&&e.status===status)

test('repository and branch are strict fixed HTTPS GitHub configuration', ()=>{
  assert.deepEqual(config,{repository:'https://github.com/EvgenyDanov/eskiz.git',owner:'EvgenyDanov',repo:'eskiz',branch:'main',branches:['main'],branchMode:'repository'})
  assert.equal(updateConfiguration({ESKIZ_UPDATE_REPOSITORY:'https://github.com/owner/repo',ESKIZ_UPDATE_BRANCH:'release/2026.1'}).branch,'release/2026.1')
  for(const repository of ['http://github.com/a/b','https://user:password@github.com/a/b','https://github.com/a/b?secret=yes','https://github.com/a/b#x','https://github.com.evil.test/a/b','https://github.com/a/b/','https://github.com/a/../b','https://github.com/a/%2e%2e','https://github.com/a/.git','https://github.com/a/b;touch','https://github.com/a/b\n','https://github.com:443/a/b'])
    assert.throws(()=>updateConfiguration({ESKIZ_UPDATE_REPOSITORY:repository}),{code:'configuration_invalid'})
  for(const branch of ['--option','../main','main/..','main//dev','main/','main.lock','dev/.private','main@{x}','main?token=x','main\\branch','main\n','main; command'])
    assert.throws(()=>updateConfiguration({ESKIZ_UPDATE_BRANCH:branch}),{code:'configuration_invalid'})
  assert.deepEqual(UPDATE_PATHS.pending,'/var/lib/eskiz-update/requests/pending.json')
  assert.deepEqual(UPDATE_PATHS.maintenance,'/var/lib/eskiz-update/maintenance')
})

test('remote check uses one fixed API, exact ref, no redirects or secret headers and bounded body',async()=>{
  let captured
  const head=await fetchUpdateHead(updateConfiguration({ESKIZ_UPDATE_BRANCH:'release/2026.1'}),async(url,opts)=>{
    captured={url,opts}
    return Response.json({ref:'refs/heads/release/2026.1',object:{type:'commit',sha:B}})
  })
  assert.equal(head,B)
  assert.equal(captured.url,'https://api.github.com/repos/EvgenyDanov/eskiz/git/ref/heads/release/2026.1')
  assert.equal(captured.opts.redirect,'error')
  assert.equal(captured.opts.method,'GET')
  assert.equal(new Headers(captured.opts.headers).has('authorization'),false)
  for(const responder of [
    ()=>new Response('provider secret response',{status:403}),
    ()=>Response.json({ref:'refs/heads/wrong',object:{type:'commit',sha:B}}),
    ()=>Response.json({ref:'refs/heads/main',object:{type:'tag',sha:B}}),
    ()=>Response.json({ref:'refs/heads/main',object:{type:'commit',sha:[B]}}),
    ()=>new Response('x'.repeat(65537)), ()=>{throw Error('private token/path')},
  ]) {
    await assert.rejects(fetchUpdateHead(config,responder), e=>e.status===502&&e.code==='remote_unavailable'&&!e.message.includes('secret')&&!e.message.includes('private'))
  }
})

test('check is read-only, strict start validates current branch and publishes only a fixed pending record',async()=>{
  let checks=0
  const {paths,service}=fixture(async()=>{checks++;return B})
  assert.deepEqual(service.status(),{enabled:true,current_sha:A,repository:config.repository,branch:'main',branch_selection:false,branches:['main'],default_branch:'main',state:'idle',pending:false})
  const checked=await service.check()
  assert.equal(checked.latest_sha,B);assert.equal(checked.available,true);assert.equal(existsSync(paths.pending),false)
  for(const body of [null,[],{}, {target_sha:[B]}, {target_sha:B.toUpperCase()}, {target_sha:B+'\n'}, {target_sha:B,repository:'https://evil.test'}, {target_sha:B,path:'/etc/passwd'}, {target_sha:B+';pwd'}])
    await rejectsCode(service.start(body),'invalid_target',400)
  await rejectsCode(service.start({target_sha:C}),'target_changed',409)
  assert.equal(existsSync(paths.pending),false)
  const result=await service.start({target_sha:B})
  assert.equal(result.state,'queued'); assert.equal(result.pending,true); assert.equal(result.request_id,ID)
  assert.equal(service.sourceUrl,'https://github.com/EvgenyDanov/eskiz/tree/'+A)
  assert.deepEqual(JSON.parse(readFileSync(paths.pending,'utf8')),{version:1,request_id:ID,target_sha:B,requested_at:NOW})
  assert.deepEqual(readdirSync(paths.requests),['pending.json'])
  await rejectsCode(service.start({target_sha:B}),'update_in_progress',409)
  assert.equal(checks,3)
  const current=fixture(async()=>A)
  await rejectsCode(current.service.start({target_sha:A}),'already_current',409)
  assert.equal(existsSync(current.paths.pending),false)
})

test('concurrent start cannot overwrite pending and worker states are sanitised/matched',async()=>{
  let calls=0, release
  const wait=new Promise(resolve=>{release=resolve})
  const {paths,service}=fixture(async()=>{if(++calls===2)release();await wait;return B})
  const result=await Promise.allSettled([service.start({target_sha:B}),service.start({target_sha:B})])
  assert.equal(result.filter(x=>x.status==='fulfilled').length,1)
  assert.equal(result.find(x=>x.status==='rejected').reason.code,'update_in_progress')
  const record=readFileSync(paths.pending,'utf8')
  write(paths.status,{version:1,state:'running',stage:'backup',request_id:OTHER,target_sha:C,updated_at:NOW,log:'SECRET'})
  assert.equal(service.status().state,'queued','old status must not supersede a newer request')
  write(paths.status,{version:1,state:'running',stage:'backup',request_id:ID,target_sha:B,updated_at:NOW,log:'SECRET',path:'/root/private',code:'unexpected secret'})
  const status=service.status()
  assert.equal(status.state,'backup');assert.equal(status.stage,'backup');assert.equal(status.pending,true)
  assert.ok(!JSON.stringify(status).includes('SECRET'));assert.ok(!JSON.stringify(status).includes('/root'));assert.equal(status.code,undefined)
  assert.equal(readFileSync(paths.pending,'utf8'),record)
  unlinkSync(paths.pending)
  const running=service.status();assert.equal(running.pending,true,'status alone also blocks another update')
  await rejectsCode(service.start({target_sha:C}),'update_in_progress',409)
  for(const [state,stage,code] of [['succeeded','done',undefined],['failed','failed','rollback_health_failed'],['reverted','reverted','update_failed']]){
    write(paths.status,{version:1,state,stage,request_id:ID,target_sha:B,updated_at:NOW,code})
    const s=service.status(); assert.equal(s.state,state); assert.equal(s.stage,stage); assert.equal(s.pending,false); assert.equal(s.code,code)
  }
  assert.equal(service.status().current_sha,A,'running revision is captured at service construction, not a mutable pointer')
})

test('malformed or tampered queue/status fails closed and cannot leak raw text',async()=>{
  const {paths,service}=fixture()
  for(const raw of ['null','not json',JSON.stringify({version:1,request_id:ID,target_sha:B,requested_at:NOW,command:'rm /'}),'x'.repeat(5000)]) {
    writeFileSync(paths.pending,raw)
    const s=service.status();assert.equal(s.state,'unavailable');assert.equal(s.pending,true);assert.equal(s.code,'request_invalid')
    await rejectsCode(service.start({target_sha:B}),'request_invalid',503)
    assert.equal(readFileSync(paths.pending,'utf8'),raw)
  }
  unlinkSync(paths.pending)
  write(paths.status,{version:1,state:'arbitrary',message:'PRIVATE TOKEN'})
  assert.equal(service.status().code,'status_unavailable')
  assert.ok(!JSON.stringify(service.status()).includes('PRIVATE'))
  await rejectsCode(service.check(),'status_unavailable',503)
  const safe=updateErrorResponse(Error('/private/path secret'))
  assert.equal(safe.status,503);assert.ok(!JSON.stringify(safe).includes('private'))
  assert.equal(installedUpdates({PSC_AUTH:'0',ESKIZ_UPDATE_ENABLED:'1'}).status().enabled,false)
  assert.equal(installedUpdates({PSC_AUTH:'1',PSC_DEMO:'1',ESKIZ_UPDATE_ENABLED:'1'}).status().enabled,false)
  assert.equal(installedUpdates({PSC_AUTH:'1'}).status().enabled,false)
})

test('only actual operator member session, never another owner/support/API key',()=>{
  const req={tenant:{id:1,status:'active',owner_email:'operator@example.test'},member:{tenant_id:1,status:'active',role:'owner',email:'operator@example.test'},role:'owner',headers:{}}
  const adminEmail=s=>s==='operator@example.test'
  const allowed=(r=req, source='member',authEnabled=true)=>isUpdateOperator({req:r,authEnabled,isAdminEmail:adminEmail,sessionSource:source})
  assert.equal(allowed(),true)
  for(const source of ['support','unknown',null])assert.equal(allowed(req,source),false)
  assert.equal(isUpdateOperator({req,authEnabled:true,isAdminEmail:adminEmail}),false)
  assert.equal(allowed(req,'member',false),false)
  for(const r of [{...req,role:'staff'}, {...req,member:{...req.member,role:'manager'}}, {...req,member:{...req.member,email:'other@example.test'}}, {...req,member:{...req.member,tenant_id:2}}, {...req,tenant:{...req.tenant,owner_email:'other@example.test'}},{...req,headers:{authorization:'Bearer psc_live_fake'}},{...req,apiKeyAuth:true},{...req,agentKey:{id:1}}])
    assert.equal(allowed(r),false)
})

test('maintenance gate precedes all ordinary HTTP operations; strict health allowed but encoded paths and writes blocked',async()=>{
  const {paths,service}=fixture()
  const app=express();let touched=0
  app.use(updateMaintenanceMiddleware(service))
  app.get('/health',(req,res)=>res.json({ok:true,strict:req.query.strict}))
  app.use((_req,res)=>{touched++;res.status(200).json({ordinary:true})})
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))})
  const call=(path,method='GET')=>new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port:server.address().port,path,method},res=>{let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(body||'{}')}))});req.on('error',reject);req.end()
  })
  try {
    assert.equal((await call('/api/order')).status,200)
    assert.equal(touched,1)
    writeFileSync(paths.maintenance,'')
    const health=await call('/health?strict=1');assert.equal(health.status,200);assert.equal(health.body.strict,'1')
    for(const [path,method] of [['/api/order','GET'],['/api/order?health=1','GET'],['/api/admin/updates/status','GET'],['/health','POST'],['/health/','GET'],['/he%61lth?strict=1','GET'],['//health','GET'],['/api/../health','GET'],['/api/order','POST']]){
      const res=await call(path,method);assert.equal(res.status,503,path);assert.equal(res.body.code,'update_maintenance');assert.equal(res.headers['retry-after'],'5')
    }
    assert.equal(touched,1)
    await rejectsCode(service.start({target_sha:B}),'update_maintenance',503)
    unlinkSync(paths.maintenance)
    assert.equal((await call('/api/order')).status,200)
  } finally {await new Promise(resolve=>server.close(resolve))}
})

test('actual server admin routes refuse wrong roles, other owner, support session and API keys; operator sees disabled demo', {timeout:120000},async()=>{
  const temp=mkdtempSync(join(tmpdir(),'eskiz-updates-http-')),dest=join(temp,'demo')
  const server=await createHttpTestServer();let control
  try{
    const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:90000})
    assert.equal(built.status,0,built.stderr)
    const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')), operatorEmail=readDemoEmail(dest)
    env.PSC_ADMIN_EMAIL=operatorEmail;env.ESKIZ_UPDATE_ENABLED='1';env.PSC_TICK_MS='3600000'
    const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]
    control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
    const owner=control.prepare("SELECT id,tenant_id,password_hash FROM members WHERE email=?").get(operatorEmail)
    assert.ok(owner)
    const emails={}
    for(const role of ['staff','manager','owner']) {
      const email='update-'+role+'@example.test';emails[role]=email
      control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)')
        .run(owner.tenant_id,'Synthetic '+role,email,owner.password_hash,role,'active')
    }
    await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
    const req=(path,{method='GET',cookie='',body,headers={}}={})=>fetch(server.base+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
    const login=async(email,pwd=password)=>{const r=await req('/api/auth/login',{method:'POST',body:{email,password:pwd}});assert.equal(r.status,200);return r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')}
    const url='/api/admin/updates'
    const ownerCookie=await login(operatorEmail)
    assert.equal((await req(url+'/status')).status,401)
    const r=await req(url+'/status',{cookie:ownerCookie})
    assert.equal(r.status,200);assert.deepEqual(await r.json(),{enabled:false,reason:'disabled',current_sha:null,state:'disabled',pending:false})
    assert.equal((await req(url+'/check',{cookie:ownerCookie})).status,503)
    assert.equal((await req(url+'/branches',{cookie:ownerCookie})).status,503)
    assert.equal((await req(url+'/branches')).status,401)
    assert.equal((await req(url+'/start',{cookie:ownerCookie,method:'POST',body:{target_sha:B}})).status,503)
    assert.equal((await req(url+'/status',{cookie:ownerCookie,headers:{Authorization:'Bearer psc_live_fake'}})).status,403)
    for(const role of ['staff','manager','owner']){
      const cookie=await login(emails[role])
      for(const path of ['/status','/check','/branches'])assert.equal((await req(url+path,{cookie})).status,403,role)
      assert.equal((await req(url+'/start',{method:'POST',cookie,body:{target_sha:B}})).status,403,role)
    }
    const create=await req('/api/admin/shops',{method:'POST',cookie:ownerCookie,body:{shop_name:'Synthetic unrelated shop',owner_name:'Unrelated owner',owner_email:'unrelated-update@example.test',password:'synthetic-unrelated-password'}})
    assert.equal(create.status,200)
    const unrelated=await login('unrelated-update@example.test','synthetic-unrelated-password')
    assert.equal((await req(url+'/status',{cookie:unrelated})).status,403)
    assert.equal((await req(url+'/branches',{cookie:unrelated})).status,403)
    const support=await req('/api/admin/shops/'+owner.tenant_id+'/signin',{method:'POST',cookie:ownerCookie})
    assert.equal(support.status,200)
    const supportCookie=support.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
    assert.equal((await req(url+'/status',{cookie:supportCookie})).status,403)
    assert.equal((await req('/health?strict=1')).status,200)
    for (const path of ['/Docs-Api.html','/DOCS-API.HTML']) assert.equal((await req(path)).status,404, 'case-sensitive renderer must not be bypassed')
    const docs=await req('/docs-api.html'); assert.equal(docs.status,200); assert.match(await docs.text(),/class="source-link"/)
  }finally{control?.close();await server.close()}
})

test('server installs maintenance only after strict routing, and guards startup and periodic background operations', ()=>{
  const source=readFileSync(new URL('../server.mjs',import.meta.url),'utf8')
  const strict=source.indexOf("app.set('case sensitive routing', true)")
  const maintenance=source.indexOf('app.use(updateMaintenanceMiddleware(managedUpdates))')
  const firstMiddleware=source.indexOf('app.use(')
  assert.ok(strict>=0&&strict<maintenance&&maintenance===firstMiddleware)
  assert.match(source,/const runTickGuarded = async \(\) => \{\s*if \(!backgroundAllowed\(\)\) return/)
  assert.match(source,/const runTick = async \(\) => \{\s*if \(!backgroundAllowed\(\)\) return/)
  assert.match(source,/if \(!coreOnly && backgroundAllowed\(\)\) aiStatus\(true\)/)
  assert.match(source,/!coreOnly && AUTH_ENABLED[^\n]*backgroundAllowed\(\)\) runNurtureDrip\(Date\.now\(\), \{ allowed:backgroundAllowed \}\)/)
  assert.match(source,/async function processQboQueue[^\n]*\n\s*if\(coreOnly\)return 0\s*\n\s*if \(!backgroundAllowed\(\)/)
  assert.match(source,/function retryDueWebhooks[^\n]*\n\s*if\(coreOnly\)return 0\s*\n\s*if \(!backgroundAllowed\(\)/)
  // Initial tenant migration and strict health must remain independent of pause guard.
  assert.match(source,/for \(const slug of activeTenantSlugs\(\)\) \{\s*try \{ openTenantDb\(slug\)/)
})

test('branch selection uses root configured allowlist, exact checked target, v2 queue and no unsafe downgrade',async()=>{
  const config=updateConfiguration({ESKIZ_UPDATE_ALLOWED_BRANCHES:'main,feature/test,release/2'})
  assert.deepEqual(config.branches,['main','feature/test','release/2'])
  for(const value of ['*','feature/../bad','feature//bad','refs/heads/../x','x,','x\nattack','x,'.repeat(12)+'main'])assert.throws(()=>updateConfiguration({ESKIZ_UPDATE_ALLOWED_BRANCHES:value}),{code:'configuration_invalid'})
  const f=fixture(async branch=>branch==='main'?A:B,{config,branchSwitch:true,fastForward:async()=>true})
  assert.deepEqual(f.service.status().branches,['main','feature/test','release/2'])
  assert.equal(f.service.status().branch,'main')
  const checked=await f.service.check('feature/test')
  assert.equal(checked.checked_branch,'feature/test');assert.equal(checked.fast_forward,true);assert.equal(checked.available,true)
  await rejectsCode(f.service.check('feature/not-allowed'),'branch_not_allowed',400)
  await rejectsCode(f.service.check(['feature/test']),'branch_not_allowed',400)
  await rejectsCode(f.service.start({target_sha:C,branch:'feature/test'}),'target_changed',409)
  await rejectsCode(f.service.start({target_sha:B,branch:'feature/test',repo:'https://evil.test'}),'invalid_target',400)
  const r=await f.service.start({target_sha:B,branch:'feature/test'})
  assert.equal(r.target_branch,'feature/test')
  assert.deepEqual(JSON.parse(readFileSync(f.paths.pending,'utf8')),{version:2,request_id:ID,target_sha:B,requested_at:NOW,branch:'feature/test'})
  assert.equal(f.service.status().target_branch,'feature/test')
  const old=fixture(async()=>B,{config,branchSwitch:false})
  assert.equal(old.service.status().branch_selection,false)
  await rejectsCode(old.service.start({target_sha:B,branch:'feature/test'}),'helper_upgrade_required',409)
  assert.equal(existsSync(old.paths.pending),false)
  const diverged=fixture(async()=>B,{config,currentBranch:'feature/test',branchSwitch:true,fastForward:async()=>false})
  assert.equal(diverged.service.status().branch,'feature/test')
  const diff=await diverged.service.check('main');assert.equal(diff.available,false);assert.equal(diff.fast_forward,false)
  await rejectsCode(diverged.service.start({target_sha:B,branch:'main'}),'not_fast_forward',409)
  assert.equal(existsSync(diverged.paths.pending),false)
})
test('GitHub ancestry uses exact SHA comparison and rejects malformed or unrelated history',async()=>{
  const good=await fetchFastForward(config,A,B,async(url,opts)=>{
    assert.equal(url,'https://api.github.com/repos/EvgenyDanov/eskiz/compare/'+A+'...'+B+'?per_page=1&page=2')
    assert.equal(opts.redirect,'error')
    return Response.json({base_commit:{sha:A},merge_base_commit:{sha:A},status:'ahead'})
  })
  assert.equal(good,true)
  for(const status of ['behind','diverged'])assert.equal(await fetchFastForward(config,A,B,()=>Response.json({base_commit:{sha:A},merge_base_commit:{sha:C},status})),false)
  await rejectsCode(fetchFastForward(config,A,B,()=>Response.json({base_commit:{sha:B},merge_base_commit:{sha:A},status:'ahead'})),'remote_unavailable',502)
})

test('managed private self-host refuses public signup page and API, operator login remains available', {timeout:120000},async()=>{
  const temp=mkdtempSync(join(tmpdir(),'eskiz-private-signup-')),dest=join(temp,'demo')
  const server=await createHttpTestServer();let control
  try{
    const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
    const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')), operatorEmail=readDemoEmail(dest)
    env.PSC_ADMIN_EMAIL=operatorEmail;env.ESKIZ_UPDATE_ENABLED='1';env.PSC_TICK_MS='3600000';env.PSC_DEMO='0';delete env.PSC_PUBLIC_SIGNUP
    // Keep all external effects blocked while exercising non-demo managed config.
    writeFileSync(join(dest,'managed-network-guard.mjs'),"import './bin/demo-network-guard.mjs';import './http-test-listener.mjs';process.env.PSC_DEMO='0'\n")
    await server.start({cwd:dest,env,args:['--no-warnings','--import','./managed-network-guard.mjs','server.mjs']})
    const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]
    control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
    const before=control.prepare('SELECT COUNT(*) AS n FROM tenants').get().n
    const get=path=>fetch(server.base+path,{redirect:'manual',signal:AbortSignal.timeout(10000)})
    const post=(path,body)=>fetch(server.base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(10000)})
    const page=await get('/signup');assert.equal(page.status,302);assert.equal(page.headers.get('location'),'/login')
    const deny=await post('/api/auth/signup',{shop_name:'Synthetic blocked signup',owner_name:'Blocked',owner_email:'blocked-organization@example.test',password:'synthetic-fixture-password'})
    assert.equal(deny.status,403);assert.equal((await deny.json()).code,'public_signup_disabled');assert.equal(control.prepare('SELECT COUNT(*) AS n FROM tenants').get().n,before)
    const login=await post('/api/auth/login',{email:operatorEmail,password});assert.equal(login.status,200)
  }finally{control?.close();await server.close()}
})

test('automatic repository branch discovery paginates exact trusted endpoint, deduplicates and omits unsupported names',async()=>{
  const seen=[]
  const row=name=>({name,commit:{sha:B}})
  const first=Array.from({length:100},(_,i)=>row(i===0?'main':'feature/test-'+i))
  const result=await fetchUpdateBranches(config,async(url,opts)=>{
    seen.push(url);assert.equal(opts.redirect,'error');assert.equal(opts.method,'GET');assert.equal(new Headers(opts.headers).has('authorization'),false)
    return Response.json(seen.length===1?first:[row('feature/test-1'),row('new/branch'),row('bad//ref'),row('refs/pull/../head')])
  })
  assert.equal(result.branches.length,101);assert.equal(result.branches[0],'main');assert(result.branches.includes('new/branch'));assert.equal(result.unsupported,2);assert.equal(result.truncated,false)
  assert.deepEqual(seen,[1,2].map(page=>'https://api.github.com/repos/EvgenyDanov/eskiz/branches?per_page=100&page='+page))
  let calls=0
  const capped=await fetchUpdateBranches(config,()=>{calls++;return Response.json(Array.from({length:100},(_,i)=>row('branch-'+calls+'-'+i)))})
  assert.equal(capped.truncated,true);assert.equal(calls,3);assert.equal(capped.branches.length,300)
  for(const respond of [()=>{throw Error('network private details')},()=>Response.json({error:'bogus'}),()=>Response.json([{name:'main',commit:{sha:'bad'}}]),()=>new Response('x'.repeat(131073)),()=>new Response('secret',{status:403})]){
    await assert.rejects(fetchUpdateBranches(config,respond),e=>e.code==='branch_list_unavailable'&&!e.message.includes('secret')&&!e.message.includes('private'))
  }
})
test('automatic branch choice does not trust discovery SHA and refuses removed/moved/diverged head before enqueue',async()=>{
  const branch='feature/new-dynamic'
  let actual=B, discovered=0
  const options={branchSwitch:true,discover:async()=>{discovered++;return {branches:['main',branch],truncated:false,unsupported:0}},fastForward:async()=>true}
  const f=fixture(async name=>{
    assert.equal(name,branch);if(!actual)return fetchUpdateHead({...config,branch},()=>new Response('',{status:404}));return actual
  },options)
  assert.equal(f.service.status().branch_mode,'repository');assert.deepEqual(f.service.status().branches,[])
  assert.deepEqual(await f.service.listBranches(),{branches:['main',branch],truncated:false,unsupported:0})
  assert.equal(discovered,1);assert.equal(existsSync(f.paths.pending),false)
  const checked=await f.service.check(branch);assert.equal(checked.latest_sha,B)
  actual=C;await rejectsCode(f.service.start({target_sha:B,branch}),'target_changed',409)
  actual=null;await rejectsCode(f.service.start({target_sha:C,branch}),'branch_missing',409)
  assert.equal(existsSync(f.paths.pending),false)
  actual=C;await rejectsCode(f.service.check('refs/heads/../bad'),'branch_not_allowed',400)
  const diverged=fixture(async()=>C,{...options,fastForward:async()=>false});assert.equal((await diverged.service.check(branch)).available,false);await rejectsCode(diverged.service.start({target_sha:C,branch}),'not_fast_forward',409)
  const done=await f.service.start({target_sha:C,branch});assert.equal(done.target_branch,branch)
  const legacy=fixture(async()=>B);await rejectsCode(legacy.service.listBranches(),'helper_upgrade_required',409)
})
