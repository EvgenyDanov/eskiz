import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'

test('workspace uses actual isolated authenticated HTTP, read-only bounded projections and role/tenant permissions',{timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-workspace-http-')),dest=join(temp,'demo'),server=await createHttpTestServer();let db,control,other
 try {
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(tenant,role,name)=>{const memberId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(tenant,name,name+'@example.test',member.password_hash,role,'active').lastInsertRowid);const key='workspace-fixture-'+name;control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,tenant,memberId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return 'psc_session='+key}
  const staff=token(member.tenant_id,'staff','workspace-staff'),manager=token(member.tenant_id,'manager','workspace-manager')
  // Give another shop an independently named database with overlapping numeric IDs.
  const second=Number(control.prepare('INSERT INTO tenants(slug,shop_name,owner_email,password_hash,embed_key) VALUES(?,?,?,?,?)').run('workspace-other','Other fixture','workspace-other@example.test',member.password_hash,'workspace-other-key').lastInsertRowid)
  const otherCookie=token(second,'owner','workspace-other-owner');mkdirSync(join(dest,'data/tenants/workspace-other'))
  const otherPath=join(dest,'data/tenants/workspace-other/eskiz.db');db.prepare('VACUUM INTO ?').run(otherPath);other=new DatabaseSync(otherPath);other.prepare('UPDATE jobs SET title=? WHERE id=1').run('Other tenant overlapping job');other.close();other=null
  const contact=Number(db.prepare('INSERT INTO contacts(name,company,email,notes) VALUES(?,?,?,?)').run('Workspace Buyer','Company','private@example.test','SECRET_CONTACT_NOTE').lastInsertRowid)
  const rows=[{description:'Custom tee',sizes:{M:3,L:2},unit_price:777,private_token:'SECRET_ITEM'},{description:'Custom hoodie',sizes:{XL:4},unit_price:999}]
  const estimate=Number(db.prepare('INSERT INTO estimates(contact_id,estimate_number,status,items,total) VALUES(?,?,?,?,?)').run(contact,'WS-EST','approved',JSON.stringify(rows),1234.56).lastInsertRowid)
  const invoice=Number(db.prepare('INSERT INTO invoices(contact_id,estimate_id,invoice_number,status,amount_due,amount_paid) VALUES(?,?,?,?,?,?)').run(contact,estimate,'WS-INV','unpaid',1234.56,100).lastInsertRowid)
  const job=Number(db.prepare('INSERT INTO jobs(contact_id,estimate_id,invoice_id,job_number,title,status,stage,line_sizes,sizes,assigned_to) VALUES(?,?,?,?,?,?,?,?,?,?)').run(contact,estimate,invoice,'WS-JOB','Workspace fixture','active','production',JSON.stringify(rows),JSON.stringify({M:3,L:2,XL:4}),'Responsible').lastInsertRowid)
  const legacy=Number(db.prepare('INSERT INTO jobs(contact_id,job_number,title,status,stage,quantities) VALUES(?,?,?,?,?,?)').run(contact,'WS-LEG','Legacy fixture','active','new','Some unspecified shirts').lastInsertRowid)
  const mismatchContact=Number(db.prepare('INSERT INTO contacts(name) VALUES(?)').run('OTHER CUSTOMER').lastInsertRowid)
  const mismatchEstimate=Number(db.prepare('INSERT INTO estimates(contact_id,estimate_number,items,total) VALUES(?,?,?,?)').run(mismatchContact,'MISMATCH',JSON.stringify([{description:'SECRET_WRONG_CUSTOMER',qty:1}]),999).lastInsertRowid)
  const wrongInvoice=Number(db.prepare('INSERT INTO invoices(contact_id,estimate_id,invoice_number,status,amount_due) VALUES(?,?,?,?,?)').run(mismatchContact,mismatchEstimate,'WS-WRONG-INVOICE','unpaid',7654321).lastInsertRowid)
  const mismatch=Number(db.prepare('INSERT INTO jobs(contact_id,estimate_id,job_number,title) VALUES(?,?,?,?)').run(contact,mismatchEstimate,'WS-MISMATCH','Invalid legacy association').lastInsertRowid)
  db.prepare('UPDATE jobs SET invoice_id=? WHERE id=?').run(wrongInvoice,mismatch)
  db.prepare('INSERT INTO production_jobs(job_id) VALUES(?)').run(job)
  db.prepare('INSERT INTO production_tasks(job_id,title,department,stage,position,status) VALUES(?,?,?,?,?,?)').run(job,'Print','Screen','production',1,'completed')
  const addEvent=db.prepare('INSERT INTO production_events(job_id,actor,action,detail) VALUES(?,?,?,?)');for(let i=0;i<60;i++)addEvent.run(job,'Fixture operator','task.update','SECRET_EVENT_DETAIL')
  db.prepare('INSERT INTO art_versions(job_id,version,filename,original_name,mime,size,status) VALUES(?,?,?,?,?,?,?)').run(job,1,'SECRET_DISK_KEY','design.png','image/png',100,'draft')
  const po=Number(db.prepare('INSERT INTO purchase_orders(job_id,po_number,supplier,status,total_units,est_cost) VALUES(?,?,?,?,?,?)').run(job,'PO-WS','Supplier','submitted',9,9999.99).lastInsertRowid)
  db.prepare('INSERT INTO po_lines(po_id,sku,style,color,size,qty_ordered,qty_received,unit_cost) VALUES(?,?,?,?,?,?,?,?)').run(po,'SKU','Style','Gray','M',9,3,1111.11)
  const shippingScope='job:'+job;db.prepare('INSERT OR IGNORE INTO shipping_scopes(scope) VALUES(?)').run(shippingScope)
  db.prepare('INSERT INTO shipping_records(scope,estimate_id,job_id,kind,carrier,tracking_number,status) VALUES(?,?,?,?,?,?,?)').run(shippingScope,estimate,job,'parcel','Carrier','REF','recorded')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const owner=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const request=async(kind,id,cookie=owner)=>{const r=await fetch(server.base+'/api/order-workspace/'+kind+'/'+id,{headers:cookie?{Cookie:cookie}:{},signal:AbortSignal.timeout(10000)});return {status:r.status,headers:r.headers,body:await r.json()}}
  const tables=['jobs','estimates','invoices','payments','contacts','production_tasks','production_events','production_jobs','art_versions','purchase_orders','po_lines','shipping_records','shipping_scopes','shipping_events','activities']
  const snapshot=()=>JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))
  const before=snapshot(),r=await request('job',job);assert.equal(r.status,200,JSON.stringify(r.body));assert.match(r.headers.get('cache-control'),/no-store/)
  const b=r.body;assert.equal(b.job.pieces,9);assert.equal(b.job.assigned_to,'Responsible');assert.deepEqual(b.items.map(i=>i.qty),[5,4]);assert.equal(b.finance.estimate_total,1234.56);assert.equal(b.finance.invoices[0].id,invoice);assert.equal(b.purchasing.ordered,9);assert.equal(b.purchasing.received,3);assert.equal(b.tasks.total,1);assert.equal(b.artwork.proofs[0].original_name,'design.png');assert.equal(b.events.length,50);assert(b.warnings.includes('events_truncated'));assert.equal(b.shipments[0].tracking_number,'REF');assert(!JSON.stringify(b).includes('SECRET_'))
  const m=await request('job',job,manager);assert.equal(m.status,200);assert.equal(m.body.finance.estimate_total,1234.56)
  const s=await request('job',job,staff);assert.equal(s.status,200);assert.equal(s.body.finance,null);assert.equal(s.body.estimate,null);assert.equal(s.body.purchasing,null);assert.equal(s.body.links.invoice,null);assert.equal(s.body.links.estimate,null);assert(!JSON.stringify(s.body).includes('1234.56'));assert(!JSON.stringify(s.body).includes('9999.99'));assert(!JSON.stringify(s.body).includes('SECRET_'))
  const q=await request('estimate',estimate);assert.equal(q.status,200);assert.equal(q.body.job,null);assert.equal(q.body.tasks,null);assert.equal(q.body.linked_jobs[0].id,job);assert.equal(q.body.items.length,2)
  assert.equal((await request('estimate',estimate,staff)).status,403);assert.equal((await request('job',job,null)).status,401);assert.equal((await request('job','1.5')).status,400);assert.equal((await request('bad',job)).status,400)
  assert.equal((await request('job',job,otherCookie)).status,404);const overlap=await request('job',1,otherCookie);assert.equal(overlap.status,200);assert.equal(overlap.body.job.title,'Other tenant overlapping job')
  const old=await request('job',legacy);assert.equal(old.status,200);assert.equal(old.body.job.pieces,null);assert.equal(old.body.tasks.enrolled,false);assert.equal(old.body.finance.estimate_total,null);assert(old.body.warnings.includes('legacy_quantity_unstructured'))
  const mismatchResult=await request('job',mismatch);assert.equal(mismatchResult.status,200);assert.equal(mismatchResult.body.estimate,null);assert(mismatchResult.body.warnings.includes('estimate_association_missing'));assert(!JSON.stringify(mismatchResult.body).includes('SECRET_WRONG_CUSTOMER'));assert.equal(mismatchResult.body.links.packing_slip,null);assert(mismatchResult.body.warnings.includes('invoice_association_missing'));assert.equal(mismatchResult.body.finance.invoices.length,0);assert(!JSON.stringify(mismatchResult.body).includes('7654321'))
  const timings=[];for(let i=0;i<20;i++){const started=performance.now();assert.equal((await request('job',job)).status,200);timings.push(performance.now()-started)}timings.sort((a,b)=>a-b);console.log('workspace HTTP fixture latency: median '+Math.round(timings[10])+' ms, p95 '+Math.round(timings[18])+' ms')
  assert.equal(snapshot(),before,'GET workspace mutates no business records')
 }finally{other?.close();db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
