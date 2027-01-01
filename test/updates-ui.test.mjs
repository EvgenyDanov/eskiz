import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createUpdateController,isUpdateOperator,isUpdateCandidate,verifyUpdateOperator,normalizeUpdateStatus,canStartUpdate,updateDiagnosticReport} from '../public/js/views/updates.js'
const old='1'.repeat(40), target='2'.repeat(40), newer='3'.repeat(40)
const base={enabled:true,pending:false,state:'idle',current_sha:old,repository:'https://github.com/EvgenyDanov/eskiz',branch:'main'}
const available={...base,latest_sha:target,available:true}
const pending={...base,state:'queued',pending:true,target_sha:target,request_id:'synthetic-request'}
const failure=(status,code)=>Object.assign(new Error('synthetic error'),{status,data:{code}})
function fixture(overrides={}){
  const events=[], jobs=new Map(), rendered=[]
  let next=0, clock=0, allowed=true, confirms=0
  let response=base, checkResponse=available, startResponse=pending, agree=true
  const get=async (name,value)=>{events.push(name);if(value instanceof Error)throw value;return value}
  const controller=createUpdateController({
    transport:{
      getStatus:()=>get('GET status',response),
      check:()=>get('GET check',checkResponse),
      start:body=>get(['POST start',body],startResponse),
      ...overrides
    },
    publish:model=>rendered.push(model),
    confirm:({target:sha,repository,branch})=>{confirms++;assert.equal(sha,target);assert.equal(repository,base.repository);assert.equal(branch,'main');return agree},
    active:()=>allowed,now:()=>clock,
    schedule:(fn,delay)=>{assert.equal(delay,3000);jobs.set(++next,fn);return next},
    cancel:id=>jobs.delete(id)
  })
  return {controller,events,rendered,jobs,confirmCount:()=>confirms,setAgree:v=>agree=v, status:v=>response=v,check:v=>checkResponse=v,start:v=>startResponse=v,advance:n=>clock+=n,leave:()=>allowed=false,
    tick:async()=>{const first=[...jobs][0];assert(first,'Expected polling');jobs.delete(first[0]);first[1]();await new Promise(r=>setImmediate(r))}}
}
test('право на интерфейс только у подтверждённого оператора; маршрут и кнопка сохраняют проверку',async()=>{
  const admin={is_admin:true,is_owner:true,single_tenant:false}
  assert.equal(isUpdateCandidate(admin),true)
  assert.equal(isUpdateOperator(admin),false,'candidate is not verified operator')
  const denied=[{is_admin:true,is_owner:false},{is_admin:false,is_owner:true},{is_admin:true,is_owner:true,single_tenant:true},{is_admin:1,is_owner:true},null]
  for(const me of denied){assert.equal(isUpdateCandidate(me),false);assert.equal(isUpdateOperator(me),false);assert.equal(await verifyUpdateOperator(me,()=>assert.fail('GET probe for ordinary shop')),false)}
  assert.equal(await verifyUpdateOperator(admin,async()=>base),true)
  assert.equal(await verifyUpdateOperator(admin,async()=>{throw failure(403,'operator_only')}),false)
  assert.equal(await verifyUpdateOperator(admin,async()=>{throw failure(503,'update_maintenance')}),null)
  assert.equal(isUpdateOperator({...admin,update_access:true}),true)
  assert.equal(isUpdateOperator({...admin,update_access:false}),false)
  assert.equal(isUpdateOperator({...admin,update_access:null}),false)
  const app=readFileSync(new URL('../public/js/app.js',import.meta.url),'utf8')
  const nav=readFileSync(new URL('../public/js/shared/workspace-navigation.js',import.meta.url),'utf8')
  assert.match(nav,/href: '\/admin\/updates'[^\n]*admin: true, operator: true/)
  assert.match(nav,/!\(n\.operator&&!operator\)/)
  assert.match(app,/navigationModel\(me,isUpdateOperator\(me\),window\.__EDITION,path\)/)
  assert.match(app,/route\(\/\^\\\/admin\\\/updates\$\/, updatesView\)/)
  assert.throws(()=>normalizeUpdateStatus({enabled:true,pending:'no'}),/Invalid/)
  assert.equal(canStartUpdate(normalizeUpdateStatus({...base,state:'something'}),normalizeUpdateStatus(available)),false)
  assert.equal(canStartUpdate(normalizeUpdateStatus(base),normalizeUpdateStatus({...available,latest_sha:'; rm -rf /'})),false)
})
test('явное подтверждение, один точный target_sha, GET poll во время 503 и завершение',async()=>{
  const f=fixture(), c=f.controller
  await c.load()
  assert.equal(c.model().canCheck,true)
  assert.equal(c.model().canInstall,false)
  await c.check()
  assert.equal(c.model().canInstall,true)
  f.setAgree(false);await c.start()
  assert.equal(f.confirmCount(),1)
  assert.deepEqual(f.events,['GET status','GET check'])
  assert.equal(c.model().canInstall,true)
  f.setAgree(true)
  await c.start()
  assert.deepEqual(f.events.at(-1),['POST start',{target_sha:target}])
  assert.equal(c.model().waiting,true);assert.equal(c.model().canInstall,false);assert.equal(f.jobs.size,1)
  await c.start()
  assert.equal(f.events.filter(Array.isArray).length,1)
  f.status({...pending,state:'restarting'})
  await f.tick()
  assert.equal(c.model().status.state,'restarting');assert.equal(f.jobs.size,1)
  f.status(failure(503,'update_maintenance'));await f.tick()
  assert.equal(c.model().notice,'reconnecting');assert.equal(f.jobs.size,1)
  f.status({...base,current_sha:target,target_sha:target,state:'succeeded'})
  await f.tick()
  assert.equal(c.model().status.current_sha,target);assert.equal(c.model().status.state,'succeeded');assert.equal(c.model().waiting,false)
  assert.equal(c.model().canInstall,false);assert.equal(f.jobs.size,0)
})
test('выключенная или неуправляемая установка и ошибка GitHub не дают запустить обновление',async()=>{
  for(const reason of ['disabled','unmanaged','configuration_invalid','worker_unavailable']){
    const f=fixture();f.status({enabled:false,pending:false,state:'disabled',reason})
    await f.controller.load();assert.equal(f.controller.model().status.reason,reason)
    await f.controller.check();await f.controller.start()
    assert.deepEqual(f.events,['GET status'])
  }
  const f=fixture();await f.controller.load();f.check(failure(502,'remote_unavailable'))
  await f.controller.check()
  assert.equal(f.controller.model().error.status,502);assert.equal(f.controller.model().canInstall,false)
  f.check(failure(409,'unmanaged'));await f.controller.check()
  assert.equal(f.controller.model().status.enabled,false);assert.equal(f.controller.model().waiting,false)
})
test('устаревший SHA, гонка и неизвестный ответ не приводят к повторному POST',async()=>{
  let f=fixture();await f.controller.load();await f.controller.check()
  f.start(failure(409,'target_changed'));await f.controller.start()
  assert.equal(f.controller.model().notice,'refresh_required');assert.equal(f.controller.model().canInstall,false);assert.equal(f.jobs.size,0)
  await f.controller.start();assert.equal(f.events.filter(Array.isArray).length,1)
  f.status({...base,current_sha:newer});await f.controller.load()
  assert.equal(f.controller.model().canInstall,false)
  f=fixture();await f.controller.load();await f.controller.check()
  f.start(failure(409,'update_in_progress'));await f.controller.start()
  assert.equal(f.controller.model().waiting,true)
  f.status(pending);await f.tick();assert.equal(f.controller.model().status.state,'queued')
  assert.equal(f.events.filter(Array.isArray).length,1)
})
test('потерянный ответ POST: неизвестный запуск проверяем только GET, не повторяем и не выдаём за успех',async()=>{
  const f=fixture(),c=f.controller;await c.load();await c.check()
  f.start(new TypeError('network disconnected'));await c.start()
  assert.equal(c.model().notice,'start_uncertain');assert.equal(c.model().waiting,true)
  f.status(failure(503,'update_maintenance'));await f.tick()
  assert.equal(c.model().notice,'start_uncertain')
  f.status(base);await f.tick()
  assert.equal(c.model().notice,'start_uncertain');assert.equal(c.model().waiting,false);assert.equal(c.model().canInstall,false)
  assert.equal(f.events.filter(Array.isArray).length,1)
  await c.start();assert.equal(f.events.filter(Array.isArray).length,1)
})
test('ошибка/откат не становятся успехом, polling прекращается при уходе и таймауте',async()=>{
  for(const state of ['failed','reverted']){
    const f=fixture();f.status(pending);await f.controller.load()
    f.status({...base,state,target_sha:target});await f.tick()
    assert.equal(f.controller.model().status.state,state)
    assert.equal(f.controller.model().waiting,false);assert.equal(f.jobs.size,0)
  }
  const f=fixture();f.status(pending);await f.controller.load()
  f.leave();await f.tick();assert.deepEqual(f.events,['GET status']);assert.equal(f.jobs.size,0)
  const g=fixture();g.status(pending);await g.controller.load()
  g.advance(26*60*1000);await g.tick()
  assert.equal(g.controller.model().notice,'poll_timeout')
  assert.equal(g.controller.model().status,null);assert.equal(g.controller.model().canInstall,false)
  assert.equal(g.jobs.size,0)
})
test('двойной клик, закрытый экран и некорректный результат проверки блокируют запуск',async()=>{
  let resolve
  const slow=new Promise(r=>resolve=r)
  const f=fixture({start:()=>slow}),c=f.controller
  await c.load();await c.check()
  const started=c.start();assert.equal(c.model().busy,'start')
  await c.start();assert.equal(f.confirmCount(),1)
  c.dispose();resolve(pending);await started
  assert.equal(f.jobs.size,0)
  const g=fixture();await g.controller.load();g.check({...base,available:true})
  await g.controller.check();assert.equal(g.controller.model().canInstall,false);assert(g.controller.model().error)
})

