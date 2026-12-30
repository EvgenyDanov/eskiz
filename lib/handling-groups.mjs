import {createHash,randomUUID} from 'node:crypto'
import {get,all,run,tx,now} from './db.mjs'
import {pageOptions} from './paging.mjs'
import {lookupUid} from '../public/js/shared/internal-lookup-code.js'
const fail=(code,status=400,message='Invalid handling group request.')=>{throw Object.assign(Error(message),{code,status})}
const invalid=()=>fail('group_invalid'),missing=()=>fail('group_missing',404,'Handling group not found.'),conflict=(code='group_conflict')=>fail(code,409,'Handling group, member or its recorded custody changed. Review again.')
const positive=v=>Number.isSafeInteger(v)&&v>0
const id=v=>{if(!positive(v))invalid();return v}
const parseId=v=>{if(typeof v!=='string'||!/^[1-9]\d*$/.test(v))invalid();return id(Number(v))}
const uid=v=>{if(!lookupUid(v))invalid();return v}
const key=(v,max)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max||/[\u0000-\u001f\u007f]/.test(v))invalid();return v.trim()}
const request=v=>{if(typeof v!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(v))invalid();return v}
const only=(v,ks)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!ks.includes(k)))invalid()}
const actor=a=>{if(!positive(a?.id))fail('group_auth',403,'Authenticated manager required.');return {id:a.id,name:String(a.name||'Manager').slice(0,160)}}
export const groupCode=n=>'GRP-'+String(n).padStart(6,'0')
const fingerprint=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const groupSql=`SELECT g.*,j.status job_status,w.name warehouse,w.archived warehouse_archived,l.name location FROM handling_group_current g LEFT JOIN jobs j ON j.id=g.job_id JOIN inventory_warehouses w ON w.id=g.warehouse_id JOIN handling_locations l ON l.id=g.location_id`
const unitColumns=`u.id,u.display_code,u.sku,u.item_name,u.variant_id,u.unit,u.precision,u.quantity_minor,u.revision,u.state,u.warehouse_id,w.name warehouse,d.job_id,d.kind demand_kind,EXISTS(SELECT 1 FROM production_demand_events de WHERE de.demand_id=d.id AND de.action='cancelled') demand_cancelled,c.revision custody_revision,c.custody_state,c.location_id,l.name location_name`
const unitJoins=` FROM handling_current u JOIN production_demands d ON d.id=u.demand_id JOIN inventory_warehouses w ON w.id=u.warehouse_id LEFT JOIN handling_custody_current c ON c.unit_id=u.id LEFT JOIN handling_locations l ON l.id=c.location_id`
const memberSql=`SELECT ${unitColumns},m.stock_revision added_revision,m.custody_revision added_custody_revision,m.quantity_minor added_quantity_minor${unitJoins} JOIN handling_group_members m ON m.unit_id=u.id WHERE m.group_id=? ORDER BY m.revision`
const row=raw=>{const g=get(groupSql+' WHERE g.uid=?',uid(raw));if(!g)missing();return g}
function job(idValue,active=false){const j=get('SELECT id,job_number,status FROM jobs WHERE id=?',id(idValue));if(!j)fail('group_job_missing',404,'Order not found.');if(active&&(j.status!=='active'||!j.job_number))conflict('group_job_inactive');return j}
function membership(g,u){const reasons=[]
 if(u.job_id!==g.job_id||u.demand_kind!=='job'||g.job_id===null)reasons.push('detached')
 if(u.demand_cancelled)reasons.push('demand_cancelled')
 if(u.state==='closed')reasons.push('closed')
 else if(u.quantity_minor<=0)reasons.push('empty')
 if(u.custody_state==='in_transit')reasons.push('in_transit')
 else if(u.custody_state!=='at_location'||u.location_id!==g.location_id||u.warehouse_id!==g.warehouse_id)reasons.push('moved')
 if(u.revision!==u.added_revision||u.custody_revision!==u.added_custody_revision)reasons.push('changed')
 return {...u,reasons}
}
function summary(g,members){const stale=members.filter(m=>m.reasons.length).length,reason=!g.active?null:g.job_id===null||g.job_status!=='active'?'job_inactive':g.warehouse_archived?'warehouse_archived':members.length<2?'incomplete':stale?'members_changed':null
 return {uid:g.uid,display_code:groupCode(g.id),job_id:g.job_id,job_number:g.job_number,warehouse_id:g.warehouse_id,warehouse:g.warehouse,location_id:g.location_id,location:g.location,revision:g.revision,status:!g.active?'disbanded':reason?'unresolved':'consistent',reason_code:reason,member_count:members.length,stale_count:stale,can_add:Boolean(g.active&&g.job_id!==null&&g.job_status==='active'&&!g.warehouse_archived&&members.length<50&&stale===0),created_at:g.created_at}}
