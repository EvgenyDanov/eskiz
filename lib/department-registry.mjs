// Display registry only. The exact source IDs and all released route/template data remain immutable.
import {all,get,run,tx} from './db.mjs'
import {rawTvDepartments} from './tv-department.mjs'
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=()=>fail(400,'department_invalid','Invalid department configuration.')
const id=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(value)&&!['__proto__','prototype','constructor'].includes(value)
const name=(value,max=120)=>typeof value==='string'&&value.length>0&&value.length<=max&&value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value)
const keys=(body,allowed)=>{if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!allowed.includes(k)))invalid()}
export function initDepartmentRegistrySchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS department_registry(
 code TEXT PRIMARY KEY, name TEXT NOT NULL, legacy_department TEXT UNIQUE, route_department_id TEXT UNIQUE,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1))
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS department_registry_identity BEFORE UPDATE OF code,legacy_department,route_department_id ON department_registry
 BEGIN SELECT RAISE(ABORT,'Department identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS department_registry_no_delete BEFORE DELETE ON department_registry
 BEGIN SELECT RAISE(ABORT,'Department identity is immutable'); END;
 CREATE TABLE IF NOT EXISTS department_roster_revisions(
 code TEXT NOT NULL REFERENCES department_registry(code) ON DELETE RESTRICT,
 revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 500),
 request_id TEXT NOT NULL UNIQUE,
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 members TEXT NOT NULL CHECK(json_valid(members) AND json_type(members)='array' AND json_array_length(members)<=200),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 actor_id INTEGER NOT NULL CHECK(actor_id>0),
 actor TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(code,revision)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS department_roster_sequence BEFORE INSERT ON department_roster_revisions WHEN
 NOT EXISTS(SELECT 1 FROM department_registry d WHERE d.code=NEW.code AND d.archived=0)
 OR NEW.revision!=coalesce((SELECT max(v.revision)+1 FROM department_roster_revisions v WHERE v.code=NEW.code),1)
 OR EXISTS(SELECT 1 FROM json_each(NEW.members) m WHERE json_type(m.value)!='object' OR json_type(m.value,'$.id') IS NOT 'integer' OR json_extract(m.value,'$.id')<1 OR json_type(m.value,'$.name') IS NOT 'text')
 OR (SELECT COUNT(DISTINCT json_extract(m.value,'$.id')) FROM json_each(NEW.members) m)!=json_array_length(NEW.members)
 BEGIN SELECT RAISE(ABORT,'Department roster revision or identity mismatch'); END;
 CREATE TRIGGER IF NOT EXISTS department_roster_no_update BEFORE UPDATE ON department_roster_revisions BEGIN SELECT RAISE(ABORT,'Department roster history is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS department_roster_no_delete BEFORE DELETE ON department_roster_revisions BEGIN SELECT RAISE(ABORT,'Department roster history is immutable'); END;`)
}
export function departmentLabels(){
 const mapped=new Map()
 for(const d of all('SELECT * FROM department_registry WHERE archived=0')){
  if(d.legacy_department!==null)mapped.set('legacy:'+d.legacy_department,d)
  if(d.route_department_id!==null)mapped.set('route:'+d.route_department_id,d)
 }
 return mapped
}
const sources=()=>rawTvDepartments().departments
export function listDepartments(){
 const identities=sources(),active=new Set(identities.map(d=>d.id)),withResources=new Set(all('SELECT DISTINCT department_code FROM production_resource_current WHERE archived=0').map(r=>r.department_code))
 return {departments:all('SELECT * FROM department_registry ORDER BY archived,name,code').map(d=>({...d,has_active_resources:withResources.has(d.code),can_archive:!d.archived&&!withResources.has(d.code)&&(d.legacy_department===null||!active.has('legacy:'+d.legacy_department))&&(d.route_department_id===null||!active.has('route:'+d.route_department_id))})),identities}
}
export function createDepartment(body){
 keys(body,['code','name','legacy_department','route_department_id'])
 const {code,name:display,legacy_department=null,route_department_id=null}=body
 if(!id(code)||!name(display)||legacy_department!==null&&(typeof legacy_department!=='string'||legacy_department.length<1||legacy_department.length>60||/[\u0000-\u001f\u007f]/.test(legacy_department))||route_department_id!==null&&!id(route_department_id))invalid()
 return tx(()=>{
  if(legacy_department!==null&&!sources().some(d=>d.id==='legacy:'+legacy_department))fail(400,'department_unknown_legacy','Select an existing exact order-task department.')
  if(get('SELECT code FROM department_registry WHERE code=? OR legacy_department=? OR route_department_id=?',code,legacy_department,route_department_id))fail(409,'department_conflict','Department code or source already belongs to a registry entry.')
  if(get('SELECT count(*) n FROM department_registry').n>=1000)fail(422,'department_limit','Department registry limit reached.')
  run('INSERT INTO department_registry(code,name,legacy_department,route_department_id) VALUES(?,?,?,?)',code,display,legacy_department,route_department_id)
  return {department:get('SELECT * FROM department_registry WHERE code=?',code)}
 })
}
export function updateDepartment(code,body){
 keys(body,['revision','name','archived'])
 if(!id(code)||!Number.isSafeInteger(body.revision)||body.revision<1||Object.hasOwn(body,'name')&&!name(body.name)||Object.hasOwn(body,'archived')&&body.archived!==true||!Object.hasOwn(body,'name')&&!Object.hasOwn(body,'archived'))invalid()
 return tx(()=>{
  const d=get('SELECT * FROM department_registry WHERE code=?',code)
  if(!d)fail(404,'department_missing','Department not found.')
  if(d.archived||d.revision!==body.revision)fail(409,'department_stale','Department changed or was archived.')
  if(body.archived&&get('SELECT 1 FROM production_resource_current WHERE department_code=? AND archived=0 LIMIT 1',code))fail(409,'department_resources_active','Archive active resources before archiving this work center.')
  if(body.archived&&sources().some(s=>d.legacy_department!==null&&s.id==='legacy:'+d.legacy_department||d.route_department_id!==null&&s.id==='route:'+d.route_department_id))fail(409,'department_in_use','Department still has an active source.')
  run('UPDATE department_registry SET name=?,archived=?,revision=revision+1 WHERE code=?',body.name??d.name,body.archived?1:0,code)
  return {department:get('SELECT * FROM department_registry WHERE code=?',code)}
 })
}
