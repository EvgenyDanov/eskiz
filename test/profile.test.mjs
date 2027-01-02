import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,basename} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {ownProfileAllowed,validateProfileName,profilePublic,profileWriteAllowed,validateProfileFields} from '../lib/profile.mjs'
import {canonicalAvatar} from '../lib/profile-avatar.mjs'
import pngjs from 'pngjs'

test('profile helpers allow only real member sessions, validate only a bounded name, and never leak hashes',()=>{
  const member={id:7,tenant_id:2,status:'active',role:'staff',name:'Ирина',email:'staff@example.test',password_hash:'secret'}
  const tenant={id:2,status:'active',shop_name:'Организация',password_hash:'secret'}
  const req={member,tenant,role:'staff',headers:{},is:()=>true}
  assert.equal(ownProfileAllowed({authEnabled:true,req,sessionSource:'member'}),true)
  for(const sessionSource of ['unknown','support',null])assert.equal(ownProfileAllowed({authEnabled:true,req,sessionSource}),false)
  assert.equal(ownProfileAllowed({authEnabled:false,req,sessionSource:'member'}),false)
  assert.equal(ownProfileAllowed({authEnabled:true,req:{...req,member:{...member,tenant_id:3}},sessionSource:'member'}),false)
  assert.equal(ownProfileAllowed({authEnabled:true,req:{...req,member:{...member,status:'disabled'}},sessionSource:'member'}),false)
  assert.equal(ownProfileAllowed({authEnabled:true,req:{...req,headers:{authorization:'Bearer key'}},sessionSource:'member'}),false)
  assert.equal(profileWriteAllowed(req),true)
  assert.equal(profileWriteAllowed({...req,headers:{'sec-fetch-site':'same-site'}}),false)
  assert.equal(profileWriteAllowed({...req,is:()=>false}),false)
  assert.equal(validateProfileName({name:'  Ирина  Петрова  '}),'Ирина Петрова')
  for(const bad of [{},{name:' '},{name:42},{name:'x'.repeat(81)},{name:'a\nb'},{name:'x',role:'owner'},{name:'x',email:'a@example.test'},{name:'x',id:7},{name:'x',tenant_id:2},['x']])assert.equal(validateProfileName(bad),null)
  assert.deepEqual(profilePublic(member,tenant),{name:'Ирина',email:'staff@example.test',role:'staff',organization:'Организация',phone:'',contact_email:'',about:'',position:'',department:'',language:'',theme:'',has_avatar:false})
})

