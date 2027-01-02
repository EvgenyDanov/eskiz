import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {resolve} from 'node:path'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
const f=await makeStatsFixture({ESKIZ_CUSTOM_ACCESS_PILOT:'1'},resolve(process.argv[2]))
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB'),('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const req=async(method,path,body,cookie=f.owner)=>{const r=await fetch(f.server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});let b;try{b=await r.json()}catch{}return {status:r.status,b,headers:r.headers}}
 const login=async(email,password)=>{const r=await req('POST','/auth/login',{email,password},'');assert.equal(r.status,200);return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]}
 const manager=await login('stats-manager@example.test',f.secrets[1])
 const buyer=await f.expect(200,'/contacts',{name:'Synthetic upgrade fixture'})
 const issue=async()=>await f.expect(201,'/invoices',{request_id:randomUUID(),contact_id:buyer.id,currency:'RUB',tax_mode:'none',tax_rate:0,verified:true,due_date:f.today,basis:'Synthetic',items:[{description:'Synthetic',qty:5,unit:'piece',unit_price:200}]},manager)
 const old=await issue(),next=await issue()
 await f.expect(200,'/invoices/'+old.id+'/payments',{amount:125,method:'cash'},manager)
 const before=f.db.prepare('SELECT * FROM payments ORDER BY id').all()
 assert.equal(f.db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='manual_payment_denominations'").get().n,0)
 const readerRole=(await f.expect(201,'/custom-access/roles',{name:'Upgrade reader',grants:[{id:'finance.invoices.read',scope:'all'}]})).role,pass='Synthetic-Upgrade-Fixture!'
 await f.expect(201,'/custom-access/accounts',{name:'Upgrade reader',email:'upgrade-manual@example.test',password:pass,role_id:readerRole.id,department_codes:[]})
 const reader=await login('upgrade-manual@example.test',pass)
 const detail=async(i)=>(await req('GET','/custom-workspace/finance/invoices/'+i.id+'?number='+i.invoice_number,undefined,reader)).b.invoice
 await f.restart(false);assert.deepEqual(f.db.prepare('SELECT * FROM payments ORDER BY id').all(),before)
 assert.equal((await detail(old)).ledger_state,'manual_currency_unknown')
 const confirmation={confirmed:true,invoice_id:next.id,invoice_number:next.invoice_number,currency:'RUB',amount_minor:7500}
 await f.expect(200,'/invoices/'+next.id+'/payments',{amount:75,method:'cash',currency_confirmation:confirmation},manager)
 const evidence=f.db.prepare('SELECT * FROM manual_payment_denominations').all();assert.equal(evidence.length,1);assert.equal((await detail(next)).paid_minor,7500)
 await f.restart(true);assert.deepEqual(f.db.prepare('SELECT * FROM manual_payment_denominations').all(),evidence)
 assert.equal((await detail(next)).ledger_state,'manual_currency_unknown')
 await f.restart(false);assert.deepEqual(f.db.prepare('SELECT * FROM manual_payment_denominations').all(),evidence)
 assert.equal((await detail(next)).paid_minor,7500);assert.equal((await detail(old)).ledger_state,'manual_currency_unknown')
 assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);console.log('PASS old→new→old→new; existing rows unchanged, no currency inference, declaration preserved and usable after upgrade')
}finally{await f.close()}
