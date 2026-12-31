import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {makeArtworkFixture} from './helpers/task-artwork-review-fixture.mjs'
if(!process.argv[2])throw Error('Provide previous runtime checkout.')
const f=await makeArtworkFixture(resolve(process.argv[2]))
try{
 const path=f.reviewPath(0)
 const old=await f.request([403,404],'GET',path)
 assert.equal(f.db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table' AND name='task_artwork_review_events'").get().n,0)
 const take=()=>Object.fromEntries(['jobs','art_assets','art_releases','spec_revisions','spec_revision_events','production_execution_plans','production_execution_tasks','production_execution_events','inventory_movements','inventory_positions','invoices','payments'].map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
 const before=take()
 await f.restart()
 const preview=await f.get(path);assert.equal(preview.eligible,true)
 const b=f.body(preview),r=await f.post(201,path,b);assert.equal(r.event.action,'bind')
 assert.deepEqual(take(),before)
 await f.restart(true)
 await f.request([403,404],'GET',path)
 await f.request([403,404],'POST',path,b)
 await f.request(403,'GET','/jobs/'+f.job.id+'/art-assets/'+f.file1.id+'/download',undefined,f.actor.cookie)
 assert.equal(f.db.prepare('SELECT count(*) n FROM task_artwork_review_events').get().n,1)
 assert.deepEqual(take(),before)
 await f.restart()
 const current=await f.get(path);assert.equal(current.eligible,true);assert.equal(current.history.length,1);assert.equal(current.worker_downloads_enabled,process.platform==='linux')
 assert.equal((await f.post(200,path,b)).replayed,true)
 await f.post(201,path,{action:'revoke',revision:current.revision,request_id:randomUUID(),reason:'Synthetic withdrawal'})
 assert.deepEqual(take(),before);assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual previous→new→previous→new: owner review additive history, no old/download access, no changes to canonical records')
}finally{await f.close()}
