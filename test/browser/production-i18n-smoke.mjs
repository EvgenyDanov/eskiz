#!/usr/bin/env node
// Проверка локализации в настоящем браузере на одноразовых синтетических данных.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from '../helpers/http-test-server.mjs'
import { readDemoEmail } from '../helpers/demo-credentials.mjs'
import { isolateBrowser, redact } from './isolation.mjs'

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const temp = mkdtempSync(join(tmpdir(), 'eskiz-production-i18n-'))
const dest = join(temp, 'demo')
const server = await createHttpTestServer()
let browser
try {
  const built = spawnSync(process.execPath, ['bin/demo.mjs', dest, String(server.port)], { cwd: root, encoding: 'utf8', timeout: 90000 })
  assert.equal(built.status, 0, built.stderr)
  const env = JSON.parse(readFileSync(join(dest, 'demo-env.json'), 'utf8'))
  env.PSC_TICK_MS = '3600000'
  assert.equal(env.PSC_DEMO, '1')
  await server.start({ cwd: dest, env, args: ['--no-warnings', '--import', './bin/demo-network-guard.mjs', 'server.mjs'] })
  const password = readFileSync(join(dest, 'LOGIN.txt'), 'utf8').match(/Password: (.+)/)[1]
  const login = await fetch(server.base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: readDemoEmail(dest), password })
  })
  assert.equal(login.status, 200)
  const session = login.headers.getSetCookie().find(c => c.startsWith('psc_session='))?.split(';')[0].slice('psc_session='.length)
  assert.ok(session)
  const post = async (path, body) => {
    const r = await fetch(server.base + path, { method:'POST', headers:{ 'Content-Type':'application/json', Cookie:'psc_session='+session }, body:JSON.stringify(body) })
    assert.equal(r.status, 200, await r.clone().text()); return r.json()
  }
  const title = 'Synthetic i18n <sample>'
  const taskTitle = 'Task <keep>'
  const job = await post('/api/jobs', { contact_id:1, title, decoration:'Custom', sizes:{M:1}, quantities:'1 M' })
  const template = await post('/api/production/templates', { name:'Synthetic workflow', steps:[{ title:taskTitle, department:'User department', stage:'new', gate:'', assigned_id:null }] })
  await post('/api/production/jobs/'+job.id+'/workflow', { revision:0, template_ids:[template.id] })
  const tool = process.env.ESKIZ_PLAYWRIGHT_PATH || join(root, '.browser-tools/node_modules/playwright/index.mjs')
  const { chromium } = await import(pathToFileURL(tool).href)
  const executable = process.env.PSC_BROWSER_EXECUTABLE
  browser = await chromium.launch({ ...(executable ? { executablePath:executable } : { channel:'chrome' }), headless:true, chromiumSandbox:true, env:{...process.env,XDG_CONFIG_HOME:join(temp,'browser-config')} })
  for (const language of ['ru','en']) {
    const context = await browser.newContext({ viewport:{width:1440,height:950}, serviceWorkers:'block', reducedMotion:'reduce' })
    const evidence = { blockedRequests:[], networkErrors:[], mockedWebSockets:[] }, errors = []
    const isolation = await isolateBrowser(context, server.base, evidence)
    try {
      await context.addCookies([{ name:'psc_session', value:session, url:server.base, httpOnly:true, sameSite:'Lax' }])
      await context.addInitScript(lang => localStorage.setItem('eskiz-interface-language', lang), language)
      const page = await context.newPage()
      page.setDefaultTimeout(20000)
      page.on('pageerror', e => errors.push(redact(e.message, [password, session, env.PSC_SECRET])))
      await page.goto(server.base+'/#/production')
      await page.locator('#prod-filter').waitFor()
      assert.equal(await page.locator('#prod-filter button[type=submit], #prod-filter button:not([type])').first().textContent(), language==='ru'?'Показать очередь':'Show queue')
      assert.equal(await page.locator('#prod-focus').textContent(), language==='ru'?'Фокус-режим':'Focus mode')
      await page.goto(server.base+'/#/production/jobs/'+job.id)
      await page.locator('.prod-next').waitFor()
      assert.equal(await page.locator('.prod-job-heading h2').textContent(), title)
      assert.equal(await page.locator('.prod-next h2').textContent(), taskTitle)
      assert.equal(await page.locator('[data-task-action=complete]').textContent(), language==='ru'?'Завершить задачу':'Complete task')
      await page.locator('[data-task-action=complete]').click()
      await page.locator('#prod-confirm').waitFor()
      assert.equal(await page.locator('#prod-confirm').textContent(), language==='ru'?'Завершить задачу':'Complete task')
      assert.ok(await page.locator('#prod-note').isVisible())
      await page.goto(server.base+'/#/production/workflows')
      await page.locator('#prod-new-flow').waitFor()
      assert.equal(await page.locator('#prod-new-flow').textContent(), language==='ru'?'Новый рабочий процесс':'New workflow')
      await page.locator('#prod-new-flow').click()
      await page.locator('#prod-flow').waitFor()
      await page.locator('select[name=stage]').selectOption('new')
      assert.equal(await page.locator('select[name=stage]').inputValue(), 'new')
      assert.equal(await page.locator('select[name=stage] option:checked').textContent(), language==='ru'?'Новый':'new')
      await isolation.waitForIdle()
      assert.deepEqual(errors, [])
      assert.deepEqual(evidence.blockedRequests, [])
      assert.deepEqual(evidence.networkErrors, [])
      console.log(language+': actual browser production queue, task, completion dialog, workflows, stage value, custom data OK')
    } finally { await isolation.close() }
  }
} finally { await browser?.close(); await server.close() }
