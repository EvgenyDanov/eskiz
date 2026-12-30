// Tenant-local advisory roster snapshots; the control DB remains authoritative for members and roles.
import {createHash} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=()=>fail(400,'roster_invalid','Invalid department roster request.')
const positive=v=>Number.isSafeInteger(v)&&v>0
const department=code=>{
 if(typeof code!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(code))invalid()
 const d=get('SELECT * FROM department_registry WHERE code=?',code);if(!d)fail(404,'roster_not_found','Department not found.');return d
}
const latest=code=>get('SELECT * FROM department_roster_revisions WHERE code=? ORDER BY revision DESC LIMIT 1',code)
const clean=v=>({id:v.id,name:String(v.name||'').slice(0,160)})
function candidates(members){
 if(!Array.isArray(members))fail(403,'roster_auth','Verified organization membership required.')
 if(members.length>1000)fail(422,'roster_limit','Department roster employee limit reached.')
 return new Map(members.filter(m=>positive(m.id)).map(m=>[m.id,{...clean(m),status:m.status}]))
}
export function departmentRoster(code,members,q={}){
 const d=department(code),known=candidates(members),v=latest(code),revision=v?.revision??0
 if(Object.keys(q).some(k=>k!=='revision'))invalid()
 let historical=null
 if(q.revision!==undefined){
  if(typeof q.revision!=='string'||! /^[1-9]\d*$/.test(q.revision)||!positive(Number(q.revision)))invalid()
  const h=get('SELECT revision,members,reason,actor,created_at FROM department_roster_revisions WHERE code=? AND revision=?',code,Number(q.revision))
  if(!h)fail(404,'roster_not_found','Roster revision not found.')
  historical={...h,members:JSON.parse(h.members)}
 }
 const recorded=v?JSON.parse(v.members).map(m=>({...m,current_name:known.get(m.id)?.name??null,active:known.get(m.id)?.status==='active'})):[]
 return {department:d,revision,recorded,effective_member_ids:d.archived?[]:recorded.filter(m=>m.active).map(m=>m.id),
   members:[...known.values()].filter(m=>m.status==='active').map(clean),can_edit:!d.archived&&revision<500,
   history:all('SELECT revision,reason,actor,created_at,json_array_length(members) member_count FROM department_roster_revisions WHERE code=? ORDER BY revision DESC LIMIT 20',code),history_total:revision,historical}
}
export function saveDepartmentRoster(code,b,members,actor){
 const known=candidates(members)
 if(!positive(actor?.id)||known.get(actor.id)?.status!=='active')fail(403,'roster_auth','Verified organization membership required.')
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['expected_revision','department_revision','member_ids','reason','request_id'].includes(k))
 ||!Number.isSafeInteger(b.expected_revision)||b.expected_revision<0||b.expected_revision>500||!positive(b.department_revision)
 ||!Array.isArray(b.member_ids)||b.member_ids.length>200||b.member_ids.some(x=>!positive(x))||new Set(b.member_ids).size!==b.member_ids.length
 ||typeof b.reason!=='string'||!b.reason.trim()||b.reason.trim().length>500||/[\u0000-\u001f\u007f]/.test(b.reason)
 ||typeof b.request_id!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(b.request_id))invalid()
 const member_ids=b.member_ids.slice().sort((a,b)=>a-b),reason=b.reason.trim(),fp=createHash('sha256').update(JSON.stringify({code,actor:actor.id,expected_revision:b.expected_revision,department_revision:b.department_revision,member_ids,reason})).digest('hex')
 return tx(()=>{
  const d=department(code),prior=get('SELECT fingerprint FROM department_roster_revisions WHERE request_id=?',b.request_id)
  if(prior){if(prior.fingerprint!==fp)fail(409,'roster_request_conflict','Request ID already has another outcome.');return {...departmentRoster(code,members),replayed:true}}
  const previous=latest(code),rev=previous?.revision??0
  if(d.archived||d.revision!==b.department_revision||rev!==b.expected_revision||rev>=500)fail(409,'roster_stale','Department or roster changed. Reload and review.')
  if(member_ids.some(id=>known.get(id)?.status!=='active'))fail(409,'roster_inactive','Select active employees of this organization only.')
  run('INSERT INTO department_roster_revisions(code,revision,request_id,fingerprint,members,reason,actor_id,actor,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
   code,rev+1,b.request_id,fp,JSON.stringify(member_ids.map(id=>clean(known.get(id)))),reason,actor.id,String(actor.name||known.get(actor.id).name).slice(0,160),now())
  return {...departmentRoster(code,members),replayed:false}
 })
}
// Assignment hints only. Exact route IDs, never free-text profile department or matching by name.
export function routeRosterHints(members,routeIds){
 const wanted=new Set(routeIds),ids=[...wanted],assoc=new Map(members.map(m=>[m.id,[]]))
 if(!ids.length)return members.map(m=>({...m,department_ids:[]}))
 for(const row of all(`SELECT d.route_department_id,r.members FROM department_registry d JOIN department_roster_revisions r
  ON r.code=d.code AND r.revision=(SELECT max(v.revision) FROM department_roster_revisions v WHERE v.code=d.code)
  WHERE d.archived=0 AND d.route_department_id IN (${ids.map(()=>'?').join(',')})`,...ids)){
  if(!wanted.has(row.route_department_id))continue
  for(const m of JSON.parse(row.members))if(assoc.has(m.id))assoc.get(m.id).push(row.route_department_id)
 }
 return members.map(m=>({...m,department_ids:assoc.get(m.id)}))
}
