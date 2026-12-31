import test from 'node:test'
import assert from 'node:assert/strict'
import {lineIssues,addressIssue} from '../public/js/views/order-form-feedback.js'
const row=(description,...counts)=>({description,counts:counts.map(([size,quantity])=>({size,quantity}))})
test('order form reports exact missing description, duplicate size and quantity fields at once',()=>{
 const issues=lineIssues([row('',['M','2'],[' m ','0'],['К','4'])])
 assert.deepEqual(issues.map(x=>x.field),['oc-0-description','oc-size-0-1','oc-qty-0-1','oc-size-0-2'])
 assert(issues.every(x=>x.summary.includes('1')&&x.message))
})
test('order creation ignores empty draft row and validates the real item total',()=>{
 const blank=row('',['',''])
 const issues=lineIssues([blank,row('Valid',['OS','1000000']),row('Valid',['M','1'])],{include:r=>r!==blank})
 assert.deepEqual(issues.map(x=>x.field),['oc-qty-2-0'])
 assert.equal(lineIssues([blank],{include:()=>false}).length,0)
})
test('the existing edit path allows its original larger total and size limit',()=>{
 assert.equal(lineIssues([row('Valid',['M','1000000'],['L','1000000'])],{prefix:'jle',maxSizes:100,maxTotal:Infinity}).length,0)
 assert.deepEqual(lineIssues([row('Valid',['M','1.5'])],{prefix:'jle',maxSizes:100,maxTotal:Infinity}).map(x=>x.field),['jle-qty-0-0'])
})
test('postal address validation follows canonical nonempty line and character constraints',()=>{
 assert.equal(addressIssue(' a\r\n\r\n b '),null)
 assert.equal(addressIssue(Array.from({length:8},(_,i)=>String(i)).join('\n')),null)
 assert(addressIssue(Array.from({length:9},(_,i)=>String(i)).join('\n')))
 assert(addressIssue('X'.repeat(601)))
 assert(addressIssue('line\ttext'))
})
