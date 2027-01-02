import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {WebSocket} from 'ws'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('live board does not send new events after member deactivation or logout',{timeout:120000},async()=>{
 const f=await makeStatsFixture({PSC_WS_HEARTBEAT_MS:'60000'}),sockets=[]
 const request=async(method,path,body,cookie=f.owner)=>{const r=await fetch(f.server.base+'/api'+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});return r.status}
 const connect=async cookie=>{const s=new WebSocket(f.server.base.replace('http','ws')+'/ws',{headers:{cookie,origin:f.server.base}});sockets.push(s);assert.equal(JSON.parse((await once(s,'message'))[0]).type,'hello');return s}
 try{
  const contact=await f.expect(200,'/contacts',{name:'Synthetic realtime buyer'}),j=await f.expect(201,'/jobs/create/structured',{request_id:randomUUID(),contact_id:contact.id,title:'Synthetic realtime job',line_sizes:[{description:'Item',sizes:{M:1}}]})
  const [owner,one,two,manager,foreign]=await Promise.all([f.owner,f.worker.cookie,f.worker.cookie,f.manager.cookie,f.foreign.cookie].map(connect));let stale=0,foreignEvents=0,managerEvents=0
  one.on('message',()=>stale++);two.on('message',()=>stale++);manager.on('message',()=>managerEvents++);foreign.on('message',()=>foreignEvents++)
  const event=once(owner,'message');assert.equal(await request('PATCH','/jobs/'+j.id+'/stage',{stage:j.stage,sort_order:900}),200);assert.equal(JSON.parse((await event)[0]).data.job_id,j.id);await new Promise(r=>setTimeout(r,25));assert.equal(stale,2);assert.equal(managerEvents,1);assert.equal(foreignEvents,0)
  assert.equal(await request('PATCH','/members/'+f.worker.id,{status:'disabled'}),200)
  assert.equal(await request('GET','/board',undefined,f.worker.cookie),401)
  const closes=[once(one,'close'),once(two,'close')],after=once(owner,'message');assert.equal(await request('PATCH','/jobs/'+j.id+'/stage',{stage:j.stage,sort_order:901}),200);assert.equal(JSON.parse((await after)[0]).data.job_id,j.id);for(const close of closes)assert.equal((await close)[0],4001);assert.equal(stale,2);assert.equal(foreignEvents,0);await new Promise(r=>setTimeout(r,25));assert.equal(managerEvents,2)
  assert.equal(await request('POST','/auth/logout',{},f.manager.cookie),200);const managerClosed=once(manager,'close'),third=once(owner,'message');assert.equal(await request('PATCH','/jobs/'+j.id+'/stage',{stage:j.stage,sort_order:902}),200);assert.equal(JSON.parse((await third)[0]).data.job_id,j.id);assert.equal((await managerClosed)[0],4001);assert.equal(managerEvents,2);assert.equal(foreignEvents,0)
 }finally{for(const socket of sockets)socket.terminate();await f.close()}
})
