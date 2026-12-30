import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, existsSync, readFileSync, renameSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { NEW_DB_NAME, LEGACY_DB_NAME, resolveDatabasePath, hasShopDatabase } from '../lib/db-paths.mjs'
import { ensureFolder } from '../lib/gdrive.mjs'
import { ensureTaxItem, TAX_ITEM_NAME } from '../lib/quickbooks.mjs'
import { relayConfigured, sendViaRelay } from '../lib/relay.mjs'

const root = new URL('..', import.meta.url)
const temp = () => mkdtempSync(join(tmpdir(), 'eskiz-brand-compat-'))
const makeDb = (file, value = 'original') => {
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE marker(value TEXT)')
  db.prepare('INSERT INTO marker VALUES (?)').run(value)
  db.close()
}
const readMarker = (file) => {
  const db = new DatabaseSync(file, { readOnly: true })
  try { return db.prepare('SELECT value FROM marker').get().value } finally { db.close() }
}
const run = (args, env = {}) => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:PSC_|GHL_|STRIPE_|SMTP_|TWILIO_|ESKIZ_|DATA_ROOT$)/.test(k)))
  return spawnSync(process.execPath, ['--no-warnings', ...args], { cwd: root, env: { ...clean, ...env }, encoding: 'utf8', timeout: 60000 })
}

test('DB path new/legacy/custom and ambiguous cases are read-only', () => {
  const dir = temp(), modern = join(dir, NEW_DB_NAME), legacy = join(dir, LEGACY_DB_NAME), custom = join(dir, 'custom.sqlite')
  assert.equal(resolveDatabasePath(modern), modern)
  assert.equal(resolveDatabasePath(custom), custom)
  assert.deepEqual(readdirSync(dir), [])
  assert.equal(hasShopDatabase(dir), false)
  writeFileSync(legacy, 'legacy untouched')
  assert.equal(resolveDatabasePath(modern), legacy)
  assert.equal(resolveDatabasePath(legacy), legacy)
  assert.equal(hasShopDatabase(dir), true)
  assert.equal(existsSync(modern), false)
  writeFileSync(modern, 'new untouched')
  assert.throws(() => resolveDatabasePath(modern), { code: 'ambiguous_database_path' })
  assert.equal(resolveDatabasePath(legacy), legacy)
  assert.equal(resolveDatabasePath(custom), custom)
  assert.equal(readFileSync(legacy, 'utf8'), 'legacy untouched')
  assert.equal(readFileSync(modern, 'utf8'), 'new untouched')
  const modernOnly = join(temp(), NEW_DB_NAME)
  writeFileSync(modernOnly, 'modern only')
  assert.equal(resolveDatabasePath(modernOnly), modernOnly)
  const orphan = temp(), missing = join(orphan, NEW_DB_NAME), old = join(orphan, LEGACY_DB_NAME)
  writeFileSync(old + '-wal', 'keep')
  assert.throws(() => resolveDatabasePath(missing), { code: 'database_sidecar_without_main' })
  assert.equal(resolveDatabasePath(missing, { restoring: true }), old)
  assert.equal(hasShopDatabase(orphan), true)
  assert.deepEqual(readdirSync(orphan), [LEGACY_DB_NAME + '-wal'])
})

test('real db module does not open a parallel empty file for existing legacy path', () => {
  const dir = temp(), modern = join(dir, NEW_DB_NAME), legacy = join(dir, LEGACY_DB_NAME)
  makeDb(legacy)
  const code = `import assert from 'node:assert/strict'; const { db, DB_PATH } = await import('./lib/db.mjs'); assert.equal(DB_PATH, ${JSON.stringify(legacy)}); assert.equal(db.prepare('SELECT value FROM marker').get().value, 'original'); db.close()`
  let child = run(['--input-type=module', '-e', code], { PSC_DB: modern })
  assert.equal(child.status, 0, child.stderr)
  assert.equal(existsSync(modern), false)
  makeDb(modern, 'new')
  child = run(['--input-type=module', '-e', "await import('./lib/db.mjs')"], { PSC_DB: modern })
  assert.notEqual(child.status, 0); assert.match(child.stderr, /Refusing to guess/)
  child = run(['--input-type=module', '-e', code], { PSC_DB: legacy })
  assert.equal(child.status, 0, child.stderr)
  assert.equal(readMarker(modern), 'new')
})

