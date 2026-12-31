/** Independently versioned, declarative first-party module releases.
 * The application, not the publisher, owns authorization, provider hosts, money
 * reconciliation and executable code. A release can tighten limits/configure
 * a supported adapter, but cannot load code or grant permissions.
 */
import {createHash,createPublicKey,verify} from 'node:crypto'
import https from 'node:https'
import dns from 'node:dns/promises'
import {isIP} from 'node:net'
import {pinnedLookupFor} from './webhook.mjs'

const MAX_CATALOG=128*1024,MAX_ARTIFACT=32*1024,DAY=86400000
export const OFFICIAL_MODULE_CATALOG=Object.freeze({url:'https://raw.githubusercontent.com/EvgenyDanov/eskiz/module-catalog/catalog.json',public_key:'MCowBQYDK2VwAyEA2U+iVCM4ZWbpDzk/RakR495FXyYHmarmsBpOEl0xAcg='})
export const BUILTIN_MODULE_POLICY=Object.freeze({version:'1.0.0',digest:'builtin-v1',activation_revision:0,freshness_ms:300000,max_invoice_minor:100000000000,service_name:'Оплата заказа ЭСКИЗ'})
const hash=b=>createHash('sha256').update(b).digest('hex')
const err=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>err('module_catalog_invalid')
const stale=()=>err('module_catalog_stale',409)
const isInt=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k))
// Strict compact JSON byte representation excludes duplicate names and ambiguous encodings.
const parse=b=>{try{const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));if(!Buffer.from(JSON.stringify(x),'utf8').equals(Buffer.from(b)))invalid();return x}catch{invalid()}}
const ver=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/.test(v)
const moduleId=v=>typeof v==='string'&&/^[a-z][a-z0-9-]{0,31}$/.test(v)
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v?Date.parse(v):NaN
export function compareModuleVersion(a,b){if(!ver(a)||!ver(b))invalid();const x=a.split('.').map(Number),y=b.split('.').map(Number);return Math.sign(x[0]-y[0]||x[1]-y[1]||x[2]-y[2])}
const decode64=(s,max)=>{if(typeof s!=='string'||s.length>Math.ceil(max/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))invalid();const b=Buffer.from(s,'base64');if(!b.length||b.length>max||b.toString('base64')!==s)invalid();return b}
function validUrl(raw){
 if(typeof raw!=='string'||raw.length>512||!/^https:\/\/[a-z0-9.-]+\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.json$/.test(raw))invalid()
 const u=new URL(raw)
 if(u.href!==raw||u.username||u.password||u.port||u.search||u.hash||isIP(u.hostname)||!u.hostname.includes('.')||u.hostname.endsWith('.')||!u.hostname.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))||u.pathname.split('/').some(s=>s==='.'||s==='..'))invalid()
 return u
}
function makeTrust(url,key,source){
 const u=validUrl(url),der=decode64(key,128)
 let publicKey;try{publicKey=createPublicKey({key:der,format:'der',type:'spki'})}catch{invalid()}
 if(publicKey.asymmetricKeyType!=='ed25519'||!publicKey.export({format:'der',type:'spki'}).equals(der))invalid()
 // The canonical publisher identity is shared with legacy env configuration, preserving
 // sequence/version high-water and revocation evidence across migration of the same key.
 // UI-selected activations use a distinct marker: older runtime cannot execute these
 // packages even if the old environment happens to contain the same publisher.
 const publisher=hash(Buffer.concat([Buffer.from(u.href+'\n'),der])),activationPublisher=source==='legacy'?publisher:hash(Buffer.from('eskiz-ui-activation-v1:'+publisher))
 return {mode:'signed',source,url:u.href,key:publicKey,public_key:key,fingerprint:hash(der),publisher,activationPublisher}
}
export function catalogTrust(env=process.env){
 const url=env.ESKIZ_MODULE_CATALOG_URL,key=env.ESKIZ_MODULE_CATALOG_PUBLIC_KEY
 if(!url&&!key)return {mode:env.ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL==='2'?'invalid':'builtin',source:'none'}
 try{
  // Legacy signed mode must not coexist with the old runtime's accepting marker.
  if(env.PSC_AUTH!=='1'||env.ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL==='1')invalid()
  return makeTrust(url,key,'legacy')
 }catch{return {mode:'invalid',source:'legacy'}}
}
function selectedTrust(b){
 if(b.source==='official'){
  if(!exact(b,['source']))invalid()
  return makeTrust(OFFICIAL_MODULE_CATALOG.url,OFFICIAL_MODULE_CATALOG.public_key,'official')
 }
 if(b.source==='custom'){
  if(!exact(b,['source','url','public_key']))invalid()
  return makeTrust(b.url,b.public_key,'custom')
 }
 invalid()
}
const activationMarker=trust=>trust.activationPublisher??trust.publisher
export function verifyCatalogEnvelope(bytes,trust,now=Date.now()){
 if(trust?.mode!=='signed'||!Buffer.isBuffer(bytes)||bytes.length>MAX_CATALOG)invalid()
 const envelope=parse(bytes)
 if(!exact(envelope,['payload','signature']))invalid()
 const payload=decode64(envelope.payload,MAX_CATALOG),signature=decode64(envelope.signature,64)
 if(signature.length!==64||!verify(null,payload,trust.key,signature))invalid()
 const m=parse(payload)
 if(!exact(m,['schema','sequence','issued_at','expires_at','targets','revoked'])||m.schema!==1||!isInt(m.sequence,1,2147483647)||!Array.isArray(m.targets)||m.targets.length>16||!Array.isArray(m.revoked)||m.revoked.length>64)invalid()
 const issued=date(m.issued_at),expiry=date(m.expires_at)
 if(!Number.isFinite(issued)||!Number.isFinite(expiry)||issued>now+5*60*1000||expiry<=now||expiry<=issued||expiry-issued>31*DAY)err('module_catalog_expired',409)
 const ids=new Set()
 for(const t of m.targets){
  if(!exact(t,['id','version','core_api','sha256','size'])||!moduleId(t.id)||!ver(t.version)||!isInt(t.core_api,1,100)||!digest(t.sha256)||!isInt(t.size,1,MAX_ARTIFACT)||ids.has(t.id))invalid()
  ids.add(t.id)
 }
 const revoked=new Set();for(const x of m.revoked){if(!exact(x,['id','version'])||!moduleId(x.id)||!ver(x.version)||revoked.has(x.id+':'+x.version)||m.targets.some(t=>t.id===x.id&&t.version===x.version))invalid();revoked.add(x.id+':'+x.version)}
 return {metadata:m,digest:hash(payload)}
}
export const supportedTarget=t=>t?.id==='paykeeper'&&t?.core_api===1
export function targetUrl(trust,target){
 if(trust?.mode!=='signed'||!moduleId(target?.id)||!ver(target?.version))invalid()
 return new URL('modules/'+target.id+'/'+target.version+'.json',trust.url).href
}
export function verifyModuleArtifact(bytes,target){
 if(!supportedTarget(target)||!Buffer.isBuffer(bytes)||bytes.length!==target.size||bytes.length>MAX_ARTIFACT||hash(bytes)!==target.sha256)err('module_artifact_invalid')
 const a=parse(bytes)
 if(!exact(a,['schema','id','version','core_api','adapter'])||a.schema!==1||a.id!==target.id||a.version!==target.version||a.core_api!==target.core_api)invalid()
 const p=a.adapter
 // Policy may only tighten built-in monetary/verification bounds; no remote code, URLs,
 // provider endpoint/status mappings, permissions, scripts or general settings.
 if(!exact(p,['protocol','freshness_ms','max_invoice_minor','service_name'])||p.protocol!=='paykeeper-json-v1'||!isInt(p.freshness_ms,30000,BUILTIN_MODULE_POLICY.freshness_ms)||!isInt(p.max_invoice_minor,1,BUILTIN_MODULE_POLICY.max_invoice_minor)||typeof p.service_name!=='string'||p.service_name.length<1||p.service_name.length>80||! /^[\p{L}\p{N} .,:()№_-]+$/u.test(p.service_name)||p.service_name!==p.service_name.trim())invalid()
 return {version:a.version,digest:target.sha256,freshness_ms:p.freshness_ms,max_invoice_minor:p.max_invoice_minor,service_name:p.service_name}
}

