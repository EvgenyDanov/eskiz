// Inventory of configured physical resource instances only; no staffing, operation compatibility or capacity.
import {createHash} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=()=>fail(400,'resource_invalid','Invalid resource configuration.')
const id=s=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(s)&&!['__proto__','prototype','constructor'].includes(s)
const resourceId=s=>id(s)&&s===s.toLowerCase()
const text=(s,min,max)=>typeof s==='string'&&s.trim()===s&&s.length>=min&&s.length<=max&&!/[\u0000-\u001f\u007f]/.test(s)
const integer=(n,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const keys=(o,allowed)=>{if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!allowed.includes(k)))invalid()}
const MAX=1000,MAX_REVISION=500
export function initProductionResourceSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS production_resource_registry(
  code TEXT PRIMARY KEY CHECK(length(code) BETWEEN 1 AND 80 AND code=lower(code)),
  department_code TEXT NOT NULL REFERENCES department_registry(code) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK(kind IN('equipment','workplace'))
 ) STRICT;
 CREATE TABLE IF NOT EXISTS production_resource_versions(
  code TEXT NOT NULL REFERENCES production_resource_registry(code) ON DELETE RESTRICT,
  revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 500),name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
  archived INTEGER NOT NULL CHECK(archived IN(0,1)),reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
  actor_id INTEGER NOT NULL CHECK(actor_id>0),actor TEXT NOT NULL,created_at TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),PRIMARY KEY(code,revision)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS production_resource_dept ON production_resource_registry(department_code);
 CREATE VIEW IF NOT EXISTS production_resource_current AS SELECT r.code,r.department_code,r.kind,v.revision,v.name,v.archived,v.reason,v.actor_id,v.actor,v.created_at
 FROM production_resource_registry r JOIN production_resource_versions v ON v.code=r.code AND v.revision=(SELECT max(x.revision) FROM production_resource_versions x WHERE x.code=r.code);
 CREATE TRIGGER IF NOT EXISTS production_resource_active_department BEFORE INSERT ON production_resource_registry WHEN NOT EXISTS(SELECT 1 FROM department_registry d WHERE d.code=NEW.department_code AND d.archived=0)
 BEGIN SELECT RAISE(ABORT,'Active department required for production resource'); END;
 CREATE TRIGGER IF NOT EXISTS production_resource_no_update BEFORE UPDATE ON production_resource_registry BEGIN SELECT RAISE(ABORT,'Resource identity immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_resource_no_delete BEFORE DELETE ON production_resource_registry BEGIN SELECT RAISE(ABORT,'Resource identity immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_resource_revision_guard BEFORE INSERT ON production_resource_versions WHEN
 NOT EXISTS(SELECT 1 FROM production_resource_registry r JOIN department_registry d ON d.code=r.department_code WHERE r.code=NEW.code AND d.archived=0)
 OR NEW.revision!=coalesce((SELECT max(v.revision)+1 FROM production_resource_versions v WHERE v.code=NEW.code),1)
 OR (NEW.revision=1 AND NEW.archived!=0)
 OR EXISTS(SELECT 1 FROM production_resource_versions v WHERE v.code=NEW.code AND v.archived=1)
 BEGIN SELECT RAISE(ABORT,'Resource version or department mismatch'); END;
 CREATE TRIGGER IF NOT EXISTS production_resource_version_no_update BEFORE UPDATE ON production_resource_versions BEGIN SELECT RAISE(ABORT,'Resource version immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_resource_version_no_delete BEFORE DELETE ON production_resource_versions BEGIN SELECT RAISE(ABORT,'Resource version immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_resource_department_archive_guard BEFORE UPDATE OF archived ON department_registry WHEN NEW.archived=1
 AND EXISTS(SELECT 1 FROM production_resource_current r WHERE r.department_code=NEW.code AND r.archived=0)
 BEGIN SELECT RAISE(ABORT,'Archive active resources before archiving department'); END;`)
}
const department=code=>{
 if(!id(code))invalid()
 const d=get('SELECT * FROM department_registry WHERE code=?',code)
 if(!d)fail(404,'resource_department_missing','Work center not found.')
 return d
}
const currentResource=(dept,code)=>{
 if(!resourceId(code))invalid()
 const r=get('SELECT * FROM production_resource_current WHERE department_code=? AND code=?',dept,code)
 if(!r)fail(404,'resource_missing','Resource not found.')
 return r
}
export function resourceRegistry(dept,q={}){
 keys(q,[])
 const d=department(dept)
 const rows=all('SELECT * FROM production_resource_current WHERE department_code=? ORDER BY archived,name,code LIMIT ?',dept,MAX+1)
 if(rows.length>MAX)fail(422,'resource_limit','Resource registry limit reached.')
 return {department:d,resources:rows,can_create:!d.archived&&get('SELECT count(*) n FROM production_resource_registry').n<MAX}
}
export function resourceHistory(dept,code,q={}){
 keys(q,['revision'])
 const d=department(dept),resource=currentResource(dept,code)
 let historical=null
 if(q.revision!==undefined){
  if(typeof q.revision!=='string'||! /^[1-9]\d{0,2}$/.test(q.revision)||!integer(Number(q.revision),1,MAX_REVISION))invalid()
  historical=get('SELECT revision,name,archived,reason,actor_id,actor,created_at FROM production_resource_versions WHERE code=? AND revision=?',code,Number(q.revision))
  if(!historical)fail(404,'resource_missing','Resource version not found.')
 }
 const history=all('SELECT revision,name,archived,reason,actor_id,actor,created_at FROM production_resource_versions WHERE code=? ORDER BY revision DESC LIMIT 51',code)
 return {department:d,resource,history:history.slice(0,50),history_truncated:history.length>50,historical}
}
export function saveResource(dept,b,actor){
 keys(b,['action','code','name','kind','expected_revision','department_revision','request_id','reason'])
 if(!actor||!integer(actor.id,1))fail(403,'resource_forbidden','Authenticated manager required.')
 if(!resourceId(b.code)||!['create','rename','archive'].includes(b.action)||!integer(b.expected_revision,0,MAX_REVISION)||!integer(b.department_revision,1)||!text(b.reason,1,500)||typeof b.request_id!=='string'||! /^[A-Za-z0-9._:-]{8,128}$/.test(b.request_id))invalid()
 if(b.action==='create'&&(!['equipment','workplace'].includes(b.kind)||b.expected_revision!==0||!text(b.name,1,120))||b.action!=='create'&&Object.hasOwn(b,'kind')||b.action==='rename'&&!text(b.name,1,120)||b.action==='archive'&&Object.hasOwn(b,'name')||b.action!=='create'&&b.expected_revision===0)invalid()
 const fingerprint=createHash('sha256').update(JSON.stringify([dept,actor.id,b.action,b.code,b.name??null,b.kind??null,b.expected_revision,b.department_revision,b.reason])).digest('hex')
 return tx(()=>{
  const d=department(dept),prior=get('SELECT fingerprint,revision FROM production_resource_versions WHERE request_id=?',b.request_id)
  if(prior){
   if(prior.fingerprint!==fingerprint)fail(409,'resource_request_conflict','Request ID belongs to another operation.')
   return {resource:currentResource(dept,b.code),applied_revision:prior.revision,replayed:true}
  }
  if(d.archived||d.revision!==b.department_revision)fail(409,'resource_stale','Work center changed or was archived.')
  let revision=1,name=b.name,archived=0
  if(b.action==='create'){
   if(get('SELECT 1 FROM production_resource_registry WHERE code=?',b.code))fail(409,'resource_conflict','Resource code already used in this organization.')
   if(get('SELECT count(*) n FROM production_resource_registry').n>=MAX)fail(422,'resource_limit','Resource registry limit reached.')
   run('INSERT INTO production_resource_registry(code,department_code,kind) VALUES(?,?,?)',b.code,dept,b.kind)
  }else{
   const resource=currentResource(dept,b.code)
   if(resource.archived||resource.revision!==b.expected_revision||resource.revision>=MAX_REVISION)fail(409,'resource_stale','Resource changed or was archived.')
   if(b.action==='rename'&&resource.revision===MAX_REVISION-1)fail(422,'resource_limit','Final version is reserved for archiving the resource.')
   if(b.action==='rename'&&resource.name===b.name)fail(400,'resource_invalid','Resource name is unchanged.')
   revision=resource.revision+1;name=b.action==='rename'?b.name:resource.name;archived=b.action==='archive'?1:0
  }
  run('INSERT INTO production_resource_versions(code,revision,name,archived,reason,actor_id,actor,created_at,request_id,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?)',b.code,revision,name,archived,b.reason,actor.id,String(actor.name||'Manager').slice(0,160),now(),b.request_id,fingerprint)
  return {resource:currentResource(dept,b.code),applied_revision:revision,replayed:false}
 })
}
