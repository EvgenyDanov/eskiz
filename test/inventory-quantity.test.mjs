import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { parseMinor, minorText } from '../public/js/shared/inventory-quantity.js'
test('decimal inventory quantities are fixed point and unknown is never zero',()=>{
 assert.equal(parseMinor('12,345',3),12345);assert.equal(parseMinor('0.010',3),10);assert.equal(parseMinor('0',3),0);assert.equal(parseMinor('1',0),1);assert.equal(parseMinor('1000000000',3),1000000000000);assert.equal(minorText(12345,3,','),'12,345');assert.equal(minorText(-501,2,','),'-5,01');assert.equal(minorText(0,3),'0');assert.equal(minorText(null,3),null)
 for(const val of ['','-1','1e3','1.2345','1000000000.001','1 000','0.','1,2.3','Infinity'])assert.equal(parseMinor(val,3),null)
 assert.equal(parseMinor('2.5',0),null);assert.equal(parseMinor('1',4),null)
})
