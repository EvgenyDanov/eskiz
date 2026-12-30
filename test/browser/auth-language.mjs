#!/usr/bin/env node
/** Реальная страница входа, временная синтетическая установка, без внешней сети. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { createHttpTestServer } from '../helpers/http-test-server.mjs'
const project=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
const {chromium}=createRequire(import.meta.url)(process.env.ESKIZ_TEST_PLAYWRIGHT||join(project,'.browser-tools/node_modules/playwright'))
const temp=mkdtempSync(join(tmpdir(),'eskiz-auth-i18n-')),demo=join(temp,'demo')
const server=await createHttpTestServer()
let browser
try {
  const built=spawnSync(process.execPath,['bin/demo.mjs',demo,String(server.port)],{cwd:project,encoding:'utf8',timeout:90000})
  assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(demo,'demo-env.json'),'utf8'))
  Object.assign(env,{PSC_TICK_MS:'3600000'})
  await server.start({cwd:demo,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  browser=await chromium.launch(process.env.ESKIZ_TEST_CHROME?{executablePath:process.env.ESKIZ_TEST_CHROME}:{channel:'chrome'})
  const context=await browser.newContext({serviceWorkers:'block'}),blocked=[],writes=[]
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!==server.base){blocked.push(url.origin);return route.abort()}
    if(route.request().method()==='POST') writes.push(url.pathname)
    return route.continue()
  })
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message))
  const language=page.locator('#auth-language')
  const ready=async code=>{await page.locator('html[lang='+code+'] #auth-language:not([disabled])').waitFor()}
  const switchTo=async code=>{await language.selectOption(code);await ready(code)}
  await page.goto(server.base+'/login#/production/jobs/123?shop=fixture')
  await ready('ru')
  assert.equal(await page.locator('#submit').textContent(),'Войти')
  assert.equal(await page.locator('#auth-shop-label').textContent(),'Название организации')
  await page.locator('#f-email').fill('anonymous@example.test')
  await page.locator('#f-password').fill('fictional-test-value')
  const signInUrl=page.url()
  await page.evaluate(()=>window.languageSwitchSentinel=37)
  await switchTo('en')
  assert.equal(await page.locator('#submit').textContent(),'Sign in')
  assert.equal(await page.locator('#f-email').inputValue(),'anonymous@example.test')
  assert.equal(await page.locator('#f-password').inputValue(),'fictional-test-value')
  assert.equal(await page.evaluate(()=>window.languageSwitchSentinel),37)
  assert.equal(page.url(),signInUrl)
  assert.equal(writes.length,0)
  assert.equal(await page.locator('#tab-signup').isVisible(),false,'No registration affordance on sign-in')
  assert.equal(await page.locator('#foot').isVisible(),false)
  // Legacy direct signup stays supported, but is not advertised on login.
  await page.goto(server.base+'/signup');await ready('en')
  await page.locator('#f-email').fill('anonymous@example.test')
  await page.locator('#f-password').fill('fictional-test-value')
  await page.evaluate(()=>window.languageSwitchSentinel=37)
  await page.locator('#f-shop').fill('Тестовая мастерская')
  await page.locator('#f-owner').fill('Тестовый владелец')
  const signupUrl=page.url()
  await switchTo('ru')
  assert.equal(page.url(),signupUrl);assert.equal(await page.locator('#submit').textContent(),'Создать организацию')
  assert.equal(await page.locator('#f-shop').inputValue(),'Тестовая мастерская')
  assert.equal(await page.locator('#f-owner').inputValue(),'Тестовый владелец')
  assert.equal(await page.locator('#f-email').inputValue(),'anonymous@example.test')
  assert.equal(await page.locator('#f-password').inputValue(),'fictional-test-value')
  assert.equal(await page.evaluate(()=>window.languageSwitchSentinel),37)
  assert.equal(writes.length,0)
  // Ошибка реальной авторизации переводится точным известным сообщением.
  await page.locator('#tab-login').click()
  await page.locator('#submit').click()
  await page.locator('#err').waitFor({state:'visible'})
  assert.equal(await page.locator('#err').textContent(),'Неверная электронная почта или пароль')
  await switchTo('en')
  assert.equal(await page.locator('#err').textContent(),'Wrong email or password')
  assert.equal(await page.locator('#f-password').inputValue(),'fictional-test-value')
  assert.equal(writes.filter(p=>p==='/api/auth/login').length,1)
  await page.reload();await ready('en')
  assert.equal(await page.locator('#submit').textContent(),'Sign in')
  // 503 без SMTP не обещает ложной отправки и не теряет инструкцию fix.
  await switchTo('ru')
  await page.locator('#auth-forgot-link').click()
  await page.locator('#f-email').fill('anonymous@example.test')
  await page.locator('#submit').click()
  await page.locator('#err').waitFor({state:'visible'})
  assert.match(await page.locator('#err').textContent(),/не настроена отправка почты/)
  assert.match(await page.locator('#err').textContent(),/npm run admin -- reset-password anonymous@example.test/)
  await switchTo('en')
  assert.match(await page.locator('#err').textContent(),/no email configured/)
  assert.match(await page.locator('#err').textContent(),/npm run admin -- reset-password anonymous@example.test/)
  // Истёкшая reset-ссылка сохраняет объяснение и кнопку после штатного перехода.
  await page.goto(server.base+'/reset?token=fixture-expired')
  await ready('en')
  await page.locator('#err').waitFor({state:'visible'})
  const expiredUrl=page.url()
  assert.match(expiredUrl,/\/reset\?token=fixture-expired$/)
  await switchTo('ru')
  assert.equal(page.url(),expiredUrl)
  assert.match(await page.locator('#err').textContent(),/Срок действия ссылки/)
  await page.waitForURL(/\/login$/, {timeout:8000})
  assert.equal(await page.locator('#submit').isVisible(),true)
  assert.equal(await page.locator('#submit').textContent(),'Отправить ссылку для сброса пароля')
  assert.match(await page.locator('#notice').textContent(),/Срок действия ссылки истёк/)
  assert.equal(await page.locator('.source-link').getAttribute('href'),'https://github.com/EvgenyDanov/eskiz')
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[])
  assert.deepEqual(writes,['/api/auth/login','/api/auth/forgot'])
  console.log('PASS auth language selector and forms: RU/EN, no reload, unchanged URL and fields, live errors and reset flow preserved.')
  await context.close()
}finally{await browser?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
