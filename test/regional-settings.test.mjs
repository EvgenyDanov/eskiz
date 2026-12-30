import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'
import { moneyFormatter, regionalDate, regionalTime, regionalDay, CURRENCY_CHOICES, LOCALE_CHOICES } from '../public/js/shared/format.js'

test('Russian regional display is independent of currency and keeps civil dates / UTC timestamp semantics', async () => {
  assert(CURRENCY_CHOICES.includes('RUB'))
  assert(LOCALE_CHOICES.some(([locale]) => locale === 'ru-RU'))
  const ru=moneyFormatter({currency:'RUB',locale:'ru-RU'})
  assert.equal(ru.money(1234.5),'1\u00a0234,50\u00a0₽')
  assert.equal(ru.number(1234.5),'1\u00a0234,5')
  assert.equal(moneyFormatter({currency:'USD',locale:'en-US'}).money(1234.5),'$1,234.50')
  assert.equal(moneyFormatter({currency:'RUB',locale:'ru-RU',charset:'latin1'}).money(1234.5),'1\u00a0234,50\u00a0RUB')
  const region={locale:'ru-RU',timezone:'Europe/Moscow'}
  assert.equal(regionalDate('2026-12-30',region),'30.12.2026')
  assert.equal(regionalDate('2026-12-30 23:30:00',region),'31.12.2026')
  assert.equal(regionalTime('2026-12-30 14:30:00',region),'17:30')
  assert.equal(regionalTime('2026-12-30 21:00:00',region),'00:00')
  assert.equal(regionalDay('Europe/Moscow',new Date('2026-12-30T22:30Z')),'2026-12-31')
  assert.equal(regionalDate('bad',region),null)
  const core=await import('../public/js/core.js')
  core.setShopFormat({currency:'RUB',...region})
  assert.equal(core.money(1234.5),ru.money(1234.5))
  assert.equal(core.fmtTime('2026-12-30 14:30:00'),'17:30')
  assert.equal(core.fmtDate('2026-12-30 23:30:00'),'31.12.2026')
  assert.equal(core.fmtDate('<script>'),'&lt;script&gt;')
  core.setShopFormat({currency:'USD',locale:'en-US'})
  assert.equal(core.money(1234.5),'$1,234.50')
})

