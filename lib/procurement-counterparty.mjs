import {createHash} from 'node:crypto'
import {get,all,run,getDb,now} from './db.mjs'
import {pageOptions} from './paging.mjs'
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const isId=n=>Number.isSafeInteger(n)&&n>0
const fold=s=>String(s??'').normalize('NFKC').toLowerCase()
const SELECT=`SELECT c.id,c.name,coalesce(c.company,'') company,c.updated_at,c.created_at,g.generation,
 coalesce(d.inn,'') inn,coalesce(d.kpp,'') kpp,coalesce(CAST(json_extract(d.details,'$.legal_name') AS TEXT),'') legal_name,coalesce(CAST(json_extract(d.details,'$.type') AS TEXT),'') source_type
 FROM contacts c JOIN procurement_contact_generation g ON g.contact_id=c.id LEFT JOIN contact_counterparty_details d ON d.contact_id=c.id`
const identity=c=>hash([c.generation,c.id,c.name,c.company,c.inn,c.kpp,c.legal_name,c.source_type])
const valid=c=>c&&typeof c.name==='string'&&c.name.trim()&&c.name.length<=512&&c.company.length<=512&&!/[\u0000-\u001f\u007f]/.test(c.name+c.company)
const selection=(c,actor)=>hash(['supplier-selection-v1',actor.tenant??'local',actor.id??null,identity(c),c.created_at,c.updated_at])
const publicCandidate=(c,actor)=>({contact_id:c.id,name:c.name,company:c.company,legal_name:c.legal_name.slice(0,512),inn:c.inn.slice(0,32),kpp:c.kpp.slice(0,32),source_type:c.source_type.slice(0,160),selection_sha256:selection(c,actor)})
const registered=new WeakSet()
export function supplierContacts(query,actor){
 if(!query||Object.keys(query).some(k=>!['q','page','page_size'].includes(k))||query.q!==undefined&&(typeof query.q!=='string'||query.q.length>120||/[\u0000-\u001f\u007f]/.test(query.q)))fail('procurement_supplier_invalid')
 const {page,pageSize}=pageOptions({page:query.page??1,pageSize:query.page_size??25})
 const db=getDb()
 if(!registered.has(db)){db.function('procurement_supplier_fold',{deterministic:true},fold);registered.add(db)}
 const q=fold((query.q??'').trim())
 const where=` WHERE length(c.name) BETWEEN 1 AND 512 AND length(coalesce(c.company,''))<=512 AND (?='' OR instr(procurement_supplier_fold(c.name),?)>0 OR instr(procurement_supplier_fold(c.company),?)>0
 OR instr(procurement_supplier_fold(json_extract(d.details,'$.legal_name')),?)>0 OR d.inn=? OR CAST(c.id AS TEXT)=?)`
 const args=Array(6).fill(q),total=get('SELECT count(*) n FROM ('+SELECT+where+')',...args).n
 const rows=all(SELECT+where+' ORDER BY procurement_supplier_fold(c.name),c.id LIMIT ? OFFSET ?',...args,pageSize,(page-1)*pageSize).filter(valid).map(c=>publicCandidate(c,actor))
 return {rows,page,page_size:pageSize,total,pages:Math.max(1,Math.ceil(total/pageSize))}
}
export function parseSupplierChoice(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==3||!['contact_id','selection_sha256','confirmed'].every(k=>Object.hasOwn(value,k))||!isId(value.contact_id)||typeof value.selection_sha256!=='string'||!/^[a-f0-9]{64}$/.test(value.selection_sha256)||value.confirmed!==true)fail('procurement_supplier_confirmation')
 return {contact_id:value.contact_id,selection_sha256:value.selection_sha256,confirmed:true}
}
export function verifySupplierChoice(choice,actor){
 const c=get(SELECT+' WHERE c.id=?',choice.contact_id)
 if(!valid(c)||selection(c,actor)!==choice.selection_sha256)fail('procurement_supplier_stale',409)
 return {...c,identity_sha256:identity(c)}
}
export function recordSupplier(orderUid,c,actor){
 run('INSERT INTO procurement_counterparties(order_uid,contact_id,source_contact_id,contact_generation,identity_sha256,name,company,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)',orderUid,c.id,c.id,c.generation,c.identity_sha256,c.name,c.company,actor.id??null,now())
}
export function supplierSnapshot(orderUid){
 const row=get('SELECT * FROM procurement_counterparties WHERE order_uid=?',orderUid)
 if(!row)return null
 const current=row.contact_id?get(SELECT+' WHERE c.id=?',row.contact_id):null,live=!!current&&current.generation===row.contact_generation
 return {contact_id:live?row.contact_id:null,source_contact_id:row.source_contact_id,name:row.name,company:row.company,changed:live&&identity(current)!==row.identity_sha256,deleted:!live}
}
export function supplierReference(c){
 const name=c.name.normalize('NFKC').trim()
 return name.slice(0,160).replace(/[\uD800-\uDBFF]$/,'')||('Contact #'+c.id)
}

