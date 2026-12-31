import test from 'node:test'
import assert from 'node:assert/strict'
import {customAccessEnabled} from '../lib/custom-access-control.mjs'

test('настраиваемые роли включены без флага только при встроенной авторизации; отключение явное',()=>{
 const oldAuth=process.env.PSC_AUTH,oldPilot=process.env.ESKIZ_CUSTOM_ACCESS_PILOT
 const set=(key,value)=>value===undefined?delete process.env[key]:process.env[key]=value
 try{
  for(const auth of ['1','0','',undefined,'unknown']){
   set('PSC_AUTH',auth)
   for(const flag of [undefined,'1','0','','false','unknown',' 1 ']){
    set('ESKIZ_CUSTOM_ACCESS_PILOT',flag)
    assert.equal(customAccessEnabled(),auth==='1'&&(flag===undefined||flag==='1'))
   }
  }
 }finally{set('PSC_AUTH',oldAuth);set('ESKIZ_CUSTOM_ACCESS_PILOT',oldPilot)}
})
