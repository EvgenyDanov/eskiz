/** Disposable opt-in two-organization upgrade/rollback rehearsal from actual local baseline.
 * node test/erp-multitenant-upgrade-rehearsal.mjs /path/to/old/eskiz
 */
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,readdirSync,rmSync,mkdirSync,cpSync,copyFileSync,existsSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,relative} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createHash,randomBytes} from 'node:crypto'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
const baseline=process.argv[2]&&resolve(process.argv[2]),current=resolve(fileURLToPath(new URL('..',import.meta.url)))
assert(baseline&&baseline!==current&&existsSync(join(baseline,'bin/demo.mjs')),'Supply a different local baseline source checkout.')
const temp=mkdtempSync(join(tmpdir(),'eskiz-multi-rehearsal-')),old=join(temp,'baseline-demo'),next=join(temp,'upgrade-demo'),rollback=join(temp,'rollback-demo'),snap=join(temp,'verified-snapshot')
const server=await createHttpTestServer()
const hash=x=>createHash('sha256').update(x).digest('hex')
const run=(cwd,args)=>{const done=spawnSync(process.execPath,args,{cwd,encoding:'utf8',timeout:120000});assert.equal(done.status,0,'Synthetic preparation failed: '+args[0]);return done.stdout}
const make=(root,dest)=>{run(root,['bin/demo.mjs',dest,String(server.port)]);return JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'))}
const boot=(dest,env)=>server.start({cwd:dest,env:{...env,PSC_DB:join(dest,'data','eskiz.db'),PSC_TICK_MS:'3600000'},args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
const req=async(path,{cookie=null,method='GET',body,status=200}={})=>{
 const r=await fetch(server.base+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined||body instanceof FormData?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:body instanceof FormData?body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)})
 assert.equal(r.status,status,`${method} ${path}`);return r
}
const json=async(path,opts)=>await(await req(path,opts)).json()
const session=r=>r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
const login=(email,password)=>req('/api/auth/login',{method:'POST',body:{email,password}}).then(session)
const tenantPath=(dest,slug)=>join(dest,'data/tenants',slug,'eskiz.db')
const business=['contacts','jobs','estimates','invoices','payments','inventory_items','inventory_variants','inventory_warehouses','inventory_positions','inventory_documents','inventory_movements','production_demands','production_demand_events','art_versions','art_assets','spec_revisions','spec_revision_events']
const quote=x=>'"'+x.replaceAll('"','""')+'"'
const withDb=(path,fn)=>{const db=new DatabaseSync(path,{readOnly:true});try{assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok');return fn(db)}finally{db.close()}}
function baselineColumns(path){return withDb(path,db=>Object.fromEntries(business.filter(t=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t)).map(t=>[t,db.prepare('PRAGMA table_info('+quote(t)+')').all().map(c=>c.name)])))}
function fingerprint(path,cols){return withDb(path,db=>Object.fromEntries(Object.entries(cols).map(([table,fields])=>[table,hash(JSON.stringify(db.prepare('SELECT '+fields.map(quote).join(',')+' FROM '+quote(table)+' ORDER BY rowid').all()))])))}
const files=dest=>{const dir=join(dest,'public/uploads');return Object.fromEntries(readdirSync(dir,{recursive:true}).sort().filter(f=>statSync(join(dir,f)).isFile()).map(f=>[f,hash(readFileSync(join(dir,f)))]))}
function databaseFiles(data){
 return readdirSync(data,{recursive:true}).filter(f=>f.endsWith('.db')&&statSync(join(data,f)).isFile()).sort()
}
function copySnapshot(dest,paths){
 const data=join(dest,'data')
 assert(data.startsWith(temp+'/')||data.startsWith(temp+'\\'))
 rmSync(data,{recursive:true,force:true})
 for(const path of paths){
  const out=join(data,path);mkdirSync(resolve(out,'..'),{recursive:true});copyFileSync(join(snap,path.replace(/[\\/]/g,'__')),out)
 }
 const uploads=join(dest,'public/uploads')
 rmSync(uploads,{recursive:true,force:true});cpSync(join(old,'public/uploads'),uploads,{recursive:true})
}
const controlCols={members:['id','tenant_id','name','email','role','status','password_hash'],tenants:['id','slug','shop_name','owner_email','status','password_hash','embed_key']}
const sessionRows=(path,tokens)=>withDb(path,db=>tokens.map(cookie=>db.prepare('SELECT token,tenant_id,member_id,expires_at FROM sessions WHERE token=?').get(cookie.slice('psc_session='.length))))
const regionRows=path=>withDb(path,db=>db.prepare("SELECT key,value FROM settings WHERE key IN ('currency','locale','timezone','shop_name') ORDER BY key").all())
async function createOrg(label,region,quantity,unitPrice,paid){
 const email='upgrade-'+label.toLowerCase()+'-owner@example.test',password=randomBytes(24).toString('base64url'),staffEmail='upgrade-'+label.toLowerCase()+'-staff@example.test',staffPassword=randomBytes(24).toString('base64url')
 const signup=await req('/api/auth/signup',{method:'POST',body:{shop_name:'Synthetic upgrade '+label,owner_name:'Owner '+label,owner_email:email,password}})
 const cookie=session(signup),{slug}=await signup.json()
 assert(/^[a-z0-9-]+$/.test(slug)&&slug!=='pending')
 const post=(path,body,status=200)=>json(path,{method:'POST',body,status,cookie}),get=path=>json(path,{cookie})
 await json('/api/settings',{method:'PUT',body:{...region,confirm_currency_change:true},cookie})
 const member=await post('/api/members',{name:'Staff '+label,email:staffEmail,password:staffPassword,role:'staff'})
 const staff=await login(staffEmail,staffPassword)
 const contact=await post('/api/contacts',{name:'Customer '+label,company:'Company '+label,email:'upgrade-'+label.toLowerCase()+'-customer@example.test'})
 const estimate=await post('/api/estimates',{contact_id:contact.id,items:[{description:'Design '+label,sizes:{M:3},unit_price:unitPrice,taxable:false}],tax_rate:0})
 const converted=await post('/api/estimates/'+estimate.id+'/convert',{title:'Order '+label})
 const job=await get('/api/jobs/'+converted.job_id)
 await post('/api/invoices/'+converted.invoice_id+'/payments',{amount:paid,method:'cash',note:'Synthetic payment '+label})
 const item=(await post('/api/inventory/items',{article:'SAME-ARTICLE',name:'Stock '+label,kind:'product',unit:'piece',precision:0,supply_mode:'mixed'},201)).item
 const variant=(await post('/api/inventory/items/'+item.id+'/variants',{sku:'SAME-SKU',parameters:{size:'M'}},201)).variant
 const warehouse=(await post('/api/inventory/warehouses',{code:'SAME-WH',name:'Warehouse '+label},201)).warehouse
 await post('/api/inventory/documents',{kind:'opening',reason:'Synthetic opening '+label,request_id:'same-opening-request',lines:[{warehouse_id:warehouse.id,variant_id:variant.id,quantity_minor:quantity,revision:0}]},201)
 const demand=(await post('/api/production-demands/job/'+job.id,{request_id:'same-demand-request',variant_id:variant.id,quantity_minor:3,source:'from_stock',purpose:'Synthetic material '+label},201)).demand
 const artwork=await get('/api/jobs/'+job.id+'/art-production')
 const file=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><title>'+label+'</title><rect width="12" height="12" fill="'+(label==='A'?'#ff0000':'#0000ff')+'"/></svg>')
 const form=new FormData();form.append('file',new Blob([file],{type:'image/svg+xml'}),'same-name.svg');form.append('revision',String(artwork.revision));form.append('role','source')
 await req('/api/jobs/'+job.id+'/art-assets',{method:'POST',body:form,cookie})
 const asset=withDb(tenantPath(old,slug),db=>db.prepare('SELECT id FROM art_assets WHERE job_id=?').get(job.id))
 return {label,email,password,staffEmail,staffPassword,slug,cookie,staff,member,contact,estimate,job,converted,item,variant,warehouse,demand,region,quantity,unitPrice,paid,file,asset}
}
async function verifyOrg(o,other,ownerCookie=o.cookie,staffCookie=o.staff,{upgraded=false}={}){
 const get=(path,cookie=ownerCookie)=>json(path,{cookie})
 for(const [cookie,email,role] of [[ownerCookie,o.email,'owner'],[staffCookie,o.staffEmail,'staff']]){
  const me=await get('/api/auth/me',cookie);assert.equal(me.slug,o.slug);assert.equal(me.member.email,email);assert.equal(me.role,role)
  const job=await get('/api/jobs/'+o.job.id,cookie);assert.equal(job.title,o.job.title);assert.equal(job.contact_id,o.contact.id)
  const p=await get('/api/inventory/position?warehouse_id='+o.warehouse.id+'&variant_id='+o.variant.id,cookie)
  assert.equal(p.quantity_minor,o.quantity);assert.equal(p.sku,'SAME-SKU');assert.equal(p.item_name,o.item.name)
  const bytes=Buffer.from(await(await req('/api/jobs/'+o.job.id+'/art-assets/'+o.asset.id+'/download',{cookie})).arrayBuffer());assert.deepEqual(bytes,o.file)
  const d=await get('/api/production-demands/job/'+o.job.id,cookie);assert(d.rows.some(r=>r.uid===o.demand.uid));assert(!d.rows.some(r=>r.uid===other.demand.uid))
 }
 const {settings,members}=await get('/api/settings');for(const [k,v] of Object.entries(o.region))assert.equal(settings[k],v)
 assert(members.some(m=>m.email===o.staffEmail));assert(!members.some(m=>m.email===other.staffEmail))
 const customer=await get('/api/contacts/'+o.contact.id);assert.equal(customer.contact.name,o.contact.name)
 const invoice=await get('/api/invoices/'+o.converted.invoice_id);assert.equal(invoice.amount_paid,o.paid);assert.equal(invoice.amount_due,o.unitPrice*3)
 if(upgraded){
  await req('/api/storage/locations',{cookie:ownerCookie})
  await req('/api/inventory/replenishment',{cookie:ownerCookie})
  await req('/api/inventory/replenishment',{cookie:staffCookie,status:403})
  await req('/api/production-demands/'+other.demand.uid+'/execution',{cookie:ownerCookie,status:404})
 }
 // A foreign member identifier may not resolve in this organization even when numeric business IDs collide.
 await req('/api/members/'+other.member.id+'/profile',{cookie:ownerCookie,status:404})
 await req('/api/jobs/'+o.job.id,{status:401})
}
try{
 const env=make(baseline,old)
 await boot(old,env)
 const a=await createOrg('A',{currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow'},37,120,100)
 const b=await createOrg('B',{currency:'EUR',locale:'de-DE',timezone:'Europe/Berlin'},82,25,10)
 for(const key of ['contact','estimate','job','item','variant','warehouse','asset'])assert.equal(a[key].id,b[key].id,key+' IDs should collide across tenants')
 assert.equal(a.job.job_number,b.job.job_number);assert.equal(a.converted.invoice_number,b.converted.invoice_number);assert.equal(a.estimate.estimate_number,b.estimate.estimate_number)
 assert.notEqual(a.member.id,b.member.id);assert.notEqual(a.demand.uid,b.demand.uid)
 await verifyOrg(a,b);await verifyOrg(b,a)
 const paths=databaseFiles(join(old,'data'))
 assert(paths.includes('control.db')&&paths.includes(relative(join(old,'data'),tenantPath(old,a.slug)))&&paths.includes(relative(join(old,'data'),tenantPath(old,b.slug))))
 run(current,['bin/snapshot.mjs',join(old,'data'),snap])
 assert.deepEqual(readdirSync(snap).sort(),paths.map(p=>p.replace(/[\\/]/g,'__')).sort())
 const snapshotHashes=Object.fromEntries(readdirSync(snap).map(p=>[p,hash(readFileSync(join(snap,p)))]))
 await server.stop()
 const source=slug=>join(snap,'tenants__'+slug+'__eskiz.db')
 const allSlugs=readdirSync(join(old,'data','tenants'))
 const saved=allSlugs.map(slug=>({slug,cols:baselineColumns(source(slug)),region:regionRows(source(slug))}))
 for(const row of saved)row.fingerprint=fingerprint(source(row.slug),row.cols)
 const controlBefore=fingerprint(join(snap,'control.db'),controlCols),sessions=[a.cookie,a.staff,b.cookie,b.staff],sessionsBefore=sessionRows(join(snap,'control.db'),sessions)
 assert(sessionsBefore.every(Boolean));const beforeUploads=files(old)
 const compare=dest=>{
  for(const path of paths)withDb(join(dest,'data',path),()=>{}); // all copied SQLite databases remain readable
  for(const s of saved){const file=tenantPath(dest,s.slug);assert.deepEqual(fingerprint(file,s.cols),s.fingerprint);assert.deepEqual(regionRows(file),s.region)}
  assert.deepEqual(fingerprint(join(dest,'data/control.db'),controlCols),controlBefore);assert.deepEqual(sessionRows(join(dest,'data/control.db'),sessions),sessionsBefore)
  assert.deepEqual(files(dest),beforeUploads)
 }
 make(current,next);copySnapshot(next,paths)
 await boot(next,env);assert.equal((await json('/health?strict=1')).ok,true)
 await verifyOrg(a,b,a.cookie,a.staff,{upgraded:true});await verifyOrg(b,a,b.cookie,b.staff,{upgraded:true})
 await server.stop();compare(next)
 for(const o of [a,b])withDb(tenantPath(next,o.slug),db=>{for(const t of ['storage_locations','warehouse_transfer_tasks','constructor_intake_requests','production_execution_rebindings','picking_tasks'])assert(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t))})
 // Restart the migrated databases independently, verify old sessions then fresh passwords.
 await boot(next,env);assert.equal((await json('/health?strict=1')).ok,true)
 const freshA=await login(a.email,a.password),freshB=await login(b.email,b.password),freshStaffA=await login(a.staffEmail,a.staffPassword),freshStaffB=await login(b.staffEmail,b.staffPassword)
 await verifyOrg(a,b,freshA,freshStaffA,{upgraded:true});await verifyOrg(b,a,freshB,freshStaffB,{upgraded:true})
 await server.stop();compare(next)
 // A real write on upgraded A must not touch B, and must not appear in the independent rollback.
 await boot(next,env)
 await json('/api/inventory/documents',{cookie:freshA,method:'POST',status:201,body:{kind:'receipt',reason:'After upgrade only A',request_id:'after-upgrade-a',lines:[{warehouse_id:a.warehouse.id,variant_id:a.variant.id,quantity_minor:7,revision:1}]}})
 assert.equal((await json('/api/inventory/position?warehouse_id='+a.warehouse.id+'&variant_id='+a.variant.id,{cookie:freshA})).quantity_minor,a.quantity+7)
 await verifyOrg(b,a,b.cookie,b.staff,{upgraded:true});await server.stop()
 const sB=saved.find(r=>r.slug===b.slug);assert.deepEqual(fingerprint(tenantPath(next,b.slug),sB.cols),sB.fingerprint)
 make(baseline,rollback);copySnapshot(rollback,paths)
 await boot(rollback,env);assert.equal((await json('/health?strict=1')).ok,true)
 await verifyOrg(a,b);await verifyOrg(b,a)
 await verifyOrg(a,b,await login(a.email,a.password),await login(a.staffEmail,a.staffPassword))
 await verifyOrg(b,a,await login(b.email,b.password),await login(b.staffEmail,b.staffPassword))
 await server.stop();compare(rollback)
 assert.deepEqual(Object.fromEntries(readdirSync(snap).map(p=>[p,hash(readFileSync(join(snap,p)))])),snapshotHashes,'Snapshot files never changed')
 console.log('PASS two distinct organizations, colliding IDs/codes, owners/staff, roles, regional settings, invoices/payment, stock/demand and attachment bytes; verified all '+paths.length+' online SQLite snapshots, repeated migration, isolated write and independent rollback')
}finally{await server.close();rmSync(temp,{recursive:true,force:true})}
