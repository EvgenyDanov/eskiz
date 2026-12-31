import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {catalogTrust,verifyCatalogEnvelope,verifyModuleArtifact,createModuleCatalog,initModuleCatalog,targetUrl,fetchModuleBytes} from '../lib/module-catalog.mjs'
const now=Date.parse('2026-12-31T14:00:00.000Z'),{publicKey,privateKey}=generateKeyPairSync('ed25519')
const env={PSC_AUTH:'1',ESKIZ_MODULE_CATALOG_URL:'https://catalog.example.test/project/catalog.json',ESKIZ_MODULE_CATALOG_PUBLIC_KEY:publicKey.export({format:'der',type:'spki'}).toString('base64')}
const trust=catalogTrust(env),t={id:1,slug:'shop'},other={id:2,slug:'other'}
const j=x=>Buffer.from(JSON.stringify(x)),hash=x=>createHash('sha256').update(x).digest('hex')
const artifact=(version,extra={})=>j({schema:1,id:'paykeeper',version,core_api:1,adapter:{protocol:'paykeeper-json-v1',freshness_ms:60000,max_invoice_minor:50000,service_name:'Оплата заказа через ЭСКИЗ',...extra}})
const target=(version,bytes)=>({id:'paykeeper',version,core_api:1,sha256:hash(bytes),size:bytes.length})
const v1=artifact('1.0.0'),v2=artifact('1.1.0',{service_name:'Предоплата ЭСКИЗ'}),v3=artifact('1.2.0')
const makeEnvelope=(p,key=privateKey)=>j({payload:p.toString('base64'),signature:sign(null,p,key).toString('base64')})
const manifest=(seq,targets,revoked=[],expiry=new Date(now+86400000).toISOString())=>({schema:1,sequence:seq,issued_at:new Date(now-60000).toISOString(),expires_at:expiry,targets,revoked})
const cat=(...p)=>makeEnvelope(j(manifest(...p)))
test('signed catalog rejects tampering, duplicate keys, expiry, unsafe URLs and arbitrary JS',()=>{
 assert.equal(trust.mode,'signed');assert.equal(catalogTrust({}).mode,'builtin');assert.equal(catalogTrust({...env,ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL:'1'}).mode,'invalid');assert.equal(catalogTrust({...env,PSC_AUTH:'0'}).mode,'invalid');assert.equal(catalogTrust({...env,ESKIZ_MODULE_CATALOG_URL:'https://127.0.0.1/catalog.json'}).mode,'invalid')
 assert.equal(targetUrl(trust,target('1.0.0',v1)),'https://catalog.example.test/project/modules/paykeeper/1.0.0.json')
 const m=cat(1,[target('1.0.0',v1)]);assert.equal(verifyCatalogEnvelope(m,trust,now).metadata.sequence,1)
 const wrong=generateKeyPairSync('ed25519').privateKey;assert.throws(()=>verifyCatalogEnvelope(makeEnvelope(j(manifest(1,[])),wrong),trust,now))
 const dup=j(manifest(1,[])).toString().replace('"sequence":1','"sequence":2,"sequence":1');assert.throws(()=>verifyCatalogEnvelope(makeEnvelope(Buffer.from(dup)),trust,now))
 assert.throws(()=>verifyCatalogEnvelope(cat(1,[],[],new Date(now-1).toISOString()),trust,now))
 assert.throws(()=>verifyModuleArtifact(Buffer.from('evil'),target('1.0.0',v1)))
 for(const extra of [{freshness_ms:900000},{max_invoice_minor:100000000001},{protocol:'other'},{service_name:'<script>'},{url:'http://127.0.0.1'},{code:'return true'}]){const a=artifact('1.0.0',extra);assert.throws(()=>verifyModuleArtifact(a,target('1.0.0',a)))}
 assert.equal(verifyModuleArtifact(v1,target('1.0.0',v1)).freshness_ms,60000)
})
test('atomic independent install/update/rollback; immutable monotonic high-water and revocation',()=>{
 const db=new DatabaseSync(':memory:');initModuleCatalog(db);let config=trust,clock=now
 const s=createModuleCatalog(db,{configuration:()=>config,clock:()=>clock})
 assert.equal(s.policy(t),null)
 const b=(sequence,version,revision)=>({sequence,version,revision,id:'paykeeper'})
 const m1=cat(1,[target('1.0.0',v1)]);s.ingest(t,trust,m1);s.ingest(t,trust,m1)
 assert.throws(()=>s.install(t,trust,b(1,'1.0.0',0),v2,1));assert.equal(s.projection(t).revision,0)
 assert.equal(s.install(t,trust,b(1,'1.0.0',0),v1,1).active_version,'1.0.0')
 assert.equal(s.policy(t).service_name,'Оплата заказа через ЭСКИЗ');assert.equal(s.policy(other),null)
 assert.throws(()=>s.install(other,trust,b(1,'1.0.0',0),v1,1))
 const m2=cat(2,[target('1.1.0',v2)]);s.ingest(t,trust,m2)
 assert.throws(()=>s.ingest(t,trust,m1));assert.throws(()=>s.ingest(t,trust,cat(2,[target('1.2.0',v3)])))
 assert.throws(()=>s.ingest(t,trust,cat(3,[target('1.0.0',v1)])))
 assert.throws(()=>s.ingest(t,trust,cat(3,[target('1.1.0',artifact('1.1.0',{service_name:'Другой'}))])))
 assert.equal(s.install(t,trust,b(2,'1.1.0',1),v2,1).active_version,'1.1.0')
 assert.equal(s.policy(t).service_name,'Предоплата ЭСКИЗ')
 assert.equal(s.rollback(t,trust,b(0,'1.0.0',2),1).active_version,'1.0.0')
 assert.throws(()=>s.ingest(t,trust,m1));assert.equal(s.projection(t).sequence,2)
 s.ingest(t,trust,cat(3,[target('1.2.0',v3)],[{id:'paykeeper',version:'1.0.0'}]))
 assert.equal(s.policy(t),null);assert.throws(()=>s.rollback(t,trust,b(0,'1.0.0',3),1))
 s.install(t,trust,b(3,'1.2.0',3),v3,1);assert.equal(s.policy(t).version,'1.2.0')
 clock=now+2*86400000;assert.equal(s.policy(t).version,'1.2.0');assert.equal(s.projection(t).catalog_expired,true);assert.throws(()=>s.install(t,trust,b(3,'1.2.0',4),v3,1))
 config={mode:'builtin'};assert.equal(s.policy(t),null)
 s.remove(t,config,{id:'paykeeper',revision:4},1);assert.equal(s.policy(t),null)
 assert.throws(()=>db.exec("DELETE FROM eskiz_module_activations"))
 db.close()
})
test('network rejects private DNS before request and never follows redirects',async()=>{
 let touched=false
 await assert.rejects(fetchModuleBytes(trust.url,32,{resolver:{lookup:async()=>[{address:'127.0.0.1'}]},request:()=>{touched=true}}));assert.equal(touched,false)
})

