import test from 'node:test'
import assert from 'node:assert/strict'
import {pricebookRevisions,validRevision} from '../lib/pricebook-revisions.mjs'
test('rate revision scopes to one service and matrix to rates/bands/its own cells',()=>{
 const raw={services:{Embroidery:{base:123.45,setup:{note:'keep',fee:7}}},matrices:{Embroidery:{'12|1000':9.2},'Screen Print':{'12|1':8.9}},bands:[{min:1,factor:1}]}
 const base=pricebookRevisions(raw)
 assert(validRevision(base.rate('Embroidery')));assert(validRevision(base.matrix('Embroidery')))
 const other=pricebookRevisions({...raw,services:{...raw.services,'Screen Print':{base:9}}})
 assert.equal(other.rate('Embroidery'),base.rate('Embroidery'));assert.equal(other.matrix('Embroidery'),base.matrix('Embroidery'))
 const rates=pricebookRevisions({...raw,services:{...raw.services,Embroidery:{...raw.services.Embroidery,base:123.46}}})
 assert.notEqual(rates.rate('Embroidery'),base.rate('Embroidery'));assert.notEqual(rates.matrix('Embroidery'),base.matrix('Embroidery'))
 const cells=pricebookRevisions({...raw,matrices:{...raw.matrices,Embroidery:{'12|1000':4.8}}})
 assert.equal(cells.rate('Embroidery'),base.rate('Embroidery'));assert.notEqual(cells.matrix('Embroidery'),base.matrix('Embroidery'))
 assert.equal(cells.matrix('Screen Print'),base.matrix('Screen Print'))
 const bands=pricebookRevisions({...raw,bands:[{min:1,factor:1},{min:15,factor:0.9}]})
 assert.notEqual(bands.bands,base.bands);assert.notEqual(bands.matrix('Screen Print'),base.matrix('Screen Print'));assert.equal(bands.rate('Embroidery'),base.rate('Embroidery'))
 assert.equal(pricebookRevisions(JSON.stringify(raw)).matrix('Embroidery'),base.matrix('Embroidery'))
 assert.equal(pricebookRevisions({services:{Embroidery:{setup:{fee:7,note:'keep'},base:123.45}},matrices:raw.matrices,bands:raw.bands}).rate('Embroidery'),base.rate('Embroidery'))
 assert.equal(base.rate('Absent custom service'),null);assert.equal(base.rate('constructor'),null)
})
