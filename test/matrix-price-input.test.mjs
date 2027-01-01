import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseMatrixPrice} from '../public/js/shared/matrix-price-input.js'
test('matrix direct entry accepts comma and point without silently moving decimal digits',()=>{
 for(const [text,expected] of [['12,50',12.5],['12.50',12.5],['0,01',.01],['.5',.5],[',25',.25],[' 00012,05 ',12.05],['90',90],['0',0],['0,00',0],['',''],['  ','']])assert.equal(parseMatrixPrice(text),expected,text)
})
test('matrix entry rejects ambiguous separators, expressions, negative/invalid and unsafe cents',()=>{
 for(const text of [null,undefined,12.5,'1,234','1.234','1,000.01','1.000,01','1 234','1\u00a0234','12,','12.','-12,50','+1','1e3','1/2','1.2.3','12,5,0','12₽','hello','NaN','Infinity','90071992547409.99','9999999999999999999999999'])assert.equal(parseMatrixPrice(text),null,text)
})