function present(g,detail=false){const members=all(memberSql,g.id).map(u=>membership(g,u)),out=summary(g,members);return detail?{...out,members}:out}
const page=q=>{const p=pageOptions({page:q.page??1,pageSize:q.page_size??15});if(p.pageSize>25)invalid();return p}
export function listGroups(q={}){only(q,['job_id','page','page_size']);const j=job(parseId(q.job_id)),{page:pg,pageSize}=page(q)
 const total=get('SELECT count(*) n FROM handling_group_current WHERE job_id=?',j.id).n
 return {rows:all(groupSql+' WHERE g.job_id=? ORDER BY g.active DESC,g.id DESC LIMIT ? OFFSET ?',j.id,pageSize,(pg-1)*pageSize).map(g=>present(g)),total,page:pg,page_size:pageSize,pages:Math.max(1,Math.ceil(total/pageSize))}}
export const getGroup=raw=>present(row(raw),true)
export function history(raw,q={}){only(q,['page','page_size']);const g=row(raw),{page:pg,pageSize}=page(q)
 const rows=all(`SELECT e.revision,e.kind,e.unit_id,e.stock_revision,e.custody_revision,e.quantity_minor,u.display_code,u.sku,u.unit,u.precision,c.actor,c.reason,c.created_at FROM handling_group_events e JOIN handling_group_commands c ON c.id=e.command_id LEFT JOIN handling_units u ON u.id=e.unit_id WHERE e.group_id=? ORDER BY e.revision DESC LIMIT ? OFFSET ?`,g.id,pageSize,(pg-1)*pageSize)
 return {rows,total:g.revision,page:pg,page_size:pageSize,pages:Math.max(1,Math.ceil(g.revision/pageSize))}}
export function lookupGroup(code){const normalized=key(code,40).toUpperCase(),m=/^GRP-([0-9]{6,16})$/.exec(normalized);if(!m||!positive(Number(m[1]))||groupCode(Number(m[1]))!==normalized)missing();const g=get(groupSql+' WHERE g.id=?',Number(m[1]));if(!g)missing();return present(g,true)}
export function candidates(q){only(q,['job_id','group_uid','page','page_size']);const j=job(parseId(q.job_id),true),{page:pg,pageSize}=page(q),g=q.group_uid===undefined?null:row(q.group_uid)
 if(g&&(g.job_id!==j.id||!present(g).can_add))conflict('group_scope')
 const extra=g?' AND u.warehouse_id=? AND c.location_id=?':'',args=[j.id,...(g?[g.warehouse_id,g.location_id]:[])]
 const where=` WHERE d.kind='job' AND d.job_id=? AND NOT EXISTS(SELECT 1 FROM production_demand_events de WHERE de.demand_id=d.id AND de.action='cancelled') AND u.state='open' AND u.quantity_minor>0 AND w.archived=0 AND c.custody_state='at_location' AND c.location_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM handling_group_members m WHERE m.unit_id=u.id)${extra}`
 const total=get('SELECT count(*) n'+unitJoins+where,...args).n
 return {rows:all('SELECT '+unitColumns+unitJoins+where+' ORDER BY u.warehouse_id,c.location_id,u.display_code,u.id LIMIT ? OFFSET ?',...args,pageSize,(pg-1)*pageSize),total,page:pg,page_size:pageSize,pages:Math.max(1,Math.ceil(total/pageSize))}}
