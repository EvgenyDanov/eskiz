import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {initCustomSalesContactsSchema} from '../lib/custom-sales-contacts-schema.mjs'
test('contact migration is assignment-neutral; old executable deletion/ID reuse cannot transfer access, audit is immutable',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE contacts(id INTEGER PRIMARY KEY,name TEXT); INSERT INTO contacts VALUES(1,'Synthetic A'),(2,'Synthetic B');")
  initCustomSalesContactsSchema(db)
  const ids=db.prepare('SELECT * FROM sales_contact_identities ORDER BY contact_id').all()
  assert.equal(ids.length,2);assert.notEqual(ids[0].contact_uid,ids[1].contact_uid)
  assert.equal(db.prepare('SELECT count(*) n FROM sales_contact_responsibility').get().n,0)
  initCustomSalesContactsSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM sales_contact_identities ORDER BY contact_id').all(),ids)
  const uid=ids[0].contact_uid
  db.prepare("INSERT INTO sales_contact_responsibility(contact_uid,revision,department_code,actor_id,actor_name,changed_at) VALUES(?,1,'SALES',1,'Owner','fixture')").run(uid)
  assert.throws(()=>db.prepare('UPDATE sales_contact_responsibility SET revision=3 WHERE contact_uid=?').run(uid))
  assert.throws(()=>db.prepare('DELETE FROM sales_contact_responsibility WHERE contact_uid=?').run(uid))
  assert.throws(()=>db.prepare('UPDATE contacts SET id=5 WHERE id=1').run())
  assert.throws(()=>db.prepare('DELETE FROM sales_contact_identities WHERE contact_id=1').run())
  assert.throws(()=>db.prepare('DELETE FROM sales_contact_responsibility_events WHERE contact_uid=?').run(uid))
  db.exec("UPDATE contacts SET name='Renamed' WHERE id=1")
  assert.equal(db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=1').get().contact_uid,uid)
  db.exec("PRAGMA foreign_keys=OFF; DELETE FROM contacts WHERE id=1; INSERT INTO contacts VALUES(1,'Replacement');")
  assert.equal(db.prepare('SELECT count(*) n FROM sales_contact_responsibility WHERE contact_uid=?').get(uid).n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM sales_contact_responsibility_events WHERE contact_uid=?').get(uid).n,1)
  assert.notEqual(db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=1').get().contact_uid,uid)
  db.exec("PRAGMA foreign_keys=ON; DELETE FROM contacts WHERE id=2; INSERT INTO contacts VALUES(2,'Replacement B');")
  assert.notEqual(db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=2').get().contact_uid,ids[1].contact_uid)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{db.close()}
})
