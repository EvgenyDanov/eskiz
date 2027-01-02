import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {resolve,dirname,join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
const f=await makeStatsFixture({PSC_ADMIN_EMAIL:'demo@eskiz.example.test'},resolve(process.argv[2]))
try{
 const req=async(method,path,body,cookie=f.owner)=>{const r=await fetch(f.server.base+'/api'+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});let b;try{b=await r.json()}catch{}return {status:r.status,b,headers:r.headers}}
 const ck=r=>r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]
 const login=async(email,password)=>{const r=await req('POST','/auth/login',{email,password},'');assert.equal(r.status,200,JSON.stringify(r.b));return ck(r)}
 const body=name=>({request_id:randomUUID(),name}),create=async(p,cookie)=>await req('POST','/contacts',p,cookie)
 const oldManager=await login('stats-manager@example.test',f.secrets[1]),oldOwner=f.owner
 const probe=body('Synthetic legacy ordinary API'),m=body('Synthetic stable principal')
 await f.restart(false)
 assert.equal((await create(probe,oldOwner)).status,403)
 assert.equal((await create(m,oldManager)).status,403)
 assert.equal((await create({name:'Ordinary old-owner contact'},oldOwner)).status,200)
 assert.equal((await create({name:'Ordinary old-manager contact'},oldManager)).status,200)
 const managerNew=await login('stats-manager@example.test',f.secrets[1]),first=await create(m,managerNew);assert.equal(first.status,200)
 const mgr2=await login('stats-manager@example.test',f.secrets[1]);assert.equal((await create(m,mgr2)).b.id,first.b.id)
 const receipt=f.db.prepare('SELECT * FROM order_inline_contact_receipts WHERE contact_id=?').get(first.b.id)
 assert.equal(receipt.principal,'member:'+f.manager.id);assert(!JSON.stringify(receipt).includes(m.name))
 const dataDir=dirname(dirname(dirname(f.db.location('main')))),tokenOf=c=>c.split('=')[1]
 const noTelemetry=await login('stats-manager@example.test',f.secrets[1]),usageDb=new DatabaseSync(join(dataDir,'usage.db'));usageDb.exec('PRAGMA busy_timeout=5000')
 usageDb.prepare('DELETE FROM sessions WHERE hash=?').run(createHash('sha256').update(tokenOf(noTelemetry)).digest('hex'));usageDb.close()
 assert.equal((await create(m,noTelemetry)).b.id,first.b.id)
 let owner=await login('demo@eskiz.example.test',f.secrets[1])
 const o=body('Synthetic proven owner');assert.equal((await create(o,owner)).status,200)
 const shops=await req('GET','/admin/shops',undefined,owner);assert.equal(shops.status,200);const other=shops.b.shops.find(x=>x.slug==='stats-other');assert(other)
 const supportRes=await req('POST','/admin/shops/'+other.id+'/signin',{},owner);assert.equal(supportRes.status,200)
 const support=ck(supportRes),supportBody=body('Synthetic denied support contact')
 const supportUsage=new DatabaseSync(join(dataDir,'usage.db'));supportUsage.exec('PRAGMA busy_timeout=5000')
 supportUsage.prepare('DELETE FROM sessions WHERE hash=?').run(createHash('sha256').update(tokenOf(support)).digest('hex'));supportUsage.close()
 const authDb=new DatabaseSync(join(dataDir,'control.db'));assert.equal(authDb.prepare('SELECT auth_origin FROM sessions WHERE token=?').get(tokenOf(support)).auth_origin,'support');authDb.close()
 assert.equal((await create(supportBody,support)).status,403)
 assert.equal((await create({name:'Ordinary support compatibility'},support)).status,200)
 const foreign=await login('stats-other-owner@example.test',f.secrets[1]);assert.equal((await create(supportBody,foreign)).status,200)
 owner=await login('demo@eskiz.example.test',f.secrets[1])
 const next='Synthetic-Rotated-Shift-2027!',rotate=await req('POST','/auth/password',{current_password:f.secrets[1],new_password:next},managerNew)
 assert.equal(rotate.status,200,JSON.stringify(rotate.b));const rotated=ck(rotate)
 assert.equal((await create(m,managerNew)).status,401);assert.equal((await create(m,rotated)).b.id,first.b.id)
 const resetPassword='Synthetic-Reset-Shift-2027!',resetToken=randomUUID(),resetDb=new DatabaseSync(join(dataDir,'control.db'));resetDb.exec('PRAGMA busy_timeout=5000')
 resetDb.prepare('INSERT INTO password_resets(member_id,token_hash,expires_at) VALUES(?,?,?)').run(f.manager.id,createHash('sha256').update(resetToken).digest('hex'),new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));resetDb.close()
 const reset=await req('POST','/auth/reset',{token:resetToken,password:resetPassword},'');assert.equal(reset.status,200,JSON.stringify(reset.b));const resetCookie=ck(reset)
 assert.equal((await create(m,rotated)).status,401);assert.equal((await create(m,resetCookie)).b.id,first.b.id)
 const memberEmail='inline-invited@example.test',memberPassword='Synthetic-Invite-2027!'
 const invite=await req('POST','/members',{name:'Invited test',role:'manager',email:memberEmail,password:memberPassword},owner);assert.equal(invite.status,200)
 const invited=await login(memberEmail,memberPassword),inviteBody=body('Synthetic invite keyed'),made=await create(inviteBody,invited);assert.equal(made.status,200)
 const members=(await req('GET','/members',undefined,owner)).b.members,invitedId=members.find(x=>x.email===memberEmail).id
 assert.equal((await req('DELETE','/members/'+invitedId,undefined,owner)).status,200);assert.equal((await create(inviteBody,invited)).status,401)
 assert.equal((await req('POST','/members',{name:'New invited identity',role:'manager',email:memberEmail,password:memberPassword},owner)).status,200)
 const recreated=await login(memberEmail,memberPassword),newCreated=await create(inviteBody,recreated);assert.equal(newCreated.status,200);assert.notEqual(newCreated.b.id,made.b.id)
 const signup=await req('POST','/auth/signup',{shop_name:'Synthetic registration',owner_name:'Synthetic owner',email:'inline-new-owner@example.test',password:'Synthetic-Signup-2027!'},'')
 assert.equal(signup.status,200,JSON.stringify(signup.b));assert.equal((await create(body('Synthetic signup keyed'),ck(signup))).status,200)
 const frozen=f.db.prepare('SELECT * FROM order_inline_contact_receipts ORDER BY principal,key_sha256').all()
 // Don't replay keyed requests in old unkeyed runtime. Ensure old ordinary operation remains
 // available and all receipts persist across the actual downgrade and second upgrade.
 await f.restart(true)
 const oldOwnerAgain=await login('demo@eskiz.example.test',f.secrets[1]),oldManagerAgain=await login('stats-manager@example.test',resetPassword)
 assert.equal((await create({name:'Ordinary rollback contact'},oldManagerAgain)).status,200)
 assert.deepEqual(f.db.prepare('SELECT * FROM order_inline_contact_receipts ORDER BY principal,key_sha256').all(),frozen)
 await f.restart(false);assert.equal((await create(m,oldManagerAgain)).status,403);assert.equal((await create(o,oldOwnerAgain)).status,403)
 const newManagerAgain=await login('stats-manager@example.test',resetPassword);assert.equal((await create(m,newManagerAgain)).b.id,first.b.id)
 const newOwnerAgain=await login('demo@eskiz.example.test',f.secrets[1]);assert.equal((await create(o,newOwnerAgain)).status,200)
 assert.deepEqual(f.db.prepare('SELECT * FROM order_inline_contact_receipts ORDER BY principal,key_sha256').all(),frozen);assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
 console.log('PASS stable tenant/member identity across login, password rotation/reset, independent telemetry, support, invitation, deletion/recreation, signup and actual old/new rollback; ordinary API unchanged')
}finally{await f.close()}
