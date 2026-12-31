// Test-only controlled public HTTPS transport.
import https from 'node:https'
import dns from 'node:dns/promises'
import {EventEmitter} from 'node:events'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
if(process.env.PSC_DEMO!=='1'||!process.env.PSC_TEST_LISTENER_TOKEN||!process.env.PSC_CATALOG_FIXTURE)throw Error('Synthetic test only')
const host='catalog.example.test',beforeLookup=dns.lookup,beforeReq=https.request
dns.lookup=async(h,o)=>h===host?[{address:'8.8.8.8',family:4}]:beforeLookup(h,o)
https.request=(opts,cb)=>{
 if(opts.hostname!==host)return beforeReq(opts,cb)
 assert.equal(opts.method,'GET');assert.equal(opts.rejectUnauthorized,true);assert.equal(opts.servername,host);assert.equal(opts.headers.Authorization,undefined);assert.equal(opts.port,443)
 const req=new EventEmitter();req.destroy=e=>{if(e)req.emit('error',e)}
 req.end=()=>queueMicrotask(()=>{
  const f=JSON.parse(readFileSync(process.env.PSC_CATALOG_FIXTURE,'utf8')),v=f[opts.path]
  const res=new EventEmitter();res.statusCode=v===undefined?404:200;res.headers={};res.destroy=()=>{};cb(res)
  if(v!==undefined){res.emit('data',Buffer.from(v,'base64'));res.emit('end')}
 });return req
}
