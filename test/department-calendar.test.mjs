import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeShiftCalendar,calendarMinutes} from '../lib/department-calendar.mjs'
const shift=(start,end)=>({start,end})
const weekdays=()=>Array.from({length:7},(_,i)=>i<5?[shift(480,720),shift(780,1020)]:[])
test('bounded opening minutes with dated overrides and no overnight guess',()=>{
 const weekly=weekdays(),cal=normalizeShiftCalendar({weekly,exceptions:[{date:'2026-12-30',reason:'Holiday',intervals:[]},{date:'2027-01-02',reason:'Extra shift',intervals:[shift(600,720)]}]})
 const r=calendarMinutes(cal,'Europe/Moscow','2026-12-28','2027-01-03')
 assert.deepEqual(r.days.map(d=>d.minutes),[480,480,0,480,480,120,0])
 assert.equal(r.total_minutes,2040);assert.equal(r.days[2].source,'exception')
 for(const w of [[shift(1380,120)],[shift(60,0)],[shift(0,1441)],[shift(1.5,20)],[shift(480,720),shift(700,900)]])assert.throws(()=>normalizeShiftCalendar({weekly:[w,...weekly.slice(1)],exceptions:[]}))
 assert.throws(()=>normalizeShiftCalendar({weekly,exceptions:[{date:'2027-02-29',reason:'Invalid',intervals:[]}]}))
 assert.throws(()=>normalizeShiftCalendar({weekly,exceptions:[{date:'2027-01-01',reason:'A',intervals:[]},{date:'2027-01-01',reason:'B',intervals:[]}]}))
 assert.throws(()=>calendarMinutes(cal,'Europe/Moscow','2026-12-01','2027-03-01'))
 assert.throws(()=>calendarMinutes(cal,'Europe/Moscow','2027-01-01','2026-12-01'))
 assert.equal(calendarMinutes(normalizeShiftCalendar({weekly:Array.from({length:7},()=>[shift(0,1440)]),exceptions:[]}),'UTC','2026-12-28','2026-12-28').total_minutes,1440)
})
test('timezone transition windows deliberately unavailable; closure remains known zero',()=>{
 const allDays=normalizeShiftCalendar({weekly:Array.from({length:7},()=>[shift(60,240)]),exceptions:[]})
 for (const date of ['2026-03-29','2026-10-25']){
  const result=calendarMinutes(allDays,'Europe/Zurich',date,date);assert.equal(result.days[0].minutes,null);assert.equal(result.total_minutes,null)
 }
 const closed=normalizeShiftCalendar({...allDays,exceptions:[{date:'2026-03-29',reason:'Closed',intervals:[]}]})
 assert.equal(calendarMinutes(closed,'Europe/Zurich','2026-03-29','2026-03-29').total_minutes,0)
})
