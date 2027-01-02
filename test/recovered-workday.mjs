import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync,appendFileSync,writeFileSync,renameSync,existsSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=').slice(1).join('=')??d
const mode=arg('mode','delivery'),waves=Number(arg('waves',0)),lanes=Number(arg('lanes',6)),pause=Number(arg('pause-ms',15000)),between=Number(arg('between-ms',15000)),deadline=Date.parse(arg('deadline','2027-01-02T13:02:00Z'))
assert(['delivery','production'].includes(mode));assert(lanes>=3&&lanes<=12&&pause>=0&&between>=0&&deadline>Date.now())
const root=resolve(arg('out','artifacts/recovered-'+mode+'-'+Date.now()));mkdirSync(root,{recursive:true});assert(!existsSync(join(root,'events.jsonl')),'Fresh cohort required')
const cohort=arg('cohort',root.split('/').at(-1)),temp=mkdtempSync(join(root,'fixture-')),dest=join(temp,'demo'),server=await createHttpTestServer()
let db,control,seq=0,stopping=false,totalPicked=0,totalIssued=0,active=0
const started=Date.now(),metrics={cohort,mode,base:'a0d20b1',start:new Date(started).toISOString(),waves:0,orders:0,paidReconciled:0,productionComplete:0,deliveryComplete:0,stockOrders:0,purchasedOrders:0,manufacturedOrders:0,procurementsComplete:0,manufacturedReceipts:0,requests:0,expectedRejections:0,retries:0,failures:0,maxOperationalInFlight:0,maxOperationalRoleOverlap:0,maxEmployeesWorking:0,sameEmployeeOverlap:0,completed:[]}
const inflight=new Map(),employeesWorking=new Map(),queues=new Map()
function log(type,data={}){appendFileSync(join(root,'events.jsonl'),JSON.stringify({cohort,seq:++seq,ts:new Date().toISOString(),type,...data})+'\n')}
function checkpoint(){metrics.elapsedMs=Date.now()-started;writeFileSync(join(root,'checkpoint.tmp'),JSON.stringify(metrics,null,2));renameSync(join(root,'checkpoint.tmp'),join(root,'checkpoint.json'))}
const id=()=>randomUUID(), good=r=>r.status===200||r.status===201
const err=(r,path)=>Object.assign(new Error(path+': '+r.status+' '+JSON.stringify(r.body)),{response:r})
async function request(role,order,path,body,opt={}){
 const method=opt.method??(body===undefined?'GET':'POST'),rid=++metrics.requests,st=Date.now()
 active++;inflight.set(rid,role.name);const names=[...new Set(inflight.values())]
 if(order!=='fixture'){metrics.maxOperationalInFlight=Math.max(metrics.maxOperationalInFlight,active);metrics.maxOperationalRoleOverlap=Math.max(metrics.maxOperationalRoleOverlap,names.length)}
 log('request-start',{rid,role:role.name,order,path,method,concurrent:active,rolesInFlight:names})
 try{
  const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',Cookie:role.cookie},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)})
  const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{data={nonJson:raw.slice(0,160)}}
  const out={status:r.status,body:data,retryAfter:r.headers.get('retry-after')}
  log('request-finish',{rid,role:role.name,order,path,method,status:r.status,elapsedMs:Date.now()-st,code:data?.code,error:r.status>=400?data?.error:null})
  return out
 }catch(e){log('network-error',{rid,role:role.name,order,path,message:e.message});throw e}finally{active--;inflight.delete(rid)}
}
const ok=async(...args)=>{const r=await request(...args);if(!good(r))throw err(r,args[2]);return r.body}
const denial=async(status,...args)=>{const r=await request(...args);assert.equal(r.status,status,JSON.stringify(r.body));metrics.expectedRejections++;log('expected-rejection',{role:args[0].name,order:args[1],path:args[2],status,code:r.body?.code});return r.body}
const jitter=n=>delay(Math.round(pause*(1+(n%3)/2)))
async function work(role,order,fn){let release;const prior=queues.get(role.id)??Promise.resolve(),tail=new Promise(r=>release=r);queues.set(role.id,tail);await prior;if(employeesWorking.has(role.id))metrics.sameEmployeeOverlap++;employeesWorking.set(role.id,order);metrics.maxEmployeesWorking=Math.max(metrics.maxEmployeesWorking,employeesWorking.size);log('employee-work-start',{role:role.name,order,activeEmployees:employeesWorking.size});try{return await fn()}finally{employeesWorking.delete(role.id);release();log('employee-work-end',{role:role.name,order})}}
process.on('SIGINT',()=>{stopping=true;log('stop-requested')});process.on('SIGTERM',()=>{stopping=true;log('stop-requested')})
try{
 log('run-start',{mode,pid:process.pid,waves,lanes,pause,between,deadline:new Date(deadline).toISOString(),base:spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim(),recoveredAfterCloudLoss:true})
 const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
 const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.PSC_TIMEZONE='UTC'
 control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
 const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
 const member=control.prepare('SELECT * FROM members LIMIT 1').get()
 const seed=(role,name)=>{const uid=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='sim-'+id();control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,uid,new Date(Date.now()+21600000).toISOString().replace('T',' ').slice(0,19));return {id:uid,name,kind:role,cookie:'psc_session='+key}}
 const sales=[seed('manager','sales-a'),seed('manager','sales-b')],finance=seed('manager','finance'),buyer=seed('manager','procurement'),warehouseLead=seed('manager','warehouse-lead'),lead=seed('manager','production-lead'),dispatch=seed('manager','dispatch'),pickers=[seed('staff','picker-a'),seed('staff','picker-b')],workers=[seed('staff','producer-a'),seed('staff','producer-b')],sewers=[seed('staff','sewer-a'),seed('staff','sewer-b')],quality=seed('staff','quality')
 db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
 await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
 const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
 const owner={id:member.id,name:'admin',kind:'owner',cookie:login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')}
 const roles=[owner,...sales,finance,buyer,warehouseLead,lead,dispatch,...pickers,...workers,...sewers,quality]
 await Promise.all(roles.map(async role=>{await ok(role,'fixture','/auth/me');log('role-authenticated',{role:role.name,canonicalRole:role.kind,memberId:role.id})}))
 log('tenant',{slug,tenantId:member.tenant_id,roles:roles.map(({id,name,kind})=>({id,name,kind})),limitations:['Distinct legacy manager/staff accounts; not granular custom RBAC','Actual HTTP not browser; synthetic approvals/payments/receipts only','Network guard, no external communications']})
 const fixtureOK=(path,b)=>ok(owner,'fixture',path,b)
 const catalog=async(role,order,article)=>{const item=(await ok(role,order,'/catalog/items',{article,name:'Синтетическая позиция '+article,kind:'product',unit:'piece',precision:0})).item;return (await ok(role,order,'/catalog/items/'+item.id+'/variants',{sku:article+'-M',parameters:{size:'M',color:'white'}})).variant}
 const variant=await catalog(owner,'fixture','SIM-SHARED'),supplier=await fixtureOK('/contacts',{name:'Синтетический поставщик для теста'})
 const warehouse=(await fixtureOK('/inventory/warehouses',{code:'SIM-W',name:'Синтетический склад'})).warehouse
 const cell=(await fixtureOK('/storage/locations',{kind:'bin',warehouse_id:warehouse.id,code:'SIM-01',name:'Синтетическая ячейка'})).location
 const opening=1000000
 await fixtureOK('/inventory/documents',{kind:'opening',request_id:id(),reason:'Синтетический начальный остаток',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:opening,revision:0}]})
 await fixtureOK('/storage/commands',{kind:'place',request_id:id(),variant_id:variant.id,quantity_minor:opening,to_uid:cell.uid,to_revision:0,reason:'Синтетический остаток размещен в ячейке'})
 const location=async code=>(await fixtureOK('/handling-custody/locations',{warehouse_id:warehouse.id,code,name:code+' fixture',request_id:id()})).location
 const a=await location('SIM-PICK'),b=await location('SIM-PRINT')
 const op=(id,title,requires=[],department_id='print')=>({id,title,department_id,quantity:'line',requires})
 const choice=(id,title,source,department)=>({...op(id,title,[],department),when:[{fact:'supply_source',values:[source]}],choice_group:'origin'})
 const dependencies=['from_stock','purchased','manufactured'].map((source,i)=>({operation_id:['stock_prepare','purchase_receive','manufacture'][i],mode:'full',when:[{fact:'supply_source',values:[source]}]}))
 const rules=await fixtureOK('/production/route-rules',{expected_revision:0,request_id:id(),reason:'Сценарий тестового производства',choice_groups:[{id:'origin',when:[]}],operations:[choice('stock_prepare','Подготовить со склада','from_stock','warehouse'),choice('purchase_receive','Подтвердить получение','purchased','warehouse'),choice('manufacture','Изготовить заготовку','manufactured','sewing'),op('cut_print','Нанесение',dependencies),op('verify','Контроль',[{operation_id:'cut_print',mode:'full'}],'quality')]})
 const position=(role,order,v)=>ok(role,order,'/inventory/position?warehouse_id='+warehouse.id+'&variant_id='+v.id)
 checkpoint()
 async function orderLane(w,i){
  const n=w*lanes+i,k='W'+w+'-L'+i,qty=5+n%5,origin=['from_stock','purchased','manufactured'][i%3],salesperson=sales[i%2],picker=pickers[i%2],worker=workers[i%2],qc=quality
  let deliveryUnit;const ctx={order:k,source:origin,qty};log('order-start',ctx);await jitter(i)
  const v=origin==='from_stock'?variant:await catalog(buyer,k,'SIM-'+k)
  const contact=await ok(salesperson,k,'/contacts',{name:'Синтетический клиент '+k})
  const orderBody={request_id:id(),contact_id:contact.id,title:'Тестовый заказ '+k,line_sizes:[{description:'Тестовая футболка '+k,garment:'Футболка',sizes:{M:qty},sku:v.sku,catalog_variant_id:v.id,color:'white',decoration:'DTF'}]}
  const [job,replay]=await Promise.all([ok(salesperson,k,'/jobs/create/structured',orderBody),ok(salesperson,k,'/jobs/create/structured',orderBody)])
  assert.equal(job.id,replay.id);assert.equal(db.prepare('SELECT count(*) n FROM jobs WHERE title=?').get(orderBody.title).n,1)
  Object.assign(ctx,{jobId:job.id,jobNumber:job.job_number,variantId:v.id});log('order-created',ctx);await jitter(n)
  const source=await ok(salesperson,k,'/invoices/new/order/'+job.id)
  const inv=await ok(salesperson,k,'/invoices',{request_id:id(),job_id:job.id,base:source.base,contact_id:contact.id,currency:'RUB',tax_mode:'none',tax_rate:0,basis:'Синтетический заказ '+k,due_date:new Date().toISOString().slice(0,10),verified:true,prices:[100+n%5],descriptions:['Тестовое изделие '+k]})
  const total=db.prepare('SELECT amount_due FROM invoices WHERE id=?').get(inv.id).amount_due;assert(total>0)
  const sp='/order-workspace/job/'+job.id+'/spec-revisions',list=await ok(salesperson,k,sp)
  let rev=(await ok(salesperson,k,sp,{base_id:list.latest_id,source_hash:list.source_hash,request_id:id()})).revision
  assert.equal(rev.snapshot.positions[0].catalog_variant_id,v.id)
  await ok(salesperson,k,sp+'/'+rev.id+'/events',{action:'submit',expected_status:'draft',hash:rev.hash,request_id:id()});await jitter(n+2)
  rev=(await ok(salesperson,k,sp+'/'+rev.id+'/events',{action:'approve',expected_status:'submitted',hash:rev.hash,request_id:id(),source:'email',client_name:'Synthetic client '+k,client_at:new Date().toISOString(),evidence:'Синтетическое подтверждение заказа'})).revision
  const mp=sp+'/'+rev.id+'/material-demands',candidate=(await ok(salesperson,k,mp)).positions[0];assert.deepEqual([candidate.eligible,candidate.variant_id,candidate.quantity_minor],[true,v.id,qty])
  const demandBody={request_id:id(),spec_sha256:rev.hash,position_index:0,review_sha256:candidate.review_sha256,source:origin,reason:'Подтверждена потребность',verified:true}
  const [d1,d2]=await Promise.all([ok(salesperson,k,mp,demandBody),ok(salesperson,k,mp,demandBody)])
  const demand=d1.demand;assert.equal(d2.demand.uid,demand.uid)
  Object.assign(ctx,{invoiceId:inv.id,demandUid:demand.uid,approvedSpecId:rev.id,amount:total})
  const financeFlow=async()=>{
   const p={amount:Math.floor(total/3),method:'bank_transfer',note:'Синтетическая выписка '+k+' часть 1'}
   const result=await Promise.all([request(finance,k,'/invoices/'+inv.id+'/payments',p),request(salesperson,k,'/invoices/'+inv.id+'/payments',p)])
   assert.deepEqual(result.map(r=>r.status).sort(),[200,409],JSON.stringify(result));assert.equal(result.find(r=>r.status===409).body.code,'duplicate_payment');metrics.expectedRejections++;log('expected-rejection',{order:k,role:salesperson.name,code:'duplicate_payment',status:409})
   await jitter(n);await ok(finance,k,'/invoices/'+inv.id+'/payments',{...p,amount:total-p.amount,note:'Синтетическая выписка '+k+' часть 2'})
   const actual=db.prepare('SELECT amount_due,amount_paid,status FROM invoices WHERE id=?').get(inv.id),payments=db.prepare('SELECT count(*) n,sum(amount) total FROM payments WHERE invoice_id=?').get(inv.id)
   assert.equal(actual.amount_due,actual.amount_paid);assert.deepEqual([payments.n,payments.total],[2,total]);metrics.paidReconciled++;log('payment-reconciled',{...ctx,payments:payments.n,status:actual.status})
  }
  const handoff=async unitId=>{deliveryUnit=unitId;const u=(await ok(warehouseLead,k,'/handling-units/'+unitId)).unit;assert.equal(u.quantity_minor,qty)
   await ok(warehouseLead,k,'/handling-custody/commands',{kind:'place',request_id:id(),reason:'Отложено для производства',unit_id:unitId,stock_revision:u.revision,custody_revision:0,to_location_id:a.id})
   const tr=(await ok(warehouseLead,k,'/handling-custody/commands',{kind:'dispatch',request_id:id(),reason:'Передано в цех',unit_id:unitId,stock_revision:u.revision,custody_revision:1,to_location_id:b.id,receiver_id:worker.id})).transfer
   const response={kind:'receive',request_id:id(),reason:'Подтверждено фактическое количество',dispatch_id:tr.id,custody_revision:tr.custody_revision,quantity_minor:qty}
   await denial(409,worker,k,'/handling-custody/commands',{...response,request_id:id(),quantity_minor:qty-1});await ok(worker,k,'/handling-custody/commands',response)
   assert.equal((await ok(warehouseLead,k,'/handling-units/'+unitId)).unit.location_id,b.id);log('custody-received',{...ctx,unitId,receiver:worker.name})
  }
  const pack=async()=>{const u=(await ok(warehouseLead,k,'/handling-commands',{kind:'create',request_id:id(),reason:'Синтетическая тара под заказ',demand_uid:demand.uid,warehouse_id:warehouse.id})).units[0];return (await ok(warehouseLead,k,'/handling-commands',{kind:'pack',request_id:id(),reason:'Проверено содержимое синтетической тары',unit_id:u.id,revision:u.revision,quantity_minor:qty})).units[0]}
  const logistics=async()=>{
   if(origin==='manufactured'){await ok(warehouseLead,k,'/inventory/documents',{kind:'opening',request_id:id(),reason:'Синтетический нулевой исходный остаток',lines:[{warehouse_id:warehouse.id,variant_id:v.id,quantity_minor:0,revision:0}]});return}
   if(origin==='purchased'){
    await ok(warehouseLead,k,'/inventory/documents',{kind:'opening',request_id:id(),reason:'Синтетическая единичная база для закупки',lines:[{warehouse_id:warehouse.id,variant_id:v.id,quantity_minor:1,revision:0}]})
    const selected=(await ok(buyer,k,'/procurement/suppliers?q='+encodeURIComponent(supplier.name))).rows.find(x=>x.contact_id===supplier.id);assert(selected)
    const p=(await ok(buyer,k,'/procurement/demands/'+demand.uid,{request_id:id(),warehouse_id:warehouse.id,quantity_minor:qty,supplier:{contact_id:selected.contact_id,selection_sha256:selected.selection_sha256,confirmed:true}})).order
    const pp='/procurement/orders/'+p.uid,confirmed=(await ok(buyer,k,pp+'/confirm',{request_id:id(),revision:p.revision,confirmed:true,reference:'Синтетическая заявка '+k})).order
    let pos=await position(warehouseLead,k,v),part=Math.floor(qty/2)
    const receipt={request_id:id(),revision:confirmed.revision,confirmed:true,reference:'Синтетическая накладная '+k+' часть 1',quantity_minor:part,position_revision:pos.revision}
    const rs=await Promise.all([ok(warehouseLead,k,pp+'/receive',receipt),ok(warehouseLead,k,pp+'/receive',receipt)])
    const conflict=await denial(409,buyer,k,pp+'/receive',receipt);assert.equal(conflict.code,'procurement_request_conflict');assert.equal(rs[0].inventory_document_id,rs[1].inventory_document_id);assert.equal(rs[0].order.received_minor,part)
    await jitter(n);pos=await position(warehouseLead,k,v)
    const finished=(await ok(warehouseLead,k,pp+'/receive',{...receipt,request_id:id(),revision:rs[0].order.revision,reference:'Синтетическая накладная '+k+' часть 2',quantity_minor:qty-part,position_revision:pos.revision})).order
    assert.deepEqual([finished.status,finished.received_minor],['received',qty]);assert.equal((await position(warehouseLead,k,v)).quantity_minor,1+qty);metrics.procurementsComplete++
    const blocked=await denial(409,warehouseLead,k,'/picking/tasks',{request_id:id(),demand_uid:demand.uid,warehouse_id:warehouse.id,assigned_id:picker.id,requested_minor:qty,allow_partial:false,reason:'Проверка передачи закупленного сырья',lines:[{location_uid:cell.uid,quantity_minor:qty,stock_revision:1}]})
    assert.equal(blocked.code,'picking_source');log('alternate-workflow',{...ctx,code:'picking_source',message:'Purchased source cannot use addressed picking; generic handling and custody works.'})
    await handoff((await pack()).id);return
   }
   let pick,attempt=0
   while(!pick){assert(++attempt<=8,'reserve retries exhausted');const p=await ok(warehouseLead,k,'/storage/pick-preview?demand_uid='+demand.uid+'&warehouse_id='+warehouse.id+'&include_all=1'),line=p.lines.find(l=>l.location.uid===cell.uid);assert(line&&line.available_minor>=qty)
    const r=await request(warehouseLead,k,'/picking/tasks',{request_id:id(),demand_uid:demand.uid,warehouse_id:warehouse.id,assigned_id:picker.id,requested_minor:qty,allow_partial:false,reason:'Отбор под тестовый заказ',lines:[{location_uid:cell.uid,quantity_minor:qty,stock_revision:line.stock_revision}]})
    if(good(r))pick=r.body.task;else if(r.status===409&&r.body.code==='picking_stale'){metrics.retries++;await jitter(n)}else throw err(r,'reserve')}
   const path='/picking/tasks/'+pick.uid,command=t=>({request_id:id(),kind:'pick',revision:t.revision,line_uid:t.lines[0].uid,line_revision:t.lines[0].revision,stock_revision:t.lines[0].stock_revision,quantity_minor:qty,reason:'Отбор фактически подтвержден'})
   await denial(403,warehouseLead,k,path+'/commands',command(pick));attempt=0
   for(;;){assert(++attempt<=8,'pick retries exhausted');const current=await ok(picker,k,path);pick=current.task??current;const r=await request(picker,k,path+'/commands',command(pick));if(good(r)){pick=r.body.task;break}else if(r.status===409&&r.body.code==='picking_stale'){metrics.retries++;await jitter(n)}else throw err(r,'pick')}
   await handoff(pick.lines[0].unit_id);totalPicked+=qty
  }
  const parts=await Promise.allSettled([financeFlow(),logistics()]);for(const x of parts)if(x.status==='rejected')throw x.reason
  await jitter(n)
  const path='/production-demands/'+demand.uid+'/execution',inputs={ruleset_revision:rules.revision??1,facts:{},spec_revision_id:rev.id,position_index:0}
  const preview=await ok(lead,k,path+'/preview',inputs),exec=(await ok(lead,k,path,{...inputs,review_sha256:preview.review_sha256,verified_release:true,release_note:'Спецификация, оплата и источник подтверждены',request_id:id()})).execution
  const [first,second,third]=exec.tasks;assert.equal(exec.tasks.length,3)
  const taskPath=t=>path+'/tasks/'+t.task_id,get=(res,t)=>res.execution.tasks.find(x=>x.task_id===t.task_id)
  const assignees=[origin==='manufactured'?sewers[i%2]:picker,worker,qc],assigned=await Promise.all(exec.tasks.map((t,i)=>ok(lead,k,taskPath(t),{request_id:id(),action:'assign',assigned_id:assignees[i].id,revision:0})))
  let prep=get(assigned[0],first),task=get(assigned[1],second),next=get(assigned[2],third)
  await denial(409,worker,k,taskPath(second),{request_id:id(),action:'start',revision:task.revision})
  const action=async(w,t,name,quantity)=>get(await ok(w,k,taskPath(t),{request_id:id(),action:name,revision:t.revision,...(quantity!==undefined?{quantity_minor:quantity}:{})}),t)
  const finishSegment=(w,t,q,j)=>work(w,k,async()=>{let x=await action(w,t,'start');await jitter(j);return action(w,x,'finish',q)})
  prep=await finishSegment(assignees[0],prep,qty,n);assert.equal(prep.readiness.status,'complete')
  await denial(409,qc,k,taskPath(third),{request_id:id(),action:'start',revision:next.revision})
  const half=Math.floor(qty/2);task=await finishSegment(worker,task,half,n);assert.notEqual(task.readiness.status,'complete');await jitter(n+1);task=await finishSegment(worker,task,qty-half,n+2);assert.equal(task.readiness.status,'complete')
  next=await finishSegment(qc,next,qty,n+3);assert.equal(next.readiness.status,'complete')
  if(origin==='manufactured'){
    assert.equal((await position(warehouseLead,k,v)).quantity_minor,0)
    const blocked=await denial(409,warehouseLead,k,path+'/stock-receipts/preview',{warehouse_id:warehouse.id,quantity_minor:qty,reason:'Проверено фактически выпущенное количество'})
    assert.equal(blocked.code,'manufactured_receipt_scope');log('workflow-gap',{...ctx,code:blocked.code,message:'Linked terminal receipt only internal stock demand; made-to-order uses manual actual receipt'})
    const pos=await position(warehouseLead,k,v),receipt={kind:'receipt',request_id:id(),reason:'Фактический прием по заказу '+k,lines:[{warehouse_id:warehouse.id,variant_id:v.id,quantity_minor:qty,revision:pos.revision}]}
    const rs=await Promise.all([ok(warehouseLead,k,'/inventory/documents',receipt),ok(warehouseLead,k,'/inventory/documents',receipt)]);assert.equal(rs[0].document.id,rs[1].document.id);assert.equal((await position(warehouseLead,k,v)).quantity_minor,qty)
    await handoff((await pack()).id);metrics.manufacturedReceipts++;metrics.manufacturedOrders++
  }else if(origin==='purchased')metrics.purchasedOrders++;else metrics.stockOrders++
  metrics.productionComplete++;log('production-complete',{...ctx,tasks:exec.tasks.map(t=>t.task_id),workers:assignees.map(r=>r.name)})
  if(mode==='delivery'){
   assert(deliveryUnit);await ok(dispatch,k,'/jobs/'+job.id+'/stage',{stage:'shipping'},{method:'PATCH'})
   const pickupPath='/jobs/'+job.id+'/pickup-proof'
   // Respect 30/min actor limit if batches overlap. Retry only explicit 429 with same request ID.
   const pickup=async(p,b)=>{for(let j=0;j<3;j++){const r=await request(dispatch,k,p,b);if(good(r))return r.body;if(r.status!==429)throw err(r,p);metrics.retries++;log('rate-limited',{order:k,role:dispatch.name,retryAfter:r.retryAfter});await delay(Math.max(1000,Number(r.retryAfter||60)*1000+100))}throw Error('pickup retry limit')}
   // Serialize single human handling these pickup steps; other departments continue concurrently.
   await work(dispatch,k,async()=>{
    const challenge=await pickup(pickupPath,{action:'issue',generation:0,request_id:id(),customer_id:contact.id,customer_checked:true});assert.equal(challenge.state,'active')
    await denial(403,dispatch,k,pickupPath+'/verify',{generation:challenge.generation,code:'PK-FFFF-FFFF-FFFF-FFFF'})
    assert.equal((await pickup(pickupPath+'/verify',{generation:challenge.generation,code:challenge.code})).verified,true)
    const conf={action:'confirm',generation:challenge.generation,request_id:id(),customer_id:contact.id,code:challenge.code,recipient_checked:true,actual_collection:true}
    const [rc1,rc2]=await Promise.all([pickup(pickupPath,conf),pickup(pickupPath,conf)])
    assert.equal(rc1.state,'collected');assert.equal(rc1.receipt.number,rc2.receipt.number)
    assert.equal(db.prepare('SELECT count(*) n FROM pickup_receipts r JOIN pickup_challenges c ON c.id=r.challenge_id WHERE c.job_id=?').get(job.id).n,1)
    ctx.receipt=rc1.receipt.number
   })
   await work(warehouseLead,k,async()=>{
    const unit=(await ok(warehouseLead,k,'/handling-units/'+deliveryUnit)).unit,p0=await position(warehouseLead,k,v)
    // Only attempt negative-test issue when known free stock is smaller than the requested quantity.
    if(p0.unassigned_minor<qty)await denial(409,warehouseLead,k,'/inventory/documents',{kind:'issue',request_id:id(),reason:'Попытка списать товар в таре',lines:[{warehouse_id:warehouse.id,variant_id:v.id,quantity_minor:qty,revision:p0.revision}]})
    const cleared=(await ok(warehouseLead,k,'/handling-commands',{kind:'unpack',request_id:id(),reason:'Клиент получил содержимое тары',unit_id:deliveryUnit,revision:unit.revision,custody_revision:unit.custody_revision,quantity_minor:qty})).units[0];assert.equal(cleared.quantity_minor,0)
    let posted=false;for(let j=0;j<8&&!posted;j++){const p=await position(warehouseLead,k,v),r=await request(warehouseLead,k,'/inventory/documents',{kind:'issue',request_id:id(),reason:'Выдано по заказу '+k,lines:[{warehouse_id:warehouse.id,variant_id:v.id,quantity_minor:qty,revision:p.revision}]});if(good(r))posted=true;else if(r.status===409&&['inventory_stale','inventory_revision'].includes(r.body.code)){metrics.retries++;await jitter(j)}else throw err(r,'final stock issue')}assert(posted)
    if(origin==='from_stock')totalIssued+=qty
   })
   await ok(salesperson,k,'/jobs/'+job.id+'/stage',{stage:'complete'},{method:'PATCH'});assert.equal(db.prepare('SELECT status FROM jobs WHERE id=?').get(job.id).status,'complete')
   metrics.deliveryComplete++;log('customer-collection-complete',ctx)
  }
  metrics.orders++;metrics.completed.push({...ctx,productionComplete:true,deliveryComplete:mode==='delivery'});log('order-finish',{...ctx,productionComplete:true,deliveryComplete:mode==='delivery'});checkpoint()
 }
 async function check(w){
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0)
  const p=await position(owner,'wave-'+w,variant);assert.deepEqual([p.quantity_minor,p.allocated_minor,p.reserved_minor,p.cell_allocated_minor],[opening-totalIssued,totalPicked-totalIssued,0,opening-totalPicked])
  for(const a of metrics.completed){const inv=db.prepare('SELECT amount_due,amount_paid FROM invoices WHERE id=?').get(a.invoiceId),payments=db.prepare('SELECT count(*) n,sum(amount) total FROM payments WHERE invoice_id=?').get(a.invoiceId);assert.deepEqual([inv.amount_due,inv.amount_paid,payments.n,payments.total],[a.amount,a.amount,2,a.amount])}
  log('invariants',{wave:w,checkedOrders:metrics.completed.length,physical:p.quantity_minor,allocated:p.allocated_minor,reserved:p.reserved_minor,addressed:p.cell_allocated_minor,integrity:'ok',foreignKeys:'ok',noDoublePayments:true})
 }
 for(let w=0;!stopping&&(!waves||w<waves)&&Date.now()<deadline;w++){
  log('wave-start',{wave:w,lanes});const result=await Promise.allSettled(Array.from({length:lanes},(_,i)=>orderLane(w,i)))
  for(let i=0;i<result.length;i++)if(result[i].status==='rejected'){metrics.failures++;log('order-failed',{wave:w,lane:i,message:result[i].reason.message});console.error('order-failed',w,i,result[i].reason)}
  try{await check(w)}catch(e){metrics.failures++;log('invariant-failed',{wave:w,message:e.message});console.error('invariant-failed',e)}
  metrics.waves++;checkpoint();console.log(JSON.stringify({cohort,wave:w,orders:metrics.orders,failures:metrics.failures,productionComplete:metrics.productionComplete,deliveryComplete:metrics.deliveryComplete,requests:metrics.requests,maxOperationalRoleOverlap:metrics.maxOperationalRoleOverlap,maxEmployeesWorking:metrics.maxEmployeesWorking}))
  log('wave-finish',{wave:w,failures:metrics.failures})
  if(metrics.failures&&arg('continue-on-failure','false')!=='true')break
  if(between&&!stopping&&(!waves||w+1<waves))await delay(Math.max(0,Math.min(between,deadline-Date.now())))
 }
}catch(e){metrics.failures++;log('run-failed',{message:e.message});console.error(e)}
finally{checkpoint();log('run-finish',{...metrics,completed:undefined});db?.close();control?.close();await server.close();if(arg('keep-fixture','false')!=='true')rmSync(temp,{recursive:true,force:true});console.log(JSON.stringify({cohort,...metrics},null,2));process.exitCode=metrics.failures?1:0}