const publicIp=v=>{if(isIP(v)!==4)return false;const [a,b,c]=v.split('.').map(Number);return a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0||b===2||b===88&&c===99))&&!(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113)}
export async function fetchModuleBytes(raw,max,{resolver=dns,request=https.request,timeoutMs=8000}={}){
 const u=validUrl(raw);if(!isInt(max,1,MAX_CATALOG))invalid()
 let timer
 try{
  const ips=await Promise.race([resolver.lookup(u.hostname,{family:4,all:true}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),timeoutMs);timer.unref?.()})]);clearTimeout(timer)
  if(!Array.isArray(ips)||!ips.length||ips.some(r=>!publicIp(r.address)))invalid()
  return await new Promise((resolve,reject)=>{
   const q=request({hostname:u.hostname,servername:u.hostname,port:443,protocol:'https:',method:'GET',path:u.pathname,headers:{Accept:'application/json','Accept-Encoding':'identity','User-Agent':'Eskiz-Module-Catalog/1'},lookup:pinnedLookupFor(ips[0].address),family:4,agent:false,rejectUnauthorized:true},res=>{
    const len=res.headers['content-length'],encoding=res.headers['content-encoding']
    if(res.statusCode!==200||encoding&&encoding!=='identity'||len!==undefined&&(!/^\d+$/.test(len)||Number(len)>max)){res.destroy();reject(Error('Module download refused'));return}
    const chunks=[];let n=0
    res.on('data',chunk=>{n+=chunk.length;if(n>max){res.destroy();reject(Error('Module download too large'));return}chunks.push(chunk)})
    res.on('error',reject);res.on('aborted',()=>reject(Error('Module interrupted')));res.on('end',()=>{if(len!==undefined&&Number(len)!==n){reject(Error('Module incomplete'));return}resolve(Buffer.concat(chunks))})
   });q.on('error',reject);timer=setTimeout(()=>q.destroy(Error('Module timeout')),timeoutMs);timer.unref?.();q.end()
  })
 }finally{clearTimeout(timer)}
}
export const catalogLimits=Object.freeze({catalog:MAX_CATALOG,artifact:MAX_ARTIFACT})

