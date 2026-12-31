import test from 'node:test'
import assert from 'node:assert/strict'
import {handoffReference} from '../public/custom-workspace/desk.js'
test('QR тары принимается только как строгий UID или ссылка текущего ЭСКИЗ',()=>{
 const uid='a1234567-1234-4567-8123-a123456789ab',origin='https://eskiz.example.test'
 assert.equal(handoffReference(uid,origin),uid)
 assert.equal(handoffReference('#/handling-units/'+uid+'?shop=shop',origin),uid)
 assert.equal(handoffReference(origin+'/#/handling-units/'+uid,origin),uid)
 for(const value of ['https://other.example.test/#/handling-units/'+uid,'https://user@eskiz.example.test/#/handling-units/'+uid,origin+'/#/storage/'+uid,origin+'/?x=1#/handling-units/'+uid,origin+'/#/handling-units/'+uid+'?next=https://other.example.test',origin+'/#/handling-units/'+uid+'/extra'])assert.equal(handoffReference(value,origin),null)
})
