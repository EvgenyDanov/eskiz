import test from 'node:test'
import assert from 'node:assert/strict'
import {calendarMinutes,normalizeShiftCalendar} from '../lib/department-calendar.mjs'
import {openingTimeline,reviewTaskWindow} from '../lib/workload-window-review.mjs'
const calendar=normalizeShiftCalendar({weekly:Array.from({length:7},()=>[{start:480,end:720},{start:780,end:1020}]),exceptions:[{date:'2027-01-03',intervals:[],reason:'Holiday'}]})
const review=(task,options={})=>{
 const from=options.from??'2027-01-01',to=options.to??'2027-01-04',timezone=options.timezone??'UTC',hours=calendarMinutes(calendar,timezone,from,to)
 const planned_window={timezone,planned_start_utc:'2027-01-02T11:30:00Z',planned_end_utc:'2027-01-02T13:30:00Z',...task.planned_window}
 return reviewTaskWindow({remaining_minor:7,ever_started:false,running:false,state:'ready',dependency_minor:7,...task,planned_window}, {precision:0}, options.norm??{enabled:1,revision:1,setup_milli_minutes:10000,per_unit_milli_minutes:10000}, {status:hours.total_minutes===null?'transition_unknown':'current',days:openingTimeline(hours.days,timezone)},{from,to,timezone},options.now??'2027-01-02T11:45:00Z')
}
test('opening comparison clips now, breaks, exact window boundaries and floors fractional time',()=>{
 assert.deepEqual(review({}),{status:'short_if_serial',opening_milli_minutes:45000,required_milli_minutes:80000,norm_revision:1,dependency_wait:false})
 assert.equal(review({}, {now:'2027-01-02T11:45:01Z'}).opening_milli_minutes,44983)
 assert.equal(review({planned_window:{planned_start_utc:'2027-01-03T08:00:00Z',planned_end_utc:'2027-01-03T15:00:00Z'}}).status,'closed')
 assert.equal(review({},{now:'2027-01-02T13:30:00Z'}).status,'elapsed')
 assert.equal(review({},{from:'2027-01-03',to:'2027-01-04'}).status,'outside_period')
 assert.equal(review({ever_started:true}).status,'started');assert.equal(review({state:'held'}).status,'excluded')
 assert.equal(review({dependency_minor:0}).dependency_wait,true)
})
test('DST opening on affected day remains unknown, but unrelated transition does not invalidate task',()=>{
 const zone='Europe/Zurich',from='2027-03-26',to='2027-03-29',now='2027-03-26T00:00:00Z'
 assert.equal(review({planned_window:{planned_start_utc:'2027-03-26T08:00:00Z',planned_end_utc:'2027-03-26T10:00:00Z'}},{timezone:zone,from,to,now}).status,'fits_if_serial')
 assert.equal(review({planned_window:{planned_start_utc:'2027-03-28T08:00:00Z',planned_end_utc:'2027-03-28T10:00:00Z'}},{timezone:zone,from,to,now}).status,'unknown_calendar')
})
