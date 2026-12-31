import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {makeArtworkFixture} from './helpers/task-artwork-review-fixture.mjs'
if(!process.argv[2])throw Error('Provide previous 07e owner-review runtime checkout.')
if(process.platform!=='linux')throw Error('Serving rehearsal needs a supported Linux local filesystem.')
const f=await makeArtworkFixture(resolve(process.argv[2]))
try{
 const path='/custom-workspace/my-tasks/'+f.d.uid+'/'+f.e.tasks[0].task_id+'/artwork',ownerPath=f.reviewPath(0)
 const old=await f.get(ownerPath),r=await f.post(201,ownerPath,f.body(old));assert.equal(r.worker_downloads_enabled,false)
 assert.equal(f.db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='task_artwork_source_epochs'").get().n,0)
 await f.restart()
 const p=await f.get(ownerPath);assert.equal(p.history.length,1);assert.equal(p.eligible,true);assert.equal(p.worker_downloads_enabled,false)
 // A new epoch is an internal source marker, not a workflow dependency. An
 // older runtime's schema-probing draft guard must still allow a new untouched
 // order created under this release to be read/edited after rollback.
 const salesRole=(await f.post(201,'/custom-access/roles',{name:'Synthetic draft',grants:[{id:'sales.orders.read',scope:'own'},{id:'sales.orders.create',scope:'own'},{id:'sales.orders.edit',scope:'own'},{id:'sales.contacts.read',scope:'all'}]})).role
 const salesAccount=(await f.post(201,'/custom-access/accounts',{name:'Synthetic sales',email:'art-draft-regression@example.test',password:f.pass,role_id:salesRole.id,department_codes:[]})).account
 const seller=await f.loginMember(salesAccount.email),customer=await f.post(200,'/contacts',{name:'Synthetic draft customer'})
 const contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(customer.id).contact_uid
 const newOrder=(await f.post(201,'/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'Synthetic draft from new runtime',due_date:'2027-01-15',notes:'',line_sizes:[{catalog_variant_id:f.variant.id,sku:f.variant.sku,sizes:{M:2},description:'Synthetic'}]},seller)).order
 const draftPath='/custom-workspace/orders/'+newOrder.order_uid+'/draft',draftId=f.db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(newOrder.order_uid).job_id
 assert(f.db.prepare('SELECT revision FROM task_artwork_source_epochs WHERE source_job_key=?').get(draftId).revision>0)
 const draft=await f.get(draftPath,seller);assert.equal(draft.title,'Synthetic draft from new runtime')

 await f.request(200,'PATCH','/custom-access/roles/'+f.role.id,{revision:f.role.revision,name:f.role.name,grants:[f.work,f.spec,{id:'production.tasks.artwork.read',scope:'own'}]})
 const worker=await f.loginMember(f.actor.email)
 await f.request(409,'GET',path,undefined,worker)
 await f.post(201,ownerPath,f.body(p))
 const file=(await f.get(path,worker)).files[0]
 const data=await fetch(f.server.base+'/api'+path+'/files/'+file.uid,{headers:{Cookie:worker}})
 assert.equal(data.status,200);assert.deepEqual(Buffer.from(await data.arrayBuffer()),f.cut)
 const before=f.db.prepare('SELECT revision FROM task_artwork_source_epochs WHERE source_job_key=?').get(f.job.id)?.revision??0
 await f.restart(true)
 await f.request(403,'GET',path,undefined,worker)
 await f.request(403,'GET',path+'/files/'+file.uid,undefined,worker)
 const oldDraft=await f.get(draftPath,seller);assert.equal(oldDraft.revision,draft.revision)
 const changedDraft=(await f.request(200,'PUT',draftPath,{revision:oldDraft.revision,title:'Synthetic edit on previous runtime',due_date:oldDraft.due_date,notes:oldDraft.notes},seller)).data
 assert.notEqual(changedDraft.revision,oldDraft.revision);assert.equal(changedDraft.title,'Synthetic edit on previous runtime')
 // Older runtime still cannot evade the current schema's change latch.
 await f.request(200,'PUT','/jobs/'+f.job.id,{title:'Synthetic temporarily changed on old runtime'})
 await f.request(200,'PUT','/jobs/'+f.job.id,{title:f.job.title})
 assert((f.db.prepare('SELECT revision FROM task_artwork_source_epochs WHERE source_job_key=?').get(f.job.id)?.revision??0)>before)
 await f.restart()
 await f.request(200,'GET',path.replace('/artwork','/specification'),undefined,worker)
 await f.request(409,'GET',path,undefined,worker)
 await f.request(409,'GET',path+'/files/'+file.uid,undefined,worker)
 const fresh=await f.get(ownerPath);assert.equal(fresh.eligible,true);assert.equal(fresh.worker_downloads_enabled,false)
 await f.post(201,ownerPath,f.body(fresh))
 const later=(await f.get(path,worker)).files[0];assert.notEqual(later.uid,file.uid)
 await f.request(404,'GET',path+'/files/'+file.uid,undefined,worker)
 const next=await fetch(f.server.base+'/api'+path+'/files/'+later.uid,{headers:{Cookie:worker}});assert.equal(next.status,200);assert.deepEqual(Buffer.from(await next.arrayBuffer()),f.cut)
 // Older owner-only binding written after rollback must also require a new review.
 await f.restart(true)
 await f.request(400,'GET','/custom-access') // unknown newer grant fails closed on legacy menu
 await f.request(200,'PATCH','/custom-access/roles/'+f.role.id,{revision:f.role.revision+1,name:f.role.name,grants:[f.work,f.spec]})
 const oldReview=await f.get(ownerPath);assert.equal(oldReview.eligible,true);await f.post(201,ownerPath,f.body(oldReview))
 await f.restart()
 const newRole=(await f.get('/custom-access')).roles.find(r=>r.id===f.role.id)
 await f.request(200,'PATCH','/custom-access/roles/'+newRole.id,{revision:newRole.revision,name:newRole.name,grants:[f.work,f.spec,{id:'production.tasks.artwork.read',scope:'own'}]})
 const renewed=await f.loginMember(f.actor.email)
 await f.request(409,'GET',path,undefined,renewed)
 assert.equal((await f.get(ownerPath)).history.length,4)
 assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual 07e→download→07e→download: old reviews never serve; old runtime denies new endpoints and retains epoch; return to prior source cannot revive binding; re-review enabled; later old-format review fails closed.')
}finally{await f.close()}
