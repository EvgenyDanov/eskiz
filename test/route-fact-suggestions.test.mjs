import test from 'node:test'
import assert from 'node:assert/strict'
import {variantFactKey,variantFactName,suggestRouteFact} from '../public/js/shared/route-facts.js'
test('route facts use only exact namespaced source and declared type/value',()=>{
 const c={variantParameters:{size:'5','Цвет':'Синий',method:'DTF'},positionEligible:true,position:{sku:'A',decoration:'DTF',color:'Синий',garment_color:'Белый',qty:5,sizes:{M:5,L:0}}}
 assert.deepEqual(suggestRouteFact('variant.size',[5],c),{source:'variant',field:'size',value:'5',matched:false})
 assert.deepEqual(suggestRouteFact('variant.size',['5'],c),{source:'variant',field:'size',value:'5',matched:true})
 const key=variantFactKey('Цвет')
 assert.equal(variantFactName(key),'Цвет')
 assert.deepEqual(suggestRouteFact(key,['Синий'],c),{source:'variant',field:'Цвет',value:'Синий',matched:true})
 assert.equal(suggestRouteFact('method',['DTF'],c),null)
 assert.equal(suggestRouteFact('variant.Method',['DTF'],c),null)
 assert.equal(suggestRouteFact('spec.method',['DTF'],c),null)
 assert.equal(suggestRouteFact('spec.color',['синий'],c).matched,false)
 assert.equal(suggestRouteFact('spec.qty',['5'],c).matched,false)
 assert.equal(suggestRouteFact('spec.qty',[5],c).matched,true)
 assert.equal(suggestRouteFact('spec.size',['M'],c).matched,true)
 assert.equal(suggestRouteFact('spec.garment_color',['Белый'],c).matched,true)
 assert.equal(suggestRouteFact('spec.color',['Синий'],{...c,positionEligible:false}),null)
 assert.equal(suggestRouteFact('spec.size',['M'],{...c,position:{...c.position,sizes:{M:1,L:4}}}),null)
 assert.equal(suggestRouteFact('spec.color',[null],{...c,position:{...c.position,color:null}}),null)
 assert.equal(suggestRouteFact('variant.size',[true],{...c,variantParameters:{size:true}}),null)
 assert.equal(variantFactName('variant64:%%%'),null)
 assert.equal(variantFactKey('Я'.repeat(60)),null)
 assert.equal(variantFactKey(' size '),null)
})
