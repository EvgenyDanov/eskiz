import test from 'node:test'
import assert from 'node:assert/strict'
import {modelOperationNorm} from '../lib/operation-planning-norms.mjs'
const task=(remaining_minor,state='ready',ever_started=false)=>({remaining_minor,state,ever_started,running:state==='running'})
const norm={enabled:1,setup_milli_minutes:5000,per_unit_milli_minutes:3125}
test('exact fixed point effort per unopened task, natural units and single subtotal ceiling',()=>{
 const g={precision:3,tasks:[task(1500),task(500)]}
 const result=modelOperationNorm(g,norm)
 assert.equal(result.status,'complete');assert.equal(result.required_milli_minutes,16250);assert.equal(result.unstarted_tasks,2)
 const fractional=modelOperationNorm({precision:3,tasks:[task(1),task(1)]},{enabled:1,setup_milli_minutes:0,per_unit_milli_minutes:1})
 assert.equal(fractional.required_milli_minutes,1)
 assert.equal(modelOperationNorm(g,null).required_milli_minutes,null)
 assert.equal(modelOperationNorm(g,{...norm,enabled:0}).status,'disabled')
})
test('running, previously started, held and unverified tasks never become full required effort',()=>{
 const g={precision:0,tasks:[task(8),task(2,'blocked'),task(4,'running',true),task(3,'ready',true),task(2,'held'),task(1,'unverified')]}
 const result=modelOperationNorm(g,norm)
 assert.equal(result.status,'partial');assert.equal(result.required_milli_minutes,null)
 assert.equal(result.unstarted_milli_minutes,41250);assert.equal(result.started_variable_milli_minutes,21875)
 assert.deepEqual([result.unstarted_tasks,result.started_tasks,result.excluded_tasks],[2,2,2])
 assert.equal(modelOperationNorm({precision:0,tasks:[task(1,'unknown')]},norm).status,'unavailable')
 assert.equal(modelOperationNorm({precision:0,tasks:[task(1,'ready',undefined),{remaining_minor:1,state:'ready'}]},norm).status,'unavailable')
 assert.equal(modelOperationNorm({precision:0,tasks:[task(1e12)]},{...norm,per_unit_milli_minutes:999999999}).status,'limit')
})
