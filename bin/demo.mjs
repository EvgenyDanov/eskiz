#!/usr/bin/env node
/** Создаёт полностью отдельную демонстрационную установку. Не открывает базы данных и .env вызывающей среды. */
import { cpSync, copyFileSync, constants, mkdirSync, writeFileSync, readFileSync, readdirSync, chmodSync } from 'node:fs'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const [destination, portArg = '4380'] = process.argv.slice(2)
if (!destination || ['--help', '-h'].includes(destination)) {
  console.log('Usage: npm run demo -- <new-directory> [port]\nCreates an isolated ЭСКИЗ demo; never replaces an existing directory. Run start.mjs there to preview.')
  process.exit(destination ? 0 : 1)
}
const port = Number(portArg)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Port must be an integer from 1024 to 65535')
const dest = resolve(destination)
mkdirSync(dest, { mode: 0o700 }) // эксклюзивное создание: существующую установку нельзя перезаписывать
const cleanEnv = Object.fromEntries(['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR'].filter(k => process.env[k]).map(k => [k, process.env[k]]))
for (const name of ['lib', 'public', 'node_modules', 'third-party']) {
  cpSync(join(ROOT, name), join(dest, name), {
    recursive: true,
    filter: source => !['uploads', '.DS_Store'].includes(source.split(/[\\/]/).at(-1)),
  })
}
for (const name of ['server.mjs', 'seed.mjs', 'package.json', 'package-lock.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) cpSync(join(ROOT, name), join(dest, name))
// Сохраняем уведомления о лицензиях зависимостей и сведения об их версиях и источниках.
mkdirSync(join(dest, 'docs'))
/** Копируем каждый файл уведомления побайтно, включая вложенные каталоги.
 *  В Node 24.11.1 для Windows рекурсивный cpSync аварийно завершается с C0000409
 *  при копировании этого каталога, если путь содержит нелатинское имя пользователя.
 *  Отдельные вызовы copyFileSync работают на том же пути. Не копируем ссылки,
 *  не перезаписываем существующие файлы и останавливаемся при ошибке копирования. */
function copyNoticeTree(source, target) {
  mkdirSync(target)
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name), to = join(target, entry.name)
    if (entry.isDirectory()) copyNoticeTree(from, to)
    else if (entry.isFile()) copyFileSync(from, to, constants.COPYFILE_EXCL)
    else throw new Error('Unsupported file in dependency notice directory: ' + entry.name)
  }
}
copyNoticeTree(join(ROOT, 'docs/third-party'), join(dest, 'docs/third-party'))
// Обычный запуск npm start также должен сохранять блокировку исходящих соединений.
const demoPackage = JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8'))
demoPackage.scripts = { start: 'node start.mjs' }
writeFileSync(join(dest, 'package.json'), JSON.stringify(demoPackage, null, 2) + '\n')
writeFileSync(join(dest, '.gitignore'), 'data/\npublic/uploads/\ndemo-env.json\nLOGIN.txt\nnode_modules/\n')
mkdirSync(join(dest, 'bin'))
cpSync(join(ROOT, 'bin/demo-network-guard.mjs'), join(dest, 'bin/demo-network-guard.mjs'))
const credentials = {
  url: `http://127.0.0.1:${port}/login`,
  email: 'demo@eskiz.example.test',
  password: randomBytes(24).toString('base64url'),
}
// Only the explicit supported language is safe to carry into the demo; never copy arbitrary PSC_* settings.
const language = String(process.env.PSC_CUSTOMER_LANGUAGE || '').trim().toLowerCase()
const env = { ...cleanEnv, ...(['ru','en'].includes(language) ? {PSC_CUSTOMER_LANGUAGE: language} : {}), PSC_AUTH: '1', PSC_HOST: '127.0.0.1', PSC_TRUST_PROXY: '0',
  PSC_SECRET: randomBytes(32).toString('hex'), PSC_DB: join(dest, 'data', 'eskiz.db'),
  PSC_PUBLIC_URL: `http://127.0.0.1:${port}`, PORT: String(port), PSC_DEMO: '1',
  PSC_BRAND_TAG: 'ЭСКИЗ — Демо · Вымышленные данные · Внешние подключения отключены',
}
function run(stage, args, extraEnv = {}) {
  const result = spawnSync(process.execPath, ['--no-warnings', '--import', './bin/demo-network-guard.mjs', ...args], {
    cwd: dest, env: { ...env, ...extraEnv }, encoding: 'utf8', timeout: 60000,
  })
  if (result.status !== 0) {
    // Процесс, прерванный по тайм-ауту или не запустившийся, не возвращает код и может ничего не вывести.
    // Сохраняем причину и этап без вывода команды или окружения с учётными данными.
    const reason = [result.error?.code, result.error?.message,
      result.signal && `signal ${result.signal}`, result.status != null && `exit ${result.status}`].filter(Boolean).join('; ')
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
    throw new Error(`Demo preparation failed during ${stage}${reason ? ` (${reason})` : ''}${output ? `:\n${output}` : ''}`)
  }
  return result.stdout
}
run('shop creation', ['--input-type=module', '-e', `
  import {createTenant,saveOnboarding} from './lib/tenants.mjs';
  const t = await createTenant({shop_name:"ЭСКИЗ — Демо",owner_name:"Администратор ЭСКИЗ",owner_email:process.env.DEMO_EMAIL,password:process.env.DEMO_PASSWORD});
  saveOnboarding(t.id,{done:true});
`], { DEMO_EMAIL: credentials.email, DEMO_PASSWORD: credentials.password })
const tenants = readdirSync(join(dest, 'data', 'tenants'))
if (tenants.length !== 1) throw new Error('Expected exactly one demo shop')
const tenantDb = join(dest, 'data', 'tenants', tenants[0], 'eskiz.db')
run('sample data seeding', ['seed.mjs'], { PSC_DB: tenantDb })
run('demo identity setup', ['--input-type=module', '-e', `
  import {DatabaseSync} from 'node:sqlite';
  const d=new DatabaseSync(process.env.DEMO_TENANT_DB);
  d.prepare('UPDATE settings SET value=? WHERE key=?').run('ЭСКИЗ — Демо','shop_name');
  d.prepare('UPDATE settings SET value=? WHERE key=?').run('ЭСКИЗ — Демо · Вымышленные данные · Внешние подключения отключены','brand_tagline');
  d.prepare('UPDATE settings SET value=? WHERE key=?').run('Вымышленные клиенты и заказы для ознакомления','shop_tagline');
  d.prepare('UPDATE settings SET value=? WHERE key=?').run('demo@eskiz.example.test','shop_email');
  d.prepare("UPDATE contacts SET email='customer-' || id || '@example.test'").run();
  d.close();
`], { DEMO_TENANT_DB: tenantDb })
writeFileSync(join(dest, 'demo-env.json'), JSON.stringify(env, null, 2) + '\n', { mode: 0o600 })
writeFileSync(join(dest, 'LOGIN.txt'), `Local evaluation only. Do not publish this file.\n\n${credentials.url}\nEmail: ${credentials.email}\nPassword: ${credentials.password}\n\nAll customers, invoices, and payments are fictional.\n`, { mode: 0o600 })
writeFileSync(join(dest, 'start.mjs'), `import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
const env=JSON.parse(readFileSync(new URL('./demo-env.json',import.meta.url),'utf8'));
const child=spawn(process.execPath,['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs'],{cwd:new URL('.',import.meta.url),env,stdio:'inherit'});
for(const sig of ['SIGINT','SIGTERM']) process.on(sig,()=>child.kill(sig));
child.on('exit',code=>process.exit(code??1));
`, { mode: 0o600 })
chmodSync(join(dest, 'data'), 0o700)
console.log(`Demo prepared: ${dest}\nStart: node ${JSON.stringify(join(dest, 'start.mjs'))}\nLogin details: ${join(dest, 'LOGIN.txt')}\nOnly synthetic data. Outbound connections are blocked by the demo launcher.`)