test('branch selection invalidates checked target and confirms exactly the chosen branch',async()=>{
  const events=[], snapshots=[];const b={...base,branch_selection:true,branches:['main','feature/test'],default_branch:'main'}
  const c=createUpdateController({transport:{getStatus:async()=>b,check:async branch=>{events.push(['check',branch]);return {...b,latest_sha:target,available:true,checked_branch:branch,fast_forward:true}},start:async body=>{events.push(['start',body]);return {...b,...pending,branch_selection:true,branches:b.branches,default_branch:'main',target_branch:'feature/test'}}},publish:x=>snapshots.push(x),confirm:x=>{events.push(['confirm',x.branch]);return true},schedule:()=>1,cancel:()=>{}})
  await c.load(); assert.equal(c.model().selectedBranch,'main')
  await c.check();assert.equal(c.model().canInstall,true)
  c.selectBranch('feature/test');assert.equal(c.model().canInstall,false)
  c.selectBranch('not-allowed');assert.equal(c.model().selectedBranch,'feature/test')
  await c.check();assert.equal(c.model().canInstall,true)
  await c.start();assert.deepEqual(events,[['check','main'],['check','feature/test'],['confirm','feature/test'],['start',{target_sha:target,branch:'feature/test'}]])
  c.dispose()
})

