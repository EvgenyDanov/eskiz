import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {validOrderCode} from '../lib/order-code.mjs'
import {configuredOrderTrackingOrigin} from '../lib/order-identity.mjs'
import {qrLabelSvg,qrRuns} from '../lib/qr.mjs'
import {makeIdentityFixture} from './helpers/order-identity-fixture.mjs'

test('public origin is explicit HTTPS, not office LAN/Host; graphic has real matrix with white quiet zone and escaped order number',()=>{
 for(const o of ['', 'http://example.com','https://127.0.0.1','https://[::1]','https://192.168.0.128','https://eskiz.local','https://localhost','https://localhost.evil.test','https://user:pw@example.com','https://example.com/path','https://example.com/?k=1','https://example.com/#fragment'])assert.equal(configuredOrderTrackingOrigin(o),null,o)
 assert.equal(configuredOrderTrackingOrigin('https://eskiz.example.com/'),'https://eskiz.example.com')
 assert.equal(configuredOrderTrackingOrigin('http://127.0.0.1:3333',{demoLoopback:true}),'http://127.0.0.1:3333')
 const value='JOB-TEST<&',svg=qrLabelSvg(value,value),medium=qrRuns(value),extra=qrRuns(value,{errorCorrectionLevel:'Q'}),{size,runs}=extra.size===medium.size?extra:medium
 assert.match(svg,/JOB-TEST&lt;&amp;<\/tspan>/);assert(!svg.includes('JOB-TEST<&'));assert.match(svg,new RegExp('width="'+(size+8)+'" height="'+(size+8)+'" fill="#fff"'))
 assert.match(svg,/rx="18" fill="#fff" stroke="#dce1e8"/)
 assert.match(svg,/data-qr-style="rounded"/)
 const path=/data-qr-style="rounded" d="([^"]+)"/.exec(svg)[1]
 assert(path.includes('M4 4h7v1h-7z'),'finder top edge is an exact seven-module square run')
 assert(path.includes(`M${size-3} 4h7v1h-7z`),'other finder top edge is exact')
 assert.match(path,/q(?:0|0\.18)/,'data modules round only the outer corners')
 assert(path.includes('M4 5h1v1h-1z'),'finder side stays square')

 assert.match(qrLabelSvg(value,value,{publicStatus:true}),/СТАТУС ЗАКАЗА/)
 const ordinary=qrLabelSvg('JOB-1009','JOB-1009');assert.match(ordinary,/font-size="40" font-weight="900"/)
 const origin='https://maker.repost32.ru',key='A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1V'
 const old=origin+'/p/order-status/'+'a'.repeat(32)+'?s=shop#k='+key,short=origin+'/p/o?s=shop#k='+key
 assert.equal(old.length-short.length,44)
 assert(qrRuns(short).size<qrRuns(old).size)
 assert.equal(qrRuns('JOB-1009').size,21)
 const width=svg=>Number(/<svg[^>]* width="(\d+)"/.exec(svg)[1])
 assert(width(qrLabelSvg(short,'JOB-1009',{publicStatus:true}))<width(qrLabelSvg('JOB-1009','JOB-1009')))
 assert.match(qrLabelSvg('JOB-1009','JOB-1009'),/СЛУЖЕБНЫЙ · НЕ ДЛЯ КЛИЕНТА/)

})

