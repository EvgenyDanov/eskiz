import test from 'node:test'
import assert from 'node:assert/strict'
import {matchCommands,isExactLookupInput} from '../public/js/views/search.js'

test('global search cannot use core-disabled services or hidden manager section commands as shortcuts',()=>{
 const me={role:'manager',is_owner:false,can_manage:true}
 globalThis.window={__ESKIZ_CORE_ONLY:true}
 try{
  for(const query of ['new automation','ask assistant','auto follow-ups','autopilot','stripe']){
    const commands=matchCommands(query,true,me)
    assert(!commands.some(c=>['/automations','/automations?new=1','/auto-follow-ups','/receptionist','/autopilot','/setup'].includes(c.href)||c.labelKey==='release210.search.command0'))
  }
  assert(matchCommands('new job',true,me).some(c=>c.href==='/do/job'))
  assert(matchCommands('warehouse',true,me).length)
  for(const q of ['production statistics','reports','profit planner','costing','profitability']){
    assert(!matchCommands(q,false,{role:'staff',can_manage:false}).some(c=>['/production-stats','/reports','/profit-planner','/costing','/roi'].includes(c.href)))
  }
  for(const role of ['worker','production_worker','custom'])assert.deepEqual(matchCommands('order',false,{role,authed:true,can_manage:false}),[])
  assert(matchCommands('nwj',true,me).some(c=>c.href==='/do/job'&&!c.strong))
 }finally{delete globalThis.window}
})

test('bearer codes and QR URLs are recognized before general GET search',()=>{
 for(const q of ['E23456789ABCDEFGHJKMNPQ','e23456789abcdefghjkmnpq','https://shop.example/E23456789ABCDEFGHJKMNPQ','https://foreign.example/track/sensitive','#/storage/123','eskiz:hu:123'])assert(isExactLookupInput(q),q)
 for(const q of ['Ёжик','E123','UX-Номер','9213552217',''])assert(!isExactLookupInput(q),q)
})
