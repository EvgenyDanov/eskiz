import test from 'node:test'
import assert from 'node:assert/strict'
import {resolvePlannedLocalMinute} from '../lib/task-planning-window.mjs'
test('shop-local planning timestamps retain exact UTC, including minute-offset zones and DST transitions',()=>{
 assert.equal(resolvePlannedLocalMinute('2026-12-28T08:30','Europe/Moscow'),'2026-12-28T05:30:00.000Z')
 assert.equal(resolvePlannedLocalMinute('2026-07-14T08:30','Europe/Zurich'),'2026-07-14T06:30:00.000Z')
 assert.equal(resolvePlannedLocalMinute('2026-12-28T08:30','Asia/Kathmandu'),'2026-12-28T02:45:00.000Z')
 for(const d of ['2026-03-29T02:30','2026-10-25T02:30'])assert.throws(()=>resolvePlannedLocalMinute(d,'Europe/Zurich'),e=>e.code==='task_schedule_dst')
 for(const d of ['2026-04-05T01:45','2026-10-04T02:15'])assert.throws(()=>resolvePlannedLocalMinute(d,'Australia/Lord_Howe'),e=>e.code==='task_schedule_dst')
 assert.throws(()=>resolvePlannedLocalMinute('2011-12-30T12:00','Pacific/Apia'),e=>e.code==='task_schedule_dst')
 for(const d of ['2026-02-31T08:30','2026-12-28T24:00','2026-12-28T08:60','2026-12-28T08:30:00Z','1999-01-01T10:00'])assert.throws(()=>resolvePlannedLocalMinute(d,'UTC'),e=>e.code==='task_schedule_invalid')
 // An interval can cross a DST transition if both endpoints are unique; never use wall subtraction.
 assert.equal(Date.parse(resolvePlannedLocalMinute('2026-03-29T04:00','Europe/Zurich'))-Date.parse(resolvePlannedLocalMinute('2026-03-29T01:00','Europe/Zurich')),2*3600000)
})
