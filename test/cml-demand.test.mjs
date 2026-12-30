import test from 'node:test'
import assert from 'node:assert/strict'
import { grossDemand } from '../public/js/shared/cml-demand.js'
test('shared base is grouped without merging designs or including completed work',()=>{
 const jobs=[{id:1,status:'active',garment:'white oversized',sizes:'{"M":24,"L":36}'},{id:2,status:'active',garment:'white oversized',sizes:'{"M":16,"L":24}'},{id:3,status:'complete',garment:'white oversized',sizes:'{"M":9}'}]
 const d=grossDemand(jobs)
 assert.deepEqual(d.groups,[{article:'white oversized',sizes:[['M',40],['L',60]],count:100,jobs:[1,2]}])
 assert.deepEqual(d.unknown,[])
})
test('multiline jobs use own garments; unparsed and unlabelled quantities are flagged',()=>{
 const d=grossDemand([{id:1,status:'active',garment:'not the article',sizes:'{"M":100}',line_sizes:JSON.stringify([{garment:'mug',sizes:{OS:12}},{garment:'tee',sizes:{M:2,L:3}}])},{id:2,status:'active',garment:'other',sizes:'{}'},{id:3,status:'active',sizes:{M:3}}])
 assert.equal(d.groups.reduce((s,g)=>s+g.count,0),17)
 assert.deepEqual(d.unknown,[2,3])
})
