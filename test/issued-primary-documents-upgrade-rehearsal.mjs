// Run separately with a prior checkout. All DBs are disposable synthetic fixtures.
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {makePaperFixture,bodyFor} from './helpers/issued-primary-document-fixture.mjs'
if(!process.argv[2])throw Error('Provide previous runtime checkout')
const f=await makePaperFixture(resolve(process.argv[2]))
try{
 const o=await f.create(),r=(await f.req(200,'GET',o.path,undefined,f.a.cookie)).data,b=bodyFor(r),d=(await f.req(201,'POST',o.path,b,f.a.cookie)).data.document,oldRow=f.db.prepare('SELECT * FROM issued_primary_documents WHERE document_uid=?').get(d.document_uid)
 const expected=(await f.req(200,'GET',o.path+'/'+d.document_uid+'/print',undefined,f.a.cookie)).data
 await f.restart(true)
 // The previous runtime must not render or mutate this new document or generate
 // an alternate number; unknown capability fails closed in its custom desk.
 await f.req([401,403,404],'GET',o.path+'/'+d.document_uid+'/print',undefined,f.a.cookie)
 await f.req(404,'POST',o.legacy,b,f.legacyManager)
 assert.throws(()=>f.db.prepare('DELETE FROM jobs WHERE id=?').run(o.j.id),/UPD history/)
 const oldDump=(await f.req(200,'GET','/api/export/all.json',undefined,f.legacyManager)).data
 assert.equal(oldDump.tables.issued_primary_documents.length,1);assert.deepEqual(oldDump.tables.issued_primary_documents[0],{...oldRow})
 // Historical normal legacy activity for a different order does not corrupt register.
 await f.req(200,'POST','/api/jobs',{contact_id:f.contact.id,title:'A separate old-runtime order'},f.legacyManager)
 assert.deepEqual(f.db.prepare('SELECT * FROM issued_primary_documents WHERE document_uid=?').get(d.document_uid),oldRow)
 await f.restart(false)
 const same=(await f.req(200,'POST',o.path,b,f.a.cookie)).data;assert.equal(same.replayed,true);assert.equal(same.document.document_uid,d.document_uid)
 assert.equal((await f.req(200,'GET',o.path+'/'+d.document_uid+'/print',undefined,f.a.cookie)).data,expected)
 const second=await f.create(),next=(await f.req(200,'GET',second.path,undefined,f.a.cookie)).data;assert.notEqual(next.source.next_number,d.number)
 const made=(await f.req(201,'POST',second.path,bodyFor(next),f.a.cookie)).data.document;assert.equal(made.number,next.source.next_number)
 await f.restart(true);await f.restart(false)
 assert.equal(f.db.prepare('SELECT count(*) n FROM issued_primary_documents').get().n,2);assert.equal((await f.req(200,'GET',o.path+'/'+d.document_uid+'/print',undefined,f.a.cookie)).data,expected)
 console.log('Paper UPD old→new→old→new twice; export and exact print preserved, numbers survive; PASS')
}finally{await f.close()}
