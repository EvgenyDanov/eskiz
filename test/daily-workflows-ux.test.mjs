import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {boardMatches} from '../public/js/views/board.js'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
test('board search recognizes job numbers and customer/title terms without guessing unrelated orders',()=>{
 const j={job_number:'JOB-0027',title:'Футболки Алёна',contact_name:'Север',company:'ООО СЕВЕР'}
 for(const q of ['','JOB-0027','футболки север','алена','ооо 0027'])assert(boardMatches(j,q),q)
 for(const q of ['JOB-0028','алена юг','<script>'])assert(!boardMatches(j,q),q)
})
test('actual stock and journal filtering narrows exact catalog identity across pages and never mutates stock',{timeout:120000},async()=>{
 const f=await makeStatsFixture()
 try{
  const owner=f.owner,manager=f.manager.cookie,staff=f.worker.cookie
  const w=(await f.expect(201,'/inventory/warehouses',{code:'DAILY-ONE',name:'Склад А'})).warehouse
  const v=(await f.expect(201,'/inventory/items/'+f.variant.item_id+'/variants',{sku:'DAILY-EXACT-L',parameters:{size:'L'}})).variant
  for(const [x,n] of [[v,7],[f.variant,8],[f.kgVariant,9000]])await f.expect(201,'/inventory/documents',{kind:'opening',request_id:randomUUID(),reason:'Синтетический остаток',lines:[{warehouse_id:w.id,variant_id:x.id,quantity_minor:n,revision:0}]})
  const snap=()=>JSON.stringify(['inventory_documents','inventory_movements','inventory_positions'].map(t=>f.db.prepare('SELECT * FROM '+t).all()))
  const before=snap()
  for(const cookie of [owner,manager,staff]){
   const exact=await f.expect(200,'/inventory/positions?q=daily-exact&page_size=1',undefined,cookie)
   assert.equal(exact.total,1);assert.equal(exact.rows[0].variant_id,v.id);assert.equal(exact.rows[0].quantity_minor,7)
   const all=await f.expect(200,'/inventory/positions?item_id='+v.item_id+'&warehouse_id='+w.id+'&page_size=1',undefined,cookie)
   assert.equal(all.total,2);assert.equal(all.pages,2)
   const journal=await f.expect(200,'/inventory/journal?q=daily-exact&page_size=1',undefined,cookie)
   assert.equal(journal.total,1);assert.equal(journal.rows[0].lines[0].variant_id,v.id)
   const absent=await f.expect(200,'/inventory/positions?q=NO-MATCH',undefined,cookie);assert.equal(absent.total,0)
  }
  assert.equal((await f.expect(200,'/inventory/positions?q=daily-exact',undefined,f.foreign.cookie)).total,0)
  assert.equal((await f.req('/inventory/positions?item_id=bogus')).status,400)
  assert.equal(snap(),before)
 }finally{await f.close()}
})
