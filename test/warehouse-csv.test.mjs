import test from 'node:test'
import assert from 'node:assert/strict'
import {csvText,csvQuantity,csvTable,amount,WAREHOUSE_CSV_LIMITS} from '../lib/warehouse-csv.mjs'
test('warehouse CSV quotes spreadsheet formulas after leading invisible or normalized characters; quantities are exact',()=>{
 for(const s of ['=1+1','+1','-2+3','@SUM(A1)','  =1','\t=1','\r@cmd','\u200b=1','\ufeff+1','＝SUM(A1)','\u00a0＠SUM(A1)'])assert.equal(csvText(s),'"\''+s+'"')
 assert.equal(csvText('000123'),'"000123"')
 assert.equal(csvText('a;b"c'),'"a;b""c"')
 assert.equal(csvQuantity(0,3,'ru'),'0,000')
 assert.equal(csvQuantity(1,3,'en'),'0.001')
 assert.equal(csvQuantity(-1,3,'ru'),'-0,001')
 assert.equal(csvQuantity(1e12,3,'en'),'1000000000.000')
 assert.equal(csvQuantity(null,3,'en'),'')
 assert.throws(()=>csvQuantity(1.2,3,'en'))
 const b=csvTable(['SKU','Qty'],[['000123',amount(0,3)],['=HYPERLINK("https://example.test")',amount(null,3)]],'ru')
 assert.deepEqual([...b.subarray(0,3)],[239,187,191]);assert.equal(b.toString(),'\ufeff"SKU";"Qty"\r\n"000123";"0,000"\r\n"\'=HYPERLINK(""https://example.test"")";\r\n')
 assert.throws(()=>csvTable(['x'],Array.from({length:WAREHOUSE_CSV_LIMITS.rows+1},()=>['x']),'en'),e=>e.status===413)
 assert.throws(()=>csvTable(['x'],[['a'.repeat(WAREHOUSE_CSV_LIMITS.bytes)]],'en'),e=>e.status===413)
})