// A scoped buyer may choose only a live identity previously explicitly selected
// in canonical procurement. There is deliberately no general contact directory.
const scopedSupplierRegistered=new WeakSet()
function knownSupplierWhere(){
 const db=getDb()
 if(!scopedSupplierRegistered.has(db)){
  db.function('procurement_known_supplier_identity',{deterministic:true},(generation,id,name,company,inn,kpp,legal_name,source_type)=>identity({generation,id,name,company,inn,kpp,legal_name,source_type}))
  scopedSupplierRegistered.add(db)
 }
 if(!registered.has(db)){db.function('procurement_supplier_fold',{deterministic:true},fold);registered.add(db)}
 return `EXISTS(SELECT 1 FROM procurement_counterparties p WHERE p.contact_id=c.id AND p.contact_generation=g.generation
 AND p.identity_sha256=procurement_known_supplier_identity(g.generation,c.id,c.name,coalesce(c.company,''),coalesce(d.inn,''),coalesce(d.kpp,''),
 coalesce(CAST(json_extract(d.details,'$.legal_name') AS TEXT),''),coalesce(CAST(json_extract(d.details,'$.type') AS TEXT),'')))`
}
function scopedSupplierBasis(c){
 return get('SELECT order_uid FROM procurement_counterparties WHERE contact_id=? AND contact_generation=? AND identity_sha256=? ORDER BY created_at DESC,order_uid DESC LIMIT 1',c.id,c.generation,identity(c))?.order_uid
}
export function scopedProcurementSuppliers({page,q},actor){
 const search=fold((q||'').trim()),eligible=knownSupplierWhere(),
 where=` WHERE ${eligible} AND length(c.name) BETWEEN 1 AND 512 AND length(coalesce(c.company,''))<=512 AND (?='' OR instr(procurement_supplier_fold(c.name),?)>0 OR instr(procurement_supplier_fold(c.company),?)>0)`
 const params=Array(3).fill(search),total=get('SELECT count(*) n FROM ('+SELECT+where+')',...params).n
 const rows=all(SELECT+where+' ORDER BY procurement_supplier_fold(c.name),c.id LIMIT 25 OFFSET ?',...params,(page-1)*25).map(c=>{
  const key=scopedSupplierBasis(c)
  if(!valid(c)||!key)fail('custom_procurement_supplier_integrity',409)
  return {supplier_key:key,name:c.name,company:c.company,selection_sha256:selection(c,actor)}
 })
 return {rows,total,page,pages:Math.max(1,Math.ceil(total/25)),previously_reviewed_only:true}
}
export function verifyScopedProcurementSupplier(choice,actor){
 const proof=get('SELECT contact_id,contact_generation,identity_sha256 FROM procurement_counterparties WHERE order_uid=?',choice.supplier_key)
 if(!proof||!proof.contact_id)fail('custom_procurement_supplier_stale',409)
 let selected
 try{selected=verifySupplierChoice({contact_id:proof.contact_id,selection_sha256:choice.selection_sha256,confirmed:true},actor)}
 catch(e){if(e.status)fail('custom_procurement_supplier_stale',409);throw e}
 if(selected.generation!==proof.contact_generation||selected.identity_sha256!==proof.identity_sha256)fail('custom_procurement_supplier_stale',409)
 return {contact_id:proof.contact_id,selection_sha256:choice.selection_sha256,confirmed:true}
}