function checkedUnit(p,j,g=null){const u=get('SELECT '+unitColumns+unitJoins+' WHERE u.id=?',uid(p.id));if(!u)missing()
 if(u.job_id!==j||u.demand_kind!=='job'||u.demand_cancelled||u.state!=='open'||u.quantity_minor<=0||u.custody_state!=='at_location'||!positive(u.location_id)||u.revision!==p.revision||u.custody_revision!==p.custody_revision||g&&(u.warehouse_id!==g.warehouse_id||u.location_id!==g.location_id))conflict('group_member_scope')
 if(get('SELECT 1 FROM handling_group_members WHERE unit_id=?',u.id))conflict('group_member_assigned')
 if(get('SELECT archived FROM inventory_warehouses WHERE id=?',u.warehouse_id)?.archived)conflict('group_scope')
 return u
}
function proof(p){only(p,['id','revision','custody_revision']);return {id:uid(p.id),revision:id(p.revision),custody_revision:id(p.custody_revision)}}
function event(g,rev,cmd,kind,u=null){run('INSERT INTO handling_group_events(group_id,revision,command_id,kind,unit_id,stock_revision,custody_revision,quantity_minor) VALUES(?,?,?,?,?,?,?,?)',g,rev,cmd,kind,u?.id??null,kind==='add'?u.revision:null,kind==='add'?u.custody_revision:null,kind==='add'?u.quantity_minor:null)}
const replay=(req,hash)=>{const prev=get('SELECT c.fingerprint,g.uid FROM handling_group_commands c JOIN handling_groups g ON g.id=c.group_id WHERE c.request_id=?',req);if(!prev)return null;if(prev.fingerprint!==hash)conflict('group_request_conflict');return {group:getGroup(prev.uid),replayed:true}}
const command=(g,req,hash,by,reason)=>Number(run('INSERT INTO handling_group_commands(group_id,request_id,fingerprint,actor_id,actor,reason,created_at) VALUES(?,?,?,?,?,?,?)',g,req,hash,by.id,by.name,reason,now()).lastInsertRowid)
export function createGroup(b,a){only(b,['request_id','job_id','units','reason']);if(!Array.isArray(b.units)||b.units.length<2||b.units.length>50)invalid()
 const req=request(b.request_id),by=actor(a),j=id(b.job_id),reason=key(b.reason,500),units=b.units.map(proof);if(new Set(units.map(u=>u.id)).size!==units.length)invalid()
 const hash=fingerprint({kind:'create',j,units,reason,actor:by.id})
 return tx(()=>{const prior=replay(req,hash);if(prior)return prior;const order=job(j,true),first=checkedUnit(units[0],j),group={warehouse_id:first.warehouse_id,location_id:first.location_id},rest=units.slice(1).map(u=>checkedUnit(u,j,group)),groupUid=randomUUID()
 const groupId=Number(run('INSERT INTO handling_groups(uid,job_id,original_job_id,job_number,warehouse_id,location_id,created_at) VALUES(?,?,?,?,?,?,?)',groupUid,j,j,order.job_number,group.warehouse_id,group.location_id,now()).lastInsertRowid)
 const cmd=command(groupId,req,hash,by,reason);event(groupId,1,cmd,'create');[first,...rest].forEach((u,i)=>event(groupId,i+2,cmd,'add',u));return {group:getGroup(groupUid),replayed:false}})}
export function changeGroup(raw,b,a){only(b,['request_id','kind','revision','reason','unit','unit_id']);const groupUid=uid(raw),req=request(b.request_id),by=actor(a),kind=b.kind,revision=id(b.revision),reason=key(b.reason,500)
 if(!['add','remove','disband'].includes(kind))invalid()
 if(kind==='add'&&(!b.unit||Object.hasOwn(b,'unit_id'))||kind==='remove'&&(!b.unit_id||Object.hasOwn(b,'unit'))||kind==='disband'&&(Object.hasOwn(b,'unit')||Object.hasOwn(b,'unit_id')))invalid()
 const value=kind==='add'?proof(b.unit):kind==='remove'?uid(b.unit_id):null,hash=fingerprint({groupUid,kind,revision,value,reason,actor:by.id})
 return tx(()=>{const previous=replay(req,hash);if(previous)return previous;const g=row(groupUid);if(!g.active||g.revision!==revision)conflict('group_stale')
 let u=null;if(kind==='add'){if(g.job_id===null||!present(g).can_add)conflict('group_scope');job(g.job_id,true);u=checkedUnit(value,g.job_id,g)}
 if(kind==='remove'){if(!get('SELECT 1 FROM handling_group_members WHERE group_id=? AND unit_id=?',g.id,value))conflict('group_member_missing');u={id:value}}
 const cmd=command(g.id,req,hash,by,reason);event(g.id,g.revision+1,cmd,kind,u);return {group:getGroup(groupUid),replayed:false}})}
