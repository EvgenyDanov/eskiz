// A work-center opening calendar is not a resource count, utilization or order schedule.
import {all,get,run,tx,now} from './db.mjs'
import {canonicalTimezone,isoInZone,addDaysIso,utcStampOfLocalMidnight} from './shop-time.mjs'
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=()=>fail(400,'department_calendar_invalid','Invalid shift calendar, date range or revision.')
const validDate=d=>typeof d==='string'&&/^(20\d\d|2100)-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d
const keys=(o,allowed)=>{if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!allowed.includes(k)))invalid()}
const int=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max
const text=(s,max)=>typeof s==='string'&&s.trim()===s&&s.length>=1&&s.length<=max&&!/[\u0000-\u001f\u007f]/.test(s)
export function normalizeShiftCalendar(input){
 keys(input,['weekly','exceptions'])
 if(!Array.isArray(input.weekly)||input.weekly.length!==7||!Array.isArray(input.exceptions)||input.exceptions.length>366)invalid()
 const intervals=v=>{
  if(!Array.isArray(v)||v.length>4)invalid()
  const sorted=v.map(x=>{
   keys(x,['start','end'])
   if(!int(x.start,0,1439)||!int(x.end,1,1440)||x.start>=x.end)invalid()
   return {start:x.start,end:x.end}
  }).sort((a,b)=>a.start-b.start)
  if(sorted.some((x,i)=>i>0&&x.start<sorted[i-1].end))invalid()
  return sorted
 }
 const seen=new Set(),exceptions=input.exceptions.map(x=>{
  keys(x,['date','intervals','reason'])
  if(!validDate(x.date)||seen.has(x.date)||!text(x.reason,200))invalid()
  seen.add(x.date)
  return {date:x.date,intervals:intervals(x.intervals),reason:x.reason}
 }).sort((a,b)=>a.date.localeCompare(b.date))
 return {weekly:input.weekly.map(intervals),exceptions}
}
export function initDepartmentCalendarSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS department_calendar_versions(
 code TEXT NOT NULL REFERENCES department_registry(code), revision INTEGER NOT NULL CHECK(revision>0),
 timezone TEXT NOT NULL, calendar TEXT NOT NULL CHECK(json_valid(calendar)), reason TEXT NOT NULL,
 actor_id INTEGER, actor TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(code,revision)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS department_calendar_no_update BEFORE UPDATE ON department_calendar_versions
 BEGIN SELECT RAISE(ABORT,'Department calendar versions are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS department_calendar_no_delete BEFORE DELETE ON department_calendar_versions
 BEGIN SELECT RAISE(ABORT,'Department calendar versions are immutable'); END;`)
}
const timezone=()=>canonicalTimezone(get("SELECT value FROM settings WHERE key='timezone'")?.value||'')
const department=code=>{
 if(typeof code!=='string'||code.length>80||! /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(code))invalid()
 const d=get('SELECT * FROM department_registry WHERE code=?',code)
 if(!d)fail(404,'department_missing','Department not found.')
 return d
}
const readVersion=(code,revision)=>get('SELECT * FROM department_calendar_versions WHERE code=? AND revision=?',code,revision)
const latest=code=>get('SELECT * FROM department_calendar_versions WHERE code=? ORDER BY revision DESC LIMIT 1',code)
const decode=row=>row?{...row,calendar:JSON.parse(row.calendar)}:null
const revisionNumber=raw=>{
 if(raw===undefined)return null
 if(typeof raw!=='string'||! /^[1-9]\d{0,6}$/.test(raw))invalid()
 return Number(raw)
}
export function getDepartmentCalendar(code,rawRevision){
 const d=department(code),tz=timezone(),current=latest(code),revision=revisionNumber(rawRevision)
 const selected=revision===null?current:readVersion(code,revision)
 if(revision!==null&&!selected)fail(404,'department_calendar_missing','Calendar version not found.')
 const history=all('SELECT revision,timezone,reason,actor_id,actor,created_at FROM department_calendar_versions WHERE code=? ORDER BY revision DESC LIMIT 51',code)
 return {department:d,shop_timezone:tz,today:tz?isoInZone(tz):null,current_revision:current?.revision??0,selected:decode(selected),history:history.slice(0,50),history_truncated:history.length>50}
}
export function saveDepartmentCalendar(code,input,actor){
 keys(input,['expected_revision','calendar','reason','timezone'])
 if(!int(input.expected_revision,0,999999)||!text(input.reason,500)||!canonicalTimezone(input.timezone))invalid()
 const calendar=normalizeShiftCalendar(input.calendar)
 return tx(()=>{
  const d=department(code),tz=timezone()
  if(d.archived)fail(409,'department_archived','Department is archived.')
  if(!tz||canonicalTimezone(input.timezone)!==tz)fail(409,'department_calendar_timezone','Set and confirm the current organization timezone.')
  const revision=latest(code)?.revision??0
  if(revision!==input.expected_revision)fail(409,'department_calendar_stale','Calendar was edited elsewhere.')
  if(revision>=999999)fail(422,'department_calendar_limit','Calendar revision limit reached.')
  run('INSERT INTO department_calendar_versions(code,revision,timezone,calendar,reason,actor_id,actor,created_at) VALUES(?,?,?,?,?,?,?,?)',code,revision+1,tz,JSON.stringify(calendar),input.reason,Number.isSafeInteger(actor?.id)?actor.id:null,String(actor?.name||'Manager'),now())
  return getDepartmentCalendar(code)
 })
}
// Conservative: no implicit DST policy. Any working date with nonstandard civil-day length,
// including midnight discontinuities, is unavailable. Closed dates remain known zero.
export function calendarMinutes(calendar,tz,from,to){
 if(!validDate(from)||!validDate(to)||from>to||!canonicalTimezone(tz))invalid()
 const span=(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/864e5+1
 if(!int(span,1,62))invalid()
 const dated=new Map(calendar.exceptions.map(e=>[e.date,e])),days=[]
 for(let i=0;i<span;i++){
  const date=addDaysIso(from,i),override=dated.get(date),dow=(new Date(date+'T12:00:00Z').getUTCDay()+6)%7,intervals=override?.intervals??calendar.weekly[dow]
  let minutes=intervals.reduce((n,r)=>n+r.end-r.start,0)
  if(minutes){
   const start=Date.parse(utcStampOfLocalMidnight(tz,date).replace(' ','T')+'Z'),end=Date.parse(utcStampOfLocalMidnight(tz,addDaysIso(date,1)).replace(' ','T')+'Z')
   if(!Number.isFinite(start)||!Number.isFinite(end)||end-start!==86400000||isoInZone(tz,new Date(start))!==date)minutes=null
  }
  days.push({date,intervals,source:override?'exception':'weekly',reason:override?.reason??null,minutes})
 }
 return {days,total_minutes:days.some(d=>d.minutes===null)?null:days.reduce((n,d)=>n+d.minutes,0)}
}
export function previewDepartmentCalendar(code,{revision,from,to}){
 const result=getDepartmentCalendar(code,revision)
 if(!result.selected)fail(409,'department_calendar_missing','Save a calendar before previewing it.')
 if(!validDate(from)||!validDate(to))invalid()
 const {selected}=result
 return {code,revision:selected.revision,timezone:selected.timezone,shop_timezone:result.shop_timezone,
  is_current:!result.department.archived&&result.current_revision===selected.revision&&selected.timezone===result.shop_timezone,
  kind:'opening_minutes_only',from,to,...calendarMinutes(normalizeShiftCalendar(selected.calendar),selected.timezone,from,to)}
}
