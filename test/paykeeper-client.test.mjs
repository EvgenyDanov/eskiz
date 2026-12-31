import test from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createPaykeeperClient,paykeeperRequest,paykeeperOrigin,publicIp,verifyPaykeeperNotice,readPaykeeperConfig} from '../lib/paykeeper-client.mjs'
const host='fixture.server.paykeeper.ru',c={origin:'https://'+host,user:'test-user',password:'test-password'},row={provider_invoice:'1001',external_order:'eskiz-o-'+'a'.repeat(32),external_client:'eskiz-c-'+'b'.repeat(32),total_minor:37500}
test('Strict PayKeeper endpoints, config isolation, notice signature and address safety',()=>{
 for(const x of ['http://'+host,'https://'+host+':443','https://'+host+'/foo','https://evil@'+host,'https://'+host+'.evil.org','https://127.0.0.1','https://evil.paykeeper.ru','https://'+host+'?foo'])assert.equal(paykeeperOrigin(x),null)
 for(const x of ['127.0.0.1','10.1.1.1','::1','::ffff:8.8.8.8','192.0.2.1','198.51.100.1','203.0.113.1','224.1.1.1','100.64.0.1','192.168.0.1','169.254.169.254',''])assert.equal(publicIp(x),false,x)
 assert.equal(publicIp('8.8.8.8'),true)
 const e={PSC_AUTH:'1',ESKIZ_PAYKEEPER_TENANT:'1',ESKIZ_PAYKEEPER_SLUG:'shop',ESKIZ_PAYKEEPER_ORIGIN:c.origin,ESKIZ_PAYKEEPER_USER:c.user,ESKIZ_PAYKEEPER_PASSWORD:c.password,ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL:'1'}
 assert.ok(readPaykeeperConfig({id:1,slug:'shop'},e));assert.equal(readPaykeeperConfig({id:2,slug:'shop'},e),null);assert.equal(readPaykeeperConfig({id:1,slug:'new'},e),null);assert.equal(readPaykeeperConfig({id:1,slug:'shop'},{...e,PSC_AUTH:'0'}),null);assert.equal(readPaykeeperConfig({id:1,slug:'shop'},{...e,ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL:'0'}),null)
 const s='fixture-signature-secret',body={id:'7788',sum:'375.00',clientid:row.external_client,orderid:row.external_order};const key=createHash('md5').update(body.id+body.sum+body.clientid+body.orderid+s).digest('hex')
 assert.equal(verifyPaykeeperNotice({...body,key},s).amount,37500);assert.equal(verifyPaykeeperNotice({...body,key,sum:'375'},s).amount,37500);assert.equal(verifyPaykeeperNotice({...body,key,sum:'375.0'},s).amount,37500);assert.equal(verifyPaykeeperNotice({...body,key,sum:'375.001'},s),null);assert.equal(verifyPaykeeperNotice({...body,key,sum:'1.00'},s),null);assert.equal(verifyPaykeeperNotice({...body,key,id:['7788']},s),null)
})
test('Actual loopback TLS mock: pinned DNS, no redirect, exact provider verification, stale/refunds and no customer fields',{timeout:20000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'pk-tls-')),key=join(dir,'key.pem'),cert=join(dir,'cert.pem')
 let server
 try{
 const openssl=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-keyout',key,'-out',cert],{encoding:'utf8'});assert.equal(openssl.status,0,openssl.stderr)
 const ca=readFileSync(cert);let state='created',payment='7788',amount='375.00',refund='0.00',paymentStatus='success',redirect=false,failStatus=false,bodyCaptured,calls=[]
 server=https.createServer({key:readFileSync(key),cert:ca},(req,res)=>{
  calls.push(req.url);assert.equal(req.headers.authorization,'Basic '+Buffer.from('test-user:test-password').toString('base64'))
  const send=x=>res.end(JSON.stringify(x));if(redirect){res.writeHead(302,{Location:'https://unrelated.example.test/'});return res.end()}
  if(req.url==='/info/settings/token/')return send({token:'abc123'})
  if(req.url==='/change/invoice/preview/'){const chunks=[];req.on('data',x=>chunks.push(x));req.on('end',()=>{bodyCaptured=Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));send({invoice_id:'1001',invoice_url:'https://malicious.test'})});return}
  if(req.url==='/info/invoice/byid/?id=1001'){if(failStatus){res.writeHead(503);return res.end()}return send([{id:'1001',status:state,pay_amount:'375.00',orderid:row.external_order,clientid:row.external_client,paymentid:state==='paid'?payment:null}])}
  if(req.url==='/info/payments/byid/?id=7788')return send({id:'7788',status:paymentStatus,pay_amount:amount,orderid:row.external_order,clientid:row.external_client,refund_amount:refund})
  res.writeHead(404);res.end()
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port
 const resolver={lookup:async(h,o)=>{assert.equal(h,host);assert.equal(o.family,4);return [{address:'8.8.8.8',family:4}]}}
 const request=(opts,cb)=>{assert.equal(opts.rejectUnauthorized,true);assert.equal(opts.hostname,host);assert.equal(opts.servername,host);opts.lookup(host,{all:true},(e,list)=>{assert.ifError(e);assert.deepEqual(list,[{address:'8.8.8.8',family:4}])});return https.request({...opts,port,ca,lookup:(_h,o,f)=>f(null,'127.0.0.1',4),autoSelectFamily:false},cb)}
 const client=createPaykeeperClient((config,method,path,fields)=>paykeeperRequest(config,method,path,fields,{resolver,request}))
 assert.equal(await client.test(c),true);assert.equal(await client.create(c,row),row.provider_invoice);assert.deepEqual(Object.keys(bodyCaptured).sort(),['clientid','orderid','pay_amount','service_name','token']);assert.equal(bodyCaptured.pay_amount,'375.00')
 assert.deepEqual(await client.status(c,row),{state:'awaiting_payment',payment:null});state='paid';assert.deepEqual(await client.status(c,row),{state:'paid',payment:'7788'})
 refund='35.00';paymentStatus='partially_refunded';assert.equal((await client.status(c,row)).state,'partial_refund');refund='375.00';paymentStatus='refunded';assert.equal((await client.status(c,row)).state,'refunded')
 amount='1.00';await assert.rejects(client.status(c,row));amount='375.00';await assert.rejects(client.status(c,row,'7789'));failStatus=true;await assert.rejects(client.status(c,row));failStatus=false
 redirect=true;const pre=calls.length;await assert.rejects(client.test(c));assert.equal(calls.length,pre+1)
 await assert.rejects(paykeeperRequest(c,'GET','/info/settings/token/',null,{resolver:{lookup:async()=>[{address:'127.0.0.1',family:4}]},request:()=>assert.fail('Private endpoint reached')}))
 await assert.rejects(paykeeperRequest(c,'GET','/other',null,{resolver,request:()=>assert.fail('Arbitrary endpoint reached')}))
 }finally{if(server)await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})}
})
