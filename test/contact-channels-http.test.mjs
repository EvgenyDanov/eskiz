import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeContactProfiles} from '../lib/contact-channels.mjs'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'

const vk={type:'vk',label:'',identifier:'@fictional_brand',url:'https://vk.com/fictional_brand',primary:true}
const tg={type:'telegram',label:'',identifier:'@fixture_account',url:'https://t.me/fixture_account',primary:false}
const wa={type:'whatsapp',label:'',identifier:'+7 999 000 00 01',url:'https://wa.me/79990000001',primary:false}
const other={type:'other',label:'MAX',identifier:'Fixture customer',url:'https://example.test/customer-1',primary:false}

test('direct account links are validated without lookup or generated URLs',()=>{
 assert.deepEqual(normalizeContactProfiles([vk,tg,wa,other]),[vk,tg,wa,other])
 assert.deepEqual(normalizeContactProfiles([{...tg,url:''}]),[{...tg,url:''}])
 for(const url of ['javascript:alert(1)','http://t.me/fixture_account','https://t.me.evil.test/fixture_account','https://t.me@evil.test/account','https://t.me\\@evil.test/account','https://t.me/other','https://t.me/share?url=https://evil.test','https://t.me/login','https://t.me/fixture_account#secret','https://t.me/fixture_account%0d']){
  assert.throws(()=>normalizeContactProfiles([{...tg,url}]),{code:'contact_channel_invalid'})
 }
 for(const r of [{...vk,url:'https://vk.com/away.php?to=https://example.test'},{...wa,url:'https://wa.me/79990000002'},{...wa,url:'https://api.whatsapp.com/send?phone=79990000001&text=Send'}, {...other,url:'https://user:pass@example.test/path'},{...other,url:'https://vk.com/fictional_brand'}, {...other,label:''}, {...tg,url:'',identifier:''},{...tg,primary:'true'}, {...tg,extra:'x'}])assert.throws(()=>normalizeContactProfiles([r]),{code:'contact_channel_invalid'})
 assert.throws(()=>normalizeContactProfiles([vk,{...tg,primary:true}]),{code:'contact_channel_invalid'})
 assert.throws(()=>normalizeContactProfiles([vk,vk]),{code:'contact_channel_invalid'})
 assert.throws(()=>normalizeContactProfiles(Array(21).fill(tg)),{code:'contact_channel_invalid'})
})

test('contact channel CRUD exact, atomic, tenant-local, stale and role checks; old contact and portal unchanged',async()=>{
 const f=await makeStatsFixture()
 try{
  const owner=f.owner,manager=f.manager.cookie,staff=f.worker.cookie,foreign=f.foreign.cookie
  const get=(id,cookie=owner)=>f.req('/contacts/'+id+'/channels',undefined,cookie)
  const put=async(id,payload,cookie=manager,method='PUT')=>{
   const r=await fetch(f.server.base+'/api/contacts/'+id+'/channels',{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(payload?{body:JSON.stringify(payload)}:{})});return {status:r.status,headers:r.headers,body:await r.json()}
  }
  const customer=await f.expect(200,'/contacts',{name:'Social channel fixture',email:'social-only@example.test',phone:'+79990000001'})
  const existing=f.db.prepare('SELECT * FROM contacts WHERE id=?').get(customer.id)
  const id=customer.id,initial=await get(id)
  assert.equal(initial.status,200);assert.deepEqual(initial.body.profiles,[]);assert.match(initial.headers.get('cache-control'),/no-store/)
  const payload={revision:initial.body.revision,profiles:[vk,tg,wa,other]}
  assert.equal((await put(id,payload,staff)).status,403)
  assert.equal((await put(id,payload,'')).status,401)
  assert.equal((await get(id,'')).status,401)
  assert.equal((await get(id,foreign)).status,404)
  assert.equal((await put(id,payload,foreign)).status,404)
  for(const profiles of [[{...tg,url:'https://evil.test/fixture_account'}],[vk,{...tg,primary:true}],[vk,{...wa,identifier:'00000000'}]]){
   assert.equal((await put(id,{revision:initial.body.revision,profiles})).status,400)
   assert.deepEqual((await get(id)).body,initial.body)
  }
  const saved=await put(id,payload)
  assert.equal(saved.status,200);assert.deepEqual(saved.body.profiles,payload.profiles);assert.notEqual(saved.body.revision,initial.body.revision)
  assert.deepEqual((await get(id,staff)).body.profiles,payload.profiles)
  assert.deepEqual(f.db.prepare('SELECT * FROM contacts WHERE id=?').get(id),existing)
  assert.equal((await put(id,payload)).status,409)
  assert.equal((await put(id,{revision:saved.body.revision,profiles:payload.profiles})).body.revision,saved.body.revision)
  // Ordinary contact edits, list, public portal and order data do not copy private channels.
  const contactRes=await f.expect(200,'/contacts/'+id,undefined,manager)
  assert(!JSON.stringify(contactRes).includes('fictional_brand'))
  const list=await f.expect(200,'/contacts',undefined,manager);assert(!JSON.stringify(list).includes('fixture_account'))
  const job=await f.expect(200,'/jobs',{contact_id:id,title:'Social private job'})
  const sw=await f.expect(200,'/order-workspace/job/'+job.id,undefined,staff)
  assert(!JSON.stringify(sw).includes('fictional_brand'));assert.equal(sw.capabilities.sales,false)
  const ordinary=await fetch(f.server.base+'/api/contacts/'+id,{method:'PUT',headers:{'Content-Type':'application/json',Cookie:manager},body:JSON.stringify({name:'Social fixture revised'})});assert.equal(ordinary.status,200)
  assert.deepEqual((await get(id)).body.profiles,payload.profiles)
  const portal=await f.expect(200,'/contacts/'+id+'/portal-link',undefined,manager)
  const u=new URL(portal.url,f.server.base),page=await fetch(f.server.base+u.pathname+u.search)
  assert.equal(page.status,200);assert(!(await page.text()).includes('fictional_brand'))
  const updated=await put(id,{revision:saved.body.revision,profiles:[{...tg,primary:true},other]})
  assert.equal(updated.status,200);assert.deepEqual(updated.body.profiles,[{...tg,primary:true},other])
  await f.restart();assert.deepEqual((await get(id)).body.profiles,updated.body.profiles)
  const clear=await put(id,{revision:updated.body.revision,profiles:[]})
  assert.equal(clear.status,200);assert.deepEqual(clear.body.profiles,[])
  // A contact with the highest numeric ID can be deleted and the ID reused; an old editor cannot write into it.
  const last=await f.expect(200,'/contacts',{name:'Delete-and-reuse fixture'}),old=await get(last.id)
  const del=await fetch(f.server.base+'/api/contacts/'+last.id,{method:'DELETE',headers:{Cookie:manager}});assert.equal(del.status,200)
  assert.equal(f.db.prepare('SELECT count(*) n FROM contact_channels WHERE contact_id=?').get(last.id).n,0)
  const successor=await f.expect(200,'/contacts',{name:'Successor fixture'});assert.equal(successor.id,last.id)
  assert.notEqual((await get(successor.id)).body.revision,old.body.revision)
  assert.equal((await put(successor.id,{revision:old.body.revision,profiles:[vk]})).status,409)
 }finally{await f.close()}
})
