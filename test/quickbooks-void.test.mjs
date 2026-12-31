import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

test('QuickBooks: a voided invoice is voided there, never pushed as live A/R', async () => {
  const qbo = await import('../lib/quickbooks.mjs')
  let seen
  const fetch = async (url, init) => { seen = { url, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ Invoice: { Id: '1042', SyncToken: '4' } })) }
  const r = await qbo.voidInvoice({ realmId: 'r', accessToken: 't', apiBase: 'https://qbo.test', qboId: '1042', syncToken: '3', fetch })
  assert.deepEqual(r, { ok: true, id: '1042', syncToken: '4' })
  assert.match(seen.url, /\/invoice\?operation=void$/)
  assert.deepEqual(seen.body, { Id: '1042', SyncToken: '3' })
  const src = readFileSync(new URL('../server.mjs', import.meta.url), 'utf8')
  const inner = src.slice(src.indexOf('async function syncInvoiceToQboInner'))
  assert.ok(inner.indexOf("inv.status === 'void'") > 0 && inner.indexOf("inv.status === 'void'") < inner.indexOf('qbo.pushInvoice('), 'the void check runs before any invoice push')
})
