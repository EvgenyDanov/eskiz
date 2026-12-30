import test from 'node:test'
import assert from 'node:assert/strict'
import {aggregateSessions} from '../lib/production-stats.mjs'
const now=Date.parse('2026-01-03T00:00:00Z')
const plan=(sha,precision=0,unit='piece')=>({ruleset_id:'route',ruleset_revision:1,ruleset_sha256:sha.repeat(64),status:'not_held',nodes:new Map([['node',{operation_id:'cut',department_id:'sewing',title:'Cut',quantity:{quantity_minor:100000,unit,precision}}]])})
const session=(plan_id,id,reported_minor,seconds=60)=>({plan_id,node_id:'node',task_id:plan_id,start_id:id,close_id:id+1,actor_id:1,close_actor_id:1,
 started_at:'2026-01-02 00:00:00',closed_at:'2026-01-02 00:01:00',close_action:'finish',reported_minor,prior_output:0,prior_unreported_pause:0})
test('same numeric revision with different rule hashes never combines; repeated reports from one route are insufficient',()=>{
 const plans=new Map([[1,plan('a')],[2,plan('b')],[3,plan('b')],[4,plan('a')]])
 const rows=aggregateSessions([session(1,1,1),session(1,3,1),session(1,5,1),session(1,7,1),session(1,9,1),session(2,11,1),session(3,13,1),session(4,15,1)],plans,new Set(),now)
 assert.equal(rows.length,2)
 const a=rows.find(x=>x.ruleset_sha256==='a'.repeat(64)),b=rows.find(x=>x.ruleset_sha256==='b'.repeat(64))
 assert.equal(a.pace.eligible_sessions,6);assert.equal(a.pace.released_routes,2);assert.equal(a.pace.median_seconds_per_unit,null)
 assert.equal(b.pace.eligible_sessions,2);assert.equal(b.pace.released_routes,2);assert.equal(b.pace.median_seconds_per_unit,null)
})
test('minor unit precision is converted into natural units before the per-unit median',()=>{
 const plans=new Map([[1,plan('a',3,'kg')],[2,plan('a',3,'kg')],[3,plan('a',3,'kg')],[4,plan('a',0,'kg')]])
 const rows=aggregateSessions([session(1,1,500),session(1,3,1000),session(2,5,1500),session(3,7,2000),session(3,9,3000),session(4,11,1)],plans,new Set(),now)
 const kg=rows.find(x=>x.precision===3),other=rows.find(x=>x.precision===0)
 assert.equal(kg.pace.median_seconds_per_unit,40);assert.equal(kg.pace.q25_seconds_per_unit,30);assert.equal(kg.pace.q75_seconds_per_unit,60)
 assert.equal(other.pace.median_seconds_per_unit,null);assert.equal(other.pace.eligible_sessions,1)
})