test('new tenant uses eskiz.db, legacy tenant reopens, duplicate names refuse without writes', () => {
  const dir = temp(), modern = join(dir, NEW_DB_NAME), ctl = join(dir, 'control.db'), env = { PSC_DB: modern, PSC_CONTROL_DB: ctl, PSC_AUTH: '1' }
  const register = `const t=await import('./lib/tenants.mjs'); const s=await t.createTenant({shop_name:'Synthetic Brand Compatibility',owner_name:'Owner',owner_email:'brand-compat@example.test',password:'test-password-only'}); const db=t.openTenantDb(s.slug); db.exec("CREATE TABLE marker(value TEXT); INSERT INTO marker VALUES ('tenant original')"); console.log('SLUG='+s.slug)`
  let child = run(['--input-type=module', '-e', register], env)
  assert.equal(child.status, 0, child.stderr); const slug = child.stdout.match(/SLUG=([^\r\n]+)/)?.[1]; assert.ok(slug)
  const tenantDir = join(dir, 'tenants', slug), fresh = join(tenantDir, NEW_DB_NAME), legacy = join(tenantDir, LEGACY_DB_NAME)
  assert.equal(existsSync(fresh), true); assert.equal(existsSync(legacy), false)
  renameSync(fresh, legacy)
  const reopen = `import assert from 'node:assert/strict'; const t=await import('./lib/tenants.mjs'); assert.equal(t.openTenantDb(${JSON.stringify(slug)}).prepare('SELECT value FROM marker').get().value,'tenant original')`
  child = run(['--input-type=module', '-e', reopen], env)
  assert.equal(child.status, 0, child.stderr); assert.equal(existsSync(fresh), false)
  makeDb(fresh, 'new')
  child = run(['--input-type=module', '-e', `import assert from 'node:assert/strict'; const t=await import('./lib/tenants.mjs'); assert.throws(()=>t.openTenantDb(${JSON.stringify(slug)}), /Refusing to guess/)`], env)
  assert.equal(child.status, 0, child.stderr)
  assert.equal(readMarker(legacy), 'tenant original'); assert.equal(readMarker(fresh), 'new')
})

test('snapshot canonicalizes legacy filenames without touching source; old and new restore into existing DB', () => {
  const data = temp(), tenantDir = join(data, 'tenants', 'synthetic'), legacy = join(data, LEGACY_DB_NAME), out = join(data, '_snapshot')
  mkdirSync(tenantDir, { recursive: true }); makeDb(legacy, 'main'); makeDb(join(tenantDir, LEGACY_DB_NAME), 'tenant')
  const snap = run(['bin/snapshot.mjs', data, out])
  assert.equal(snap.status, 0, snap.stderr)
  assert.equal(readMarker(join(out, NEW_DB_NAME)), 'main')
  assert.equal(readMarker(join(out, 'tenants__synthetic__' + NEW_DB_NAME)), 'tenant')
  assert.equal(readMarker(legacy), 'main'); assert.equal(existsSync(join(data, NEW_DB_NAME)), false)
  const dest = temp(); makeDb(join(dest, LEGACY_DB_NAME), 'replace-me')
  const oldSource = join(temp(), LEGACY_DB_NAME); makeDb(oldSource, 'old backup')
  let restore = run(['bin/restore.mjs', oldSource, '--data-root', dest, '--skip-art'])
  assert.equal(restore.status, 0, restore.stdout + restore.stderr); assert.ok(restore.stdout.includes(join(dest, LEGACY_DB_NAME)))
  assert.equal(readMarker(join(dest, LEGACY_DB_NAME)), 'replace-me')
  restore = run(['bin/restore.mjs', oldSource, '--data-root', dest, '--skip-art', '--yes'])
  assert.equal(restore.status, 0, restore.stdout + restore.stderr)
  assert.equal(readMarker(join(dest, LEGACY_DB_NAME)), 'old backup'); assert.equal(existsSync(join(dest, NEW_DB_NAME)), false)
  const freshDest = temp()
  restore = run(['bin/restore.mjs', oldSource, '--data-root', freshDest, '--skip-art', '--yes'])
  assert.equal(restore.status, 0, restore.stdout + restore.stderr); assert.equal(readMarker(join(freshDest, NEW_DB_NAME)), 'old backup')
  makeDb(join(data, NEW_DB_NAME), 'conflicting')
  const collision = run(['bin/snapshot.mjs', data, out])
  assert.notEqual(collision.status, 0); assert.match(collision.stderr, /same file/)
  assert.equal(readMarker(join(out, NEW_DB_NAME)), 'main')
  const flatData = temp(), nested = join(flatData, 'tenants', 'synthetic')
  mkdirSync(nested, { recursive: true }); makeDb(join(nested, LEGACY_DB_NAME)); makeDb(join(flatData, 'tenants__synthetic__' + LEGACY_DB_NAME))
  const flatCollision = run(['bin/snapshot.mjs', flatData, join(flatData, '_snapshot')])
  assert.notEqual(flatCollision.status, 0); assert.match(flatCollision.stderr, /same file/)
})