const root=new URL('..',import.meta.url)
test('own profile and password change enforce actual member identity, role, CSRF, support and session rules',{timeout:180000},async()=>{
  const tmp=mkdtempSync(join(tmpdir(),'eskiz-profile-test-')),dest=join(tmp,'demo')
  const server=await createHttpTestServer()
  try{
    const p=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
    assert.equal(p.status,0,'demo preparation failed')
    const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8')),txt=readFileSync(join(dest,'LOGIN.txt'),'utf8')
    const ownerEmail=txt.match(/^Email: (.+)$/m)?.[1]?.trim(),ownerPassword=txt.match(/^Password: (.+)$/m)?.[1]?.trim()
    assert(ownerEmail&&ownerPassword)
    env.PSC_ADMIN_EMAIL=ownerEmail
    await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
    const request=(path,{method='GET',cookie,body,headers={}}={})=>fetch(server.base+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
    const session=r=>r.headers.getSetCookie().find(c=>c.startsWith('psc_session='))?.split(';')[0]
    const signIn=async(email,password)=>{const r=await request('/api/auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);const c=session(r);assert(c);return c}
    const profile=async cookie=>{const r=await request('/api/auth/profile',{cookie});assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');const d=await r.json();assert.deepEqual(Object.keys(d.profile).sort(),['about','contact_email','department','email','has_avatar','language','name','organization','phone','position','role','theme']);return d.profile}
    const me=async cookie=>(await request('/api/auth/me',{cookie})).json()
    assert.equal((await request('/api/auth/profile')).status,401)
    const owner=await signIn(ownerEmail,ownerPassword)
    const ownerInitial=await profile(owner)
    const members=[{role:'manager',name:'Руководитель тест',email:'profile-manager@example.test',password:'Synthetic-manager-password-88'},{role:'staff',name:'Сотрудник тест',email:'profile-staff@example.test',password:'Synthetic-staff-password-88'}]
    for(const member of members){const r=await request('/api/members',{method:'POST',cookie:owner,body:member});assert.equal(r.status,200,await r.clone().text());member.cookie=await signIn(member.email,member.password)}
    for(const [role,c,email,newName] of [['owner',owner,ownerEmail,'Владелец профиль'],...members.map(m=>[m.role,m.cookie,m.email,m.name+' обновлён'])]){
      assert.equal((await me(c)).can_edit_profile,true)
      const before=await profile(c);assert.equal(before.email,email);assert.equal(before.role,role)
      const changed=await request('/api/auth/profile',{method:'PATCH',cookie:c,body:{name:newName}})
      assert.equal(changed.status,200);assert.equal((await changed.json()).profile.name,newName)
      const after=await profile(c);assert.equal(after.name,newName);assert.equal(after.email,before.email);assert.equal(after.role,before.role);assert.equal(after.organization,before.organization)
      assert.equal((await me(c)).member.name,newName)
    }
    const staff=members.find(m=>m.role==='staff'),manager=members.find(m=>m.role==='manager'),beforeStaff=await profile(staff.cookie)
    for(const body of [{name:'x',role:'owner'},{name:'x',email:ownerEmail},{name:'x',id:1},{name:'x',tenant_id:1},{name:'a\nb'},{name:' '},{name:'x'.repeat(81)}]){
      const r=await request('/api/auth/profile',{method:'PATCH',cookie:staff.cookie,body});assert.equal(r.status,400);assert.ok(['profile_invalid_name','profile_invalid_fields'].includes((await r.json()).code))
    }
    assert.equal((await request('/api/auth/profile',{method:'PATCH',cookie:staff.cookie,body:{name:'Not allowed'},headers:{'Sec-Fetch-Site':'same-site'}})).status,403)
    assert.equal((await request('/api/auth/profile',{method:'PATCH',cookie:staff.cookie,body:{name:'Not allowed'},headers:{'Content-Type':'text/plain'}})).status,403)
    assert.equal((await request('/api/auth/profile',{cookie:owner,headers:{Authorization:'Bearer psc_live_fixture'}})).status,403)
    assert.equal((await request('/api/auth/profile',{headers:{Authorization:'Bearer psc_agent_fixture'}})).status,403)
    assert.deepEqual(await profile(staff.cookie),beforeStaff)
    assert.equal((await profile(manager.cookie)).name,manager.name+' обновлён')
    assert.equal((await profile(owner)).name,'Владелец профиль')
    // Real member-only profile data and preferences do not change another account or login.
    const details={phone:'+7 (999) 555-12-34',contact_email:'work@example.test',about:'<script>test</script>',language:'en',theme:'dark'}
    let r=await request('/api/auth/profile',{method:'PATCH',cookie:staff.cookie,body:details})
    assert.equal(r.status,200,await r.clone().text())
    for(const [k,v] of Object.entries(details))assert.equal((await profile(staff.cookie))[k],v)
    assert.equal((await profile(manager.cookie)).phone,'')
    assert.equal((await me(staff.cookie)).profile_preferences.language,'en')
    assert.equal((await me(staff.cookie)).profile_preferences.theme,'dark')
    assert(!Object.hasOwn(await me(staff.cookie),'phone'))
    for(const body of [{position:'Boss'},{department:'Other'},{language:'xx'},{theme:'pink'},{contact_email:'javascript:alert(1)'},{phone:'a'},{about:'x'.repeat(1001)}])assert.equal((await request('/api/auth/profile',{method:'PATCH',cookie:staff.cookie,body})).status,400)
    const roster=(await (await request('/api/members',{cookie:owner})).json()).members
    const staffId=roster.find(m=>m.email===staff.email).id,ownerId=roster.find(m=>m.email===ownerEmail).id
    const personnel='/api/members/'+staffId+'/profile'
    assert.equal((await request(personnel,{cookie:staff.cookie})).status,403)
    assert.equal((await request(personnel,{method:'PATCH',cookie:manager.cookie,body:{position:'Designer',department:'Art'}})).status,200)
    assert.equal((await profile(staff.cookie)).position,'Designer')
    assert.equal((await profile(staff.cookie)).department,'Art')
    assert.equal((await request('/api/members/'+ownerId+'/profile',{method:'PATCH',cookie:manager.cookie,body:{position:'Boss'}})).status,403)
    assert.equal((await request(personnel,{method:'PATCH',cookie:owner,body:{phone:'123'}})).status,400)
    const png=pngjs.PNG.sync.write({width:8,height:8,data:Buffer.alloc(8*8*4,255)})
    const avatar='/api/auth/profile/avatar'
    r=await request(avatar,{method:'PUT',cookie:staff.cookie,body:{png:png.toString('base64')}})
    assert.equal(r.status,200,await r.clone().text())
    assert.equal((await profile(staff.cookie)).has_avatar,true)
    r=await request(avatar,{cookie:staff.cookie})
    assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(pngjs.PNG.sync.read(Buffer.from(await r.arrayBuffer())).width,8)
    assert.equal((await request(avatar,{cookie:manager.cookie})).status,404)
    assert.equal((await request(avatar)).status,401)
    for(const body of [{png:Buffer.concat([png,Buffer.from('<script>')]).toString('base64')},{png:'abc'},{png:png.subarray(0,30).toString('base64')},{png:'A'.repeat(450000)},{png:png.toString('base64'),remove:true}])assert.equal((await request(avatar,{method:'PUT',cookie:staff.cookie,body})).status,400)
    assert.equal((await request(avatar,{method:'PUT',cookie:staff.cookie,body:{remove:true},headers:{'Sec-Fetch-Site':'cross-site'}})).status,403)
    assert.equal((await request(avatar,{method:'PUT',cookie:staff.cookie,body:{remove:true}})).status,200)
    assert.equal((await request(avatar,{cookie:staff.cookie})).status,404)
    // Appearance has a bounded per-member bucket separate from other personal
    // writes. Theme cycling in one LAN/IP must not block a colleague or consume
    // the 15-minute edit-profile bucket.
    for(let i=0;i<30;i++){
      const theme=i%2?'dark':'light'
      const changed=await request('/api/auth/profile',{method:'PATCH',cookie:staff.cookie,body:{theme}})
      assert.equal(changed.status,200,'appearance save '+i)
    }
    const limited=await request('/api/auth/profile',{method:'PATCH',cookie:staff.cookie,body:{theme:'air'}})
    assert.equal(limited.status,429)
    assert.equal((await limited.json()).code,'rate_limited')
    assert((Number(limited.headers.get('retry-after'))||0)>0)
    assert.equal((await request('/api/auth/profile',{method:'PATCH',cookie:manager.cookie,body:{theme:'glass'}})).status,200)
    assert.equal((await profile(manager.cookie)).theme,'glass')
    assert.equal((await profile(staff.cookie)).theme,'dark')
    assert.equal((await request('/api/auth/profile',{method:'PATCH',cookie:owner,body:{theme:'storm'}})).status,200)
    assert.equal((await request('/api/auth/profile',{method:'PATCH',cookie:owner,body:{about:'Synthetic owner preference independent of theme cap'}})).status,200)
    assert.equal((await request('/api/auth/profile',{method:'PATCH',cookie:manager.cookie,body:{theme:'light'},headers:{'Sec-Fetch-Site':'same-site'}})).status,403)
    const staff2=await signIn(staff.email,staff.password)
    const pwdBody={current_password:staff.password,new_password:'Synthetic-next-staff-password-99'}
    const cross=await request('/api/auth/password',{method:'POST',cookie:staff.cookie,body:pwdBody,headers:{'Sec-Fetch-Site':'cross-site'}});assert.equal(cross.status,403)
    const wrong=await request('/api/auth/password',{method:'POST',cookie:staff.cookie,body:{...pwdBody,current_password:'not-current-password'}});assert.equal(wrong.status,401);assert.equal((await wrong.json()).code,'profile_password_wrong')
    const short=await request('/api/auth/password',{method:'POST',cookie:staff.cookie,body:{...pwdBody,new_password:'short'}});assert.equal(short.status,400)
    const pass=await request('/api/auth/password',{method:'POST',cookie:staff.cookie,body:pwdBody});assert.equal(pass.status,200);const newCookie=session(pass);assert(newCookie)
    assert.equal((await profile(newCookie)).name,beforeStaff.name)
    for(const old of [staff.cookie,staff2])assert.equal((await request('/api/auth/profile',{cookie:old})).status,401)
    assert.equal((await request('/api/auth/login',{method:'POST',body:{email:staff.email,password:staff.password}})).status,401)
    assert.equal((await profile(await signIn(staff.email,pwdBody.new_password))).role,'staff')
    assert.equal((await profile(manager.cookie)).email,manager.email)
    // The operator's support session resolves to the other owner but must not edit that owner.
    const other={shop_name:'Synthetic other shop',owner_name:'Other owner',owner_email:'other-profile@example.test',password:'Synthetic-other-password-77'}
    const made=await request('/api/admin/shops',{method:'POST',cookie:owner,body:other});assert.equal(made.status,200,await made.clone().text());const id=(await made.json()).shop.id
    const support=await request('/api/admin/shops/'+id+'/signin',{method:'POST',cookie:owner,body:{}});assert.equal(support.status,200);const supportCookie=session(support);assert(supportCookie)
    assert.equal((await me(supportCookie)).can_edit_profile,false)
    assert.equal((await request('/api/auth/profile',{cookie:supportCookie})).status,403)
    assert.equal((await request('/api/auth/profile',{method:'PATCH',cookie:supportCookie,body:{name:'Impersonation rename'}})).status,403)
    assert.equal((await request('/api/auth/password',{method:'POST',cookie:supportCookie,body:{current_password:other.password,new_password:'Synthetic-unauthorized-password-88'}})).status,403)
    const realOther=await signIn(other.owner_email,other.password);assert.equal((await profile(realOther)).name,other.owner_name)
    await server.stop()
    await server.start({cwd:dest,env:{...env,PSC_AUTH:'0'},args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
    assert.equal((await request('/api/auth/profile')).status,401)
    assert.equal((await request('/api/auth/profile',{method:'PATCH',body:{name:'not allowed'}})).status,401)
  } finally{
    await server.close()
    const absolute=realpathSync(tmp);assert.equal(dirname(absolute),realpathSync(tmpdir()));assert(basename(absolute).startsWith('eskiz-profile-test-'))
    rmSync(absolute,{recursive:true,force:true,maxRetries:10,retryDelay:200})
  }
})
