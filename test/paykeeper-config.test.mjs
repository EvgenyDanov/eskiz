import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createPaykeeperConfig,initPaykeeperConfig,securePaykeeperConfigRequest,validatePaykeeperInput} from '../lib/paykeeper-config.mjs'
const t={id:1,slug:'shop'},other={id:2,slug:'other'},env={PSC_AUTH:'1',PSC_SECRET:'k'.repeat(64)}
const fixture={origin:'https://fixture.server.paykeeper.ru',user:'test-user',password:'unique-sensitive-password',secret:'long-unique-notification-secret-1234',fiscal_confirmed:true}
test('PayKeeper credentials are tenant/revision bound, encrypted, write-only and fail closed',()=>{
 const db=new DatabaseSync(':memory:');try{
 initPaykeeperConfig(db);const s=createPaykeeperConfig(db,{env})
 assert.equal(s.projection(t).configured,false)
 assert.equal(s.write(t,0,1,fixture),true);assert.equal(s.write(t,0,1,fixture),false)
 assert.equal(s.current(t).password,fixture.password);assert.equal(s.current(other),null)
 const row=db.prepare('SELECT * FROM eskiz_paykeeper_config').get();for(const secret of [fixture.user,fixture.password,fixture.secret,fixture.origin]){
  assert.equal(JSON.stringify(s.projection(t)).includes(secret),secret===fixture.origin)
  assert.equal(JSON.stringify(row).includes(secret),false)
  assert.equal(Buffer.from(row.ciphertext).includes(Buffer.from(secret)),false)
 }
 db.prepare('INSERT INTO eskiz_paykeeper_config VALUES(?,?,1,1,?,?,?,?)').run(other.id,other.slug,row.changed_at,row.nonce,row.ciphertext,row.tag)
 assert.equal(s.current(other),null);assert.equal(s.projection(other).locked,true)
 db.prepare('UPDATE eskiz_paykeeper_config SET revision=2 WHERE tenant_key=1').run();assert.equal(s.current(t),null)
 db.prepare('UPDATE eskiz_paykeeper_config SET revision=1 WHERE tenant_key=1').run();assert.equal(s.current(t).password,fixture.password)
 const rotated=createPaykeeperConfig(db,{env:{...env,PSC_SECRET:'q'.repeat(64)}});assert.equal(rotated.current(t),null);assert.equal(rotated.projection(t).locked,true)
 assert.equal(rotated.write(t,1,1,{...fixture,password:'new-sensitive-password'}),true);assert.equal(rotated.current(t).password,'new-sensitive-password');assert.equal(s.current(t),null)
 assert.equal(rotated.write(t,2,1,null),true);assert.equal(rotated.current(t),null);assert.equal(rotated.projection(t).revision,3);assert.equal(rotated.write(t,2,1,fixture),false)
 const unavailable=createPaykeeperConfig(db,{env:{PSC_AUTH:'1',PSC_SECRET:'weak'}});assert.equal(unavailable.projection(t).editable,false)
 assert.equal(unavailable.write(t,3,1,fixture),false)
 const legacy=createPaykeeperConfig(db,{env:{...env,ESKIZ_PAYKEEPER_TENANT:'1',ESKIZ_PAYKEEPER_SLUG:'shop',ESKIZ_PAYKEEPER_ORIGIN:fixture.origin,ESKIZ_PAYKEEPER_USER:fixture.user,ESKIZ_PAYKEEPER_PASSWORD:fixture.password,ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL:'1'}})
 assert.equal(legacy.projection(t).source,'legacy');assert.equal(legacy.projection(t).editable,false);assert.equal(legacy.write(t,3,1,fixture),false);assert.equal(legacy.current(t).source,'legacy');assert.equal(legacy.current(other),null)
 }finally{db.close()}
})
test('mandatory fiscal attestation and exact merchant host; secure transport rejects spoofed proxy headers',()=>{
 for(const bad of [{...fixture,origin:'http://fixture.server.paykeeper.ru'},{...fixture,origin:'https://fixture.server.paykeeper.ru@evil.test'},{...fixture,origin:'https://fixture.server.paykeeper.ru.evil.test'},{...fixture,origin:'https://127.0.0.1'},{...fixture,user:'bad:name'},{...fixture,password:'a\n'},{...fixture,secret:'short'},{...fixture,fiscal_confirmed:false},{...fixture,unexpected:1}])assert.equal(validatePaykeeperInput(bad),null)
 assert.equal(validatePaykeeperInput({...fixture,secret:''}).secret,null)
 const req=(remoteAddress,headers={},extra={})=>({socket:{remoteAddress},headers,...extra})
 assert.equal(securePaykeeperConfigRequest(req('127.0.0.1',{host:'127.0.0.1:3333'})),true)
 assert.equal(securePaykeeperConfigRequest(req('127.0.0.1',{host:'eskiz.example'})),false)
 assert.equal(securePaykeeperConfigRequest(req('192.168.1.23',{host:'127.0.0.1:3333'})),false)
 assert.equal(securePaykeeperConfigRequest(req('192.168.1.23',{'x-forwarded-proto':'https'},{secure:true}),'1'),false)
 assert.equal(securePaykeeperConfigRequest(req('127.0.0.1',{'x-forwarded-proto':'https'},{secure:true}),''),false)
 assert.equal(securePaykeeperConfigRequest(req('127.0.0.1',{'x-forwarded-proto':'https'},{secure:true}),'1'),true)
 assert.equal(securePaykeeperConfigRequest(req('192.168.1.23',{'x-forwarded-proto':'https'},{secure:true,app:{get:()=>()=>true}}),'192.168.1.0/24'),true)
 assert.equal(securePaykeeperConfigRequest({socket:{encrypted:true},headers:{}},''),true)
})
