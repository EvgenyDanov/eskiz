// Test only: mock the strictly allowlisted PayKeeper request after demo closed all networking.
// This file is not imported by the application, installed module or production configuration.
import https from 'node:https'
import dns from 'node:dns/promises'
import {EventEmitter} from 'node:events'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
if(process.env.PSC_DEMO!=='1'||!process.env.PSC_TEST_LISTENER_TOKEN||!process.env.PSC_PAYKEEPER_FIXTURE_FILE)throw Error('Synthetic test only')
const file=process.env.PSC_PAYKEEPER_FIXTURE_FILE
const oldLookup=dns.lookup
const oldRequest=https.request
const host='fixture.server.paykeeper.ru'
dns.lookup=async(h,o)=>h===host?[{address:'8.8.8.8',family:4}]:oldLookup(h,o)
https.request=(opts,cb)=>{
 if(opts.hostname!==host)return oldRequest(opts,cb)
 assert.equal(opts.headers.Authorization,'Basic '+Buffer.from('test-user:test-password').toString('base64'));assert.equal(opts.rejectUnauthorized,true);assert.equal(opts.servername,host);assert.equal(opts.port,443)
 const req=new EventEmitter();req.destroy=e=>{if(e)req.emit('error',e)}
 req.end=body=>queueMicrotask(()=>{
  const f=JSON.parse(readFileSync(file,'utf8'));let response,statusCode=200
  f.calls.push({method:opts.method,path:opts.path,body:body?Object.fromEntries(new URLSearchParams(body)):null})
  if(opts.path==='/info/settings/token/')response={token:'fixed-token'}
  else if(opts.path==='/change/invoice/preview/'){
   const b=new URLSearchParams(body);assert.equal(b.get('token'),'fixed-token');const invoice_id=String(1000+Object.keys(f.invoices).length)
   f.invoices[invoice_id]={id:invoice_id,orderid:b.get('orderid'),clientid:b.get('clientid'),pay_amount:b.get('pay_amount'),status:'created',paymentid:null}
   response=f.createFailure?{result:'fail'}:{invoice_id,invoice_url:'https://malicious.test/evil',invoice:'<script>malicious</script>'}
  }else if(opts.path.startsWith('/info/invoice/byid/')){response=f.invoices[new URL(opts.path,'https://'+host).searchParams.get('id')];if(f.failStatus)statusCode=503}
  else if(opts.path.startsWith('/info/payments/byid/'))response=f.payments[new URL(opts.path,'https://'+host).searchParams.get('id')]
  else assert.fail('Unexpected path')
  writeFileSync(file,JSON.stringify(f));const res=new EventEmitter();res.statusCode=statusCode;res.destroy=()=>{};cb(res)
  if(statusCode===200){res.emit('data',Buffer.from(JSON.stringify(response??{})));res.emit('end')}
 });return req
}
