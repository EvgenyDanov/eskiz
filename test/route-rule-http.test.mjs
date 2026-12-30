import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'
import {buildProductionRoute} from '../lib/production-route-engine.mjs'
import { initRouteRuleSchema } from '../lib/route-rule-schema.mjs'

test('route rule schema additive and repeatable',()=>{
 const db=new DatabaseSync(':memory:')
 try{db.exec('CREATE TABLE production_tasks(id INTEGER PRIMARY KEY, title TEXT);INSERT INTO production_tasks VALUES(1,\'Legacy task\')');initRouteRuleSchema(db);initRouteRuleSchema(db);assert.equal(db.prepare('SELECT COUNT(*) n FROM route_rule_versions').get().n,0);assert.equal(db.prepare('SELECT title FROM production_tasks').get().title,'Legacy task')}
 finally{db.close()}
})

test('organization rules and genuine demand route previews through authorized HTTP',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-rule-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control,other
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='rule-test-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','rules-staff'),manager=token(member.tenant_id,'manager','rules-manager')
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('rules-other','Other fixture','rules-other@example.test',member.password_hash,'rules-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','rules-other-owner');mkdirSync(join(dest,'data/tenants/rules-other'))
  db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/rules-other/eskiz.db'))
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});await start()
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=async(path,body,cookie=owner)=>{const r=await fetch(server.base+'/api'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return{status:r.status,headers:r.headers,body:await r.json()}}
  const expect=async(code,...args)=>{const r=await req(...args);assert.equal(r.status,code,JSON.stringify(r.body));return r.body}
  const route='/production/route-rules'
  assert.equal((await expect(200,route)).current,null)
  await expect(401,route,undefined,null);await expect(403,route,undefined,staff)
  const registry='/production/departments'
  await expect(401,registry,undefined,null);await expect(403,registry,undefined,staff)
  const legacy=(await expect(200,registry)).identities.find(d=>d.source==='legacy')
  assert(legacy)
  await expect(400,registry,{code:'unknown',name:'Unknown',legacy_department:'no such department'})
  await expect(403,registry,{code:'blocked',name:'Blocked'},staff)
  const dept=(await expect(201,registry,{code:'shop-center',name:'Configured shop',legacy_department:legacy.label,route_department_id:'workshop'})).department
  assert.equal(dept.revision,1)
  await expect(409,registry,{code:'duplicate',name:'Duplicate',route_department_id:'workshop'})
  await expect(409,registry,{code:'duplicate',name:'Duplicate',legacy_department:legacy.label})
  assert.equal((await expect(200,registry,undefined,otherCookie)).departments.length,0)
  const put=async(code,body,cookie=owner)=>{const r=await fetch(server.base+'/api'+registry+'/'+code,{method:'PUT',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});return {status:r.status,body:await r.json()}}
  assert.equal((await put(dept.code,{revision:1,archived:true})).status,409)
  assert.equal((await put(dept.code,{revision:1,name:'New display'},staff)).status,403)
  assert.equal((await put(dept.code,{revision:1,name:'New display'},otherCookie)).status,404)
  assert.equal((await put(dept.code,{revision:1,name:'New display'})).status,200)
  assert.equal((await put(dept.code,{revision:1,name:'Stale'})).status,409)
  assert.equal((await put(dept.code,{revision:2,route_department_id:'changed'})).status,400)
  const calendar=registry+'/'+dept.code+'/calendar'
  const schedule={weekly:Array.from({length:7},(_,i)=>i<5?[{start:480,end:1020}]:[]),exceptions:[{date:'2027-01-01',reason:'Closed holiday',intervals:[]}]}
  const scheduleBody={expected_revision:0,calendar:schedule,reason:'Weekly opening hours',timezone:'Europe/Moscow'}
  await expect(403,calendar,undefined,staff);await expect(403,calendar,scheduleBody,staff)
  await expect(404,calendar,undefined,otherCookie)
  const beforeZone=db.prepare("SELECT value FROM settings WHERE key='timezone'").get()?.value
  db.prepare("INSERT INTO settings(key,value) VALUES('timezone','Europe/Moscow') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
  assert.equal((await expect(200,calendar)).selected,null)
  await expect(409,calendar+'/preview?from=2026-12-28&to=2027-01-03')
  await expect(409,calendar,{...scheduleBody,timezone:'Europe/Zurich'})
  const saved=await expect(201,calendar,scheduleBody)
  assert.equal(saved.current_revision,1);assert.equal(saved.selected.timezone,'Europe/Moscow')
  await expect(409,calendar,scheduleBody)
  let projection=await expect(200,calendar+'/preview?revision=1&from=2026-12-28&to=2027-01-03')
  assert.equal(projection.kind,'opening_minutes_only');assert.equal(projection.total_minutes,2160);assert.equal(projection.is_current,true)
  await expect(400,calendar+'/preview?revision=1&from=2026-12-28&to=2027-04-03')
  await expect(400,calendar,{...scheduleBody,expected_revision:1,calendar:{...schedule,weekly:[[{start:1300,end:100}],...schedule.weekly.slice(1)]}})
  db.prepare("UPDATE settings SET value='Europe/Zurich' WHERE key='timezone'").run()
  assert.equal((await expect(200,calendar+'/preview?revision=1&from=2026-12-28&to=2027-01-03')).is_current,false)
  await expect(201,calendar,{...scheduleBody,expected_revision:1,timezone:'Europe/Zurich',reason:'Timezone review'})
  assert.equal((await expect(200,calendar+'?revision=1')).selected.timezone,'Europe/Moscow')
  assert.equal((await expect(200,calendar)).history.length,2)
  assert.throws(()=>db.prepare('UPDATE department_calendar_versions SET reason=? WHERE code=?').run('Tampered',dept.code),/immutable/)
  if(beforeZone===undefined)db.prepare("DELETE FROM settings WHERE key='timezone'").run();else db.prepare("UPDATE settings SET value=? WHERE key='timezone'").run(beforeZone)
  const unused=(await expect(201,registry,{code:'unused',name:'Unused',route_department_id:'future'})).department
  db.prepare("INSERT INTO settings(key,value) VALUES('timezone','Europe/Moscow') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
  const archivedCalendar=registry+'/'+unused.code+'/calendar'
  await expect(201,archivedCalendar,scheduleBody)
  assert.equal((await put(unused.code,{revision:1,archived:true})).status,200)
  await expect(409,archivedCalendar,{...scheduleBody,expected_revision:1})
  assert.equal((await expect(200,archivedCalendar+'/preview?revision=1&from=2026-12-28&to=2027-01-03')).is_current,false)
  if(beforeZone===undefined)db.prepare("DELETE FROM settings WHERE key='timezone'").run();else db.prepare("UPDATE settings SET value=? WHERE key='timezone'").run(beforeZone)
  await expect(409,registry,{code:'reuse',name:'Reuse',route_department_id:'future'})
  const example='/production/route-rule-example',departments={manufactured:'workshop',from_stock:'workshop',purchased:'workshop',final:'workshop'}
  const starter={example:'supply',language:'ru',departments,finishing:null}
  const snapshotExample=()=>JSON.stringify(['route_rule_versions','department_registry','jobs','production_tasks','inventory_documents','production_demands'].map(t=>db.prepare('SELECT * FROM '+t).all()))
  const beforeExample=snapshotExample()
  await expect(401,example,starter,null);await expect(403,example,starter,staff);await expect(400,example,starter,otherCookie)
  await expect(400,example,{...starter,departments:{...departments,final:'future'}})
  await expect(400,example,{...starter,departments:{...departments,final:'unknown'}})
  await expect(400,example,{...starter,request_id:'not-a-command'})
  const result=await req(example,starter);assert.equal(result.status,200);assert.equal(result.headers.get('cache-control'),'private, no-store');assert.equal(result.body.scenarios.length,3)
  assert(result.body.scenarios.every(c=>c.operations.length===2&&c.operations.at(-1).ceiling_minor===0))
  const optional={...starter,example:'finishing',language:'en',departments:{...departments,finish:'workshop'},finishing:{with:'Coated',without:'Blank',mode:'quantity'}}
  const partial=await expect(200,example,optional);assert.equal(partial.scenarios.length,6);assert.equal(partial.mode,'synthetic_preview_only')
  assert(partial.scenarios.filter(c=>c.finish).every(c=>c.operations.length===3&&c.operations[1].ceiling_minor===6&&c.operations[2].ceiling_minor===0))
  const all=await expect(200,example,{...optional,finishing:{...optional.finishing,mode:'full'}})
  assert(all.scenarios.filter(c=>c.finish).every(c=>c.operations[1].ceiling_minor===0))
  await expect(400,example,{...optional,finishing:{...optional.finishing,without:'Coated'}})
  await expect(400,example,{...optional,finishing:{...optional.finishing,without:1}})
  assert.throws(()=>buildProductionRoute({demand_kind:'customer_order',demand_ref:'synthetic',spec_sha256:'a'.repeat(64),lines:[{id:'sample',facts:{supply_source:'manufactured','spec.decoration':'Unknown'},quantity:{unit:'piece',precision:0,quantity_minor:12}}],ruleset:{id:'example',revision:1,...partial.rules}}),e=>e.code==='route_choice_conflict')
  assert.equal(snapshotExample(),beforeExample,'Starter simulation never writes records')

  const scopes=(await expect(200,'/tv/departments',undefined,staff)).departments
  assert.equal(scopes.find(d=>d.id===legacy.id).display_name,'New display')
  assert(!scopes.some(d=>d.id==='route:workshop'))
  const item=(await expect(201,'/inventory/items',{article:'ROUTE-MATERIAL',name:'Composite board',kind:'product',unit:'kg',precision:3,supply_mode:'mixed'})).item
  const variant=(await expect(201,'/inventory/items/'+item.id+'/variants',{sku:'ROUTE-MATERIAL-A',parameters:{finish:'satin'}})).variant
  const job=db.prepare("SELECT id FROM jobs WHERE status='active' ORDER BY id LIMIT 1").get().id
  const demand=(await expect(201,'/production-demands/job/'+job,{request_id:'rule-demand-job',variant_id:variant.id,quantity_minor:5000,source:'manufactured',purpose:'Real test demand'})).demand
  const stock=(await expect(201,'/production-demands/stock',{request_id:'rule-demand-stock',variant_id:variant.id,quantity_minor:3000,source:'purchased',purpose:'Restock'})).demand
  const legacyTables=['jobs','estimates','invoices','production_jobs','production_tasks','production_events','inventory_documents','inventory_positions','production_demands','production_demand_events']
  const snapshot=()=>JSON.stringify(legacyTables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=snapshot()
  const op=(id,when=[],requires=[],choice_group)=>({id,title:id,department_id:'workshop',when,requires,quantity:'line',...(choice_group?{choice_group}:{})})
  const matches=(fact,...values)=>({fact,values})
  const operations=[
   op('receive',[matches('supply_source','purchased')],[],'source'),
   op('cut',[matches('supply_source','manufactured')],[],'source'),
   op('prepare',[matches('method','coating')]),
   op('coat',[matches('method','coating')],[{operation_id:'prepare',mode:'full'},{operation_id:'cut',mode:'quantity',when:[matches('supply_source','manufactured')]},{operation_id:'receive',mode:'full',when:[matches('supply_source','purchased')]}]),
  ]
  const body={expected_revision:0,request_id:'route-config-v1',reason:'Define reusable operations',choice_groups:[{id:'source'}],operations}
  await expect(403,route,body,staff)
  await expect(400,route,{...body,operations:[op('bad',[],[{operation_id:'missing',mode:'full'}])]})
  const [a,b]=await Promise.all([req(route,body,manager),req(route,body,manager)])
  assert([200,201].includes(a.status));assert([200,201].includes(b.status));assert.notEqual(a.body.replayed,b.body.replayed);assert.equal(a.body.rules.sha256,b.body.rules.sha256)
  assert.equal((await expect(200,route)).current.revision,1)
  await expect(409,route,{...body,reason:'Different'},manager)
  await expect(409,route,{...body,request_id:'route-other-request'},manager)
  await expect(409,route,body,owner)
  const old=await expect(200,route+'/1');assert.equal(old.sha256,a.body.rules.sha256)
  assert.equal((await expect(200,route,undefined,otherCookie)).current,null)
  await expect(404,route+'/1',undefined,otherCookie)
  const paired=(await expect(200,'/tv/departments')).departments.filter(d=>d.registry_code===dept.code)
  assert.deepEqual(paired.map(d=>d.id).sort(),[legacy.id,'route:workshop'].sort())
  assert(paired.every(d=>d.display_name==='New display'))
  assert.equal((await expect(200,'/tv?department='+encodeURIComponent('route:workshop'))).department.id,'route:workshop')
  const preview='/production-demands/'+demand.uid+'/route-preview'
  await expect(403,preview,{ruleset_revision:1,facts:{method:'coating'}},staff)
  await expect(400,preview,{ruleset_revision:1,facts:{method:'coating',supply_source:'purchased'}})
  await expect(400,preview,{ruleset_revision:1,facts:{}})
  await expect(404,preview,{ruleset_revision:1,facts:{method:'coating'}},otherCookie)
  const p=await expect(200,preview,{ruleset_revision:1,facts:{method:'coating'}})
  assert.equal(p.mode,'preview_only');assert.equal(p.approved_spec,false);assert.equal(p.plan.demand_kind,'customer_order');assert.equal(p.plan.demand_ref,demand.uid)
  assert.deepEqual(p.plan.nodes.map(x=>x.operation_id).sort(),['coat','cut','prepare'])
  assert.deepEqual(p.plan.nodes.find(x=>x.operation_id==='coat').requires.map(x=>x.mode).sort(),['full','quantity'])
  assert(p.plan.nodes.every(x=>x.quantity.unit==='kg'&&x.quantity.quantity_minor===5000&&x.quantity.precision===3))
  assert.equal(p.readiness.find(x=>x.node_id.endsWith('/coat')).status,'blocked')
  assert.equal(p.readiness.find(x=>x.node_id.endsWith('/cut')).dependency_ceiling_minor,5000)
  assert.equal(p.plan.plan_sha256,(await expect(200,preview,{ruleset_revision:1,facts:{method:'coating'}})).plan.plan_sha256)
  const s=await expect(200,'/production-demands/'+stock.uid+'/route-preview',{ruleset_revision:1,facts:{method:null}})
  assert.equal(s.plan.demand_kind,'stock_replenishment');assert.deepEqual(s.plan.nodes.map(x=>x.operation_id),['receive']);assert.equal(s.plan.nodes[0].quantity.quantity_minor,3000)
  const next=await expect(201,route,{...body,expected_revision:1,request_id:'route-config-v2',reason:'Add quality',operations:[...operations,op('quality',[],[{operation_id:'coat',mode:'full',when:[matches('method','coating')]}])]})
  assert.equal(next.rules.revision,2);assert.notEqual(next.rules.sha256,old.sha256)
  assert.equal((await expect(200,preview,{ruleset_revision:1,facts:{method:'coating'}})).plan.plan_sha256,p.plan.plan_sha256)
  assert((await expect(200,preview,{ruleset_revision:2,facts:{method:'coating'}})).plan.nodes.some(n=>n.operation_id==='quality'))
  assert.throws(()=>db.prepare('UPDATE route_rule_versions SET reason=? WHERE revision=1').run('Tamper'),/immutable/)
  assert.throws(()=>db.prepare('DELETE FROM route_rule_versions WHERE revision=1').run(),/immutable/)
  assert.equal(snapshot(),before,'Route previews and configuration never alter live business or demand records')
  await server.stop();await start();assert.equal((await expect(200,route)).current.revision,2)
  await expect(201,'/production-demands/'+demand.uid+'/cancel',{request_id:'route-cancel-demo',revision:1,reason:'Cancelled test demand'})
  await expect(409,preview,{ruleset_revision:2,facts:{method:'coating'}})
 }finally{other?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
