import {createCipheriv,createDecipheriv,createHash,hkdfSync,randomBytes} from 'node:crypto'
import {paykeeperOrigin,readPaykeeperConfig} from './paykeeper-client.mjs'

const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const safeText=(v,min,max)=>typeof v==='string'&&v.length>=min&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)
const rootKey=s=>typeof s==='string'&&Buffer.byteLength(s)>=32&&s!=='preview-secret-change-in-prod'?Buffer.from(hkdfSync('sha256',Buffer.from(s),Buffer.from('eskiz-control-keys-v1'),Buffer.from('paykeeper-config-aes-256-gcm-v1'),32)):null
const validTenant=t=>!!t&&Number.isSafeInteger(t.id)&&t.id>0&&typeof t.slug==='string'&&t.slug.length>0&&t.slug.length<=200
const binding=(t,r)=>Buffer.from(JSON.stringify(['eskiz-paykeeper-config-v1',t.id,t.slug,r]))
const merchant=(s)=>createHash('sha256').update(JSON.stringify([s.origin,s.user])).digest('hex')
export function validatePaykeeperInput(s){
 if(!exact(s,['origin','user','password','secret','fiscal_confirmed'])||s.fiscal_confirmed!==true||!safeText(s.user,1,200)||s.user.includes(':')||!safeText(s.password,1,500)||!(s.secret===''||safeText(s.secret,24,500)))return null
 const origin=paykeeperOrigin(s.origin);if(!origin)return null
 return {origin,user:s.user,password:s.password,secret:s.secret||null,fiscal_confirmed:true}
}
export function legacyPaykeeperBound(t,env=process.env){
 return validTenant(t)&&String(t.id)===env.ESKIZ_PAYKEEPER_TENANT&&t.slug===env.ESKIZ_PAYKEEPER_SLUG&&['ORIGIN','USER','PASSWORD','WEBHOOK_SECRET','RECEIPTS_EXTERNAL'].some(k=>!!env['ESKIZ_PAYKEEPER_'+k])
}

// Secrets never go into tenant DBs or platform config. A single current encrypted
// envelope is bound to the exact tenant identity and CAS revision by authenticated data.
// Previous SQLite/WAL/backup bytes are encrypted too; a key change fails closed.
export function initPaykeeperConfig(db){db.exec(`
 CREATE TABLE IF NOT EXISTS eskiz_paykeeper_config(
  tenant_key INTEGER NOT NULL,tenant_slug TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),actor INTEGER NOT NULL,
  changed_at TEXT NOT NULL,nonce BLOB,ciphertext BLOB,tag BLOB,
  PRIMARY KEY(tenant_key,tenant_slug),
  CHECK((nonce IS NULL AND ciphertext IS NULL AND tag IS NULL) OR
        (length(nonce)=12 AND ciphertext IS NOT NULL AND length(tag)=16))
 ) STRICT;
 `)}
export function createPaykeeperConfig(db,{env=process.env}={}){
 const row=t=>validTenant(t)?db.prepare('SELECT * FROM eskiz_paykeeper_config WHERE tenant_key=? AND tenant_slug=?').get(t.id,t.slug):null
 const key=()=>env.PSC_AUTH==='1'?rootKey(env.PSC_SECRET):null
 function decode(t,r){
  const k=key();if(!k||!r||!r.ciphertext)return null
  try{
   const decipher=createDecipheriv('aes-256-gcm',k,Buffer.from(r.nonce));decipher.setAAD(binding(t,r.revision));decipher.setAuthTag(Buffer.from(r.tag))
   const v=JSON.parse(Buffer.concat([decipher.update(Buffer.from(r.ciphertext)),decipher.final()]).toString('utf8'))
   const normalized=validatePaykeeperInput({...v,secret:v.secret??''});return normalized
  }catch{return null}
 }
 const current=t=>{
  if(!validTenant(t)||env.PSC_AUTH!=='1')return null
  // Keep old operator secrets at their original authority. Never copy them into
  // this store or silently migrate a legacy operational account in the browser.
  if(legacyPaykeeperBound(t,env)){const c=readPaykeeperConfig(t,env);return c?{...c,source:'legacy',config_revision:0}:null}
  const r=row(t),v=decode(t,r)
  return v?{origin:v.origin,user:v.user,password:v.password,secret:v.secret,merchant:merchant(v),source:'ui',config_revision:r.revision}:null
 }
 function projection(t){
  const r=row(t),legacy=legacyPaykeeperBound(t,env),c=current(t)
  return {source:legacy?'legacy':'ui',revision:r?.revision??0,editable:!legacy&&!!key(),configured:!!c,origin:c?.origin??null,webhook_configured:!!c?.secret,locked:!legacy&&!!r?.ciphertext&&!c}
 }
 function write(t,expected,actor,v=null){
  // Deliberately never fall back to env when restoring unreadable ciphertext.
  if(!validTenant(t)||!key()||legacyPaykeeperBound(t,env)||!Number.isSafeInteger(expected)||expected<0||expected>=Number.MAX_SAFE_INTEGER||!Number.isSafeInteger(actor)||actor<1)return false
  let nonce=null,ciphertext=null,tag=null
  if(v){
   v=validatePaykeeperInput(v);if(!v)return false
   nonce=randomBytes(12);const cipher=createCipheriv('aes-256-gcm',key(),nonce);cipher.setAAD(binding(t,expected+1))
   ciphertext=Buffer.concat([cipher.update(JSON.stringify(v),'utf8'),cipher.final()]);tag=cipher.getAuthTag()
  }
  const now=new Date().toISOString()
  if(expected===0)return db.prepare('INSERT OR IGNORE INTO eskiz_paykeeper_config(tenant_key,tenant_slug,revision,actor,changed_at,nonce,ciphertext,tag) VALUES(?,?,1,?,?,?,?,?)').run(t.id,t.slug,actor,now,nonce,ciphertext,tag).changes===1
  return db.prepare('UPDATE eskiz_paykeeper_config SET revision=?,actor=?,changed_at=?,nonce=?,ciphertext=?,tag=? WHERE tenant_key=? AND tenant_slug=? AND revision=?').run(expected+1,actor,now,nonce,ciphertext,tag,t.id,t.slug,expected).changes===1
 }
 return {current,projection,write}
}

// Never infer HTTPS from an untrusted forwarded header. Direct TLS is proof;
// localhost HTTP is allowed only for a local transport without proxy headers.
// For an explicitly configured proxy, the socket must be loopback or match
// an explicit address/subnet trust rule (not wildcard/number alone).
const loopback=v=>v==='::1'||v==='127.0.0.1'||v==='::ffff:127.0.0.1'
export function securePaykeeperConfigRequest(req,trustProxy=process.env.PSC_TRUST_PROXY){
 if(req.socket?.encrypted===true)return true
 const peer=req.socket?.remoteAddress,headers=req.headers||{},forwarded=Object.keys(headers).some(h=>h==='forwarded'||h.startsWith('x-forwarded-'))
 if(loopback(peer)&&!forwarded&&/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(headers.host||''))return true
 if(typeof trustProxy!=='string'||!trustProxy.trim()||['0','false'].includes(trustProxy.trim().toLowerCase())||headers['x-forwarded-proto']!=='https'||req.secure!==true)return false
 if(loopback(peer))return true
 if(/^(?:\d+|true)$/i.test(trustProxy.trim()))return false
 // Explicit CIDRs/IPs (or Express's loopback/linklocal/uniquelocal ranges)
 // are root-owned; req.secure alone is not enough for numeric-hop trust.
 try{return req.app.get('trust proxy fn')(peer,0)===true}catch{return false}
}
