import test from 'node:test'
import assert from 'node:assert/strict'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

test('global lookup finds literal Cyrillic, phone and job identifiers within the authorized tenant', {timeout:120_000}, async()=>{
 const f=await makeStatsFixture()
 try{
  const c=f.db.prepare('INSERT INTO contacts(name,company,phone) VALUES(?,?,?)').run('Ёжик ГЛОБАЛЬНЫЙ','ООО ГЛОБАЛЬНЫЙ ВАСИЛЁК','+7 (921) 355-22-17').lastInsertRowid
  const wildcard=f.db.prepare('INSERT INTO contacts(name) VALUES(?)').run('Глобальная буквальная %_ метка').lastInsertRowid
  const normal=f.db.prepare('INSERT INTO contacts(name) VALUES(?)').run('Глобальная буквальная АБ метка').lastInsertRowid
  const j=f.db.prepare("INSERT INTO jobs(job_number,title,status,stage,contact_id) VALUES('UX-ГЛОБАЛЬНЫЙ','ШЁЛКОВАЯ майка','active','art_approval',?)").run(c).lastInsertRowid
  const snapshot=()=>JSON.stringify(['contacts','jobs','estimates','invoices','payments','opportunities'].map(table=>f.db.prepare('SELECT * FROM '+table+' ORDER BY id').all()))
  const before=snapshot()
  const lookup=(q,cookie=f.owner)=>f.req('/search?'+new URLSearchParams({q}),undefined,cookie)
  for(const q of ['ёжик глобальный','ЁЖИК','василёк']){
   const r=await lookup(q);assert.equal(r.status,200);assert(r.body.some(x=>x.type==='customer'&&x.id===Number(c)));assert(r.body.some(x=>x.type==='job'&&x.id===Number(j)))
  }
  for(const q of ['9213552217','355-22-17']){const r=await lookup(q);assert.equal(r.status,200);assert.deepEqual(r.body.filter(x=>x.type==='customer').map(x=>x.id),[Number(c)])}
  const job=(await lookup('ux-глобальный')).body.find(x=>x.type==='job')
  assert.equal(job.id,Number(j));assert.equal(job.href,'/jobs/'+j);assert.equal(job.state,'art_approval');assert.deepEqual(job.context,['UX-ГЛОБАЛЬНЫЙ','Ёжик ГЛОБАЛЬНЫЙ'])
  const matches=(await lookup('%_')).body;assert(matches.some(x=>x.id===Number(wildcard)&&x.type==='customer'));assert(!matches.some(x=>x.id===Number(normal)&&x.type==='customer'))
  assert.deepEqual((await lookup('шёлковая')).body.filter(x=>x.type==='job').map(x=>x.id),[Number(j)])
  assert.equal((await lookup('ёжик',null)).status,401)
  assert.deepEqual((await lookup('ёжик',f.foreign.cookie)).body,[])
  assert.equal((await lookup('ёжик',f.worker.cookie)).status,200)
  assert.deepEqual((await lookup('')).body,[])
  assert.equal((await lookup('x'.repeat(121))).status,400)
  assert.equal(snapshot(),before,'Search does not mutate any commercial records')
 }finally{await f.close()}
})
