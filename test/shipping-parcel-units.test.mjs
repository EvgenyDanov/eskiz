import test from 'node:test'
import assert from 'node:assert/strict'
import { parcelEditor } from '../public/js/shared/shipping-parcel.js'

test('parcel metric fields preserve exact canonical defaults when unchanged and only convert edited values',()=>{
 const p={weight_lb:1.3,weight_oz:5.7,length:12.3,width:6.7,height:5.6}
 const u=parcelEditor('ru-RU','ru'); assert.equal(u.metric,true)
 const values=u.fields(p);assert.deepEqual(u.read(values,p),p)
 assert.equal(values.length,'31,242');assert.equal(values.weight_kg,'0,751')
 const next=u.read({...values,weight_kg:'1,5',length:'20,32'},p)
 assert.equal(next.weight_lb,3); assert.equal(next.weight_oz,4.9); assert.equal(next.length,8);assert.equal(next.width,p.width)
 for(const value of ['abc','-2','1,2.3','1e9'])assert.throws(()=>u.read({...values,weight_kg:value},p))
 assert.equal(u.read({...values,weight_kg:'',height:''},p).height,0)
 assert.equal(parcelEditor('ru-RU','en').metric,true)
 assert.equal(parcelEditor('en-US','ru').metric,true)
 const imperial=parcelEditor('en-US','en');assert.equal(imperial.metric,false);assert.deepEqual(imperial.fields(p),p)
 assert.deepEqual(imperial.read({weight_lb:'2',weight_oz:'3',length:'4',width:'5',height:'6'}),{weight_lb:'2',weight_oz:'3',length:'4',width:'5',height:'6'})
})