/** All metadata, target payloads and activation receipts are immutable, stored atomically
 * in the private control DB. No path extraction, filesystem executables, or scripts. */
export function initModuleCatalog(db){db.exec(`
 CREATE TABLE IF NOT EXISTS eskiz_module_catalogs(
  tenant_key INTEGER NOT NULL,tenant_slug TEXT NOT NULL,publisher TEXT NOT NULL,sequence INTEGER NOT NULL,digest TEXT NOT NULL,
  envelope BLOB NOT NULL,recorded_at TEXT NOT NULL,PRIMARY KEY(tenant_key,tenant_slug,publisher,sequence)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS eskiz_module_targets(
  tenant_key INTEGER NOT NULL,tenant_slug TEXT NOT NULL,publisher TEXT NOT NULL,module_id TEXT NOT NULL,version TEXT NOT NULL,
  sha256 TEXT NOT NULL,size INTEGER NOT NULL,core_api INTEGER NOT NULL,PRIMARY KEY(tenant_key,tenant_slug,publisher,module_id,version)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS eskiz_module_artifacts(
  tenant_key INTEGER NOT NULL,tenant_slug TEXT NOT NULL,publisher TEXT NOT NULL,module_id TEXT NOT NULL,version TEXT NOT NULL,
  sequence INTEGER NOT NULL,sha256 TEXT NOT NULL,bytes BLOB NOT NULL,recorded_at TEXT NOT NULL,
  PRIMARY KEY(tenant_key,tenant_slug,publisher,module_id,version)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS eskiz_module_revocations(tenant_key INTEGER NOT NULL,tenant_slug TEXT NOT NULL,publisher TEXT NOT NULL,module_id TEXT NOT NULL,version TEXT NOT NULL,sequence INTEGER NOT NULL,PRIMARY KEY(tenant_key,tenant_slug,publisher,module_id,version)) STRICT;
 CREATE TABLE IF NOT EXISTS eskiz_module_settings(tenant_key INTEGER NOT NULL,tenant_slug TEXT NOT NULL,revision INTEGER NOT NULL,source TEXT NOT NULL CHECK(source IN ('official','custom','disabled')),url TEXT,public_key TEXT,activation_marker TEXT NOT NULL,actor INTEGER NOT NULL,recorded_at TEXT NOT NULL,CHECK((source='disabled' AND url IS NULL AND public_key IS NULL) OR(source<>'disabled' AND url IS NOT NULL AND public_key IS NOT NULL)),PRIMARY KEY(tenant_key,tenant_slug,revision)) STRICT;
 CREATE TABLE IF NOT EXISTS eskiz_module_activations(
  tenant_key INTEGER NOT NULL,tenant_slug TEXT NOT NULL,module_id TEXT NOT NULL,revision INTEGER NOT NULL,
  publisher TEXT NOT NULL,version TEXT,actor INTEGER NOT NULL,recorded_at TEXT NOT NULL,
  PRIMARY KEY(tenant_key,tenant_slug,module_id,revision)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS eskiz_module_activations_ui_guard BEFORE INSERT ON eskiz_module_activations
 WHEN EXISTS(SELECT 1 FROM eskiz_module_settings s WHERE s.tenant_key=NEW.tenant_key AND s.tenant_slug=NEW.tenant_slug)
 AND NOT EXISTS(SELECT 1 FROM eskiz_module_settings s WHERE s.tenant_key=NEW.tenant_key AND s.tenant_slug=NEW.tenant_slug
  AND s.revision=(SELECT MAX(x.revision) FROM eskiz_module_settings x WHERE x.tenant_key=NEW.tenant_key AND x.tenant_slug=NEW.tenant_slug)
  AND s.activation_marker=NEW.publisher AND (s.source<>'disabled' OR NEW.version IS NULL))
 BEGIN SELECT RAISE(ABORT,'module source marker mismatch'); END;
 ${['catalogs','targets','artifacts','revocations','activations','settings'].map(t=>`CREATE TRIGGER IF NOT EXISTS eskiz_module_${t}_immut_up BEFORE UPDATE ON eskiz_module_${t} BEGIN SELECT RAISE(ABORT,'module evidence immutable'); END;
 CREATE TRIGGER IF NOT EXISTS eskiz_module_${t}_immut_del BEFORE DELETE ON eskiz_module_${t} BEGIN SELECT RAISE(ABORT,'module evidence immutable'); END;`).join('\n')}
 `)}
