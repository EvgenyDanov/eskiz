import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {OFFICIAL_MODULE_CATALOG} from '../lib/module-catalog.mjs'
const j=x=>Buffer.from(JSON.stringify(x)),hash=x=>createHash('sha256').update(x).digest('hex')
test('owner configures official or custom signed module catalog in UI API without catalog env; rejects managers, source change while enabled and old runtime resurrection',{timeout:150000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'eskiz-ui-catalog-')),catalog=join(dir,'catalog.json'),provider=join(dir,'provider.json'),previous=process.env.PSC_CATALOG_UI_PREVIOUS_RUNTIME||null
 const {publicKey,privateKey}=generateKeyPairSync('ed25519'),key=publicKey.export({format:'der',type:'spki'}).toString('base64')
 const env={ESKIZ_CUSTOM_ACCESS_PILOT:'1',PSC_CATALOG_FIXTURE:catalog,PSC_PAYKEEPER_FIXTURE_FILE:provider,ESKIZ_PAYKEEPER_TENANT:'1',ESKIZ_PAYKEEPER_SLUG:'shop',ESKIZ_PAYKEEPER_ORIGIN:'https://fixture.server.paykeeper.ru',ESKIZ_PAYKEEPER_USER:'test-user',ESKIZ_PAYKEEPER_PASSWORD:'test-password',ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL:'1'}
 const a=j({schema:1,id:'paykeeper',version:'1.0.0',core_api:1,adapter:{protocol:'paykeeper-json-v1',freshness_ms:60000,max_invoice_minor:50000,service_name:'Оплата ЭСКИЗ'}})
 const payload=j({schema:1,sequence:1,issued_at:new Date(Date.now()-10000).toISOString(),expires_at:new Date(Date.now()+86400000).toISOString(),targets:[{id:'paykeeper',version:'1.0.0',core_api:1,sha256:hash(a),size:a.length}],revoked:[]})
 const signed=j({payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')})
 writeFileSync(catalog,JSON.stringify({'/project/catalog.json':signed.toString('base64'),'/project/modules/paykeeper/1.0.0.json':a.toString('base64')}))
 writeFileSync(provider,JSON.stringify({calls:[],invoices:{},payments:{}}))
 let f
 try{
  f=await makeStatsFixture(env,previous,[new URL('./helpers/paykeeper-mock-preload.mjs',import.meta.url).href,new URL('./helpers/module-catalog-mock.mjs',import.meta.url).href])
  if(previous)await f.restart()
  const request=async(status,path,body,cookie=f.owner)=>{const r=await f.req(path,body,cookie);assert.equal(r.status,status,path+' '+JSON.stringify(r.body));return r.body}
  const login=async(email,password)=>{const r=await fetch(f.server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
  const manager=await login('stats-manager@example.test',f.secrets[1]),foreign=await login('stats-other-owner@example.test',f.secrets[1])
  const p='/modules/catalog',get=()=>request(200,p),action=(a,b={})=>({action:a,confirmed:true,...b}),mod=(revision,action)=>request(200,'/modules/paykeeper',{revision,action,confirmed:true}),preview=async(source,extra={})=>(await request(200,p,{action:'source-preview',source,...extra})).source
  let s=await get();assert.equal(s.mode,'builtin');assert.equal(s.trust.source,'none');assert.equal(s.official.url,OFFICIAL_MODULE_CATALOG.url)
  assert.equal(s.official.public_key,OFFICIAL_MODULE_CATALOG.public_key)
  await request(403,p,{action:'source-preview',source:'official'},manager)
  const official=await preview('official');assert.equal(official.fingerprint,s.official.fingerprint);assert.equal((await get()).trust.settings_revision,0)
  await request(400,p,action('source-configure',{source:'official',settings_revision:0,fingerprint:'0'.repeat(64)}))
  await request(400,p,action('source-configure',{source:'official',settings_revision:0,fingerprint:official.fingerprint,url:'https://evil.example.test/catalog.json'}))
  // Legacy module already enabled: changing source must refuse, preserving authority.
  await mod(0,'install');await mod(1,'enable')
  await request(409,p,action('source-configure',{source:'official',settings_revision:0,fingerprint:official.fingerprint}))
  assert.equal((await get()).trust.source,'none')
  await mod(2,'disable')
  const before=JSON.parse(readFileSync(provider,'utf8')).calls.length
  s=await request(200,p,action('source-configure',{source:'official',settings_revision:0,fingerprint:official.fingerprint}))
  assert.equal(s.trust.source,'official');assert.equal(s.mode,'signed');assert.equal(s.adapter_ready,false)
  assert.equal(JSON.parse(readFileSync(provider,'utf8')).calls.length,before)
  assert.equal((await request(200,p,undefined,foreign)).trust.source,'none')
  await request(409,p,action('source-disable',{settings_revision:0}))
  await request(200,p,action('source-disable',{settings_revision:1}));assert.equal((await get()).mode,'disabled')
  await request(400,p,{action:'source-preview',source:'custom',url:'https://127.0.0.1/catalog.json',public_key:key})
  await request(400,p,{action:'source-preview',source:'custom',url:'https://example.test/catalog.json',public_key:'YWJj'})
  const url='https://catalog.example.test/project/catalog.json',v=await preview('custom',{url,public_key:key})
  assert.equal(v.settings_revision,2);assert.equal(v.fingerprint,hash(publicKey.export({format:'der',type:'spki'})))
  s=await request(200,p,action('source-configure',{source:'custom',settings_revision:v.settings_revision,url,public_key:key,fingerprint:v.fingerprint}))
  assert.equal(s.trust.source,'custom');assert.equal(s.sequence,null);assert.equal(s.adapter_ready,false)
  s=await request(200,p,action('refresh'));assert.equal(s.available[0].version,'1.0.0')
  await new Promise(r=>setTimeout(r,350));s=await request(200,p,action('install',{id:'paykeeper',version:'1.0.0',sequence:s.sequence,revision:s.revision}))
  assert.equal(s.adapter_ready,true);assert.equal(s.active_version,'1.0.0')
  assert.equal((await request(200,'/modules')).modules[0].enabled,false)
  // Restart only to reset the test's legacy enable rate limiter; no restart was necessary
  // to select, download and activate the declarative adapter.
  await f.restart();await mod(3,'enable')
  assert.equal((await request(200,'/modules')).modules[0].enabled,true)
  await request(409,p,action('source-disable',{settings_revision:s.trust.settings_revision}))
  if(previous){
   await f.restart(true);const old=(await request(200,'/modules')).modules[0]
   assert.equal(old.requested_enabled,true);assert.equal(old.configured,true);assert.equal(old.enabled,false)
   assert.equal((await request(200,p)).adapter_ready,false);await f.restart()
   assert.equal((await get()).adapter_ready,true);assert.equal((await request(200,'/modules')).modules[0].enabled,true)
  }
  await mod(4,'disable');s=await get();s=await request(200,p,action('source-disable',{settings_revision:s.trust.settings_revision}));assert.equal(s.mode,'disabled');assert.equal(s.adapter_ready,false)
  if(previous){await f.restart(true);assert.equal((await request(200,p)).adapter_ready,false);await f.restart();assert.equal((await get()).mode,'disabled')}
  const exported=await request(200,'/export/all.json');assert.ok(!JSON.stringify(exported).includes(key));assert.ok(!JSON.stringify(exported).includes(url))
 }finally{await f?.close();rmSync(dir,{recursive:true,force:true})}
})