test('reset does not erase real legacy data or ambiguous name; exact demo only in isolated fixture', () => {
  const dir = temp(), modern = join(dir, NEW_DB_NAME), legacy = join(dir, LEGACY_DB_NAME)
  const db = new DatabaseSync(legacy)
  db.exec("CREATE TABLE contacts(id INTEGER); INSERT INTO contacts VALUES(1); CREATE TABLE settings(key TEXT, value TEXT); INSERT INTO settings VALUES('shop_name','Synthetic real business')")
  db.close()
  let child = run(['bin/reset.mjs'], { PSC_DB: modern })
  assert.notEqual(child.status, 0); assert.match(child.stderr, /Refusing to reset/); assert.equal(existsSync(legacy), true)
  makeDb(modern)
  child = run(['bin/reset.mjs'], { PSC_DB: modern })
  assert.notEqual(child.status, 0); assert.equal(existsSync(modern), true); assert.equal(existsSync(legacy), true)
  const demo = join(temp(), NEW_DB_NAME), d = new DatabaseSync(demo)
  d.exec("CREATE TABLE contacts(id INTEGER); INSERT INTO contacts VALUES(1); CREATE TABLE settings(key TEXT, value TEXT); INSERT INTO settings VALUES('shop_name','ЭСКИЗ — Демо')")
  d.close()
  child = run(['bin/reset.mjs'], { PSC_DB: demo })
  assert.equal(child.status, 0, child.stderr); assert.equal(existsSync(demo), false)
})

test('Drive legacy folder reused, new folder canonical, provider error prevents second creation', async () => {
  let calls = [], legacy = true, fail = false, modern = false
  const fetch = async (input, opts) => {
    const url = new URL(input), q = url.searchParams.get('q') || '', body = opts.body ? JSON.parse(opts.body) : null
    calls.push({ q, body })
    if (fail && q.includes('PrintShopCRM')) return Response.json({ error: { message: 'provider error' } }, { status: 500 })
    if (body) return Response.json({ id: 'modern-id' })
    if (modern && q.includes("name = 'eskiz'")) return Response.json({ files: [{ id: 'new-id' }] })
    return Response.json({ files: legacy && q.includes('PrintShopCRM') ? [{ id: 'legacy-id' }] : [] })
  }
  const options = { accessToken: 'stub', name: 'eskiz', legacyName: 'PrintShopCRM', fetch }
  let result = await ensureFolder(options); assert.equal(result.id, 'legacy-id'); assert.equal(result.legacy, true); assert.equal(calls.length, 2)
  modern = true; calls = []; result = await ensureFolder(options); assert.equal(result.id, 'new-id'); assert.equal(calls.length, 1)
  modern = false; legacy = false; calls = []; result = await ensureFolder(options); assert.equal(result.id, 'modern-id'); assert.equal(calls.at(-1).body.name, 'eskiz')
  fail = true; calls = []; result = await ensureFolder(options); assert.equal(result.ok, false); assert.ok(calls.every(x=>!x.body))
})

test('QuickBooks reuses legacy tax item before looking up or creating accounts', async () => {
  let calls = []
  const fetch = async (input, opts) => {
    const u = new URL(input), q = u.searchParams.get('query') || ''; calls.push({ q, body: opts.body })
    return Response.json({ QueryResponse: q.includes('PrintShopCRM') ? { Item: [{ Id: 'legacy-id' }] } : {} })
  }
  const result = await ensureTaxItem({ realmId: 'fixture', accessToken: 'stub', fetch })
  assert.equal(TAX_ITEM_NAME, 'Sales Tax (eskiz)'); assert.equal(result.id, 'legacy-id'); assert.equal(calls.length, 2); assert.ok(calls.every(c => !c.body))
})

test('relay with token but no explicit domain cannot send', async () => {
  const keys=['PSC_POSTMARK_TOKEN','PSC_RESEND_KEY','PSC_RELAY_DOMAIN']
  const before=Object.fromEntries(keys.map(k=>[k,process.env[k]]))
  const priorFetch=globalThis.fetch
  try {
    process.env.PSC_POSTMARK_TOKEN='synthetic'; delete process.env.PSC_RELAY_DOMAIN; delete process.env.PSC_RESEND_KEY
    globalThis.fetch=async()=>{ throw Error('unexpected network') }
    assert.equal(relayConfigured(),false)
    const result=await sendViaRelay({to:'synthetic@example.test',subject:'test',text:'demo'})
    assert.equal(result.ok,false); assert.match(result.error,/PSC_RELAY_DOMAIN/)
    process.env.PSC_RELAY_DOMAIN='relay.example.test'
    let captured
    globalThis.fetch=async (url, opts)=>{captured=JSON.parse(opts.body); return Response.json({MessageID:'stub'})}
    const sent=await sendViaRelay({to:'synthetic@example.test',subject:'test',text:'demo'})
    assert.equal(sent.ok,true); assert.match(captured.From,/ЭСКИЗ/); assert.match(captured.From,/@relay\.example\.test>/)
  } finally {globalThis.fetch=priorFetch;for(const k of keys)if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k]}
})
