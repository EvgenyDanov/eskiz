import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {drainOnce} from '../lib/export-drain.mjs'
function response(length=0){return Object.assign(new EventEmitter(),{writableLength:length,writableNeedDrain:true,destroyed:false,closed:false,writableEnded:false,socket:{destroyed:false}})}
function clean(res){for(const name of ['drain','close','error','finish'])assert.equal(res.listenerCount(name),0,name)}
test('export resumes if a false write has already emptied the queue, even with a stale needDrain flag',{timeout:5000},async()=>{
 const res=response(); await drainOnce(res);clean(res)
})
test('export waits for genuine backpressure, including when a stale flag outlives the queue',{timeout:5000},async()=>{
 const res=response(1024);let done=false;const p=drainOnce(res).then(()=>done=true)
 await delay(225);assert.equal(done,false)
 res.writableLength=0;await p;assert.equal(done,true);clean(res)
})
test('ordinary drain resumes the export even when some safe buffered bytes remain',{timeout:5000},async()=>{
 const res=response(1024);const p=drainOnce(res);res.writableLength=8;res.emit('drain');await p;clean(res)
})
test('export does not strand a closed response or treat a close race as drain',{timeout:5000},async()=>{
 for(const field of ['destroyed','closed','writableEnded']){const res=response();res[field]=true;await assert.rejects(drainOnce(res),/cancelled/);clean(res)}
 const socketGone=response();socketGone.socket.destroyed=true;await assert.rejects(drainOnce(socketGone),/cancelled/);clean(socketGone)
 for(const event of ['close','finish','error']){const res=response(1024);const p=drainOnce(res);res.emit(event,new Error('failed'));await assert.rejects(p,event==='error'?/failed/:/cancelled/);clean(res)}
 const silent=response(1024);const p=drainOnce(silent);silent.destroyed=true;await assert.rejects(p,/cancelled/);clean(silent)
 const race=response();race.destroyed=true;await assert.rejects(drainOnce(race),/cancelled/);clean(race)
})
