import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {initCustomAccessControl,createCustomAccess} from '../lib/custom-access-control.mjs'

test('own work authorization holds control write lock until command returns; changed grant and stale session fail closed',()=>{
 const root=mkdtempSync(join(tmpdir(),'eskiz-work-lock-')),file=join(root,'control.db')
 const db=new DatabaseSync(file),second=new DatabaseSync(file),prior=process.env.ESKIZ_CUSTOM_ACCESS_PILOT,priorAuth=process.env.PSC_AUTH
 try{
  db.exec(`PRAGMA journal_mode=WAL;CREATE TABLE tenants(id INTEGER PRIMARY KEY);
  CREATE TABLE members(id INTEGER PRIMARY KEY,tenant_id INTEGER REFERENCES tenants(id),role TEXT,status TEXT,password_hash TEXT,scoped_epoch INTEGER DEFAULT 0,name TEXT,email TEXT);
  CREATE TABLE member_profiles(member_id INTEGER PRIMARY KEY REFERENCES members(id));
  CREATE TABLE sessions(member_id INTEGER,tenant_id INTEGER);
  CREATE TABLE password_resets(member_id INTEGER,used_at TEXT);
  INSERT INTO tenants VALUES(1);
  INSERT INTO members(id,tenant_id,role,status,password_hash,name,email) VALUES(1,1,'owner','active','dummy','Owner','owner@test');
  INSERT INTO members(id,tenant_id,role,status,password_hash,name,email) VALUES(2,1,'custom','custom_active','dummy','Worker','worker@test');`)
  second.exec('PRAGMA busy_timeout=0')
  initCustomAccessControl(db)
  process.env.PSC_AUTH='1'
  process.env.ESKIZ_CUSTOM_ACCESS_PILOT='1'
  const first=createCustomAccess(db),other=createCustomAccess(second),actor={id:1}
  const role=first.createRole(1,actor,{name:'Work',grants:[{id:'production.tasks.work',scope:'own'}]}).role
  first.bindNew(1,actor,2,{role_id:role.id,department_codes:[]},[])
  let ran=0
  const revoke=()=>other.updateRole(1,actor,role.id,{revision:role.revision,name:'No work',grants:[]})
  const result=first.withWorkAccess(1,2,()=>true,identity=>{
   assert.match(identity,/^[a-f0-9]{32}$/)
   assert.throws(revoke,/database is locked/)
   ran++
   return 'committed canonical command'
  })
  assert.equal(result,'committed canonical command')
  assert.throws(()=>first.withWorkAccess(1,2,()=>false,()=>ran++),e=>e.code==='custom_access_forbidden')
  revoke()
  assert.throws(()=>first.withWorkAccess(1,2,()=>true,()=>ran++),e=>e.code==='custom_access_forbidden')
  assert.equal(ran,1)
  assert.equal(first.workIdentity(1,2),null)
  const readRole=first.updateRole(1,actor,role.id,{revision:role.revision+1,name:'Cells only',grants:[{id:'warehouse.cells.read',scope:'all'}]}).role
  assert.deepEqual(first.withWarehouseAccess(1,2,()=>true,'read',x=>x),{work:false})
  assert.throws(()=>first.withWarehouseAccess(1,2,()=>true,'work',()=>ran++),e=>e.code==='custom_access_forbidden')
  const workRole=first.updateRole(1,actor,role.id,{revision:readRole.revision,name:'Address work',grants:[{id:'warehouse.address.work',scope:'all'}]}).role
  const stop=()=>other.updateRole(1,actor,workRole.id,{revision:workRole.revision,name:'No address work',grants:[]})
  assert.deepEqual(first.withWarehouseAccess(1,2,()=>true,'work',x=>{assert.throws(stop,/database is locked/);return x}),{work:true})
  stop()
  assert.throws(()=>first.withWarehouseAccess(1,2,()=>true,'work',()=>ran++),e=>e.code==='custom_access_forbidden')
  assert.throws(()=>first.withWarehouseAccess(1,2,()=>false,'read',()=>ran++),e=>e.code==='custom_access_forbidden')
  assert.equal(ran,1)
  const noAddress=first.summary(1).roles.find(r=>r.id===role.id)
  const deptRole=first.updateRole(1,actor,role.id,{revision:noAddress.revision,name:'Department leader',grants:[{id:'production.tasks.assign',scope:'department'}]}).role
  const stopDepartment=()=>other.updateRole(1,actor,deptRole.id,{revision:deptRole.revision,name:'No assignment',grants:[]})
  const scope=first.withDepartmentAssignAccess(1,2,()=>true,a=>{assert.throws(stopDepartment,/database is locked/);return a})
  assert.deepEqual(scope,{scope:'department',department_codes:[]})
  stopDepartment()
  assert.throws(()=>first.withDepartmentAssignAccess(1,2,()=>true,()=>ran++),e=>e.code==='custom_access_forbidden')
  assert.throws(()=>first.withDepartmentAssignAccess(1,2,()=>false,()=>ran++),e=>e.code==='custom_access_forbidden')
  assert.equal(ran,1)
  const noDept=first.summary(1).roles.find(r=>r.id===role.id)
  const contactRole=first.updateRole(1,actor,role.id,{revision:noDept.revision,name:'Create contact',grants:[{id:'sales.contacts.create',scope:'own'},{id:'sales.contacts.read',scope:'own'}]}).role
  const stopContact=()=>other.updateRole(1,actor,contactRole.id,{revision:contactRole.revision,name:'No contact',grants:[]})
  const resultContact=first.withSalesContactCreateAccess(1,2,()=>true,(a,uid)=>{assert.throws(stopContact,/database is locked/);return uid})
  assert.match(resultContact,/^[a-f0-9-]{36}$/)
  stopContact()
  assert.throws(()=>first.withSalesContactCreateAccess(1,2,()=>true,()=>ran++),e=>e.code==='custom_access_forbidden')
  assert.throws(()=>first.withSalesContactCreateAccess(1,2,()=>false,()=>ran++),e=>e.code==='custom_access_forbidden')
  assert.equal(ran,1)
 }finally{if(prior===undefined)delete process.env.ESKIZ_CUSTOM_ACCESS_PILOT;else process.env.ESKIZ_CUSTOM_ACCESS_PILOT=prior;if(priorAuth===undefined)delete process.env.PSC_AUTH;else process.env.PSC_AUTH=priorAuth;second.close();db.close();rmSync(root,{recursive:true,force:true})}
})