export function createModuleCatalog(db,{configuration=catalogTrust,clock=Date.now,uiAllowed=()=>process.env.PSC_AUTH==='1'}={}){
 const get=(q,...p)=>db.prepare(q).get(...p),all=(q,...p)=>db.prepare(q).all(...p),run=(q,...p)=>db.prepare(q).run(...p),now=()=>new Date(clock()).toISOString()
 const keys=t=>[t.id,t.slug]
 function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}
 const latest=(t,p)=>get('SELECT * FROM eskiz_module_catalogs WHERE tenant_key=? AND tenant_slug=? AND publisher=? ORDER BY sequence DESC LIMIT 1',...keys(t),p)
 const active=(t,id)=>get('SELECT * FROM eskiz_module_activations WHERE tenant_key=? AND tenant_slug=? AND module_id=? ORDER BY revision DESC LIMIT 1',...keys(t),id)
 const setting=t=>get('SELECT * FROM eskiz_module_settings WHERE tenant_key=? AND tenant_slug=? ORDER BY revision DESC LIMIT 1',...keys(t))
 function trust(t){
  const row=setting(t)
  if(!row){const legacy=configuration();return {...legacy,source:legacy.source??(legacy.mode==='signed'?'legacy':'none'),settingsRevision:0}}
  if(!uiAllowed())return {mode:'invalid',source:row.source,settingsRevision:row.revision}
  if(row.source==='disabled')return {mode:'disabled',source:'disabled',settingsRevision:row.revision}
  try{const selected=makeTrust(row.url,row.public_key,row.source);if(activationMarker(selected)!==row.activation_marker)invalid();return {...selected,settingsRevision:row.revision}}catch{return {mode:'invalid',source:row.source,settingsRevision:row.revision}}
 }
 const publicTrust=t=>({source:t.source,settings_revision:t.settingsRevision,url:t.url??null,public_key:t.public_key??null,fingerprint:t.fingerprint??null})
 function sourcePreview(t,b){
  if(!uiAllowed())err('module_catalog_forbidden',403)
  const p=selectedTrust(b)
  return {...publicTrust({...p,settingsRevision:setting(t)?.revision??0})}
 }
 function changeSource(t,b,actor){
  if(!uiAllowed()||!isInt(b.settings_revision,0,2147483646))invalid()
  const p=b.source==='disabled'?null:selectedTrust(b.source==='official'?{source:b.source}:{source:b.source,url:b.url,public_key:b.public_key})
  if(p&&b.fingerprint!==p.fingerprint)invalid()
  return transaction(()=>{
   const prior=setting(t)
   if((prior?.revision??0)!==b.settings_revision)stale()
   if(prior?.source===b.source&&prior.url===(p?.url??null)&&prior.public_key===(p?.public_key??null))return projection(t)
   const cur=active(t,'paykeeper'),marker=p?activationMarker(p):'ui-source-disabled'
   run('INSERT INTO eskiz_module_settings VALUES(?,?,?,?,?,?,?,?,?)',...keys(t),b.settings_revision+1,b.source,p?.url??null,p?.public_key??null,marker,actor,now())
   // Invalidate even the legacy built-in fallback. The prior public binary sees
   // the inactive activation receipt; a UI-selected activation marker also
   // cannot be interpreted as the old environment publisher.
   run('INSERT INTO eskiz_module_activations VALUES(?,?,?,?,?,?,?,?)',...keys(t),'paykeeper',(cur?.revision??0)+1,marker,null,actor,now())
   return projection(t)
  })
 }
 const target=(t,p,id,v)=>get('SELECT * FROM eskiz_module_targets WHERE tenant_key=? AND tenant_slug=? AND publisher=? AND module_id=? AND version=?',...keys(t),p,id,v)
 const artifact=(t,p,id,v)=>get('SELECT * FROM eskiz_module_artifacts WHERE tenant_key=? AND tenant_slug=? AND publisher=? AND module_id=? AND version=?',...keys(t),p,id,v)
 const getCatalog=(t,trust)=>{const last=latest(t,trust.publisher);if(!last)return null;return verifyCatalogEnvelope(Buffer.from(last.envelope),trust,clock())}
 const revoked=(t,p,id,v)=>!!get('SELECT 1 FROM eskiz_module_revocations WHERE tenant_key=? AND tenant_slug=? AND publisher=? AND module_id=? AND version=?',...keys(t),p,id,v)
 function policy(t,id='paykeeper'){
  const selected=trust(t),current=active(t,id)
  if(selected.mode==='builtin'&&!current&&id==='paykeeper')return BUILTIN_MODULE_POLICY
  if(selected.mode!=='signed'||!current?.version||current.publisher!==activationMarker(selected)||revoked(t,selected.publisher,id,current.version))return null
  const a=artifact(t,selected.publisher,id,current.version),r=target(t,selected.publisher,id,current.version)
  if(!a||!r||a.sha256!==r.sha256)return null
  try{
   // Prove the original signed snapshot still binds this artifact; freshness
   // limits new installs, not already reviewed and selected local versions.
   const snap=get('SELECT * FROM eskiz_module_catalogs WHERE tenant_key=? AND tenant_slug=? AND publisher=? AND sequence=?',...keys(t),selected.publisher,a.sequence)
   if(!snap)return null
   const raw=parse(Buffer.from(snap.envelope)),signed=parse(decode64(raw.payload,MAX_CATALOG))
   const m=verifyCatalogEnvelope(Buffer.from(snap.envelope),selected,date(signed.issued_at)).metadata
   const bound=m.targets.find(x=>x.id===id&&x.version===current.version)
   if(!bound||bound.sha256!==r.sha256||bound.size!==r.size||bound.core_api!==r.core_api)return null
   return {...verifyModuleArtifact(Buffer.from(a.bytes),bound),activation_revision:current.revision}
  }catch{return null}
 }
 const projection=(t)=>{
  const selected=trust(t),current=active(t,'paykeeper'),p=policy(t)
  let m=null,expiration=false
  if(selected.mode==='signed')try{m=getCatalog(t,selected)?.metadata??null}catch{expiration=true}
  const avail=m?.targets.filter(x=>supportedTarget(x)&&!revoked(t,selected.publisher,x.id,x.version))??[]
  const historical=selected.mode==='signed'?all('SELECT DISTINCT a.version FROM eskiz_module_artifacts a JOIN eskiz_module_activations r ON r.tenant_key=a.tenant_key AND r.tenant_slug=a.tenant_slug AND r.publisher=? AND r.module_id=a.module_id AND r.version=a.version WHERE a.tenant_key=? AND a.tenant_slug=? AND a.publisher=? AND a.module_id=?',activationMarker(selected),...keys(t),selected.publisher,'paykeeper').map(r=>r.version).sort(compareModuleVersion).reverse():[]
  return {mode:selected.mode,trust:publicTrust(selected),official:publicTrust({...makeTrust(OFFICIAL_MODULE_CATALOG.url,OFFICIAL_MODULE_CATALOG.public_key,'official'),settingsRevision:selected.settingsRevision}),revision:current?.revision??0,sequence:m?.sequence??null,expires_at:m?.expires_at??null,catalog_expired:expiration,active_version:current?.version??null,active_revoked:!!(selected.mode==='signed'&&current?.version&&current.publisher===activationMarker(selected)&&revoked(t,selected.publisher,'paykeeper',current.version)),adapter_ready:!!p,available:avail.map(x=>({id:x.id,version:x.version,core_api:x.core_api})),rollback_versions:historical.filter(x=>x!==current?.version&&!revoked(t,selected.publisher,'paykeeper',x))}
 }
 return {policy,projection,trust,sourcePreview,changeSource,
  ingest(t,trust,bytes){
   const v=verifyCatalogEnvelope(bytes,trust,clock())
   return transaction(()=>{
    const prev=latest(t,trust.publisher),m=v.metadata
    if(prev&&(m.sequence<prev.sequence||m.sequence===prev.sequence&&v.digest!==prev.digest))stale()
    if(prev&&m.sequence===prev.sequence)return projection(t)
    for(const x of m.targets){
     if(revoked(t,trust.publisher,x.id,x.version))stale()
     const rows=all('SELECT version,sha256,size,core_api FROM eskiz_module_targets WHERE tenant_key=? AND tenant_slug=? AND publisher=? AND module_id=?',...keys(t),trust.publisher,x.id)
     for(const r of rows){const cmp=compareModuleVersion(x.version,r.version);if(cmp<0||cmp===0&&(x.sha256!==r.sha256||x.size!==r.size||x.core_api!==r.core_api))stale()}
     run('INSERT OR IGNORE INTO eskiz_module_targets VALUES(?,?,?,?,?,?,?,?)',...keys(t),trust.publisher,x.id,x.version,x.sha256,x.size,x.core_api)
    }
    for(const x of m.revoked)run('INSERT OR IGNORE INTO eskiz_module_revocations VALUES(?,?,?,?,?,?)',...keys(t),trust.publisher,x.id,x.version,m.sequence)
    run('INSERT INTO eskiz_module_catalogs VALUES(?,?,?,?,?,?,?)',...keys(t),trust.publisher,m.sequence,v.digest,bytes,now())
    return projection(t)
   })
  },
  plan(t,trust,sequence,id,version,revision){
   if(trust.mode!=='signed'||id!=='paykeeper'||!ver(version)||!isInt(sequence,1,2147483647)||!isInt(revision,0,2147483647))invalid()
   const m=getCatalog(t,trust)?.metadata,current=active(t,id)
   if(!m||m.sequence!==sequence||(current?.revision??0)!==revision)stale()
   const x=m.targets.find(x=>x.id===id&&x.version===version)
   if(!supportedTarget(x)||revoked(t,trust.publisher,id,version)||current?.version===version&&current.publisher===activationMarker(trust))stale()
   return x
  },
  install(t,trust,b,bytes,actor){
   const selected=this.plan(t,trust,b.sequence,b.id,b.version,b.revision);verifyModuleArtifact(bytes,selected)
   return transaction(()=>{
    const x=this.plan(t,trust,b.sequence,b.id,b.version,b.revision)
    verifyModuleArtifact(bytes,x)
    const previous=artifact(t,trust.publisher,b.id,b.version)
    if(previous&&(!Buffer.from(previous.bytes).equals(bytes)||previous.sha256!==x.sha256))stale()
    if(!previous)run('INSERT INTO eskiz_module_artifacts VALUES(?,?,?,?,?,?,?,?,?)',...keys(t),trust.publisher,b.id,b.version,b.sequence,x.sha256,bytes,now())
    run('INSERT INTO eskiz_module_activations VALUES(?,?,?,?,?,?,?,?)',...keys(t),b.id,b.revision+1,activationMarker(trust),b.version,actor,now())
    if(!policy(t,b.id))invalid()
    return projection(t)
   })
  },
  rollback(t,trust,b,actor){
   if(trust.mode!=='signed'||b.id!=='paykeeper'||!ver(b.version)||!isInt(b.revision,1,2147483647))invalid()
   return transaction(()=>{
    const cur=active(t,b.id)
    if(!cur||cur.revision!==b.revision||cur.publisher!==activationMarker(trust)||cur.version===b.version||!get('SELECT 1 FROM eskiz_module_activations WHERE tenant_key=? AND tenant_slug=? AND module_id=? AND publisher=? AND version=?',...keys(t),b.id,activationMarker(trust),b.version))stale()
    run('INSERT INTO eskiz_module_activations VALUES(?,?,?,?,?,?,?,?)',...keys(t),b.id,b.revision+1,activationMarker(trust),b.version,actor,now())
    if(!policy(t,b.id))invalid()
    return projection(t)
   })
  },
  remove(t,trust,b,actor){
   if(b.id!=='paykeeper'||!isInt(b.revision,1,2147483647))invalid()
   return transaction(()=>{const cur=active(t,b.id);if(!cur||cur.revision!==b.revision||!cur.version)stale()
    // Uninstall is always available, even after publisher misconfiguration. Removal
    // leaves immutable history and does not silently fall back to bundled behavior.
    run('INSERT INTO eskiz_module_activations VALUES(?,?,?,?,?,?,?,?)',...keys(t),b.id,b.revision+1,cur.publisher,null,actor,now());return projection(t)})
  }
 }
}
