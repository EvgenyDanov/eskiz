import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {initCustomSalesOrdersSchema} from '../lib/custom-sales-orders-schema.mjs'

test('sales access identity migration never infers responsibility, history survives old binary deletion and ID reuse',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE jobs(id INTEGER PRIMARY KEY,job_number TEXT UNIQUE,assigned_to TEXT); INSERT INTO jobs VALUES(1,'JOB-A','A'),(2,'JOB-B','B');")
  initCustomSalesOrdersSchema(db)
  const ids=db.prepare('SELECT * FROM sales_order_identities ORDER BY job_id').all()
  assert.equal(ids.length,2);assert.notEqual(ids[0].order_uid,ids[1].order_uid)
  assert.equal(db.prepare('SELECT count(*) n FROM sales_order_responsibility').get().n,0)
  initCustomSalesOrdersSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM sales_order_identities ORDER BY job_id').all(),ids)
  const uid=ids[0].order_uid
  db.prepare("INSERT INTO sales_order_responsibility(order_uid,revision,department_code,actor_id,actor_name,changed_at) VALUES(?,1,'SALES',1,'Owner','fixture')").run(uid)
  assert.throws(()=>db.prepare('UPDATE sales_order_responsibility SET revision=3 WHERE order_uid=?').run(uid))
  assert.throws(()=>db.prepare('DELETE FROM sales_order_responsibility WHERE order_uid=?').run(uid))
  assert.throws(()=>db.prepare('UPDATE jobs SET job_number=? WHERE id=1').run('JOB-X'))
  assert.throws(()=>db.prepare('UPDATE jobs SET id=5 WHERE id=1').run())
  assert.throws(()=>db.prepare('DELETE FROM sales_order_identities WHERE job_id=1').run())
  assert.throws(()=>db.prepare('DELETE FROM sales_order_responsibility_events WHERE order_uid=?').run(uid))
  // Simulate older executable with no RBAC code and even disabled foreign keys.
  db.exec("PRAGMA foreign_keys=OFF; DELETE FROM jobs WHERE id=1; INSERT INTO jobs VALUES(1,'JOB-C','A');")
  assert.equal(db.prepare('SELECT count(*) n FROM sales_order_responsibility WHERE order_uid=?').get(uid).n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM sales_order_responsibility_events WHERE order_uid=?').get(uid).n,1)
  assert.notEqual(db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=1').get().order_uid,uid)
  db.exec("PRAGMA foreign_keys=ON; DELETE FROM jobs WHERE id=2; INSERT INTO jobs VALUES(2,'JOB-D','B');")
  assert.notEqual(db.prepare('SELECT order_uid FROM sales_order_identities WHERE job_id=2').get().order_uid,ids[1].order_uid)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{db.close()}
})
