import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'

test('worker access revision fences in-flight login, password change and reset after disable/reactivate',{timeout:30000},()=>{
 const root=mkdtempSync(join(tmpdir(),'eskiz-worker-race-'))
 try{
  const child=spawnSync(process.execPath,['--no-warnings','--input-type=module','-e',`
    import assert from 'node:assert/strict'
    import * as T from './lib/tenants.mjs'
    const password='Synthetic-Worker-Original-71', next='Synthetic-Worker-New-91', email='worker-race@example.test'
    const tenant=await T.createTenant({shop_name:'Synthetic Race',owner_name:'Owner',owner_email:'owner-race@example.test',password})
    const worker=await T.addMember(tenant.id,{role:'worker',name:'Worker',email,password})
    const toggle=()=>{T.updateMember(tenant.id,worker.id,{status:'disabled'});T.updateMember(tenant.id,worker.id,{status:'active'})}
    // authMember captures password hash+epoch, yields for scrypt; change access before it resumes.
    let inFlight=T.authMember(email,password);toggle();assert.equal(await inFlight,null)
    let proof=await T.authMember(email,password);assert.equal(proof.member.role,'worker');toggle()
    assert.throws(()=>T.createSession(tenant.id,worker.id,'member',proof.workerEpoch),e=>e.code==='worker_session_revoked')
    proof=await T.authMember(email,password);let token=T.createSession(tenant.id,worker.id,'member',proof.workerEpoch)
    assert.equal(T.getSession(token).member.role,'worker');assert.equal(T.getSessionTenant(token),null)
    inFlight=T.setWorkerPassword(worker.id,next,{sessionToken:token});toggle();await assert.rejects(inFlight,e=>e.code==='worker_session_revoked')
    assert.equal(T.getSession(token),null);assert.equal(await T.verifyMemberPassword(worker.id,password),true);assert.equal(await T.verifyMemberPassword(worker.id,next),false)
    const reset=T.createPasswordReset(email);assert(T.checkPasswordReset(reset.token))
    inFlight=T.consumePasswordReset(reset.token,next);toggle();await assert.rejects(inFlight,e=>['bad_token','worker_session_revoked'].includes(e.code))
    assert.equal(T.checkPasswordReset(reset.token),null);assert.equal(await T.verifyMemberPassword(worker.id,password),true)
    proof=await T.authMember(email,password);token=T.createSession(tenant.id,worker.id,'member',proof.workerEpoch)
    const beforeReset=T.createPasswordReset(email);const change=await T.setWorkerPassword(worker.id,next,{sessionToken:token})
    assert(change.workerEpoch>proof.workerEpoch);assert.equal(T.checkPasswordReset(beforeReset.token),null);assert.equal(T.getSession(token),null)
    assert.throws(()=>T.createSession(tenant.id,worker.id,'member',proof.workerEpoch),e=>e.code==='worker_session_revoked')
    const newSession=T.createSession(tenant.id,worker.id,'member',change.workerEpoch);assert(T.getSession(newSession))
    const validReset=T.createPasswordReset(email);const restored=await T.consumePasswordReset(validReset.token,password)
    assert(restored.workerEpoch>change.workerEpoch);assert.equal(T.checkPasswordReset(validReset.token),null);assert.equal(T.getSession(newSession),null)
    assert(T.getSession(T.createSession(tenant.id,worker.id,'member',restored.workerEpoch)))
  `],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:20000,env:{...process.env,PSC_DB:join(root,'local.db'),PSC_CONTROL_DB:join(root,'control.db'),PSC_AUTH:'1',PSC_ADMIN_EMAIL:'',PSC_SECRET:'synthetic-fixture-only'}})
  assert.equal(child.status,0,child.stderr||child.stdout)
 }finally{rmSync(root,{recursive:true,force:true})}
})