test('new manager order gets durable number and scoped customer QR exactly once; LAN and old/staff orders stay internal', {timeout:120000},async()=>{
 const f=await makeIdentityFixture()
 try{
  const structured=(title)=>({request_id:randomUUID(),contact_id:f.contact,title,line_sizes:[{description:'PRIVATE_SYNTHETIC_ART',sizes:{M:3}}]})
  const ep=j=>'/api/jobs/'+j.id+'/order-identity',track=j=>'/api/jobs/'+j.id+'/order-tracking'
  const data=structured('LAN order'),old=await f.expect(201,'/api/jobs/create/structured',data)
  const legacyOld=await f.expect(200,'/api/jobs',{contact_id:f.contact,title:'LAN draft'})
  for(const j of [old,legacyOld]){
   assert.match(j.job_number,/^JOB-/)
   const r=await f.req(ep(j));assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/)
   const i=await r.json();assert.equal(i.canonical_number,j.job_number);assert(validOrderCode(i.number));assert.equal(i.kind,'internal');assert.equal(i.public_url,null);assert.equal(i.public_available,false);assert.equal(i.public_state,'absent');assert(Buffer.from(i.qr.split(',')[1],'base64').toString().includes('aria-label="QR · '+i.number+'"'))
   assert.equal((await f.req(track(j),{action:'create',generation:0})).status,409)
  }
  assert.equal((await f.req(ep(old),undefined,null)).status,401)
  assert.equal((await f.req('/api/jobs/9000000/order-identity')).status,404)
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM order_tracking_links').get().n,0)
  await f.restart('https://192.168.0.128')
  const office=await f.expect(201,'/api/jobs/create/structured',structured('Private IP order'));assert.equal((await f.expect(200,ep(office))).kind,'internal')
  await f.restart('https://eskiz.example.com')
  const replay=await f.expect(200,'/api/jobs/create/structured',data);assert.equal(replay.job_number,old.job_number);assert.equal(replay.id,old.id);assert.equal(replay.replayed,true)
  assert.equal((await f.expect(200,ep(old))).public_state,'absent')
  const input=structured('Public order'),job=await f.expect(201,'/api/jobs/create/structured',input),draft=await f.expect(200,'/api/jobs',{contact_id:f.contact,title:'Public draft'}),staff=await f.expect(200,'/api/jobs',{contact_id:f.contact,title:'Staff draft'},f.staff)
  const a=await f.expect(200,ep(job)),b=await f.expect(200,ep(draft))
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM order_tracking_links').get().n,2)
  for(const i of [a,b]){
   assert.equal(i.kind,'public');assert.equal(i.public_state,'active');assert.equal(i.show_work_activity,false);const u=new URL(i.public_url);assert.equal(u.origin,'https://eskiz.example.com');assert.equal(u.hash,'');assert.equal(u.pathname,'/'+i.number);assert(validOrderCode(i.number))
   const svg=Buffer.from(i.qr.split(',')[1],'base64').toString();assert(svg.includes(i.number));assert(svg.includes('СТАТУС ЗАКАЗА'));assert(!svg.includes(i.public_url));assert(!svg.includes('PRIVATE_SYNTHETIC'))
   const p=await f.expect(200,'/p/order-code',{code:i.number},null)
   assert.deepEqual(Object.keys(p).sort(),['history','history_truncated','number','stage']);assert.equal(p.number,i.number);assert.equal(p.stage,'received');assert(!JSON.stringify(p).includes('PRIVATE_SYNTHETIC'))
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM order_tracking_work_scopes').get().n,0)
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM order_tracking_events').get().n,2)
  assert.equal((await f.expect(200,ep(job),undefined,f.staff)).kind,'unavailable');assert.equal((await f.expect(200,ep(staff))).public_state,'absent')
  const same=await f.expect(200,'/api/jobs/create/structured',input);assert.equal(same.job_number,job.job_number);assert.equal((await f.expect(200,ep(job))).public_url,a.public_url);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM order_tracking_events').get().n,2)
  // Deliberate revocation and expiry are never silently reissued; old link is inaccessible.
  await f.expect(200,track(job),{action:'revoke',generation:1})
  assert.equal((await f.expect(200,ep(job))).kind,'internal')
  const u=new URL(a.public_url);assert.equal((await f.req('/p/order-code',{code:a.number},null)).status,404)
  f.db.prepare('UPDATE order_tracking_links SET expires_at=? WHERE job_id=?').run('2020-01-01 00:00:00',draft.id)
  assert.equal((await f.expect(200,ep(draft))).public_state,'expired');assert.equal((await f.expect(200,ep(draft))).kind,'internal')
  assert.equal((await f.expect(200,'/api/jobs/create/structured',input)).id,job.id);assert.equal((await f.expect(200,ep(job))).public_state,'revoked')
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM order_tracking_events').get().n,3)
  const legacyId=Number(f.db.prepare("INSERT INTO jobs(contact_id,job_number,title) VALUES(?, 'OLD-SYNTHETIC', 'Old order')").run(f.contact).lastInsertRowid)
  const legacy={id:legacyId},beforeAssign=await f.expect(200,ep(legacy));assert.equal(beforeAssign.can_assign,true);assert.equal(beforeAssign.number,'OLD-SYNTHETIC')
  assert.equal(f.db.prepare('SELECT count(*) n FROM order_code_identities WHERE job_id=?').get(legacyId).n,0,'GET cannot assign a code')
  assert.equal((await f.req('/api/jobs/'+legacyId+'/order-code',{},f.staff)).status,403)
  await f.expect(200,'/api/jobs/'+legacyId+'/order-code',{});const assigned=await f.expect(200,ep(legacy));assert(validOrderCode(assigned.number));assert.equal(assigned.public_state,'absent')
  await f.expect(200,'/api/jobs/'+legacyId+'/order-code',{});assert.equal((await f.expect(200,ep(legacy))).number,assigned.number)
  const activated=await f.expect(200,track(legacy),{action:'create',generation:0});assert.equal(activated.number,assigned.number,'first activation preserves already-assigned code')
  const estimate=await f.expect(200,'/api/estimates',{contact_id:f.contact,items:[{description:'Synthetic conversion',qty:2,unit_price:5,taxable:false}],tax_rate:0})
  const converted=await f.expect(200,'/api/estimates/'+estimate.id+'/convert',{commercial_revision:estimate.commercial_revision||0})
  const convertedIdentity=await f.expect(200,ep({id:converted.job_id}));assert(validOrderCode(convertedIdentity.number));assert.equal(convertedIdentity.kind,'public')
  await f.restart('');assert.equal((await f.expect(200,ep(job))).public_available,false);assert.equal((await f.expect(200,ep(old))).kind,'internal')
 }finally{await f.close()}
})
