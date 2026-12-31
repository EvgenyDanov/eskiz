import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {withTaskArtworkResponseSlot} from '../lib/task-artwork-response-slot.mjs'
test('already closed response and close during synchronous work never strand the process slot',()=>{
 const response=()=>Object.assign(new EventEmitter(),{destroyed:false,writableFinished:false})
 let calls=0
 const early=response();early.destroyed=true
 withTaskArtworkResponseSlot(early,()=>calls++)
 assert.equal(calls,0)
 const during=response()
 withTaskArtworkResponseSlot(during,()=>{calls++;during.destroyed=true})
 const next=response()
 withTaskArtworkResponseSlot(next,()=>calls++)
 assert.equal(calls,2)
 assert.throws(()=>withTaskArtworkResponseSlot(response(),()=>calls++),e=>e.code==='custom_task_artwork_busy'&&e.status===429)
 next.emit('finish')
 const last=response()
 withTaskArtworkResponseSlot(last,()=>calls++)
 assert.equal(calls,3)
 last.emit('close')
})
