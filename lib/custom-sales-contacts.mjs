import {all,get,run,tx,now} from './db.mjs'
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const uidPattern=/^[a-f0-9]{32}$/
const positive=v=>Number.isSafeInteger(v)&&v>0
const clip=(v,n=250)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,n):null
const source=` FROM sales_contact_identities ci JOIN contacts c ON c.id=ci.contact_id
 LEFT JOIN sales_contact_responsibility r ON r.contact_uid=ci.contact_uid
 LEFT JOIN department_registry d ON d.code=r.department_code`
const fields=`SELECT ci.contact_uid,ci.contact_id,substr(c.name,1,250) name,substr(c.company,1,250) company,
 r.revision,r.member_id,r.member_uid,r.department_code,d.archived department_archived`
const unrestricted={where:' WHERE 1=1',args:[]}
const project=r=>({contact_uid:r.contact_uid,name:clip(r.name),company:clip(r.company)})
function pageQuery(q){
 if(Object.keys(q).some(k=>!['page','q'].includes(k))||q.page!==undefined&&(typeof q.page!=='string'||!/^[1-9][0-9]{0,3}$/.test(q.page))||q.q!==undefined&&(typeof q.q!=='string'||q.q.length>120||/[\u0000-\u001f\u007f]/.test(q.q)))fail('custom_page_invalid')
 return {page:Number(q.page||1),q:q.q?.trim()||''}
}
function search(f,q){return q?{where:f.where+' AND (instr(lower(substr(c.name,1,250)),lower(?))>0 OR instr(lower(substr(c.company,1,250)),lower(?))>0)',args:[...f.args,q,q]}:f}
function activeDepartments(a){return all('SELECT code FROM department_registry WHERE archived=0').filter(d=>a.department_codes.includes(d.code)).map(d=>d.code)}
function predicate(access,tenant,member,a,grant){
 const codes=JSON.stringify(activeDepartments(a))
 if(grant.scope==='all')return unrestricted
 if(grant.scope==='department')return {where:' WHERE d.archived=0 AND r.department_code IN (SELECT value FROM json_each(?))',args:[codes]}
 if(grant.scope==='own'){
  const uid=access.accountIdentity(tenant,member)
  if(!uid)fail('custom_access_forbidden',403)
  return {where:' WHERE r.member_id=? AND r.member_uid=? AND (r.department_code IS NULL OR (d.archived=0 AND r.department_code IN (SELECT value FROM json_each(?))))',args:[member,uid,codes]}
 }
 fail('custom_access_forbidden',403)
}
function exact(uid,f){
 if(typeof uid!=='string'||!uidPattern.test(uid))fail('custom_contact_missing',404)
 const r=get(fields+source+f.where+' AND ci.contact_uid=?',...f.args,uid)
 if(!r)fail('custom_contact_missing',404)
 return r
}
// Intersection is evaluated against the current authoritative responsibility on each contact.
export function contactForChannelAccess(access,tenant,member,a,uid,permissions){
 const grants=permissions.map(id=>a.capabilities.find(c=>c.id===id))
 if(grants.some(g=>!g))fail('custom_access_forbidden',403)
 const filters=grants.map(g=>predicate(access,tenant,member,a,g))
 const combined={where:' WHERE '+filters.map(f=>'('+f.where.slice(7)+')').join(' AND '),args:filters.flatMap(f=>f.args)}
 return exact(uid,combined).contact_id
}
// Internal only: return the numeric binding to canonical create after exact scoped UID lookup.
export function contactForSalesCreate(access,tenant,member,a,uid){
 const grant=a.capabilities.find(c=>c.id==='sales.contacts.read')
 if(!grant)fail('custom_access_forbidden',403)
 return exact(uid,predicate(access,tenant,member,a,grant)).contact_id
}
// Called only by contact creation inside its fresh control lock and tenant transaction.
export function assignCreatedSalesContact(contactId,actor){
 const r=get(fields+source+' WHERE ci.contact_id=?',contactId)
 if(!r||r.revision!==null||!positive(actor.id)||typeof actor.uid!=='string')fail('custom_contact_create_conflict',409)
 run('INSERT INTO sales_contact_responsibility(contact_uid,revision,member_id,member_uid,department_code,actor_id,actor_name,changed_at) VALUES(?,1,?,?,NULL,?,?,?)',
  r.contact_uid,actor.id,actor.uid,actor.id,clip(actor.name)||'',now())
 return r.contact_uid
}
export function projectCreatedSalesContact(access,tenant,member,a,uid){
 // Even a creator who also reads all contacts can replay only their currently own contact.
 return project(exact(uid,predicate(access,tenant,member,a,{scope:'own'})))
}
function page(f,page,mapper){
 const total=get('SELECT count(*) n'+source+f.where,...f.args).n
 return {rows:all(fields+source+f.where+' ORDER BY c.id DESC LIMIT 25 OFFSET ?',...f.args,25*(page-1)).map(mapper),page,pages:Math.max(1,Math.ceil(total/25)),total}
}
function eligible(access,tenant,id,uid,department){
 if(!positive(id)||typeof uid!=='string')return false
 const a=access.effective(tenant,id)
 return !!a&&access.accountIdentity(tenant,id)===uid&&a.capabilities.some(c=>c.id==='sales.contacts.read')&&(!department||a.department_codes.includes(department))
}
function responsibility(access,tenant,r){
 const department_active=r.department_code?r.department_archived===0:null
 return {revision:r.revision??0,member_id:r.member_id??null,department_code:r.department_code??null,
 member_active:r.member_id?eligible(access,tenant,r.member_id,r.member_uid,r.department_code)&&department_active!==false:null,department_active}
}
export function registerCustomSalesContactRoutes(app,{access,owner,desk,freshOwner}){
 app.get('/api/custom-workspace/contacts',desk('sales.contacts.read',(req,a,grant)=>{
  const p=pageQuery(req.query)
  return page(search(predicate(access,req.tenant.id,req.member.id,a,grant),p.q),p.page,project)
 }))
 app.get('/api/custom-workspace/contacts/:uid',desk('sales.contacts.read',(req,a,grant)=>{
  if(Object.keys(req.query).length)fail('custom_page_invalid')
  return {contact:project(exact(req.params.uid,predicate(access,req.tenant.id,req.member.id,a,grant)))}
 }))
 app.get('/api/custom-access/contacts',owner((req,res)=>{
  const p=pageQuery(req.query),tenant=req.tenant.id
  res.json(page(search(unrestricted,p.q),p.page,r=>({...project(r),responsibility:responsibility(access,tenant,r)})))
 }))
 app.get('/api/custom-access/contacts/:uid/responsibility',owner((req,res)=>{
  if(Object.keys(req.query).length)fail('custom_page_invalid')
  const r=exact(req.params.uid,unrestricted)
  const history=all('SELECT revision,member_id,department_code,actor_id,actor_name,changed_at FROM sales_contact_responsibility_events WHERE contact_uid=? ORDER BY revision DESC LIMIT 51',r.contact_uid)
  res.json({contact_uid:r.contact_uid,contact:project(r),responsibility:responsibility(access,req.tenant.id,r),history:history.slice(0,50),truncated:history.length>50})
 }))
 app.patch('/api/custom-access/contacts/:uid/responsibility',owner((req,res)=>{
  const b=req.body
  if(Object.keys(req.query).length||!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==3||
   !['revision','member_id','department_code'].every(k=>Object.hasOwn(b,k))||!Number.isSafeInteger(b.revision)||b.revision<0||
   b.member_id!==null&&!positive(b.member_id)||b.department_code!==null&&(typeof b.department_code!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(b.department_code)))fail('custom_contact_assignment_invalid')
  const tenant=req.tenant.id
  res.json(access.withSalesOwnerAccess(tenant,req.member.id,()=>freshOwner(req),()=>tx(()=>{
   const r=exact(req.params.uid,unrestricted)
   if((r.revision??0)!==b.revision)fail('custom_contact_assignment_stale',409)
   if(b.department_code!==null&&!get('SELECT code FROM department_registry WHERE code=? AND archived=0',b.department_code))fail('custom_order_department_missing',409)
   let memberUid=null
   if(b.member_id!==null){
    memberUid=access.accountIdentity(tenant,b.member_id)
    if(!eligible(access,tenant,b.member_id,memberUid,b.department_code))fail('custom_contact_member_missing',409)
   }
   if((r.member_uid??null)===memberUid&&(r.department_code??null)===b.department_code)return {contact_uid:r.contact_uid,responsibility:responsibility(access,tenant,r)}
   const values=[b.member_id,memberUid,b.department_code,req.member.id,clip(req.member.name)||'',now()]
   if(r.revision==null)run('INSERT INTO sales_contact_responsibility(contact_uid,revision,member_id,member_uid,department_code,actor_id,actor_name,changed_at) VALUES(?,1,?,?,?,?,?,?)',r.contact_uid,...values)
   else if(run('UPDATE sales_contact_responsibility SET revision=revision+1,member_id=?,member_uid=?,department_code=?,actor_id=?,actor_name=?,changed_at=? WHERE contact_uid=? AND revision=?',...values,r.contact_uid,b.revision).changes!==1)fail('custom_contact_assignment_stale',409)
   return {contact_uid:r.contact_uid,responsibility:responsibility(access,tenant,exact(r.contact_uid,unrestricted))}
  })))
 }))
}
