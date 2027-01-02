import test from 'node:test'
import assert from 'node:assert/strict'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
test('conditional legacy rate, matrix, bands, import and delete writes preserve unrelated prices and refuse stale changes',async()=>{
 const f=await makeStatsFixture()
 try{
  const owner=f.owner,manager=f.manager.cookie
  const get=async(cookie=owner,path='/pricebook')=>f.expect(200,path,undefined,cookie)
  const write=async(method,body,cookie=owner,path='/pricebook')=>{
   const r=await fetch(f.server.base+'/api'+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,body:await r.json()}
  }
  const svc=(book,name)=>book.services.find(s=>s.name===name)
  const before=await get(),e=svc(before,'Embroidery'),s=svc(before,'Screen Print')
  const payload=(r,patch={})=>({axis:r.axis,base:r.base,perUnit:r.perUnit,unitSize:r.unitSize,minPerPiece:r.minPerPiece,pressFee:r.pressFee,setup:r.setup,...patch})
  const ownerWrite={services:{Embroidery:payload(e,{base:123.45})},expected:{services:{Embroidery:e.rate_revision}}}
  const staleWrite={services:{Embroidery:payload(e,{perUnit:17.25})},expected:{services:{Embroidery:e.rate_revision}}}
  const results=await Promise.all([write('PUT',ownerWrite),write('PUT',staleWrite,manager)])
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(results.find(r=>r.status===409).body.code,'pricebook_conflict')
  let current=await get(),cur=svc(current,'Embroidery')
  assert(cur.base===123.45&&cur.perUnit===e.perUnit||cur.base===e.base&&cur.perUnit===17.25)
  assert.deepEqual(svc(current,'Screen Print'),s)
  assert.equal((await write('PUT',{services:{'Screen Print':payload(s,{base:72})},expected:{services:{'Screen Print':s.rate_revision}}},manager)).status,200)
  assert.equal(svc(await get(),'Embroidery').rate_revision,cur.rate_revision)
  const path='/pricebook/matrix?service=Embroidery',mat=await get(owner,path),cell=mat.matrix.rows[0].qty+'|'+mat.matrix.cols[0]
  assert.equal((await write('PUT',{matrices:{Embroidery:{[cell]:15}},expected:{matrices:{Embroidery:mat.matrix_revision}}})).status,200)
  assert.equal((await write('PUT',{matrices:{Embroidery:{[cell]:18}},expected:{matrices:{Embroidery:mat.matrix_revision}}},manager)).status,409)
  const mat2=await get(owner,path);assert.equal(mat2.matrix.rows[0].cells[0],15);assert.notEqual(mat2.matrix_revision,mat.matrix_revision)
  assert.equal(svc(await get(),'Embroidery').rate_revision,cur.rate_revision)
  assert.equal((await write('PUT',{services:{Embroidery:payload(cur,{perUnit:19})},expected:{services:{Embroidery:cur.rate_revision}}})).status,200)
  assert.equal((await write('PUT',{matrices:{Embroidery:{[cell]:20}},expected:{matrices:{Embroidery:mat2.matrix_revision}}},manager)).status,409)
  const b1=await get(),screenMat=await get(owner,'/pricebook/matrix?service=Screen%20Print')
  const preview=await f.expect(200,'/pricebook/import',{service:'Screen Print',text:'Quantity,1,2\n13,25,30'},manager)
  assert.equal((await write('PUT',{bands:[...b1.bands,{min:99,factor:0.5}],expected:{bands:b1.bands_revision}})).status,200)
  const newer=await get()
  assert.equal((await write('PUT',{matrices:{'Screen Print':preview.cells},bands:preview.bands,expected:{matrices:{'Screen Print':screenMat.matrix_revision},bands:b1.bands_revision}},manager)).status,409)
  assert.deepEqual(await get(),newer)
  assert.equal((await write('PUT',{services:{'New service':{axis:'flat',base:12}},expected:{services:{'New service':null}}})).status,200)
  assert.equal((await write('PUT',{services:{'New service':{base:99}},expected:{services:{'New service':null}}},manager)).status,409)
  assert.equal((await write('PUT',{services:{'New service':{base:99}},expected:{services:{}}})).status,400)
  const book=await get(),newSvc=svc(book,'New service')
  assert.equal((await write('DELETE',undefined,manager,'/pricebook?name=New%20service&expected_revision='+e.matrix_revision)).status,409)
  assert.equal((await write('DELETE',undefined,manager,'/pricebook?name=New%20service&expected_revision='+newSvc.matrix_revision)).status,200)
  assert.equal((await write('PUT',{matrices:{Orphan:{'1|1':77}}})).status,200)
  assert.equal((await write('PUT',{services:{Orphan:{axis:'flat',base:12}},expected:{services:{Orphan:null}}})).status,409)
  assert.equal((await write('DELETE',undefined,manager,'/pricebook?name=Orphan')).status,200)
  assert.equal((await write('PUT',{services:{'Legacy client':{axis:'flat',base:21}}})).status,200)
  assert.equal((await write('DELETE',undefined,manager,'/pricebook?name=Legacy%20client')).status,200)
  const preserved=await get()
  assert.equal((await write('PUT',{services:{Embroidery:payload(svc(preserved,'Embroidery'),{base:1})},expected:{services:{Embroidery:svc(preserved,'Embroidery').rate_revision}}},f.worker.cookie)).status,403)
  const foreign=await get(f.foreign.cookie),fsvc=svc(foreign,'Embroidery')
  assert.equal((await write('PUT',{services:{Embroidery:payload(fsvc,{base:444})},expected:{services:{Embroidery:fsvc.rate_revision}}},f.foreign.cookie)).status,200)
  assert.deepEqual(await get(),preserved)
 }finally{await f.close()}
})
