import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { gzipSync } from 'node:zlib'
import express from 'express'
import { WebSocket } from 'ws'
import { initRealtime, closeRealtime, broadcast, roomSize } from '../lib/realtime.mjs'

// Real loopback-only transport, synthetic session IDs. No database or credentials,
// no external provider, no DNS lookup, and no mail is sent.
test('updated HTTP parsers and WebSocket transport preserve request and tenant boundaries', { timeout: 10000 }, async () => {
  const app = express()
  app.set('query parser', 'extended')
  app.use(express.json({limit:'8kb'}))
  app.post('/fixture', (req,res) => res.json({body:req.body,query:req.query}))
  const server = createServer(app)
  const sessions = new Map([['alpha-session',{slug:'alpha'}],['beta-session',{slug:'beta'}]])
  initRealtime(server,{authEnabled:true,getSessionTenant:token=>sessions.get(token)})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port
  const wsUrl=base.replace('http:','ws:')+'/ws'
  const sockets = []
  function open(token,origin=base) {
    const ws=new WebSocket(wsUrl,{headers:{cookie:'psc_session='+token,origin}})
    sockets.push(ws)
    return ws
  }
  try {
    const payload={fixture:'payload',numbers:[1,2,3]}
    const response=await fetch(base+'/fixture?filter%5Bcolor%5D=blue&filter%5Bsize%5D=M',{method:'POST',headers:{'content-type':'application/json','content-encoding':'gzip'},body:gzipSync(JSON.stringify(payload))})
    assert.equal(response.status,200)
    assert.deepEqual(await response.json(),{body:payload,query:{filter:{color:'blue',size:'M'}}})
    const badOrigin=open('alpha-session','https://untrusted.invalid')
    const missing=open('not-a-session')
    const badClosed=once(badOrigin,'close'),missingClosed=once(missing,'close')
    assert.equal((await badClosed)[0],4003)
    assert.equal((await missingClosed)[0],4001)
    const alpha=open('alpha-session'),beta=open('beta-session')
    await Promise.all([once(alpha,'open'),once(beta,'open')])
    assert.equal(roomSize('alpha'),1)
    assert.equal(roomSize('beta'),1)
    let alphaEvents=0,betaEvents=0
    alpha.on('message',()=>alphaEvents++)
    beta.on('message',()=>betaEvents++)
    const a=once(alpha,'message')
    broadcast('alpha','fixture',{order:'A'})
    assert.deepEqual(JSON.parse((await a)[0]).data,{order:'A'})
    const b=once(beta,'message')
    broadcast('beta','fixture',{order:'B'})
    assert.deepEqual(JSON.parse((await b)[0]).data,{order:'B'})
    assert.equal(alphaEvents,1);assert.equal(betaEvents,1)
    const aClose=once(alpha,'close'),bClose=once(beta,'close')
    await closeRealtime()
    assert.equal((await aClose)[0],1001)
    assert.equal((await bClose)[0],1001)
  } finally {
    for(const ws of sockets)ws.terminate()
    await closeRealtime()
    await new Promise(resolve=>server.close(resolve))
  }
})

test('broadcast revalidates exact active session immediately, once per token per event',{timeout:10000},async()=>{
 const server=createServer(),sessions=new Map([['owner',{slug:'alpha'}],['worker',{slug:'alpha'}],['foreign',{slug:'beta'}]])
 let lookups=[];initRealtime(server,{authEnabled:true,getSessionTenant:token=>{lookups.push(token);return sessions.get(token)}})
 server.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+server.address().port
 const sockets=[];const open=async(token)=>{const s=new WebSocket(base.replace('http','ws')+'/ws',{headers:{cookie:'psc_session='+token,origin:base}});sockets.push(s);await once(s,'message');return s}
 try{
  const [a,b,c,foreign]=await Promise.all(['owner','worker','worker','foreign'].map(open));let workerEvents=0,foreignEvents=0
  b.on('message',()=>workerEvents++);c.on('message',()=>workerEvents++);foreign.on('message',()=>foreignEvents++)
  lookups=[];const delivered=once(a,'message');broadcast('alpha','fixture',{order:'before'});await delivered
  assert.equal(lookups.filter(x=>x==='worker').length,1);assert.equal(lookups.filter(x=>x==='owner').length,1);assert(!lookups.includes('foreign'))
  await new Promise(r=>setTimeout(r,10));assert.equal(workerEvents,2);assert.equal(foreignEvents,0)
  sessions.delete('worker');lookups=[];const closes=[once(b,'close'),once(c,'close')];const next=once(a,'message');broadcast('alpha','fixture',{order:'after'});assert.deepEqual(JSON.parse((await next)[0]).data,{order:'after'})
  for(const closed of closes)assert.equal((await closed)[0],4001);assert.equal(workerEvents,2);assert.equal(foreignEvents,0);assert.equal(lookups.filter(x=>x==='worker').length,1)
  sessions.set('owner',{slug:'beta'});const shifted=once(a,'close');broadcast('alpha','fixture',{order:'denied'});assert.equal((await shifted)[0],4001);assert.equal(foreignEvents,0)
 }finally{for(const socket of sockets)socket.terminate();await closeRealtime();await new Promise(r=>server.close(r))}
})
