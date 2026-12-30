import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {parseInternalLookup} from '../public/js/shared/internal-lookup-code.js'

test('new logical group QR requires exact tenant scope and supported canonical route',()=>{
 const uid='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',opts={origins:['https://eskiz.example'],tenant:'shop'}
 assert.equal(parseInternalLookup('#/handling-groups/'+uid,opts).error,'lookup_link')
 assert.equal(parseInternalLookup('#/handling-groups/'+uid+'?shop=other',opts).error,'lookup_shop')
 assert.equal(parseInternalLookup('https://evil.example/#/handling-groups/'+uid+'?shop=shop',opts).error,'lookup_origin')
 assert.equal(parseInternalLookup('#/handling-groups/'+uid+'?shop=shop&x=1',opts).error,'lookup_link')
 assert.deepEqual(parseInternalLookup('https://eskiz.example/#/handling-groups/'+uid+'?shop=shop',opts),{type:'id',entity:'handling_group',id:uid,shop:'shop',canonical:'#/handling-groups/'+uid+'?shop=shop'})
})

test('manager logical group exact order/address membership, idempotency, stale flags, immutable history and unchanged physical stock',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-handling-group-')),dest=join(temp,'instance'),server=await createHttpTestServer();let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const actor=(tenant,role,name)=>{const id=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='group-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return {id,name,cookie:'psc_session='+key}}
  const manager=actor(member.tenant_id,'manager','group-manager'),staff=actor(member.tenant_id,'staff','group-staff'),second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('group-other','Other fixture','group-other@example.test',member.password_hash,'group-other-key').lastInsertRowid),foreign=actor(second,'owner','group-foreign')
  mkdirSync(join(dest,'data/tenants/group-other'));db.prepare('VACUUM INTO ?').run(join(dest,'data/tenants/group-other/eskiz.db'))
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const req=async(path,body,method=body===undefined?'GET':'POST',cookie=manager.cookie)=>{const r=await fetch(server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});return {status:r.status,headers:r.headers,body:await r.json()}}
  const ok=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),JSON.stringify(r.body));return r.body}
  const denied=async(status,...args)=>{const r=await req(...args);assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
  const contact=await ok('/contacts',{name:'Synthetic group contact'}),job=title=>ok('/jobs',{title,contact_id:contact.id}),j=await job('Synthetic group order'),otherJob=await job('Different synthetic order')
  const item=async(article,unit,precision)=>(await ok('/inventory/items',{article,name:article,kind:'product',unit,precision,supply_mode:'mixed'})).item
  const pi=await item('GROUP-PIECE','piece',0),ki=await item('GROUP-KG','kg',3)
  const variant=async(item,sku)=>(await ok('/inventory/items/'+item.id+'/variants',{sku,parameters:{}})).variant,p=await variant(pi,'GROUP-PIECE-A'),k=await variant(ki,'GROUP-KG-A')
  const w=(await ok('/inventory/warehouses',{code:'GROUP-WH',name:'Fixture warehouse'})).warehouse
  await ok('/inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Fictional stock',lines:[{warehouse_id:w.id,variant_id:p.id,revision:0,quantity_minor:30},{warehouse_id:w.id,variant_id:k.id,revision:0,quantity_minor:2000}]})
  const demand=async(job,v,q)=>(await ok(job?'/production-demands/job/'+job.id:'/production-demands/stock',{request_id:randomUUID(),variant_id:v.id,quantity_minor:q,source:job?'from_stock':'manufactured',purpose:'Fictional demand'})).demand
  const dp=await demand(j,p,20),dk=await demand(j,k,1500),different=await demand(otherJob,p,3),stock=await demand(null,p,3)
  const loc=async(code)=>(await ok('/handling-custody/locations',{request_id:randomUUID(),warehouse_id:w.id,code,name:code})).location,a=await loc('ADDR-A'),b=await loc('ADDR-B')
  const hu=async(d,q,at)=>{let u=(await ok('/handling-commands',{kind:'create',request_id:randomUUID(),reason:'Create unit',demand_uid:d.uid,warehouse_id:w.id})).units[0];if(q>0)u=(await ok('/handling-commands',{kind:'pack',request_id:randomUUID(),reason:'Pack stock',unit_id:u.id,revision:1,quantity_minor:q})).units[0];if(at)await ok('/handling-custody/commands',{kind:'place',request_id:randomUUID(),reason:'Observed address',unit_id:u.id,stock_revision:u.revision,custody_revision:0,to_location_id:at.id});return (await ok('/handling-units/'+u.id)).unit}
  const u1=await hu(dp,3,a),u2=await hu(dk,500,a),u3=await hu(dp,2,a),u4=await hu(dp,2,b),u5=await hu(different,1,a),u6=await hu(stock,1,a),empty=await hu(dp,0,a),unlocated=await hu(dp,1,null)
  const P='/handling-groups',proof=u=>({id:u.id,revision:u.revision,custody_revision:u.custody_revision}),create=(units,order=j)=>({request_id:randomUUID(),job_id:order.id,reason:'Explicit logical grouping',units:units.map(proof)})
  const snapshot=()=>JSON.stringify(['handling_current','handling_events','handling_custody_events','inventory_documents','inventory_positions','inventory_movements','production_demands','jobs'].map(t=>db.prepare('SELECT * FROM '+t).all().map(row=>JSON.stringify(row)).sort()))
  // Views cannot broaden stock or order role access.
  const cand=await ok(P+'/candidates?job_id='+j.id);assert.deepEqual(cand.rows.map(x=>x.id).sort(),[u1.id,u2.id,u3.id,u4.id].sort())
  await denied(403,P+'/candidates?job_id='+j.id,undefined,'GET',staff.cookie);await denied(401,P+'?job_id='+j.id,undefined,'GET',null)
  for(const bad of [u4,u5,u6,empty])await denied(409,P,create([u1,bad]));await denied(400,P,create([u1,unlocated]))
  await denied(400,P,create([u1,u1]));await denied(409,P,create([u1,{...u2,revision:u2.revision+1}]))
  await denied(409,P,create([u1,{...u2,custody_revision:u2.custody_revision+1}]))
  await denied(403,P,create([u1,u2]),'POST',staff.cookie)
  const before=snapshot(),body=create([u1,u2]);const raced=await Promise.all([req(P,body),req(P,body)]);assert.deepEqual(raced.map(r=>r.status).sort(),[200,201]);let g=raced[0].body.group
  assert.equal(g.uid,raced[1].body.group.uid);assert.equal(g.display_code,'GRP-000001');assert.equal(g.status,'consistent');assert.equal(g.revision,3);assert.equal(g.member_count,2);assert.deepEqual(g.members.map(m=>[m.sku,m.quantity_minor,m.unit]),[[p.sku,3,'piece'],[k.sku,500,'kg']]);assert(!Object.hasOwn(g,'quantity_minor'))
  const path=P+'/'+g.uid,read=async()=> (await ok(path)).group,cmd=(kind,extra={})=>({request_id:randomUUID(),kind,revision:g.revision,reason:'Explicit membership change',...extra})
  await denied(409,P,{...body,reason:'Changed'});await denied(409,P,create([u1,u3]))
  await denied(403,path,undefined,'GET',staff.cookie);await denied(404,path,undefined,'GET',foreign.cookie);await denied(404,P+'?job_id='+j.id,undefined,'GET',foreign.cookie)
  assert.equal((await ok(P+'/lookup?code='+g.display_code)).group.uid,g.uid)
  const lookup=code=>'/internal-lookup?code='+encodeURIComponent(code),qr='#/handling-groups/'+g.uid+'?shop='+slug
  assert.equal((await ok(lookup(qr))).matches[0].kind,'handling_group');assert.equal((await ok(lookup(g.display_code))).matches[0].href,qr);assert.equal((await ok(lookup(g.display_code),undefined,'GET',staff.cookie)).matches.length,0)
  await denied(403,lookup('#/handling-groups/'+g.uid+'?shop=group-other'));await denied(400,lookup('#/handling-groups/'+g.uid))
  const label=await fetch(server.base+'/api'+path+'/label.svg',{headers:{Cookie:manager.cookie}});assert.equal(label.status,200);assert.equal(label.headers.get('cache-control'),'private, no-store');assert.match(await label.text(),/Logical group/)
  for(const [cookie,status] of [[null,401],[staff.cookie,403],[foreign.cookie,404]]){
   const deniedLabel=await fetch(server.base+'/api'+path+'/label.svg',{headers:cookie?{Cookie:cookie}:{}})
   assert.equal(deniedLabel.status,status)
   assert(!((await deniedLabel.text()).includes(g.display_code)))
   assert(!deniedLabel.headers.get('content-type').includes('svg'))
  }
  assert.equal((await ok(P+'/candidates?job_id='+j.id+'&group_uid='+g.uid)).rows[0].id,u3.id)
  const add=cmd('add',{unit:proof(u3)});g=(await ok(path+'/commands',add)).group;assert.equal(g.member_count,3);assert.equal((await ok(path+'/commands',add)).replayed,true)
  await denied(409,path+'/commands',cmd('remove',{revision:g.revision-1,unit_id:u2.id}));await denied(409,path+'/commands',cmd('add',{unit:proof(u4)}))
  assert.equal(snapshot(),before,'Group creation, lookup, label and membership additions are not stock or physical custody operations')
  // Actual unit changes are always authoritative and invalidate the logical assumption.
  await ok('/handling-commands',{kind:'unpack',request_id:randomUUID(),reason:'Physical adjustment',unit_id:u3.id,revision:u3.revision,custody_revision:u3.custody_revision,quantity_minor:1})
  let stale=await read();assert.equal(stale.status,'unresolved');assert(stale.members.find(m=>m.id===u3.id).reasons.includes('changed'));assert.equal(stale.members.find(m=>m.id===u3.id).quantity_minor,1);assert.equal(stale.can_add,false);await denied(409,P+'/candidates?job_id='+j.id+'&group_uid='+g.uid)
  const dispatch=(await ok('/handling-custody/commands',{kind:'dispatch',request_id:randomUUID(),reason:'Individual physical handoff',unit_id:u1.id,stock_revision:u1.revision,custody_revision:u1.custody_revision,to_location_id:b.id,receiver_id:staff.id})).transfer
  stale=await read();assert(stale.members.find(m=>m.id===u1.id).reasons.includes('in_transit'))
  await ok('/handling-custody/commands',{kind:'receive',request_id:randomUUID(),reason:'Actual receipt',dispatch_id:dispatch.id,custody_revision:dispatch.custody_revision,quantity_minor:3},'POST',staff.cookie)
  stale=await read();assert(stale.members.find(m=>m.id===u1.id).reasons.includes('moved'))
  const afterPhysical=snapshot();g=(await ok(path+'/commands',cmd('remove',{unit_id:u1.id}))).group;assert.equal(g.member_count,2);assert.equal(g.status,'unresolved')
  g=(await ok(path+'/commands',cmd('remove',{unit_id:u3.id}))).group;assert.equal(g.reason_code,'incomplete')
  g=(await ok(path+'/commands',cmd('disband'))).group;assert.equal(g.status,'disbanded');assert.equal(g.member_count,0);assert.equal(snapshot(),afterPhysical)
  const hist=await ok(path+'/history?page_size=2');assert.equal(hist.total,7);assert.equal(hist.rows[0].kind,'disband');assert.equal(hist.rows[1].kind,'remove');assert.equal(hist.pages,4)
  assert.throws(()=>db.prepare('UPDATE handling_group_events SET kind=?').run('create'),/immutable/)
  assert.throws(()=>db.prepare('DELETE FROM handling_group_commands').run(),/immutable/)
  assert.throws(()=>db.prepare('UPDATE handling_groups SET job_number=?').run('changed'),/immutable/)
  const moved=(await ok('/handling-units/'+u1.id)).unit,g2=(await ok(P,create([moved,u4]))).group;assert.equal(g2.status,'consistent');assert.equal(g2.display_code,'GRP-000002');assert.equal(snapshot(),afterPhysical)
  assert.equal((await ok(P+'?job_id='+j.id+'&page_size=1')).total,2)
  // Existing logical history remains accessible by group code after job deletion, but never attaches to a reused ID.
  db.prepare('DELETE FROM jobs WHERE id=?').run(j.id)
  const detached=(await ok(P+'/'+g2.uid)).group;assert.equal(detached.job_id,null);assert.equal(detached.reason_code,'job_inactive');assert(detached.members.every(m=>m.reasons.includes('detached')))
  db.prepare("INSERT INTO jobs(id,job_number,title,status,stage) VALUES(?,?,?,'active','new')").run(j.id,'REUSED-GROUP-JOB','Reused fixture')
  assert.equal((await ok(P+'?job_id='+j.id)).total,0)
  const cleared=(await ok(P+'/'+g2.uid+'/commands',{request_id:randomUUID(),kind:'disband',revision:detached.revision,reason:'Close obsolete grouping'})).group;assert.equal(cleared.status,'disbanded')
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
