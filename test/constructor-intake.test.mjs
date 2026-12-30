import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {tenantStore} from '../lib/db.mjs'
import {initConstructorIntakeSchema} from '../lib/constructor-intake-schema.mjs'
import {saveConstructorIntake,listConstructorIntake,CONSTRUCTOR_INTAKE_LIMITS} from '../lib/constructor-intake.mjs'
const source=readFileSync(new URL('./fixtures/constructor-manifest-v1.synthetic.json',import.meta.url))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const actor={id:1,name:'Fixture manager'}
const label='fixture-source'
const fixture=()=>{const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON;CREATE TABLE schema_migrations(name TEXT PRIMARY KEY)');initConstructorIntakeSchema(db);return db}
const save=(bytes=source,sourceLabel=label)=>saveConstructorIntake(bytes,sourceLabel,sha(bytes),'true',actor)

test('bounded queue pagination and count includes archived/old entries; identical replay succeeds at capacity',()=>{
  const db=fixture()
  try{tenantStore.run({db},()=>{
    let first
    for(let i=0;i<CONSTRUCTOR_INTAKE_LIMITS.requests;i++){
      const m=JSON.parse(source);m.orderId=i+1
      const bytes=Buffer.from(JSON.stringify(m))
      const r=save(bytes)
      if(!i)first={uid:r.request.uid,bytes}
    }
    const page=listConstructorIntake()
    assert.equal(page.items.length,30);assert.equal(page.items[0].source_order_id,200);assert(page.next_before)
    const next=listConstructorIntake({before:String(page.next_before)})
    assert.equal(next.items[0].source_order_id,170)
    assert.throws(()=>save(source,'other-source'),e=>e.code==='constructor_intake_capacity')
    assert.equal(save(first.bytes).replayed,true);assert.equal(save(first.bytes).request.uid,first.uid)
    assert.equal(db.prepare('SELECT COUNT(*) n FROM constructor_intake_requests').get().n,CONSTRUCTOR_INTAKE_LIMITS.requests)
  })}finally{db.close()}
})
test('absolute byte budget includes source and projection; capacity stops unrelated new writes',()=>{
  const db=fixture()
  try{tenantStore.run({db},()=>{
    // Valid manifest with legal trailing whitespace: near the upload limit,
    // preserving its exact bytes. The projected JSON remains small.
    // Use real saves rather than injecting fake oversized rows.
    const raw=Buffer.concat([source,Buffer.alloc(4*1024*1024-source.length,32)])
    let count=0
    for(let i=0;i<16;i++){
      try{save(raw,'fixture-'+i);count++}catch(e){assert.equal(e.code,'constructor_intake_capacity');break}
    }
    assert.equal(count,15)
    assert(db.prepare('SELECT SUM(source_size+preview_size) AS n FROM constructor_intake_requests').get().n<=CONSTRUCTOR_INTAKE_LIMITS.storage_bytes)
    assert.equal(save(raw,'fixture-0').replayed,true)
  })}finally{db.close()}
})
