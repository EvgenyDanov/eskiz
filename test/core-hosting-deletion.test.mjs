import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHostingDeletion} from '../lib/hosting-deletion.mjs'
import {createHostingCheckouts} from '../lib/hosting-checkouts.mjs'
import {createPlatformBillingClient,setPlatformCredentials} from '../lib/billing.mjs'

test('historical hosting account cannot provoke a provider read or data deletion in core; never-billed shop can be deleted', async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close())
 db.exec(`CREATE TABLE tenants(id INTEGER PRIMARY KEY,slug TEXT,owner_email TEXT,plan TEXT,plan_tier TEXT,subscription_status TEXT,stripe_customer_id TEXT,stripe_subscription_id TEXT,hosting_revision INTEGER DEFAULT 0);
 INSERT INTO tenants VALUES(1,'old','old@example.test','paid','everything','canceled','cus_fixture','sub_fixture',0);
 INSERT INTO tenants VALUES(2,'local','local@example.test','trial','everything','trialing',NULL,NULL,0);`)
 let requests=0
 const oldFetch=globalThis.fetch
 globalThis.fetch=async()=>{requests++;throw Error('Network forbidden')}
 t.after(()=>{globalThis.fetch=oldFetch;setPlatformCredentials({secret:''})})
 setPlatformCredentials({secret:'sk_test_synthetic'})
 assert.throws(()=>createPlatformBillingClient(),{code:'optional_module_disabled'})
 const checkouts=createHostingCheckouts(db)
 const manager=createHostingDeletion(db,{checkouts,finalize:(id,token,evidence)=>{
  db.exec('BEGIN IMMEDIATE')
  try{manager.authorizeCommit(id,token,evidence);db.prepare('DELETE FROM tenants WHERE id=?').run(id);db.exec('COMMIT')}
  catch(e){db.exec('ROLLBACK');throw e}
  return {ok:true}
 }})
 await assert.rejects(manager.remove(1),{code:'hosting_deletion_review'})
 assert.equal(db.prepare('SELECT stripe_customer_id FROM tenants WHERE id=1').get().stripe_customer_id,'cus_fixture')
 assert.equal(requests,0)
 assert.deepEqual(await manager.remove(2),{ok:true})
 assert.equal(db.prepare('SELECT id FROM tenants WHERE id=2').get(),undefined)
 assert.equal(requests,0)
})
