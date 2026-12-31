import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {OFFICIAL_MODULE_CATALOG,catalogTrust,createModuleCatalog,initModuleCatalog} from '../lib/module-catalog.mjs'
const t={id:1,slug:'shop'},other={id:2,slug:'other'},now=Date.parse('2026-12-31T14:00:00.000Z')
const {publicKey,privateKey}=generateKeyPairSync('ed25519'),key=publicKey.export({format:'der',type:'spki'}).toString('base64'),url='https://catalog.example.test/project/catalog.json'
const custom={source:'custom',url,public_key:key}
const env={PSC_AUTH:'1',ESKIZ_MODULE_CATALOG_URL:url,ESKIZ_MODULE_CATALOG_PUBLIC_KEY:key}
const legacy=catalogTrust(env),j=x=>Buffer.from(JSON.stringify(x)),hash=x=>createHash('sha256').update(x).digest('hex')
const artifact=v=>j({schema:1,id:'paykeeper',version:v,core_api:1,adapter:{protocol:'paykeeper-json-v1',freshness_ms:60000,max_invoice_minor:50000,service_name:'Оплата заказа ЭСКИЗ'}})
const envelope=(sequence,version)=>{const a=artifact(version),payload=j({schema:1,sequence,issued_at:new Date(now-60000).toISOString(),expires_at:new Date(now+86400000).toISOString(),targets:[{id:'paykeeper',version,core_api:1,sha256:hash(a),size:a.length}],revoked:[]});return j({payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')})}
test('official trust available without env; preview read-only, strict custom URL and key, immutable isolated settings',()=>{
 const db=new DatabaseSync(':memory:');initModuleCatalog(db)
 const s=createModuleCatalog(db,{configuration:()=>({mode:'builtin'}),clock:()=>now,uiAllowed:()=>true})
 assert.equal(s.projection(t).mode,'builtin');assert.equal(s.projection(t).trust.source,'none')
 const p=s.sourcePreview(t,{source:'official'})
 assert.equal(p.url,OFFICIAL_MODULE_CATALOG.url);assert.equal(p.public_key,OFFICIAL_MODULE_CATALOG.public_key)
 assert.match(p.fingerprint,/^[a-f0-9]{64}$/);assert.equal(p.settings_revision,0)
 assert.equal(db.prepare('SELECT count(*) n FROM eskiz_module_settings').get().n,0)
 for(const bad of [{source:'custom',url:'http://catalog.example.test/catalog.json',public_key:key},{...custom,url:'https://127.0.0.1/catalog.json'},{...custom,url:'https://example.test/a/../catalog.json'},{...custom,url:'https://a.example.test/catalog.json?key=secret'},{...custom,public_key:'YWJj'},{...custom,public_key:privateKey.export({format:'pem',type:'pkcs8'})},{source:'official',url}])assert.throws(()=>s.sourcePreview(t,bad))
 assert.throws(()=>s.changeSource(t,{source:'official',settings_revision:0,fingerprint:'0'.repeat(64)},5))
 const selected=s.changeSource(t,{source:'official',settings_revision:0,fingerprint:p.fingerprint},5)
 assert.equal(selected.trust.source,'official');assert.equal(selected.mode,'signed');assert.equal(selected.adapter_ready,false);assert.equal(selected.revision,1)
 assert.equal(s.projection(other).mode,'builtin');assert.equal(s.projection(other).trust.settings_revision,0)
 assert.throws(()=>s.changeSource(t,{source:'disabled',settings_revision:0},5))
 assert.equal(s.changeSource(t,{source:'disabled',settings_revision:1},5).mode,'disabled')
 assert.equal(s.policy(t),null);assert.equal(s.projection(t).revision,2)
 const legacyReader=db.prepare("SELECT publisher,version FROM eskiz_module_activations WHERE tenant_key=? AND tenant_slug=? ORDER BY revision DESC LIMIT 1").get(t.id,t.slug)
 assert.equal(legacyReader.version,null);assert.throws(()=>db.exec('DELETE FROM eskiz_module_settings'))
 const blocked=createModuleCatalog(db,{configuration:()=>legacy,clock:()=>now,uiAllowed:()=>false})
 assert.equal(blocked.trust(t).mode,'invalid');assert.equal(blocked.policy(t),null)
 db.close()
})
test('same-key legacy migration preserves anti-rollback evidence and segregates UI activation marker',()=>{
 const db=new DatabaseSync(':memory:');initModuleCatalog(db)
 const s=createModuleCatalog(db,{configuration:()=>legacy,clock:()=>now,uiAllowed:()=>true})
 s.ingest(t,s.trust(t),envelope(2,'1.1.0'))
 s.install(t,s.trust(t),{id:'paykeeper',version:'1.1.0',revision:0,sequence:2},artifact('1.1.0'),1)
 assert.equal(s.policy(t).version,'1.1.0')
 const p=s.sourcePreview(t,custom);assert.equal(p.fingerprint,hash(publicKey.export({format:'der',type:'spki'})))
 const migrated=s.changeSource(t,{...custom,settings_revision:0,fingerprint:p.fingerprint},1)
 assert.equal(migrated.adapter_ready,false);assert.equal(migrated.revision,2);assert.equal(migrated.sequence,2)
 const ui=s.trust(t);assert.equal(ui.publisher,legacy.publisher);assert.notEqual(ui.activationPublisher,legacy.publisher)
 assert.throws(()=>s.ingest(t,ui,envelope(1,'1.0.0')))
 s.install(t,ui,{id:'paykeeper',version:'1.1.0',revision:2,sequence:2},artifact('1.1.0'),1)
 assert.equal(s.policy(t).version,'1.1.0')
 const oldReader=db.prepare("SELECT publisher FROM eskiz_module_activations WHERE tenant_key=1 ORDER BY revision DESC LIMIT 1").get()
 assert.notEqual(oldReader.publisher,legacy.publisher)
 assert.throws(()=>db.prepare('INSERT INTO eskiz_module_activations VALUES(?,?,?,?,?,?,?,?)').run(t.id,t.slug,'paykeeper',4,legacy.publisher,'1.1.0',1,new Date(now).toISOString()))
 assert.throws(()=>s.changeSource(t,{...custom,settings_revision:0,fingerprint:p.fingerprint},1))
 s.changeSource(t,{source:'disabled',settings_revision:1},1)
 assert.equal(s.policy(t),null)
 const again=s.sourcePreview(t,custom)
 s.changeSource(t,{...custom,settings_revision:again.settings_revision,fingerprint:again.fingerprint},1)
 assert.equal(s.projection(t).sequence,2);assert.throws(()=>s.ingest(t,s.trust(t),envelope(1,'1.0.0')))
 db.close()
})