test('automatic branch discovery refreshes once, handles failure, empty/deleted list and invalidates target',async()=>{
  const b={...base,branch_selection:true,branch_mode:'repository',branches:[],default_branch:'main'}
  let list={branches:['main','feature/new'],truncated:false,unsupported:0},checks=0,loads=0
  const c=createUpdateController({transport:{getStatus:async()=>b,getBranches:async()=>{loads++;if(list instanceof Error)throw list;return list},check:async branch=>{checks++;return {...b,latest_sha:target,available:true,checked_branch:branch,fast_forward:true}},start:async()=>pending},publish:()=>{},confirm:()=>false})
  list=failure(502,'branch_list_unavailable');await c.load();assert.equal(c.model().canCheck,false);assert.equal(c.model().branchError.status,502)
  await c.check();assert.equal(checks,0)
  list={branches:['main','feature/new'],truncated:false,unsupported:0};await c.load();assert.equal(c.model().canCheck,true)
  c.selectBranch('feature/new');await c.check();assert.equal(c.model().canInstall,true)
  await c.load(false);assert.equal(loads,2);assert.equal(c.model().canInstall,true,'status polling does not fetch list or discard valid selection')
  list={branches:['main'],truncated:false,unsupported:0};await c.load();assert.equal(c.model().selectedBranch,'main');assert.equal(c.model().canInstall,false)
  list={branches:[],truncated:false,unsupported:0};await c.load();assert.equal(c.model().canCheck,false)
  c.dispose()
})


test('safe diagnostic snapshot includes only fixed fields and validated enums/revisions',()=>{
  const secret='secret-example-at-192.168.0.10';const request='tenant-user-123'
  const x={status:normalizeUpdateStatus({...base,state:'failed',repository:'https://'+secret,
    branch:'private/'+request,request_id:request,updated_at:'2027-01-01',code:'build_failed',reason:secret}),
    checked:normalizeUpdateStatus({...available,fast_forward:true,latest_sha:target}),
    busy:'check', waiting:true,notice:'start_uncertain',selectedBranch:secret,branchList:{branches:[secret]},
    error:Object.assign(new Error(secret),{status:502,data:{code:'remote_unavailable',details:secret}}),
    branchError:Object.assign(new Error(request),{status:503,data:{code:'branch_list_unavailable'}}),
    arbitrary:{secret,request}}
  const report=updateDiagnosticReport(x)
  for(const line of ['ESKIZ update diagnostics v1','view_status: failed','installed_revision: '+old,'checked_revision: '+target,
    'result_code: build_failed','reason: unknown','notice: start_uncertain','activity: check','error_code: remote_unavailable','error_http_status: 502','branch_list_error_code: branch_list_unavailable']) assert(report.includes(line),line)
  for(const forbidden of [secret,request,'2027-01-01','https://','private/','details:','message:','repository:']) assert(!report.includes(forbidden),forbidden)
  const hostile=updateDiagnosticReport({status:{enabled:'true',pending:true,state:'state\n'+secret,current_sha:old+'\n',target_sha:secret,code:secret,branch_mode:request},checked:{latest_sha:target+'\n'},busy:secret,notice:request,error:{message:secret,status:'502',data:{code:request}},branchError:{status:999,data:{code:secret}}})
  assert(hostile.includes('installed_revision: unknown'));assert(hostile.includes('checked_revision: none'));assert(hostile.includes('pending_revision: unknown'));assert(hostile.includes('error_http_status: none'));assert(hostile.includes('branch_list_http_status: none'))
  assert(!hostile.includes(secret));assert(!hostile.includes(request));assert(!hostile.includes(old));assert(!hostile.includes(target))
  assert(updateDiagnosticReport({status:null}).includes('enabled: unknown'))
})
