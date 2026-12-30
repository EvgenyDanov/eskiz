// Reviewed, immutable MANUAL planning norms; never write tasks, actual measurements or money.
import {all,get,run,now,tx} from './db.mjs'
import {getRouteRules} from './route-rule-service.mjs'
import {validateProductionRuleset,productionRouteReadiness} from './production-route-engine.mjs'
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=()=>fail(400,'norm_invalid','Invalid operation norm, rule identity, units or minute values.')
const keys=(o,allowed)=>{if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!allowed.includes(k)))invalid()}
const id=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(x)&&!['__proto__','prototype','constructor'].includes(x)
const integer=(n,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const text=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=500&&!/[\u0000-\u001f\u007f]/.test(x)
const MAX_NORM=999999999
const fields=['ruleset_id','ruleset_revision','ruleset_sha256','department_id','operation_id','unit','precision']
const where=fields.map(k=>k+'=?').join(' AND ')
const params=g=>fields.map(k=>g[k])
export function initOperationNormSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS operation_planning_norm_versions(
 ruleset_id TEXT NOT NULL,ruleset_revision INTEGER NOT NULL,ruleset_sha256 TEXT NOT NULL CHECK(length(ruleset_sha256)=64),
 department_id TEXT NOT NULL,operation_id TEXT NOT NULL,unit TEXT NOT NULL,precision INTEGER NOT NULL CHECK(precision BETWEEN 0 AND 3),
 revision INTEGER NOT NULL CHECK(revision>0),enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),
 setup_milli_minutes INTEGER NOT NULL CHECK(setup_milli_minutes BETWEEN 0 AND 999999999),
 per_unit_milli_minutes INTEGER NOT NULL CHECK(per_unit_milli_minutes BETWEEN 1 AND 999999999),
 reason TEXT NOT NULL,actor_id INTEGER,actor TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(ruleset_id,ruleset_revision,ruleset_sha256,department_id,operation_id,unit,precision,revision)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS operation_norm_no_update BEFORE UPDATE ON operation_planning_norm_versions
 BEGIN SELECT RAISE(ABORT,'Operation norm versions are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS operation_norm_no_delete BEFORE DELETE ON operation_planning_norm_versions
 BEGIN SELECT RAISE(ABORT,'Operation norm versions are immutable'); END;`)
}
function identity(raw){
 keys(raw,fields)
 if(!id(raw.ruleset_id)||!integer(raw.ruleset_revision,1)||typeof raw.ruleset_sha256!=='string'||! /^[a-f0-9]{64}$/.test(raw.ruleset_sha256)||!id(raw.department_id)||!id(raw.operation_id)||!id(raw.unit)||!integer(raw.precision,0,3))invalid()
 const saved=getRouteRules(raw.ruleset_revision),v=validateProductionRuleset(saved.ruleset)
 if(saved.sha256!==v.sha256||v.sha256!==raw.ruleset_sha256||saved.ruleset.id!==raw.ruleset_id||saved.ruleset.revision!==raw.ruleset_revision)
  fail(409,'norm_identity','The exact saved rule identity is not available.')
 const op=saved.ruleset.operations.find(o=>o.id===raw.operation_id&&o.department_id===raw.department_id)
 if(!op)fail(400,'norm_identity','The operation does not belong to this exact department and rule.')
 if(op.quantity!=='line'){
  if(op.quantity.unit!==raw.unit||op.quantity.precision!==raw.precision)fail(400,'norm_unit','The unit does not match the saved operation.')
 }else{
  // A line-unit operation does not declare its unit. Only a genuinely released route with
  // this exact unit and precision establishes a usable norm scope (never infer from a name).
  const released=get(`SELECT p.plan,p.plan_sha256 FROM production_execution_plans p,json_each(p.plan,'$.nodes') n
   WHERE json_extract(p.plan,'$.ruleset_id')=? AND json_extract(p.plan,'$.ruleset_revision')=? AND json_extract(p.plan,'$.ruleset_sha256')=?
   AND json_extract(n.value,'$.department_id')=? AND json_extract(n.value,'$.operation_id')=? AND json_extract(n.value,'$.quantity.unit')=? AND json_extract(n.value,'$.quantity.precision')=? ORDER BY p.id LIMIT 1`,...params(raw))
  if(!released)fail(400,'norm_unit','This line unit has not been observed on an exact released route.')
  try{productionRouteReadiness(JSON.parse(released.plan),{plan_sha256:released.plan_sha256,completed:[]})}
  catch{fail(409,'norm_identity','The released route failed integrity verification.')}
 }
 return {...Object.fromEntries(fields.map(k=>[k,raw[k]])),title:op.title}
}
export const latestOperationNorm=g=>get('SELECT * FROM operation_planning_norm_versions WHERE '+where+' ORDER BY revision DESC LIMIT 1',...params(g))??null
export function normHistory(raw){
 const g=identity(raw),rows=all('SELECT * FROM operation_planning_norm_versions WHERE '+where+' ORDER BY revision DESC LIMIT 51',...params(g))
 return {identity:g,current:rows[0]??null,history:rows.slice(0,50),history_truncated:rows.length>50}
}
export function normHistoryFromQuery(q){
 keys(q,fields)
 if(!/^\d+$/.test(q.ruleset_revision??'')||!/^\d$/.test(q.precision??'')||Object.values(q).some(v=>typeof v!=='string'))invalid()
 return normHistory({...q,ruleset_revision:Number(q.ruleset_revision),precision:Number(q.precision)})
}
// On-demand paginated registry keeps saved norms reachable after there is no current queue.
export function listOperationNorms(q={}){
 keys(q,['page'])
 if(q.page!==undefined&&(typeof q.page!=='string'||! /^\d+$/.test(q.page)))invalid()
 const page=Number(q.page??1);if(!integer(page,1,10000))invalid()
 const latestWhere=fields.map(k=>'v.'+k+'=n.'+k).join(' AND ')
 const rows=all(`SELECT n.* FROM operation_planning_norm_versions n
  WHERE n.revision=(SELECT max(v.revision) FROM operation_planning_norm_versions v WHERE ${latestWhere})
  ORDER BY n.created_at DESC,n.revision DESC,${fields.map(k=>'n.'+k).join(',')} LIMIT ? OFFSET ?`,26,(page-1)*25)
 return {page,more:rows.length>25,rows:rows.slice(0,25).map(norm=>{
  const raw=Object.fromEntries(fields.map(k=>[k,norm[k]]))
  try{return {identity:identity(raw),norm,available:true}}
  catch(e){if(!e.status)throw e;return {identity:{...raw,title:raw.operation_id},norm,available:false}}
 })}
}
export function saveOperationNorm(b,actor){
 keys(b,['identity','expected_revision','enabled','setup_milli_minutes','per_unit_milli_minutes','reason'])
 if(!integer(b.expected_revision,0)||typeof b.enabled!=='boolean'||!text(b.reason))invalid()
 return tx(()=>{
  const g=identity(b.identity),prior=latestOperationNorm(g),rev=prior?.revision??0
  if(rev!==b.expected_revision||rev>=Number.MAX_SAFE_INTEGER)fail(409,'norm_stale','The norm changed. Reload before saving.')
  let setup,perUnit
  if(b.enabled){
   setup=b.setup_milli_minutes;perUnit=b.per_unit_milli_minutes
   if(!integer(setup,0,MAX_NORM)||!integer(perUnit,1,MAX_NORM))invalid()
  }else{
   if(!prior?.enabled||Object.hasOwn(b,'setup_milli_minutes')||Object.hasOwn(b,'per_unit_milli_minutes'))invalid()
   setup=prior.setup_milli_minutes;perUnit=prior.per_unit_milli_minutes
  }
  run(`INSERT INTO operation_planning_norm_versions(${fields.join(',')},revision,enabled,setup_milli_minutes,per_unit_milli_minutes,reason,actor_id,actor,created_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,...params(g),rev+1,b.enabled?1:0,setup,perUnit,b.reason,Number.isSafeInteger(actor?.id)?actor.id:null,String(actor?.name||'Manager'),now())
  return normHistory(b.identity)
 })
}
// All arithmetic fixed point. Each subtotal is rounded UP once to the nearest 0.001 min.
// Never infer setup completion from elapsed sessions. Never model held/unverified tasks.
export function modelOperationNorm(g,norm){
 const blank={required_milli_minutes:null,unstarted_milli_minutes:null,started_variable_milli_minutes:null,unstarted_tasks:0,started_tasks:0,excluded_tasks:0}
 if(!norm)return {status:'not_configured',...blank}
 if(!norm.enabled)return {status:'disabled',...blank}
 if(!integer(norm.setup_milli_minutes,0,MAX_NORM)||!integer(norm.per_unit_milli_minutes,1,MAX_NORM)||!integer(g.precision,0,3))return {status:'unavailable',...blank}
 const scale=10n**BigInt(g.precision),setup=BigInt(norm.setup_milli_minutes)*scale,per=BigInt(norm.per_unit_milli_minutes)
 let unstarted=0n,started=0n,unstartedTasks=0,startedTasks=0,excludedTasks=0
 for(const t of g.tasks){
  if(!integer(t.remaining_minor,1)||typeof t.ever_started!=='boolean'||!['ready','unassigned','blocked','running','held','unverified'].includes(t.state))return {status:'unavailable',...blank}
  if(t.state==='held'||t.state==='unverified'){excludedTasks++;continue}
  if(t.ever_started||t.running){startedTasks++;started+=BigInt(t.remaining_minor)*per}
  else {unstartedTasks++;unstarted+=setup+BigInt(t.remaining_minor)*per}
 }
 const ceil=x=>(x+scale-1n)/scale
 const a=ceil(unstarted),b=ceil(started)
 if(a>BigInt(Number.MAX_SAFE_INTEGER)||b>BigInt(Number.MAX_SAFE_INTEGER))return {status:'limit',...blank,unstarted_tasks:unstartedTasks,started_tasks:startedTasks,excluded_tasks:excludedTasks}
 return {status:!startedTasks&&!excludedTasks&&unstartedTasks?'complete':'partial',
  required_milli_minutes:!startedTasks&&!excludedTasks&&unstartedTasks?Number(a):null,
  unstarted_milli_minutes:unstartedTasks?Number(a):null,started_variable_milli_minutes:startedTasks?Number(b):null,
  unstarted_tasks:unstartedTasks,started_tasks:startedTasks,excluded_tasks:excludedTasks}
}