test('actual TLS downloader pins host, rejects redirects, oversized and compressed replies',{timeout:15000},async()=>{
 const {default:https}=await import('node:https'),{mkdtempSync,readFileSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{spawnSync}=await import('node:child_process')
 const dir=mkdtempSync(join(tmpdir(),'module-catalog-tls-')),key=join(dir,'key.pem'),cert=join(dir,'cert.pem'),host='catalog.example.test'
 let server
 try{
  const c=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-keyout',key,'-out',cert],{encoding:'utf8'});assert.equal(c.status,0,c.stderr)
  const ca=readFileSync(cert);let state='ok',calls=0
  server=https.createServer({key:readFileSync(key),cert:ca},(req,res)=>{calls++;assert.equal(req.url,'/project/catalog.json');assert.equal(req.headers.authorization,undefined);if(state==='redirect'){res.writeHead(302,{Location:'https://other.example.test/evil'});res.end()}else if(state==='large'){res.end(Buffer.alloc(100))}else if(state==='encoded'){res.writeHead(200,{'Content-Encoding':'gzip'});res.end('bad')}else res.end('{"ok":true}')})
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port
  const resolver={lookup:async(h,o)=>{assert.equal(h,host);assert.equal(o.family,4);return [{address:'8.8.8.8',family:4}]}}
  const request=(opts,cb)=>{assert.equal(opts.rejectUnauthorized,true);assert.equal(opts.hostname,host);assert.equal(opts.servername,host);opts.lookup(host,{all:true},(e,list)=>{assert.ifError(e);assert.deepEqual(list,[{address:'8.8.8.8',family:4}])});return https.request({...opts,port,ca,lookup:(_h,o,f)=>f(null,'127.0.0.1',4),autoSelectFamily:false},cb)}
  assert.equal((await fetchModuleBytes(trust.url,32,{resolver,request})).toString(),'{"ok":true}')
  for(const s of ['redirect','large','encoded']){state=s;const n=calls;await assert.rejects(fetchModuleBytes(trust.url,32,{resolver,request}));assert.equal(calls,n+1)}
 }finally{if(server)await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true})}
})
test('offline publisher signs independent package, retains revocations and refuses downgrade/private key publication',async()=>{
 const {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{spawnSync}=await import('node:child_process')
 const dir=mkdtempSync(join(tmpdir(),'module-release-cli-')),out=join(dir,'publish'),file=join(dir,'artifact.json'),key=join(dir,'private.pem'),rev=join(dir,'revoked.json')
 try{
  writeFileSync(key,privateKey.export({format:'pem',type:'pkcs8'}));writeFileSync(file,v1)
  const cli=(sequence,extras=[])=>spawnSync(process.execPath,['bin/module-catalog-release.mjs','--key',key,'--out',out,'--sequence',String(sequence),'--days','7','--artifact',file,...extras],{encoding:'utf8'})
  assert.equal(cli(1).status,0);assert.equal(verifyCatalogEnvelope(readFileSync(join(out,'catalog.json')),trust).metadata.sequence,1)
  assert.equal(cli(1).status,1);writeFileSync(file,v2);writeFileSync(rev,JSON.stringify([{id:'paykeeper',version:'1.0.0'}]))
  assert.equal(cli(2,['--revoked',rev]).status,0);writeFileSync(file,v3);assert.equal(cli(3).status,0)
  assert.deepEqual(verifyCatalogEnvelope(readFileSync(join(out,'catalog.json')),trust).metadata.revoked,[{id:'paykeeper',version:'1.0.0'}]);writeFileSync(file,v1);assert.equal(cli(4).status,1)
  const unsafe=spawnSync(process.execPath,['bin/module-catalog-release.mjs','--key',key,'--out',dir,'--sequence','4','--days','7','--artifact',file],{encoding:'utf8'});assert.equal(unsafe.status,1)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
