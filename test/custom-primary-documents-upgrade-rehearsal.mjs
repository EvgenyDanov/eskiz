// Disposable real previous/candidate runtimes. Also exercise the actual SQLite
// snapshot and database-only restore entry points with a synthetic workspace.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {resolve,dirname,join,basename} from 'node:path'
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
const previous=resolve(process.argv[2]||'.');assert.notEqual(previous,process.cwd())
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'},previous)
const backupRoot=mkdtempSync(join(tmpdir(),'eskiz-primary-doc-backup-'))
try{
 const req=async(status,method,path,body,cookie=f.owner)=>{
  const r=await fetch(f.server.base+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)})
  const raw=await r.text();assert.ok([status].flat().includes(r.status),method+' '+path+' '+r.status+' '+raw.slice(0,200));return {data:r.headers.get('content-type')?.includes('json')?JSON.parse(raw):raw,headers:r.headers}
 }
 const login=async(email,password)=>(await req(200,'POST','/api/auth/login',{email,password},'')).headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const password='Synthetic-Primary-Rollback-59',grants=[{id:'sales.orders.read',scope:'own'},{id:'sales.contacts.read',scope:'all'},{id:'sales.orders.create',scope:'own'},{id:'sales.orders.edit',scope:'own'}]
 const createUser=async(name)=>{const role=(await req(201,'POST','/api/custom-access/roles',{name,grants})).data.role,email=name+'@example.test';const a=(await req(201,'POST','/api/custom-access/accounts',{name,email,password,role_id:role.id,department_codes:[]})).data.account;return {...a,role,cookie:await login(email,password)}}
 const a=await createUser('primary-rollback'),oldUser=await createUser('independent-draft')
 const c=(await req(200,'POST','/api/contacts',{name:'SECRET_BUYER'})).data,legal={type:'Юридическое лицо. Россия',legal_name:'ООО «Покупатель»',legal_address:'Деловой адрес',inn:'1234567890',kpp:'123456789'}
 f.db.prepare('INSERT INTO contact_counterparty_details(contact_id,inn,kpp,details,imported_at) VALUES(?,?,?,?,?)').run(c.id,legal.inn,legal.kpp,JSON.stringify(legal),new Date().toISOString())
 const contact_uid=f.db.prepare('SELECT contact_uid FROM sales_contact_identities WHERE contact_id=?').get(c.id).contact_uid
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value='RUB'").run()
 const order=(await req(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'Заказ',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:3},description:'Тираж'}]},a.cookie)).data.order
 const id=f.db.prepare('SELECT job_id FROM sales_order_identities WHERE order_uid=?').get(order.order_uid).job_id
 const review=(await req(200,'GET','/api/invoices/new/order/'+id)).data
 const i=(await req(201,'POST','/api/invoices',{request_id:randomUUID(),job_id:id,contact_id:c.id,base:review.base,prices:[122],basis:'Тираж',due_date:'2027-01-19',tax_rate:22,tax_mode:'included',currency:'RUB',verified:true})).data
 const seller=(await req(200,'POST','/api/document-forms/sellers',{expected_version:0,value:{type:'entrepreneur',tax_label:'vat',name:'ИП Продавец',address:'Деловой адрес',inn:'123456789012',bank:'Пример',bik:'123456789',bank_account:'12345678901234567890',bank_corr:'09876543210987654321'}})).data
 await req(200,'POST','/api/invoices/'+i.id+'/print-forms',{seller_id:seller.id,seller_version:1,template_id:'ru-invoice',template_version:2})
 const path='/api/custom-workspace/orders/'+order.order_uid+'/primary-documents',legacy='/api/primary-documents/jobs/'+id
 await req(403,'GET',path,undefined,a.cookie)
 await f.restart()
 await req(200,'PATCH','/api/custom-access/roles/'+a.role.id,{revision:a.role.revision,name:a.role.name,grants:[...grants,{id:'finance.primary_documents.prepare',scope:'own'}]})
 const actor=await login(a.email,password),source=(await req(200,'GET',path,undefined,actor)).data
 assert.equal(source.source.total_minor,36600)
 const before=Object.fromEntries(['jobs','invoices','payments','shipping_records','inventory_documents','production_jobs','activities'].map(t=>[t,f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]))
 const body={request_id:randomUUID(),preview:source.preview,kind:'upd1',classification:'not_applicable',confirmed:true}
 const saved=(await req(201,'POST',path,body,actor)).data.draft,preview=path+'/'+saved.draft_uid+'/preview'
 const html=(await req(200,'GET',preview,undefined,actor)).data
 assert.match(html,/ЧЕРНОВИК · НЕ ДЛЯ УЧЁТА/)
 const stored=f.db.prepare('SELECT * FROM primary_document_drafts ORDER BY id').all()
 for(const [t,rows] of Object.entries(before))assert.deepEqual(f.db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all(),rows)
 assert.deepEqual((await req(200,'GET','/api/export/all.json')).data.tables.primary_document_drafts,stored.map(x=>({...x})))
 // Actual official tools, all targets are newly created test-only directories.
 const dbPath=f.db.prepare('PRAGMA database_list').all().find(r=>r.name==='main').file,dataRoot=dirname(dirname(dirname(dbPath))),snapshot=join(backupRoot,'snapshot'),restore=join(backupRoot,'restored')
 mkdirSync(restore)
 const exec=(args)=>{const r=spawnSync(process.execPath,args,{encoding:'utf8',timeout:30000});assert.equal(r.status,0,r.stdout+'\n'+r.stderr)}
 exec(['bin/snapshot.mjs',dataRoot,snapshot])
 exec(['bin/restore.mjs',snapshot,'--data-root',restore,'--skip-art','--yes'])
 const copied=new DatabaseSync(join(restore,'tenants',basename(dirname(dbPath)),basename(dbPath)))
 try{assert.deepEqual(copied.prepare('SELECT * FROM primary_document_drafts ORDER BY id').all(),stored);assert.deepEqual(copied.prepare('PRAGMA foreign_key_check').all(),[]);assert.throws(()=>copied.prepare("UPDATE primary_document_drafts SET snapshot='{}'").run(),/immutable/)}finally{copied.close()}
 await f.restart(true)
 await req([401,403],'GET',preview,undefined,actor);await req([401,403],'POST',path,body,actor);await req([401,403],'GET','/api/invoices',undefined,actor)
 await req(404,'GET',legacy)
 // Old runtime must still be able to edit a completely separate custom draft
 // after the new additive metadata schema exists.
 const separate=(await req(201,'POST','/api/custom-workspace/orders',{request_id:randomUUID(),contact_uid,title:'Независимый черновик',line_sizes:[{catalog_variant_id:f.variant.id,sku:'PRIVATE-STATS-SKU',sizes:{M:1},description:'Тест'}]},oldUser.cookie)).data.order
 const editor='/api/custom-workspace/orders/'+separate.order_uid+'/draft',initial=(await req(200,'GET',editor,undefined,oldUser.cookie)).data
 await req(200,'PUT',editor,{revision:initial.revision,title:'Правка старой версии',due_date:null,notes:''},oldUser.cookie)
 assert.deepEqual(f.db.prepare('SELECT * FROM primary_document_drafts ORDER BY id').all(),stored)
 await f.restart()
 const renewed=await login(a.email,password)
 assert.equal((await req(200,'GET',preview,undefined,renewed)).data,html)
 assert.deepEqual(f.db.prepare('SELECT * FROM primary_document_drafts ORDER BY id').all(),stored)
 assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS actual old→new→old→new; old role cannot reach new authority, independent old draft editing works, exact JSON export and actual snapshot/database-only restore preserve immutable draft')
}finally{await f.close();rmSync(backupRoot,{recursive:true,force:true})}