test('new single database uses Russia, but restart preserves explicit legacy currency and ISO rows', () => {
  const temp=mkdtempSync(join(tmpdir(),'eskiz-regional-db-')), path=join(temp,'eskiz.db')
  try {
    const child=code=>spawnSync(process.execPath,['--no-warnings','--input-type=module','-e',code],{cwd:new URL('..',import.meta.url),env:{...process.env,PSC_DB:path,PSC_DEMO:'0',PSC_AUTH:'0'},encoding:'utf8',timeout:15000})
    const first=child("const {getSettings,setSetting}=await import('./lib/db.mjs');let s=getSettings();console.log(JSON.stringify([s.currency,s.locale,s.timezone]));setSetting('currency','USD');setSetting('locale','en-US');setSetting('timezone','America/New_York')")
    assert.equal(first.status,0,first.stderr)
    assert.deepEqual(JSON.parse(first.stdout),['RUB','ru-RU','Europe/Moscow'])
    const second=child("const {getSettings,run}=await import('./lib/db.mjs');let s=getSettings();console.log(JSON.stringify([s.currency,s.locale,s.timezone]));run(\"DELETE FROM settings WHERE key='currency'\")")
    assert.equal(second.status,0,second.stderr)
    assert.deepEqual(JSON.parse(second.stdout),['USD','en-US','America/New_York'])
    const third=child("const {getSettings}=await import('./lib/db.mjs');let s=getSettings();console.log(JSON.stringify([s.currency,s.locale,s.timezone]))")
    assert.equal(third.status,0,third.stderr)
    // A missing legacy currency field retains the historical fallback USD,
    // never silently assumes the new region for an existing database.
    assert.deepEqual(JSON.parse(third.stdout),['USD','en-US','America/New_York'])
  } finally {rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})

test('real shop creation seeds RU; legacy USD remains isolated; currency change requires confirmation and leaves amounts/ISO dates; PDF regional dates and RUB', {timeout:180000}, async () => {
  const temp=mkdtempSync(join(tmpdir(),'eskiz-regional-')),dest=join(temp,'demo')
  const server=await createHttpTestServer()
  const email='regional-fixture@example.test', password='synthetic-regional-test-password'
  let ctl
  try {
    const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:120000})
    assert.equal(built.status,0,built.stderr)
    const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'))
    env.PSC_TICK_MS='3600000'
    // The local guard still blocks all external connections. Switch only its demo
    // marker for the pure createTenant call, to exercise real new-shop defaults.
    const create=spawnSync(process.execPath,['--no-warnings','--import','./bin/demo-network-guard.mjs','--input-type=module','-e',
      "process.env.PSC_DEMO='0'; const {createTenant}=await import('./lib/tenants.mjs');await createTenant({shop_name:'Regional fixture',owner_name:'Regional owner',owner_email:process.argv[1],password:process.argv[2]});",email,password],
      {cwd:dest,env,encoding:'utf8',timeout:30000})
    assert.equal(create.status,0,create.stderr)
    ctl=new DatabaseSync(join(dest,'data/control.db'))
    const ruMember=ctl.prepare('SELECT * FROM members WHERE email=?').get(email)
    const oldMember=ctl.prepare('SELECT * FROM members WHERE email=?').get(readDemoEmail(dest))
    assert(ruMember && oldMember && ruMember.tenant_id!==oldMember.tenant_id)
    for(const [member,token] of [[ruMember,'regional-ru'],[oldMember,'regional-usd']]){
      ctl.prepare("INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,datetime('now','+1 hour'))").run(token,member.tenant_id,member.id)
    }
    await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
    const request=async(token,path,method='GET',body)=>fetch(server.base+path,{method,headers:{cookie:'psc_session='+token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)})
    const ok=async(token,path,method,body)=>{
      const r=await request(token,path,method,body)
      const json=await r.json(); assert([200,201].includes(r.status),path+' '+JSON.stringify(json)); return json
    }
    const ru='regional-ru', usd='regional-usd'
    const getRegion=async token=>{const s=(await ok(token,'/api/settings')).settings;return [s.currency,s.locale,s.timezone]}
    assert.deepEqual(await getRegion(ru),['RUB','ru-RU','Europe/Moscow'])
    assert.equal((await getRegion(usd))[0],'USD')
    assert.equal((await getRegion(usd))[1],'en-US')
    const make=async token=>{
      const c=await ok(token,'/api/contacts','POST',{name:'Fixture customer',email:'customer@example.test'})
      const e=await ok(token,'/api/estimates','POST',{contact_id:c.id,items:[{description:'Fixture tee',qty:2,unit_price:617.25}],tax_rate:0})
      return {id:e.id,total:e.total,created:e.created_at}
    }
    const old=await make(usd),fresh=await make(ru)
    assert.equal(old.total,1234.5);assert.equal(fresh.total,1234.5)
    const blocked=await request(usd,'/api/settings','PUT',{currency:'RUB'})
    assert.equal(blocked.status,409)
    assert.equal((await blocked.json()).code,'currency_change_confirmation_required')
    assert.equal((await getRegion(usd))[0],'USD')
    assert.equal((await ok(usd,'/api/estimates/'+old.id)).total,old.total)
    await ok(usd,'/api/settings','PUT',{currency:'RUB',confirm_currency_change:true})
    assert.equal((await getRegion(usd))[0],'RUB')
    const after=await ok(usd,'/api/estimates/'+old.id)
    assert.equal(after.total,old.total);assert.equal(after.created_at,old.created)
    await ok(usd,'/api/settings','PUT',{currency:'USD',confirm_currency_change:true})
    assert.deepEqual(await getRegion(ru),['RUB','ru-RU','Europe/Moscow'])
    const pdf=await request(ru,'/api/estimates/'+fresh.id+'/pdf')
    assert.equal(pdf.status,200)
    assert.match(pdf.headers.get('content-type'),/application\/pdf/)
    const bytes=Buffer.from(await pdf.arrayBuffer()).toString('latin1')
    assert.match(bytes,/RUB/);assert.match(bytes,/1[\u00a0 ]234,50/)
    assert.match(bytes,/\d{2}\.\d{2}\.\d{4}/)
    const legacyPdf=Buffer.from(await (await request(usd,'/api/estimates/'+old.id+'/pdf')).arrayBuffer()).toString('latin1')
    assert.match(legacyPdf,/\$1,234\.50/)
    assert.equal((await ok(usd,'/api/estimates/'+old.id)).total,old.total)
  } finally {ctl?.close();await server.close();rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
