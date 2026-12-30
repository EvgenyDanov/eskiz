import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'
import {xlsxFixture} from './helpers/catalog-xlsx-fixture.mjs'
const header=['UUID','Наименование','Внешний код','Тип контрагента','ИНН','КПП','Юридический адрес','Полное наименование','Архивный']
const legal='Юридическое лицо. Россия'
const row=(name,inn,kpp='001001001',ext=randomUUID())=>[randomUUID(),name,ext,legal,inn,kpp,'Private address fixture','Legal '+name,'нет']
const one=row('Xlsx fixture A','0123456789'), two=row('Xlsx fixture B','012345678901','')
const fixtures=xlsxFixture([header,one,two,row('Duplicate 1','1111111111'),row('Duplicate 2','1111111111','222222222'),row('Numeric fixture',{t:'n',raw:'<v>1234567890</v>'}),row('Formula fixture',{raw:'<f>1+2</f><v>3</v>'})])
test('manager imports reviewed XLSX rows atomically; duplicate, privacy, stale review, retry and deletion guards', {timeout:120000},async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-counterparties-')),dest=join(temp,'demo'),server=await createHttpTestServer()
 let db,control
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const slug=readdirSync(join(dest,'data/tenants'))[0];db=new DatabaseSync(join(dest,'data/tenants',slug,'eskiz.db'));db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000')
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000'
  await server.start({cwd:dest,env,args:['--import','./bin/demo-network-guard.mjs','server.mjs']})
  const base=server.base, login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})})
  assert.equal(login.status,200);const cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ')
  control=new DatabaseSync(join(dest,'data/control.db'));control.exec('PRAGMA busy_timeout=5000')
  const owner=control.prepare('SELECT * FROM members LIMIT 1').get()
  const staffId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(owner.tenant_id,'Fixture staff','counterparty-staff@example.test',owner.password_hash,'staff','active').lastInsertRowid)
  const token=randomUUID();control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(token,owner.tenant_id,staffId,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
  const staff=cookie.replace(/=[^;]+/,'='+token)
  const post=async(file,fields=null,auth=cookie)=>{
   const form=new FormData();form.set('file',new Blob([file]),'fixture.xlsx');if(fields)for(const[k,v]of Object.entries(fields))form.set(k,v)
   const r=await fetch(base+'/api/import/counterparties'+(fields? '':'/preview'),{method:'POST',headers:{Cookie:auth},body:form});assert.match(r.headers.get('cache-control')||'',/no-store/);return {status:r.status,...await r.json()}
  }
  const count=table=>db.prepare('SELECT count(*) n FROM '+table).get().n
  const baseline={contacts:count('contacts'),activities:count('activities'),invoices:count('invoices')}
  assert.equal((await post(fixtures,null,staff)).status,403)
  const preview=await post(fixtures);assert.equal(preview.status,200,JSON.stringify(preview));assert.equal(preview.ready,2);assert.equal(preview.blocked,4);assert.equal(preview.warnings,1)
  assert.equal(count('contacts'),baseline.contacts);assert.equal(count('contact_counterparty_details'),0)
  const body={preview_hash:preview.preview_hash,selected:'[2,3]',request_id:randomUUID(),confirmed:'true',ack_warnings:'false'}
  assert.equal((await post(fixtures,body)).status,409)
  assert.equal((await post(fixtures,{...body,selected:'[4]',ack_warnings:'true'})).status,409)
  const req={...body,ack_warnings:'true'}
  db.exec("CREATE TRIGGER counterparty_test BEFORE INSERT ON contacts WHEN NEW.name='Xlsx fixture B' BEGIN SELECT RAISE(ABORT,'Synthetic failure');END")
  assert.equal((await post(fixtures,req)).status,500);assert.equal(count('contacts'),baseline.contacts);assert.equal(count('contact_counterparty_import_receipts'),0)
  db.exec('DROP TRIGGER counterparty_test')
  const commit=await post(fixtures,req);assert.deepEqual(commit,{status:200,created:2,replayed:false})
  assert.deepEqual(await post(fixtures,req),{status:200,created:2,replayed:true})
  assert.equal((await post(fixtures,{...req,selected:'[2]'})).status,409)
  assert.equal(count('contacts'),baseline.contacts+2);assert.equal(count('activities'),baseline.activities);assert.equal(count('invoices'),baseline.invoices)
  const contact=db.prepare("SELECT id,company FROM contacts WHERE name='Xlsx fixture A'").get();assert.equal(contact.company,'')
  const detail=await fetch(base+'/api/contacts/'+contact.id+'/counterparty',{headers:{Cookie:cookie}});assert.equal(detail.status,200);assert.equal((await detail.json()).counterparty.details.inn,one[4])
  assert.equal(db.prepare('SELECT actor_id FROM contact_counterparty_details WHERE contact_id=?').get(contact.id).actor_id,owner.id)
  assert.equal((await fetch(base+'/api/contacts/'+contact.id+'/counterparty',{headers:{Cookie:staff}})).status,403)
  for(const path of ['/api/contacts','/api/contacts/'+contact.id]){
   const r=await fetch(base+path,{headers:{Cookie:staff}});assert.ok(!(await r.text()).includes('Private address fixture'))
  }
  const repeated=await post(fixtures);assert.equal(repeated.ready,0);assert.equal(repeated.existing,2);assert.equal(repeated.blocked_other,4)
  const unnamed=xlsxFixture([[...header,''],[...row('Unnamed column fixture','8888888888'),'Unlabelled value']]);const nameless=await post(unnamed);assert.equal(nameless.ready,0);assert(nameless.rows[0].issues.some(i=>i.code==='missing_header'))
  const large=xlsxFixture([header,...Array.from({length:500},(_,i)=>row('Scale '+i,String(1000000000+i)))])
  const scaled=await post(large);assert.equal(scaled.total,500);assert.equal(scaled.ready,500)
  const over=xlsxFixture([header,...Array.from({length:501},(_,i)=>row('Over '+i,String(2000000000+i)))])
  const denied=await post(over);assert.equal(denied.status,413);assert.equal(denied.code,'counterparty_limit')
  assert.equal(count('contacts'),baseline.contacts+2)
  db.prepare('DELETE FROM contacts WHERE id=?').run(contact.id)
  assert.equal(db.prepare('SELECT count(*) n FROM contact_counterparty_details WHERE contact_id=?').get(contact.id).n,0)
  assert.ok((await post(fixtures)).rows[0].issues.some(i=>i.code==='deleted_identity'))
  const another=xlsxFixture([header,row('Stale fixture','7777777777')]),p=await post(another)
  db.prepare("INSERT INTO contacts(name) VALUES('Stale fixture')").run()
  assert.equal((await post(another,{preview_hash:p.preview_hash,selected:'[2]',request_id:randomUUID(),confirmed:'true',ack_warnings:'true'})).status,409)
 }finally{db?.close();control?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
})
