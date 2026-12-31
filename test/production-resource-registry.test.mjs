import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {initDepartmentRegistrySchema} from '../lib/department-registry.mjs'
import {initProductionResourceSchema} from '../lib/production-resource-registry.mjs'
test('additive resource migration preserves existing department rows and enforces immutable history',()=>{
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON')
 try{
  initDepartmentRegistrySchema(db)
  db.prepare("INSERT INTO department_registry(code,name,route_department_id) VALUES('dept','Actual name','route')").run()
  const before=db.prepare('SELECT * FROM department_registry').all()
  initProductionResourceSchema(db);initProductionResourceSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM department_registry').all(),before)
  assert.equal(db.prepare('SELECT count(*) n FROM production_resource_current').get().n,0)
  db.exec("INSERT INTO production_resource_registry VALUES('press-1','dept','equipment')")
  const revision=db.prepare('INSERT INTO production_resource_versions VALUES(?,?,?,?,?,?,?,?,?,?)')
  revision.run('press-1',1,'Actual press',0,'Create',1,'Manager','2026-01-01 10:00:00','request-1','a'.repeat(64))
  assert.throws(()=>db.exec("DELETE FROM production_resource_registry WHERE code='press-1'"),/immutable/)
  assert.throws(()=>db.exec("UPDATE production_resource_registry SET kind='workplace' WHERE code='press-1'"),/immutable/)
  assert.throws(()=>db.exec("UPDATE production_resource_versions SET name='Other'"),/immutable/)
  assert.throws(()=>db.exec('DELETE FROM production_resource_versions'),/immutable/)
  assert.throws(()=>db.exec("UPDATE department_registry SET archived=1 WHERE code='dept'"),/Archive active resources/)
  assert.throws(()=>revision.run('press-1',3,'Gap',0,'Skip',1,'Manager','2026-01-01 10:00:00','request-3','a'.repeat(64)),/mismatch/)
  revision.run('press-1',2,'Actual press',1,'Archive',1,'Manager','2026-01-01 10:00:00','request-2','a'.repeat(64))
  assert.throws(()=>revision.run('press-1',3,'Revive',0,'Revive',1,'Manager','2026-01-01 10:00:00','request-3','a'.repeat(64)),/mismatch/)
  db.exec("UPDATE department_registry SET archived=1 WHERE code='dept'")
  assert.throws(()=>db.exec("INSERT INTO production_resource_registry VALUES('press-2','dept','equipment')"),/Active department required/)
  initProductionResourceSchema(db)
  assert.equal(db.prepare('SELECT archived FROM production_resource_current').get().archived,1)
  assert.equal(db.prepare('SELECT count(*) n FROM production_resource_versions').get().n,2)
 }finally{db.close()}
})
