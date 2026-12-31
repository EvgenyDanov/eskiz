import { readDemoEmail } from './demo-credentials.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './http-test-server.mjs'

const root = new URL('../..', import.meta.url)
export async function withDemo(run) {
  const tmp = mkdtempSync(join(tmpdir(), 'psc-demo-test-'))
  mkdirSync(join(tmp, '.evaluation'))
  const dest = join(tmp, '.evaluation', 'instance')
  const sentinel = join(tmp, 'real-shop.db'); writeFileSync(sentinel, 'existing customer data')
  const httpServer = await createHttpTestServer(), port = httpServer.port
  try {
    const args = ['bin/demo.mjs', dest, String(port)]
    const r = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 120000,
      env: { ...process.env, PSC_DB: sentinel, PSC_CONTROL_DB: sentinel, PSC_PLATFORM_STRIPE_SECRET: 'do-not-inherit', PSC_CUSTOMER_LANGUAGE:'EN' } })
    assert.equal(r.status, 0, r.error?.message || r.stderr)
    assert.equal(readFileSync(sentinel, 'utf8'), 'existing customer data')
    // An evaluation install redistributes the same dependencies, so its notices
    // must travel with them instead of being left behind in the source checkout.
    for (const path of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'third-party/nodable-entities/LICENSE',
      'docs/third-party/README.md', 'docs/third-party/dependency-inventory.json',
      'docs/third-party/nodable-notice-verification.json']) {
      assert.deepEqual(readFileSync(join(dest, path)), readFileSync(new URL(path, root)),
        `The isolated demo must preserve ${path} unchanged`)
    }
    const config = JSON.parse(readFileSync(join(dest, 'demo-env.json'), 'utf8'))
    assert.equal(config.PSC_PLATFORM_STRIPE_SECRET, undefined)
    assert.equal(config.PSC_CONTROL_DB, undefined)
    assert.equal(config.PSC_CUSTOMER_LANGUAGE,'en')
    assert.equal(readDemoEmail(dest), 'demo@eskiz.example.test')
    assert.equal(JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8')).scripts.start, 'node start.mjs')
    const login = readFileSync(join(dest, 'LOGIN.txt'), 'utf8')
    assert.doesNotMatch(r.stdout, new RegExp(login.match(/Password: (.+)/)[1]))
    const again = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' })
    assert.notEqual(again.status, 0, 'never reseed an existing demo')
    assert.equal(readFileSync(join(dest, 'LOGIN.txt'), 'utf8'), login)
    let log = ''
    await httpServer.start({ cwd: dest, env: config, args: ['--no-warnings', '--import', './bin/demo-network-guard.mjs', 'server.mjs'], onOutput: text => { log += text } })
    const base = httpServer.base
    let ready = false
    for (let i=0;i<100;i++) {
      try { const h=await fetch(base+'/health'); if(h.ok){ready=true;break} } catch {}
      await new Promise(r=>setTimeout(r,50))
    }
    assert(ready, log)
    const res = await fetch(base+'/api/auth/login', { method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:readDemoEmail(dest),password:login.match(/Password: (.+)/)[1]}) })
    assert.equal(res.status, 200, await res.clone().text())
    const cookie=res.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
    const get = path => fetch(base+path, {headers:{Cookie:cookie}})
    const {settings} = await (await get('/api/settings')).json()
    const me = await (await get('/api/auth/me')).json()
    assert.equal(me.member.name, 'Администратор ЭСКИЗ')
    assert.equal(me.member.email, readDemoEmail(dest))
    assert.equal(me.shop_name, 'ЭСКИЗ — Демо')
    assert.equal(settings.shop_name, 'ЭСКИЗ — Демо')
    assert.equal(settings.shop_email, readDemoEmail(dest))
    assert.match(settings.brand_tagline, /Вымышленные данные.*Внешние подключения отключены/)
    const {contacts} = await (await get('/api/contacts')).json()
    assert.equal(contacts.length,8)
    const write = (path,body,method='POST',extra={}) => fetch(base+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json',...extra},body:JSON.stringify(body)})
    await run({base, cookie, get, write, contacts, settings})
  } finally {
    await httpServer.close()
    rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200})
  }
}
