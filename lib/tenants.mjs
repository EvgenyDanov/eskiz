import {initModuleCatalog,createModuleCatalog} from './module-catalog.mjs'
import {initPaykeeperStore,createPaykeeperStore} from './paykeeper-store.mjs'
import {initPaykeeperConfig,createPaykeeperConfig} from './paykeeper-config.mjs'
import {coreOnly} from './optional-modules.mjs'
import {initCustomAccessControl,createCustomAccess,customAccessEnabled} from './custom-access-control.mjs'
import { backfillOrderSuffixIndex } from './order-code.mjs'
import { NEW_SHOP_REGION } from '../public/js/shared/format.js'
import { createUsage } from './usage.mjs'
import { importCheckpointActive } from './import-checkpoints.mjs'
import { createAgentAccess } from './agent-access.mjs'
/**
 * Контур управления многопользовательской установкой.
 *
 * Единая управляющая база (control.db) хранит реестр цехов и сеансы входа. У каждого цеха
 * ("tenant") СВОЯ база SQLite в data/tenants/<slug>/, с полной изоляцией данных и конфигурации,
 * поэтому каждый цех является отдельной системой. Вспомогательные функции приложения получают
 * соединение текущей организации из AsyncLocalStorage, заданного middleware аутентификации;
 * существующий код запросов менять не потребовалось.
 */

import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, rmSync, existsSync, statSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import crypto from 'node:crypto'
import { DB_PATH, initDb, tenantStore, seedSettings, setSetting, isSqliteFile } from './db.mjs'
import { initAutomations, seedAutomations } from './automations.mjs'
import { initSuppliers } from './suppliers.mjs'
import { initAgent } from './agent.mjs'
import { TRIAL_DAYS, billingLive } from './billing.mjs'
import { createHostingCheckouts } from './hosting-checkouts.mjs'
import { createHostingDeletion } from './hosting-deletion.mjs'
import { NEW_DB_NAME, resolveDatabasePath, hasShopDatabase } from './db-paths.mjs'

const iso = (d) => d.toISOString().replace('T', ' ').slice(0, 19)

const DATA_DIR = dirname(DB_PATH)
export const usage = createUsage(join(DATA_DIR, 'usage.db'))
const CONTROL_PATH = process.env.PSC_CONTROL_DB || join(DATA_DIR, 'control.db')
const TENANTS_DIR = join(DATA_DIR, 'tenants')
mkdirSync(TENANTS_DIR, { recursive: true })

/** Проверяется сервером при регистрации и смене пароля: minlength формы можно обойти. */
export const MIN_PASSWORD = 8

/**
 * Действительно ли по этому пути находится база данных?
 *
 * Раньше везде проверяли `existsSync`, но нулевой файл тоже существует. SQLite открывает его
 * как совершенно новую пустую БД, поэтому все проверки отсутствия файла в этом модуле,
 * написанные из-за недопустимости бесследной потери цеха, не замечали самого распространённого
 * повреждения файлов базы. Переполнившийся во время записи диск, прерванный `cp`, восстановление
 * из артефакта нулевой длины, подключённый обратно пустой том оставляют существующий
 * файл без данных.
 *
 * Проверяем первые шестнадцать байтов. Все файлы SQLite начинаются одним заголовком.
 */
// isSqliteFile теперь в lib/db.mjs, рядом с соединением по умолчанию, которое тоже нужно проверять.

/**
 * Не создавать вымышленный реестр цехов.
 *
 * control.db — список всех цехов сервера. `new DatabaseSync(path)` создаёт файл при открытии,
 * поэтому отсутствующий или нулевой control.db незаметно восстанавливался ПУСТЫМ, приводя к особо
 * опасной тихой катастрофе. Проверено на двух цехах: каждому владельцу сообщалось "Wrong
 * email or password", обе базы без изменений оставались в data/tenants/, журнал запуска ничего
 * не сообщал, /health И /health?strict=1 отвечали 200, поэтому deploy/ship.sh, отслеживающий
 * эти адреса для решения об откате, считал релиз успешным. Единственный инструмент из INSTALL.md
 * для восстановления доступа затем неверно диагностировал ситуацию: `admin.mjs list-shops`
 * сообщал "this is the wrong database", хотя путь был правильным.
 *
 * Создание реестра допустимо только при действительно новой установке. Если базы цехов есть
 * на диске, отсутствие реестра означает потерю, а не новый запуск. Нужно остановиться с объяснением,
 * а не выдавать 200 OK над пустой установкой. Цикл перезапуска с явной причиной лучше тихого,
 * выглядящего исправным.
 */
const shopsOnDisk = () => {
  // Имеет смысл, только если реестр и каталоги цехов относятся к одной установке. PSC_CONTROL_DB
  // может указывать в другое место (именно так делают проверки), тогда наличие
  // цехов в data/tenants ничего не сообщает о запрашиваемом реестре.
  if (dirname(CONTROL_PATH) !== DATA_DIR) return 0
  try {
    return readdirSync(TENANTS_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory() && hasShopDatabase(join(TENANTS_DIR, e.name))).length
  } catch { return 0 }
}
const refuseControl = (why, extra) => {
  // Не используем throw: это выполняется на уровне модуля до установки обработчиков запуска server.mjs,
  // поэтому исключение здесь дало бы необработанный стек в худший момент, без понятного человеку
  // объяснения. Сообщаем причину, что ничего не перезаписано, и название инструмента исправления.
  console.error(`\n  ЭСКИЗ will not start — ${why}`)
  console.error(`\n  ${extra}`)
  console.error(`  Nothing has been overwritten. Restore it from a snapshot:\n`)
  console.error(`    npm run restore -- /path/to/backup\n`)
  process.exit(1)
}
if (existsSync(CONTROL_PATH) && !isSqliteFile(CONTROL_PATH)) {
  let size = '?'
  try { size = String(statSync(CONTROL_PATH).size) } catch { /* Сообщаем, что возможно. */ }
  refuseControl(`the shop registry at ${CONTROL_PATH} is not a database (${size} bytes).`,
    `Starting anyway would rebuild it empty, and every shop on this box would be told "Wrong email or password"\n  while its books sat untouched under ${TENANTS_DIR}.`)
}
if (!existsSync(CONTROL_PATH)) {
  const n = shopsOnDisk()
  if (n > 0) {
    refuseControl(`the shop registry at ${CONTROL_PATH} is gone, but ${n} shop database(s) are still on disk.`,
      `Creating a fresh registry is only correct on a new install. Here it would hide ${n} shop(s) under\n  ${TENANTS_DIR} and lock out every owner, with /health still answering 200.`)
  }
}

const control = new DatabaseSync(CONTROL_PATH)
// Каждый аутентифицированный запрос получает сеанс из этой БД, и это было единственное
// соединение продукта без busy_timeout: lib/db.mjs задаёт его каждому соединению организации.
// Без него SQLite не ждёт, а сразу завершает конфликтующую запись ошибкой: вход отвечал
// 500, пока bin/admin.mjs держал блокировку, а сам admin.mjs — документированный и единственный
// способ восстановить доступ — падал с необработанным стеком ERR_SQLITE_ERROR. Инструмент восстановления
// сам выходил из строя. Пять секунд, как для каждого соединения организации.
//
// ДО journal_mode, не после. Установка journal_mode сама требует блокировки: для преобразования файла
// нужна эксклюзивная блокировка, а `VACUUM INTO` пишет копии в
// `journal_mode=delete`, поэтому каждый ВОССТАНОВЛЕННЫЙ control.db при первом открытии требует такого преобразования.
// Строка выполняется НА УРОВНЕ МОДУЛЯ: при другом подключённом читателе она выбрасывала `database is locked`
// за 0 мс и завершала процесс при импорте с необработанным стеком, минуя штатный понятный обработчик запуска:
// все цеха одновременно попадали в трёхсекундный цикл Restart=always сразу после восстановления.
// Измерения: прежний порядок падает за 0 мс; новый успешно продолжает через 1366 мс.
control.exec('PRAGMA busy_timeout = 5000')
control.exec('PRAGMA journal_mode = WAL')
control.exec(`
CREATE TABLE IF NOT EXISTS tenants (
  id INTEGER PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  shop_name TEXT NOT NULL,
  owner_name TEXT,
  owner_email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  embed_key TEXT UNIQUE NOT NULL,
  plan TEXT DEFAULT 'trial',
  status TEXT DEFAULT 'active',
  onboarding TEXT DEFAULT '{}',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_login DATETIME
);
CREATE TABLE IF NOT EXISTS order_code_tenant_locators (
  locator TEXT PRIMARY KEY CHECK(length(locator)=6),
  tenant_id INTEGER NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  slug TEXT NOT NULL
) STRICT;
CREATE TRIGGER IF NOT EXISTS order_code_locator_tenant_delete AFTER DELETE ON tenants
 BEGIN DELETE FROM order_code_tenant_locators WHERE tenant_id=OLD.id; END;
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_tenant ON sessions(tenant_id);
CREATE TABLE IF NOT EXISTS platform_config (key TEXT PRIMARY KEY, value TEXT);

-- Members: every person who can sign in. Identity lives here (in the global control db) so login
-- can resolve an email to its shop, while each shop's business data stays in its own isolated db.
-- Roles: owner (billing + everything), manager (settings, keys, staff), staff (day-to-day work).
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT,
  role TEXT NOT NULL DEFAULT 'staff',
  status TEXT NOT NULL DEFAULT 'active',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_login DATETIME
);
CREATE INDEX IF NOT EXISTS idx_members_tenant ON members(tenant_id);
-- A restricted worker cannot log in on an older executable that knows only status='active'.
-- Keep both the sentinel and role immutable so older member editors cannot accidentally widen it.
CREATE TRIGGER IF NOT EXISTS scoped_member_insert_guard BEFORE INSERT ON members
WHEN (NEW.role='worker' AND NEW.status NOT IN ('worker_active','worker_disabled'))
  OR (NEW.role!='worker' AND NEW.status IN ('worker_active','worker_disabled'))
BEGIN SELECT RAISE(ABORT,'invalid scoped member status'); END;
CREATE TRIGGER IF NOT EXISTS scoped_member_update_guard BEFORE UPDATE OF role,status ON members
WHEN ((OLD.role='worker' OR NEW.role='worker') AND OLD.role!=NEW.role)
  OR (NEW.role='worker' AND NEW.status NOT IN ('worker_active','worker_disabled'))
  OR (NEW.role!='worker' AND NEW.status IN ('worker_active','worker_disabled'))
BEGIN SELECT RAISE(ABORT,'invalid scoped member transition'); END;
CREATE TABLE IF NOT EXISTS member_profiles (
 member_id INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
 phone TEXT NOT NULL DEFAULT '', contact_email TEXT NOT NULL DEFAULT '', about TEXT NOT NULL DEFAULT '',
 position TEXT NOT NULL DEFAULT '', department TEXT NOT NULL DEFAULT '',
 language TEXT NOT NULL DEFAULT '', theme TEXT NOT NULL DEFAULT '', avatar BLOB
);

-- Password resets. Only the SHA-256 of the token is stored: the raw value exists solely in the
-- email we send, so a stolen control.db can't be used to seize accounts. One row per request,
-- single-use (used_at), and short-lived.
CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  used_at DATETIME
);
CREATE INDEX IF NOT EXISTS idx_resets_member ON password_resets(member_id);


-- Nurture drip: marketing leads who left an email but haven't signed up. Platform-level (not a
-- tenant's data) — these are prospects for the SaaS itself. The scheduled sequence lives here so a
-- lead is never lost and gets a fixed set of follow-ups, then stops.
CREATE TABLE IF NOT EXISTS nurture_leads (
  id INTEGER PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT DEFAULT '',
  shop TEXT DEFAULT '',
  source TEXT DEFAULT '',
  enrolled_at INTEGER NOT NULL,        -- ms epoch, the schedule anchor
  step INTEGER NOT NULL DEFAULT 1,     -- next email index to send (0 = day-0, sent at capture time)
  last_sent_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active',-- active | done | stopped
  unsub_token TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nurture_active ON nurture_leads(status, enrolled_at);
`)

// Добавляем данные: сеансы содержат вошедшего участника (старые записи определяются как владелец цеха).
if (!control.prepare('PRAGMA table_info(sessions)').all().some((c) => c.name === 'member_id')) {
  control.exec('ALTER TABLE sessions ADD COLUMN member_id INTEGER')
}
// Authorization evidence is part of the actual session row, not optional usage telemetry.
if (!control.prepare('PRAGMA table_info(sessions)').all().some(c=>c.name==='auth_origin'))
  control.exec("ALTER TABLE sessions ADD COLUMN auth_origin TEXT NOT NULL DEFAULT 'legacy' CHECK(auth_origin IN ('legacy','member','support'))")
control.exec(`CREATE TRIGGER IF NOT EXISTS session_auth_origin_immutable BEFORE UPDATE OF auth_origin ON sessions
WHEN NEW.auth_origin IS NOT OLD.auth_origin BEGIN SELECT RAISE(ABORT,'Session origin is immutable'); END;`)

// Restricted login proof uses a monotonic revision, not just status. Hashing is asynchronous:
// disable→enable (or a password change) during hashing must not resurrect stale authorization.
if (!control.prepare('PRAGMA table_info(members)').all().some(c=>c.name==='scoped_epoch')) {
  control.exec('ALTER TABLE members ADD COLUMN scoped_epoch INTEGER NOT NULL DEFAULT 0')
}
// The member sequence prevents ordinary ID reuse. Historical tenant-side orphan assignments
// can predate the sequence, so worker assignments need a distinct immutable account identity.
if(!control.prepare('PRAGMA table_info(members)').all().some(c=>c.name==='scoped_uid'))control.exec('ALTER TABLE members ADD COLUMN scoped_uid TEXT')
control.exec(`CREATE UNIQUE INDEX IF NOT EXISTS scoped_member_identity ON members(scoped_uid) WHERE scoped_uid IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS scoped_member_identity_insert BEFORE INSERT ON members
WHEN (NEW.role='worker' AND (NEW.scoped_uid IS NULL OR length(NEW.scoped_uid)<>32 OR NEW.scoped_uid GLOB '*[^0-9a-f]*'))
 OR (NEW.role<>'worker' AND NEW.scoped_uid IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'invalid scoped account identity'); END;
CREATE TRIGGER IF NOT EXISTS scoped_member_identity_update BEFORE UPDATE OF scoped_uid ON members
WHEN NEW.scoped_uid IS NOT OLD.scoped_uid
BEGIN SELECT RAISE(ABORT,'scoped account identity is immutable'); END;`)
control.exec(`CREATE TRIGGER IF NOT EXISTS scoped_member_revoke_on_disable AFTER UPDATE OF status ON members
WHEN NEW.role='worker' AND NEW.status='worker_disabled'
BEGIN
 UPDATE members SET scoped_epoch=scoped_epoch+1 WHERE id=NEW.id;
 DELETE FROM sessions WHERE member_id=NEW.id;
 DELETE FROM password_resets WHERE member_id=NEW.id AND used_at IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS scoped_member_revoke_on_password AFTER UPDATE OF password_hash ON members
WHEN NEW.role='worker' AND NEW.password_hash<>OLD.password_hash
BEGIN
 UPDATE members SET scoped_epoch=scoped_epoch+1 WHERE id=NEW.id;
 DELETE FROM sessions WHERE member_id=NEW.id;
 DELETE FROM password_resets WHERE member_id=NEW.id AND used_at IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS scoped_session_insert_guard BEFORE INSERT ON sessions
WHEN EXISTS(SELECT 1 FROM members m WHERE m.id=NEW.member_id AND m.role='worker'
 AND (m.status<>'worker_active' OR m.tenant_id<>NEW.tenant_id))
BEGIN SELECT RAISE(ABORT,'invalid scoped session'); END;`)

initCustomAccessControl(control)
export const customAccess=createCustomAccess(control)
initPaykeeperStore(control)
export const paykeeperStore=createPaykeeperStore(control)
initPaykeeperConfig(control)
export const paykeeperConfigStore=createPaykeeperConfig(control)
initModuleCatalog(control)
export const moduleCatalogStore=createModuleCatalog(control)

// Дополняющая миграция оплаты подписок, безопасно выполнять при каждом запуске.
for (const [col, decl] of [
  ['trial_ends_at', 'DATETIME'],
  ['plan_tier', "TEXT DEFAULT ''"],
  ['subscription_status', "TEXT DEFAULT 'trialing'"],  // trialing | active | past_due | canceled | trial_expired
  ['stripe_customer_id', 'TEXT'],
  ['stripe_subscription_id', 'TEXT'],
  ['hosting_revision', 'INTEGER NOT NULL DEFAULT 0'],
  // Ключ публичного REST API. На всех тарифах: конкуренты ограничивают API старшим тарифом,
  // и такие ограничения документированно мотивируют цеха отказаться от них.
  ['api_key', 'TEXT'],
]) {
  const has = control.prepare('PRAGMA table_info(tenants)').all().some((c) => c.name === col)
  if (!has) control.exec(`ALTER TABLE tenants ADD COLUMN ${col} ${decl}`)
}
control.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_api_key ON tenants(api_key)')
export const agentAccess = createAgentAccess(control)
export const hostingCheckouts = createHostingCheckouts(control)
const hostingDeletion = createHostingDeletion(control, { checkouts: hostingCheckouts,
  finalize: (id, token, evidence) => deleteTenantInternal(id, token, evidence) })

// SQLite может повторно использовать максимальный удалённый INTEGER PRIMARY KEY. Платёжные подтверждения
// и запоздалые события поставщика услуг сохраняются после удаления цеха, поэтому новый цех не должен наследовать идентификатор.
// Храним постоянную верхнюю отметку, включая ID, оставшиеся в существующей истории управляющей базы.
control.exec(`CREATE TABLE IF NOT EXISTS tenant_identity_sequence (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), last_id INTEGER NOT NULL CHECK(last_id>=0)
);
INSERT OR IGNORE INTO tenant_identity_sequence(singleton,last_id) VALUES(1,0);`)
for (const {name} of control.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()) {
  const table='"'+name.replaceAll('"','""')+'"'
  const column=name==='tenants'?'id':'tenant_id'
  if(!control.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===column)) continue
  control.exec(`UPDATE tenant_identity_sequence SET last_id=MAX(last_id,COALESCE((SELECT MAX("${column}") FROM ${table}),0)) WHERE singleton=1`)
}
const nextTenantId = () => {
  // Вызывается только внутри BEGIN IMMEDIATE функции createTenant. Увеличение фиксируется вместе с регистрацией;
  // последующая очистка при ошибке создания намеренно оставляет использованный идентификатор занятым.
  const previous=control.prepare('SELECT last_id FROM tenant_identity_sequence WHERE singleton=1').get()?.last_id
  if(!Number.isSafeInteger(previous) || previous < 0 || previous >= Number.MAX_SAFE_INTEGER) throw Object.assign(new Error('Shop registration needs server-operator attention.'),{code:'tenant_identity_exhausted'})
  const id=previous+1
  control.prepare('UPDATE tenant_identity_sequence SET last_id=? WHERE singleton=1').run(id)
  return id
}

// Та же проблема для сотрудников. members.id — обычный INTEGER PRIMARY KEY, удаление последнего участника
// передавало его id следующему сотруднику, а каждая база цеха привязывается к ID участника
// (slack_operator_members, costing_employees, production_preferences, production_tasks), поэтому
// ссылка Slack удалённого сотрудника выполняла вход как новый. Существующие ID и записи не трогаем:
// верхняя отметка начинается с максимального ID сотрудника, когда-либо записанного в управляющей базе;
// триггер поддерживает её при любой вставке, не проходящей через nextMemberId().
control.exec(`CREATE TABLE IF NOT EXISTS member_identity_sequence (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), last_id INTEGER NOT NULL CHECK(last_id>=0)
);
INSERT OR IGNORE INTO member_identity_sequence(singleton,last_id) VALUES(1,0);
CREATE TRIGGER IF NOT EXISTS member_identity_high_water AFTER INSERT ON members
BEGIN UPDATE member_identity_sequence SET last_id=MAX(last_id,NEW.id) WHERE singleton=1; END;`)
for (const {name} of control.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()) {
  const table='"'+name.replaceAll('"','""')+'"'
  const column=name==='members'?'id':'member_id'
  if(!control.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===column)) continue
  control.exec(`UPDATE member_identity_sequence SET last_id=MAX(last_id,COALESCE((SELECT MAX("${column}") FROM ${table} WHERE typeof("${column}")='integer'),0)) WHERE singleton=1`)
}
const nextMemberId = () => {
  // Вызывать внутри BEGIN IMMEDIATE, который также выполняет INSERT (см. insertMember).
  const previous=control.prepare('SELECT last_id FROM member_identity_sequence WHERE singleton=1').get()?.last_id
  if(!Number.isSafeInteger(previous) || previous < 0 || previous >= Number.MAX_SAFE_INTEGER) throw Object.assign(new Error('Adding people needs server-operator attention.'),{code:'member_identity_exhausted'})
  const id=previous+1
  control.prepare('UPDATE member_identity_sequence SET last_id=? WHERE singleton=1').run(id)
  return id
}
/** Вставить участника с неповторяющимся ID. `inTx` — когда вызывающий код уже держит BEGIN IMMEDIATE. */
const insertMember = ({ tenantId, email, hash, name, role, status }, inTx = false) => {
  const write = () => {
    const id = nextMemberId()
    control.prepare('INSERT INTO members (id, tenant_id, email, password_hash, name, role, status,scoped_uid) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, Number(tenantId), email, hash, name, role, status,role==='worker'?crypto.randomBytes(16).toString('hex'):null)
    return id
  }
  if (inTx) return write()
  control.exec('BEGIN IMMEDIATE')
  try { const id = write(); control.exec('COMMIT'); return id }
  catch (e) { try { control.exec('ROLLBACK') } catch { /* Транзакция уже отменена. */ } throw e }
}

/* ---------- пароли ---------- */

// scrypt требует ~36 мс процессорного времени. node:sqlite синхронный, а все цеха делят один процесс,
// поэтому прежний scryptSync БЛОКИРОВАЛ цикл событий всех организаций на это время при каждом входе/регистрации.
// Асинхронный вариант работает в пуле потоков libuv, параллелит входы и не задерживает другие операции.
const scrypt = (pw, salt) => new Promise((resolve, reject) =>
  crypto.scrypt(String(pw), salt, 64, (err, dk) => (err ? reject(err) : resolve(dk.toString('hex')))))
const hashPassword = async (pw) => {
  const salt = crypto.randomBytes(16).toString('hex')
  return `${salt}:${await scrypt(pw, salt)}`
}
const verifyPassword = async (pw, stored) => {
  const [salt, hash] = String(stored || '').split(':')
  if (!salt || !hash) return false
  const test = await scrypt(pw, salt)
  const a = Buffer.from(hash, 'hex')
  const b = Buffer.from(test, 'hex')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/* ---------- базы данных организаций ---------- */

/**
 * Открытые базы цехов, недавно использованная — последней.
 *
 * По одному соединению на цех на время жизни процесса. Реально растут затраты на страничный кэш
 * каждого соединения, который ограничиваем в initDb(), а не удалением соединений здесь:
 * удаление означает ЗАКРЫТИЕ соединения, которое ещё может удерживаться незавершённой асинхронной операцией
 * через AsyncLocalStorage, что превращает оптимизацию памяти в сбой из-за обращения после закрытия.
 * Поэтому сохраняем соединения и ограничиваем память. Счётчик — порог предупреждения, а не лимит.
 *
 * Файловые дескрипторы действительно ограничены, несмотря на старый комментарий. В нём приводилось
 * "the service's limit is 524288" — это жёсткий лимит systemd по умолчанию, не мягкий, а
 * deploy/printshopcrm.service вовсе не задавал LimitNOFILE, поэтому процесс работал с обычным
 * мягким лимитом 1024. При четырёх дескрипторах на цех и открытии всех при запуске ресурс
 * заканчивался примерно на 245 цехах, НИЖЕ порога 250, поэтому соответствующее предупреждение
 * никогда не успевало сработать до сбоя. Проверено при `ulimit -n 200`: владелец цеха 60 успешно вошёл,
 * но каждый экран отвечал "Something went wrong on our end.", тогда как цех 1 был исправен.
 * Теперь unit задаёт лимит, который ранее предполагался, поэтому предупреждение срабатывает до сбоя.
 */
const MAX_OPEN_DBS = Number(process.env.PSC_MAX_OPEN_DBS || 200)
/** Дескрипторы открытого цеха: база, её -wal, -shm и журнал. */
const FDS_PER_DB = 4
let warnedOpenDbs = false
const openDbs = new Map() // slug -> DatabaseSync, в порядке от давно к недавно использованным
/**
 * Цеха, чьи базы не удалось открыть: slug -> сообщение SQLite. Цех попадает сюда, если миграция
 * завершилась исключением на его данных; цех полностью недоступен, хотя вход ещё успешен.
 * /health читает это состояние, чтобы автоматический откат при развёртывании замечал значимую ошибку.
 */
export const brokenTenants = new Map()

/** Применить схему, начальные данные и таблицы возможностей к БД организации внутри её контекста ALS. */
function bootstrapDb(dbh) {
  tenantStore.run({ db: dbh }, () => {
    initDb(dbh)
    seedSettings()
    initAutomations(dbh)
    seedAutomations()
    initSuppliers(dbh)
    initAgent(dbh)
    dbh.exec('CREATE INDEX IF NOT EXISTS idx_msg_contact ON messages(contact_id)')
  })
}

/**
 * Открыть БД организации. Кэшируется в процессе. Только `create: true` допускает её создание.
 *
 * Раньше SQLite мог создать файл, поскольку `new DatabaseSync(path)` создаёт при открытии.
 * Поэтому БД цеха, удалённая, переименованная, восстановленная не туда или потерянная вместе
 * с подключением тома, возвращалась как ПУСТАЯ, bootstrapDb без ошибок создавал схему,
 * и исключений нигде не возникало. Проверка полного цикла: цех с клиентом и оплаченным счётом,
 * .db удалена, сервер перезапущен — владелец входит в пустой цех, brokenTenants пуст,
 * listTenantsAdmin сообщает 0 клиентов и $0 выручки (неотличимо от новой регистрации),
 * /health отвечает 200 {"ok":true}.
 *
 * Именно последнее делает это критическим дефектом: deploy/ship.sh опрашивает /health для решения
 * об откате релиза. Вся цепочка brokenTenants → 503 → автоматический откат создана для такого
 * класса сбоя, но не видела самого опасного случая: развёртывание с потерей учёта цеха
 * объявлялось успешным.
 *
 * Поэтому создаёт только createTenant. Для любого другого открытия отсутствие файла — ошибка
 * с явным сообщением о ней и указанием инструмента исправления.
 */
export function openTenantDb(slug, { create = false } = {}) {
  const cached = openDbs.get(slug)
  if (cached && !create) { openDbs.delete(slug); openDbs.set(slug, cached); return cached } // Обращение → самая свежая запись.
  const directory = join(TENANTS_DIR, slug)
  let path = join(directory, NEW_DB_NAME)
  if (!create) {
    try { path = resolveDatabasePath(path) } catch (error) {
      brokenTenants.set(slug, error.message)
      const e = new Error(`Shop "${slug}" cannot be opened — ${error.message}`)
      e.code = 'tenant_db_missing'
      e.cause = error
      throw e
    }
  }
  // Не existsSync: нулевой файл существует, а SQLite воспринимает его как новую пустую
  // базу. bootstrapDb записывает в неё всю схему, владелец попадает в пустой цех при
  // зелёном /health, и цех снова создаёт EST-1001 поверх собственной истории.
  // Проверено: цех с двумя клиентами, EST-1001/1002, INV-1001 и платежом $300,
  // файл усечён до 0 байтов — /api/dashboard отвечал 200 с нулевыми KPI, журнал запуска ничего
  // не сообщал. УДАЛЕНИЕ того же файла уже обрабатывалось правильно, и в этом суть:
  // итог одинаковый, но проверка умела замечать только его отсутствие.
  if (!create && !isSqliteFile(path)) {
    let size = null
    try { size = statSync(path).size } catch { /* Файл вовсе отсутствует. */ }
    const detail = size === null
      ? `its database file is missing (${path})`
      : `its database file is empty or is not a database (${path}, ${size} bytes)`
    brokenTenants.set(slug, detail)
    const e = new Error(`Shop "${slug}" cannot be opened — ${detail}. Restore it from a snapshot with: npm run restore`)
    e.code = 'tenant_db_missing'
    throw e
  }
  // Обратный случай, приводящий не к простою, а к нарушению изоляции организаций:
  // база УЖЕ СУЩЕСТВУЕТ при создании совершенно нового цеха. У `create: true`
  // ровно один вызов (createTenant), поэтому попадание сюда означает, что slug готовится быть передан
  // владельцу, не имеющему отношения к данным в файле.
  //
  // Ситуация возможна, потому что uniqueSlug проверял только таблицу `tenants`, а baseSlug удаляет
  // знаки препинания — "Rebel Ink Press" и "Rebel Ink & Press!!" приводятся к одному slug; кроме того,
  // rmSync в deleteTenantFully был обёрнут в пустой `catch {}`, поэтому удаление строк без удаления
  // каталога всё равно отвечало в Control Room `{ ok: true }`.
  // Проверено: следующая регистрация другого цеха с другим владельцем открывала прежний учёт:
  // неоплаченный счёт $4,850, платёж $1,200, список клиентов, а её первичная настройка затем
  // заменяла бланк старого цеха и сбрасывала налог до 0.
  //
  // Явно отказываем и называем файл. Незаметное использование чужой базы недопустимо;
  // неудачная регистрация поправима, и createTenant теперь корректно отменяет её.
  if (create && (cached || hasShopDatabase(directory))) {
    const detail = `a database already exists under ${directory}`
    const e = new Error(`Cannot create shop "${slug}" — ${detail}. It belongs to a shop that was deleted without its data being removed; move that directory aside before the name is reused.`)
    e.code = 'tenant_db_exists'
    throw e
  }
  mkdirSync(dirname(path), { recursive: true })
  const dbh = new DatabaseSync(path)
  // Закрываем соединение, если bootstrap выбросит исключение. Соединение кэшируется только ПОСЛЕ возврата bootstrapDb,
  // поэтому при сбое миграции цеха (дубликат, нарушающий новый уникальный индекс, переполненный диск при ALTER,
  // повреждённая страница) каждый запрос к цеху оставлял утечку соединения: повтор снова выполнял
  // ошибочную инициализацию и оставлял ещё одно соединение. Измерено: 20 неудачных открытий удерживали 26
  // файловых дескрипторов. Это дорастало до EMFILE всего процесса, затем ВСЕ другие цеха
  // начинали получать ошибки загрузок, сокетов и собственных баз. Один повреждённый цех выводил из строя всю установку.
  try { bootstrapDb(dbh) } catch (e) {
    // Записываем ПРИЧИНУ до повторного выброса исключения. Цех со сбоем миграции полностью недоступен: каждый экран
    // отвечает 500, но ничто не сообщало об этом. /health проверяет БД по умолчанию, которая в многопользовательском
    // режиме не содержит ни одного цеха и полностью пригодна к записи. См. использование brokenTenants в /health.
    brokenTenants.set(slug, String((e && e.message) || e))
    try { dbh.close() } catch { /* Уже отсутствует. */ }
    throw e
  }
  // Repair the derived, keyed last-four index for pre-upgrade identities
  // on tenant open. Missing/invalid keys never change business rows or links.
  // Limit work per open; an unfinished batch is resumed by the manager search.
  if(process.env.PSC_SECRET){
    const tenant=getTenantBySlug(slug),locator=tenant?.id?tenantOrderCodeLocator(tenant.id):null
    if(locator)try{tenantStore.run({db:dbh,slug},()=>backfillOrderSuffixIndex({secret:process.env.PSC_SECRET,slug,locator}))}
    catch{console.warn('[tenants] Order suffix index could not be prepared; manager search will retry.')}
  }
  brokenTenants.delete(slug)
  openDbs.set(slug, dbh)
  if (openDbs.size > MAX_OPEN_DBS && !warnedOpenDbs) {
    warnedOpenDbs = true
    // Выводим действительно важное число — запас файловых дескрипторов, а не количество баз.
    console.warn(`[tenants] ${openDbs.size} tenant databases open (tripwire ${MAX_OPEN_DBS}), about ${openDbs.size * FDS_PER_DB} file descriptors. Check LimitNOFILE on the service.`)
  }
  return dbh
}

/** Выполнить функцию в контексте БД организации (вспомогательные функции запросов используют её). */
export function withTenant(slug, fn, { create = false } = {}) {
  return tenantStore.run({ db: openTenantDb(slug, { create }), slug }, fn)
}

/* ---------- slug ---------- */

const baseSlug = (name) => String(name || 'shop').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'shop'

function uniqueSlug(name) {
  const base = baseSlug(name)
  let slug = base
  let n = 1
  // Slug может быть занят не только в реестре. Данные цеха хранятся на диске под этим slug,
  // и состояния могут расходиться: сбой rmSync при удалении оставляет каталог, а
  // baseSlug и так отображает несколько названий цехов на один slug. Пропуск имени с существующим каталогом
  // ничего не стоит и оставляет защиту openTenantDb последним рубежом, а не единственным средством.
  const taken = (s) => control.prepare('SELECT 1 FROM tenants WHERE slug = ?').get(s) || existsSync(join(TENANTS_DIR, s))
  while (taken(slug)) slug = `${base}-${++n}`
  return slug
}

/* ---------- операции CRUD организаций ---------- */

// A random 30-bit locator is only an index, not access authority. The code suffix
// is a separate 80-bit HMAC (earlier identities: 128-bit). Collision retries are bounded, and no GET allocates.
const orderCodeAlphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export function tenantOrderCodeLocator(id,{create=false}={}){
 const tenant=getTenantById(id)
 if(!tenantOpen(tenant))return null
 const read=()=>control.prepare('SELECT locator FROM order_code_tenant_locators WHERE tenant_id=? AND slug=?').get(tenant.id,tenant.slug)?.locator||null
 let value=read()
 if(value||!create)return value
 for(let i=0;i<8;i++){
  const bytes=crypto.randomBytes(6),candidate=Array.from(bytes,b=>orderCodeAlphabet[b&31]).join('')
  control.prepare('INSERT OR IGNORE INTO order_code_tenant_locators(locator,tenant_id,slug) VALUES(?,?,?)').run(candidate,tenant.id,tenant.slug)
  value=read();if(value)return value
 }
 throw Error('Order code registry allocation failed.')
}
export function tenantByOrderCodeLocator(locator){
 if(typeof locator!=='string'||!/^[0-9A-HJKMNP-TV-Z]{6}$/.test(locator))return null
 return control.prepare('SELECT t.* FROM order_code_tenant_locators c JOIN tenants t ON t.id=c.tenant_id AND t.slug=c.slug WHERE c.locator=?').get(locator)||null
}

export function getTenantByEmail(email) {
  return control.prepare('SELECT * FROM tenants WHERE lower(owner_email) = lower(?)').get(String(email || ''))
}
export function getTenantBySlug(slug) {
  return control.prepare('SELECT * FROM tenants WHERE slug = ?').get(String(slug || ''))
}
export function getTenantById(id) {
  return control.prepare('SELECT * FROM tenants WHERE id = ?').get(Number(id))
}
export function getTenantByEmbedKey(key) {
  return control.prepare('SELECT * FROM tenants WHERE embed_key = ?').get(String(key || ''))
}

/**
 * Вообще открыт ли этот цех для работы?
 *
 * Приостановка — единственный рычаг оператора при неоплате или использовании платформы для
 * фишинга и мошенничества. getSession() и getTenantByApiKey() её проверяют, блокируя вход владельца
 * и REST API. Но другие пути не проверяли: маршруты embed и страницы /p/ клиентов получали
 * организацию по ключу embed или slug и не учитывали статус. Приостановленный цех продолжал
 * отвечать клиентам от себя через ИИ-администратора (на собственном ключе ИИ),
 * открывать оплаты Stripe на своём аккаунте и записывать пронумерованные сметы в БД, доступ к
 * которой людям уже закрыт. Проверка при приостановке: вход владельца 401, хотя
 * POST /api/embed/gangsheet/order возвращал EST-1002 анонимному посетителю.
 *
 * `status` может быть только 'active' или 'suspended' (setTenantStatus нормализует прочие значения).
 * Пробный период и подписка хранятся в `subscription_status` и являются отдельным вопросом.
 */
export const tenantOpen = (t) => !!t && t.status === 'active'

/* ---------- ключи публичного REST API ---------- */

// Формат ключа psc_live_<24 bytes base64url>. Префикс psc_ позволяет сканерам секретов найти
// утёкшие ключи; поиск по уникальному индексу занимает почти постоянное время, ключ нельзя угадать.
export function getTenantByApiKey(key) {
  const k = String(key || '')
  if (!k.startsWith('psc_')) return null
  return control.prepare("SELECT * FROM tenants WHERE api_key = ? AND status = 'active'").get(k)
}
export function rotateApiKey(tenantId) {
  const key = `psc_live_${crypto.randomBytes(24).toString('base64url')}`
  control.prepare('UPDATE tenants SET api_key = ? WHERE id = ?').run(key, Number(tenantId))
  return key
}
export function revokeApiKey(tenantId) {
  control.prepare('UPDATE tenants SET api_key = NULL WHERE id = ?').run(Number(tenantId))
}

/**
 * Создать цех: зарегистрировать, создать изолированную базу и задать её название.
 * Возвращает { tenant } либо исключение { code } при повторном e-mail.
 */
/**
 * Имя — ОДНА СТРОКА текста. shop_name, owner_name и имя участника подставляются в письма,
 * отправляемые ПЛАТФОРМОЙ (приветствие, приглашение) на выбранный вызывающим кодом адрес.
 * Если разрешить переносы строк, анонимная регистрация может вставить свои абзацы в начало
 * письма от платформы. Управляющие символы заменяем пробелами, последовательности схлопываем, длину ограничиваем.
 */
export const oneLineName = (v, max = 80) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

export async function createTenant({ shop_name, owner_name, owner_email, password }) {
  shop_name = oneLineName(shop_name); owner_name = oneLineName(owner_name)
  const email = String(owner_email || '').trim().toLowerCase()
  const missing = [!shop_name && 'shop name', !email && 'email', !password && 'password'].filter(Boolean)
  if (missing.length) { const e = new Error(`Missing required ${missing.length > 1 ? 'fields' : 'field'}: ${missing.join(', ')}`); e.code = 'missing'; throw e }
  // minlength=6 в клиенте — подсказка, а не защита: API доступен напрямую.
  if (String(password).length < MIN_PASSWORD) { const e = new Error(`Password must be at least ${MIN_PASSWORD} characters.`); e.code = 'weak_password'; throw e }
  if (getTenantByEmail(email) || getMemberByEmail(email)) { const e = new Error('An account with that email already exists'); e.code = 'dupe_email'; throw e }
  const embed_key = crypto.randomBytes(9).toString('base64url')
  const trialEnds = iso(new Date(Date.now() + TRIAL_DAYS * 864e5))
  const hash = await hashPassword(password)
  // Проверка e-mail выше и uniqueSlug() устроены как проверка перед вставкой: две одновременные
  // регистрации могут обе пройти проверку и столкнуться при INSERT. Ранее такое столкновение показывало
  // необработанную строку "SQLITE_CONSTRAINT: UNIQUE constraint failed: tenants.owner_email" на публичной
  // странице регистрации, поскольку маршрут отдельно обрабатывал только e.code === 'dupe_email'. Индексы UNIQUE
  // — настоящая защита; преобразуем нарушение в то же понятное сообщение, которое ожидает вызывающий код,
  // а при конфликте slug (два цеха с одним именем) повторяем попытку с большей случайностью.
  let tenantId, slug
  const attempt = () => {
    slug = uniqueSlug(shop_name)
    control.exec('BEGIN IMMEDIATE')
    try {
      tenantId = nextTenantId()
      control.prepare(
        'INSERT INTO tenants (id, slug, shop_name, owner_name, owner_email, password_hash, embed_key, plan, status, trial_ends_at, subscription_status) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      ).run(tenantId, slug, shop_name.trim(), (owner_name || '').trim(), email, hash, embed_key, 'trial', 'active', trialEnds, 'trialing')
      // Владелец — полноценный участник; все входы, владельца и сотрудников, аутентифицируются здесь.
      insertMember({ tenantId, email, hash, name: (owner_name || '').trim() || 'Owner', role: 'owner', status: 'active' }, true)
      control.exec('COMMIT')
      return true
    } catch (e) {
      try { control.exec('ROLLBACK') } catch { /* Оператор мог уже отменить транзакцию. */ }
      const msg = String(e && e.message)
      if (/UNIQUE constraint failed:.*(owner_email|members\.email)/i.test(msg)) {
        const de = new Error('An account with that email already exists'); de.code = 'dupe_email'; throw de
      }
      if (/UNIQUE constraint failed:.*slug/i.test(msg)) return false // Проигран конфликт за slug, пробуем снова.
      throw e
    }
  }
  // Не более пары попыток: конфликт slug разрешается, как только uniqueSlug увидит строку победившей регистрации.
  if (!attempt() && !attempt() && !attempt()) {
    const e = new Error('Could not create the shop just now — please try again.'); e.code = 'retry'; throw e
  }
  // Создаём изолированную базу и записываем собственное название цеха в его настройки. Это
  // ЕДИНСТВЕННЫЙ вызов, которому разрешено создавать БД организации (см. openTenantDb).
  //
  // Внутри той же границы обработки ошибок, что и записи управляющего контура выше. Раньше это выполнялось
  // за пределами любого отката, после COMMIT, с худшими последствиями: аккаунт
  // существовал, но не работал, владелец не мог выйти из ситуации, и повторная регистрация невозможна.
  //
  // Воспроизведено для каталога без права записи (состояние после `sudo node bin/restore.mjs`)
  // и для переполненного диска; схожая причина возникает при EROFS:
  //   · публичная форма регистрации показывала необработанный `EACCES: permission denied, mkdir /var/…`
  //   · адрес владельца оказывался занят НАВСЕГДА: повтор давал `dupe_email`, а маршрут
  //     освобождения адреса отсутствовал;
  //   · войти было можно, но каждый экран отвечал 503 с предложением восстановить снимок цеха,
  //     созданного минуту назад и никогда его не имевшего;
  //   · brokenTenants получал запись, поэтому /health?strict=1 — URL, который опрашивают ship.sh и release.sh —
  //     бесконечно отвечал 503, а все последующие развёртывания ВСЕЙ УСТАНОВКИ автоматически откатывались.
  //
  // Поэтому отменяем регистрацию, если БД создать не удалось. Адрес освобождается, владелец
  // может повторить попытку, и /health не сталкивается с оставшейся ошибкой.
  try {
    withTenant(slug, () => {
      // SETTING_DEFAULTS описывает демонстрационный цех (Rebel Ink Press). Значения предназначены
      // для начальных данных однопользовательской разработки и не должны наследоваться реальным цехом:
      // иначе цех из Рокфорда, штат Иллинойс, отправлял сметы с адресом Калифорнии и номером-заглушкой.
      // Очищаем поля, чтобы документы не показывали их до заполнения владельцем при первичной настройке.
      setSetting('shop_name', shop_name.trim())
      setSetting('shop_email', email) // Всегда, а не только при наличии указанного имени.
      setSetting('shop_phone', '')
      setSetting('shop_address', '')
      setSetting('shop_tagline', '')
      // Налог с продаж зависит от юрисдикции. Ставка по умолчанию относится к демонстрационному цеху Калифорнии,
      // и её наследование означало бы начисление цехом Иллинойса 7.75% налога CA на реальные счета. Начинаем с 0
      // и требуем собственную ставку в первичной настройке, которая уже содержит этот вопрос.
      setSetting('tax_rate', '0')
      // Только создание новой организации: существующие настройки на миграциях не трогаем.
      if (process.env.PSC_DEMO !== '1') for (const [key, value] of Object.entries(NEW_SHOP_REGION)) setSetting(key, value)
    }, { create: true })
  } catch (err) {
    // Порядок важен: сначала удаляем соединение и частично созданный каталог, чтобы повторная попытка с тем же
    // названием получила чистый slug, а не сработала защита "a database already exists".
    // При конфликте имён существующая БД принадлежит другой мастерской; не закрываем её и не удаляем каталог.
    if (err?.code !== 'tenant_db_exists') {
      try { openDbs.get(slug)?.close?.() } catch { /* Соединение не открывалось. */ }
      openDbs.delete(slug)
      brokenTenants.delete(slug)
      try { rmSync(join(TENANTS_DIR, slug), { recursive: true, force: true }) } catch { /* Ничего не было записано. */ }
    }
    try {
      control.exec('BEGIN IMMEDIATE')
      control.prepare('DELETE FROM sessions WHERE tenant_id = ?').run(tenantId)
      control.prepare('DELETE FROM member_profiles WHERE member_id IN (SELECT id FROM members WHERE tenant_id = ?)').run(tenantId)
      control.prepare('DELETE FROM members WHERE tenant_id = ?').run(tenantId)
      control.prepare('DELETE FROM tenants WHERE id = ?').run(tenantId)
      control.exec('COMMIT')
    } catch (undoErr) {
      try { control.exec('ROLLBACK') } catch { /* Транзакция уже отменена. */ }
      // Если сбоит даже отмена, оператору нужна её реальная причина, а не исходная ошибка.
      console.error('createTenant: could not undo a failed signup for', slug, '-', String(undoErr && undoErr.message))
    }
    console.error('createTenant: could not create the shop database for', slug, '-', String(err && err.message))
    // Не выводим сырой текст errno: сообщение ENOSPC/EACCES на публичной странице регистрации раскрывает
    // структуру файловой системы сервера любому посетителю формы.
    const e = new Error('We could not set up your shop just now, and nothing was created. Please try again — if it keeps happening, the server is out of disk space or cannot write to its data directory.')
    e.code = 'provisioning_failed'
    e.cause = err
    throw e
  }
  return getTenantById(tenantId)
}

/* ---------- участники (владелец / руководитель / сотрудник) ---------- */

export const ROLES = ['owner', 'manager', 'staff', 'worker']
const restrictedMember = m => m?.role==='worker'||m?.role==='custom'
const restrictedIdentity = m => m?.role==='worker'?m.scoped_uid:m?.role==='custom'?customAccess.accountIdentity(m.tenant_id,m.id):null
const memberActive = m => !!m && (m.role==='custom' ? customAccessEnabled()&&m.status==='custom_active'&&!!customAccess.accountIdentity(m.tenant_id,m.id) : m.role==='worker' ? m.status==='worker_active'&&/^[a-f0-9]{32}$/.test(m.scoped_uid||'') : ['owner','manager','staff'].includes(m.role) && m.status==='active')
const revokedWorker=()=>Object.assign(new Error('Worker access changed. Sign in again.'),{code:'worker_session_revoked'})
function workerTransaction(fn){
  control.exec('BEGIN IMMEDIATE')
  try{const result=fn();control.exec('COMMIT');return result}
  catch(e){try{control.exec('ROLLBACK')}catch{}throw e}
}
export const ROLE_RANK = { owner: 3, manager: 2, staff: 1 }

const memberPublic = (m) => m && ({ id: m.id, tenant_id: m.tenant_id, email: m.email, name: m.name, role: m.role, status: restrictedMember(m) ? (memberActive(m)?'active':'disabled') : m.status, created_at: m.created_at, last_login: m.last_login })

/**
 * Строка организации, безопасная для передачи по сети, — аналог memberPublic, которого этой таблице не хватало.
 *
 * Необработанная строка `tenants` содержит scrypt password_hash владельца и действующий API-ключ psc_live_
 * цеха — учётные данные с правами руководителя, показанные самому цеху ровно один раз без возможности
 * повторного чтения. setTenantStatus возвращает SELECT *, поэтому кнопки Suspend и Reactivate в Control Room
 * передавали оператору оба значения. Соседний GET /api/admin/shops именно по этой причине сформулирован
 * явным перечнем столбцов; данная проекция делает это правило намеренным, а не случайным.
 *
 * Список разрешённых полей, не список исключаемых: добавленный позже столбец `tenants` не должен
 * автоматически передаваться сюда только потому, что его забыли исключить.
 */
export const tenantPublic = (t) => t && ({
  id: t.id, slug: t.slug, shop_name: t.shop_name, owner_name: t.owner_name, owner_email: t.owner_email,
  plan: t.plan, plan_tier: t.plan_tier, status: t.status, created_at: t.created_at, last_login: t.last_login,
  trial_ends_at: t.trial_ends_at, subscription_status: t.subscription_status,
  ...(!coreOnly?{embed_key:t.embed_key,api_key_set:!!t.api_key}:{}),
})

export function getMemberByEmail(email) {
  return control.prepare('SELECT * FROM members WHERE lower(email) = lower(?)').get(String(email || ''))
}
export function getMemberById(id) {
  return control.prepare('SELECT * FROM members WHERE id = ?').get(Number(id))
}
// Owner-only migration assessment uses this fixed projection; never expose tokens,
// keys, passwords, reset hashes or other members. Counts include stale records that
// would need explicit handling by a future maintenance procedure.
export function staffMigrationAccountEvidence(tenantId,memberId) {
  const account=control.prepare("SELECT id,role,status,scoped_uid IS NOT NULL scoped_identity FROM members WHERE tenant_id=? AND id=?").get(tenantId,memberId)
  if(!account)return null
  if(account.role!=='staff')return account
  const count=sql=>{
    try {
      const n=control.prepare('SELECT count(*) n FROM ('+sql+' LIMIT 1001)').get(tenantId,memberId)?.n
      return Number.isSafeInteger(n)&&n>=0?{count:Math.min(n,1000),capped:n>1000}:{count:null,capped:false}
    } catch { return {count:null,capped:false} }
  }
  return {...account,
    scoped_identity:!!account.scoped_identity,
    custom_account:count('SELECT 1 FROM custom_access_accounts WHERE tenant_id=? AND member_id=?'),
    sessions:count('SELECT 1 FROM sessions WHERE tenant_id=? AND member_id=?'),
    resets:count('SELECT 1 FROM password_resets p JOIN members m ON m.id=p.member_id WHERE m.tenant_id=? AND p.member_id=? AND p.used_at IS NULL'),
    keys:count('SELECT 1 FROM agent_keys WHERE tenant_id=? AND member_id=? AND revoked_at IS NULL')
  }
}
/** Internal assignment proof only; never included in memberPublic/profile or an API body. */
export function scopedWorkerIdentity(tenantId,id){
  const m=getMemberById(id)
  return m?.role==='worker'&&m.tenant_id===Number(tenantId)&&memberActive(m)?m.scoped_uid:null
}
export function listMembers(tenantId, {includeScoped=false}={}) {
  // Old assignment surfaces must not offer a worker actions that their personal workspace cannot perform.
  return control.prepare("SELECT * FROM members WHERE tenant_id = ? AND role!='custom' AND (? OR role!='worker') ORDER BY (role='owner') DESC, (role='manager') DESC, id").all(Number(tenantId), includeScoped ? 1 : 0).map(memberPublic)
}
export function readMemberProfile(tenantId, memberId) {
  return control.prepare('SELECT p.phone,p.contact_email,p.about,p.position,p.department,p.language,p.theme,p.avatar IS NOT NULL AS has_avatar FROM member_profiles p JOIN members m ON m.id=p.member_id WHERE m.tenant_id=? AND m.id=?').get(Number(tenantId),Number(memberId)) || {}
}
export function readMemberAvatar(tenantId,memberId) {
  return control.prepare('SELECT p.avatar FROM member_profiles p JOIN members m ON m.id=p.member_id WHERE m.tenant_id=? AND m.id=?').get(Number(tenantId),Number(memberId))?.avatar || null
}
export function writeMemberProfile(tenantId,memberId,fields) {
  const keys=Object.keys(fields)
  if (!keys.every(k=>['phone','contact_email','about','position','department','language','theme','avatar'].includes(k))) throw Error('Invalid profile field')
  if (getMemberById(memberId)?.tenant_id!==Number(tenantId)) throw Error('No such member')
  if (!keys.length) return readMemberProfile(tenantId,memberId)
  control.prepare('INSERT INTO member_profiles(member_id,'+keys.join(',')+') VALUES('+Array(keys.length+1).fill('?').join(',')+') ON CONFLICT(member_id) DO UPDATE SET '+keys.map(k=>k+'=excluded.'+k).join(',')).run(Number(memberId),...keys.map(k=>fields[k]))
  return readMemberProfile(tenantId,memberId)
}
export function countOwners(tenantId) {
  return control.prepare("SELECT COUNT(*) AS n FROM members WHERE tenant_id = ? AND role = 'owner' AND status = 'active'").get(Number(tenantId)).n
}

/** Добавить сотрудника/руководителя/владельца в цех. E-mail глобально уникален (один вход = один цех). */
export async function addMember(tenantId, { name, email, password, role }) {
  email = String(email || '').trim().toLowerCase()
  if (role===undefined) role='staff'
  if (!ROLES.includes(role)) throw Object.assign(new Error('Unknown member role'), {code:'invalid_role'})
  if (!email || !password) { const e = new Error('Email and a temporary password are required'); e.code = 'missing'; throw e }
  // Регистрация, самостоятельная смена, восстановление и CLI проверяют MIN_PASSWORD. Это был единственный
  // путь создания, который не делал этого: аккаунт руководителя мог быть создан с односимвольным паролем
  // и успешно входил. Проверяем ДО хэширования, чтобы отклонённое добавление не выполняло scrypt.
  if (String(password).length < MIN_PASSWORD) {
    const e = new Error(`Temporary password must be at least ${MIN_PASSWORD} characters.`); e.code = 'weak_password'; throw e
  }
  // …и пароль должен состоять из ОДНОЙ СТРОКИ печатных символов по той же причине, по которой oneRecipient()
  // в lib/notify.mjs отвергает разделители списков. Значение дословно подставляется в тело
  // приглашения, которое ПЛАТФОРМА отправляет на выбранный вызывающим кодом адрес, поэтому пароль
  // с внедрёнными абзацами "\n\nACTION REQUIRED: your card was declined. Update it at http://…" помещал
  // текст злоумышленника в сообщение от платформы. Ни одна следующая операция его не экранировала,
  // поскольку пароль может содержать легитимную пунктуацию.
  // Проверяем только набор символов; правило длины — проверка MIN_PASSWORD выше, чтобы ограничения не разошлись.
  if (!/^[\x21-\x7e]+$/.test(String(password))) {
    const e = new Error('Temporary password must have no spaces or line breaks.'); e.code = 'weak_password'; throw e
  }
  // Адрес оператора зарезервирован в форме регистрации (server.mjs), поскольку requireAdmin разрешает
  // доступ к Control Room по isAdminEmail(tenant.owner_email). Больше нигде он не резервировался, а
  // members.email глобально UNIQUE, поэтому один POST /api/members из любого пробного цеха занимал
  // адрес навсегда строкой сотрудника чужого цеха. `npm run admin -- create-shop`,
  // единственный документированный путь создания цеха самого оператора, затем отвечал "already
  // has an account", `reset-password` входил в чужой цех как сотрудник, а ни одна
  // команда CLI не позволяет удалить участника или освободить адрес. Control Room становился
  // навсегда недоступным. Проверка здесь, а не в маршруте, поскольку addMember — единая точка входа для
  // всех приглашений. Намеренно НЕ в createTenant: create-shop должен оставаться доступен,
  // ведь именно ради него существует защита регистрации.
  if (isAdminEmail(email)) {
    const e = new Error('That address is reserved for this install\u2019s operator. Use another one.'); e.code = 'reserved_email'; throw e
  }
  const memberHash = await hashPassword(password)
  if (getMemberByEmail(email) || getTenantByEmail(email)) { const e = new Error('That email already has an account'); e.code = 'dupe_email'; throw e }
  const id = insertMember({ tenantId, email, hash: memberHash, name: oneLineName(name) || email.split('@')[0], role, status: role==='worker'?'worker_active':'active' })
  return memberPublic(getMemberById(id))
}

// Create a new restricted account, never convert a legacy member. Owner proof is
// checked again after asynchronous password hashing, within the control write lock.
export async function addCustomMember(tenantId, actor, token, body, availableDepartments) {
  const validated=customAccess.validateNew(tenantId,body,availableDepartments())
  const email=typeof body.email==='string'?body.email.trim().toLowerCase():'',password=body.password
  if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||typeof password!=='string'||password.length<MIN_PASSWORD||password.length>256||!/^[\x21-\x7e]+$/.test(password)||isAdminEmail(email))throw Object.assign(Error('custom_account_invalid'),{code:'custom_account_invalid',status:400})
  const memberHash=await hashPassword(password)
  return workerTransaction(()=>{
    const fresh=getSession(token)
    if(!customAccessEnabled()||fresh?.member?.role!=='owner'||fresh.member.id!==actor.id||fresh.tenant.id!==tenantId||usage.sessionSource(token)!=='member')throw Object.assign(Error('custom_owner_required'),{code:'custom_owner_required',status:403})
    if(getMemberByEmail(email)||getTenantByEmail(email))throw Object.assign(Error('dupe_email'),{code:'dupe_email',status:409})
    const id=insertMember({tenantId,email,hash:memberHash,name:validated.name,role:'custom',status:'custom_active'},true)
    return customAccess.bindNew(tenantId,actor,id,body,availableDepartments())
  })
}

export function updateMember(tenantId, id, { role, name, status }) {
  const m = getMemberById(id)
  if (!m || m.tenant_id !== Number(tenantId)) { const e = new Error('No such member'); e.code = 'not_found'; throw e }
  if ((m.role==='custom'||role==='custom')&&(role!==undefined||status!==undefined)) throw Object.assign(Error('custom_account_immutable'),{code:'custom_account_immutable'})
  if ((m.role==='worker'||role==='worker')&&role!==undefined&&role!==m.role) throw Object.assign(new Error('Restricted worker role is immutable'),{code:'scoped_role_immutable'})
  if (m.role==='worker'&&status!==undefined) {
    if (!['active','disabled'].includes(status)) throw Object.assign(new Error('Invalid worker status'),{code:'invalid_role'})
    status=status==='active'?'worker_active':'worker_disabled'
  }
  if (m.role!=='worker'&&['worker_active','worker_disabled'].includes(status)) throw Object.assign(new Error('Invalid member status'),{code:'invalid_role'})
  // Никогда не понижаем и не деактивируем последнего активного владельца: у цеха всегда должен быть владелец.
  const demoting = (role && role !== 'owner') || (status && status !== 'active')
  if (m.role === 'owner' && demoting && countOwners(tenantId) <= 1) { const e = new Error('A shop must keep at least one owner'); e.code = 'last_owner'; throw e }
  control.prepare('UPDATE members SET role = COALESCE(?, role), name = COALESCE(?, name), status = COALESCE(?, status) WHERE id = ?')
    .run(role && ROLES.includes(role) ? role : null, name != null ? (oneLineName(name) || null) : null, status || null, Number(id))
  return memberPublic(getMemberById(id))
}

export function deleteMember(tenantId, id) {
  const m = getMemberById(id)
  if (!m || m.tenant_id !== Number(tenantId)) return false
  if (m.role === 'custom') throw Object.assign(new Error('Custom accounts are disabled, not deleted.'), {code:'custom_account_immutable'})
  if (m.role === 'owner' && countOwners(tenantId) <= 1) { const e = new Error('A shop must keep at least one owner'); e.code = 'last_owner'; throw e }
  control.prepare('DELETE FROM member_profiles WHERE member_id = ?').run(Number(id))
  control.prepare('DELETE FROM members WHERE id = ?').run(Number(id))
  control.prepare('DELETE FROM sessions WHERE member_id = ?').run(Number(id)) // Завершаем все его сеансы.
  return true
}

/**
 * Проверить собственный пароль участника. Намеренно не используем authMember(): она обновляет last_login,
 * что искажало бы время последнего входа при каждой смене пароля.
 */
export async function verifyMemberPassword(id, password) {
  const m = getMemberById(id)
  return memberActive(m) && await verifyPassword(password, m.password_hash)
}

export async function setMemberPassword(id, password) {
  control.prepare('UPDATE members SET password_hash = ? WHERE id = ?').run(await hashPassword(password), Number(id))
  // Смена пароля завершает все существующие сеансы участника: причиной смены часто является компрометация
  // старого пароля, и сохранение других сеансов сводит защиту на нет.
  // Восстановление уже делало это, самостоятельная смена не делала, поэтому пути расходились.
  // Вызывающий код, желающий сохранить текущий вход, затем создаёт новый сеанс.
  control.prepare('DELETE FROM sessions WHERE member_id = ?').run(Number(id)) // Завершаем все сеансы.
  // …и любую ссылку восстановления, ещё находящуюся в почте: владелец ссылки смог бы сменить пароль снова.
  control.prepare('DELETE FROM password_resets WHERE member_id = ? AND used_at IS NULL').run(Number(id))
  /**
   * …включая сеансы вообще без member_id.
   *
   * getSession определяет NULL member_id как первого владельца цеха и возвращает `role owner`.
   * Очистка выше использует member_id, поэтому эти записи сохранялись, а сеанс администратора
   * "sign in as this shop" имел именно такую структуру. Проверено: оператор входит от имени цеха,
   * его владелец меняет пароль (ЕДИНСТВЕННЫЙ самостоятельный способ завершения сеансов),
   * собственная cookie владельца получает 401, а cookie входа от чужого имени по-прежнему даёт 200 на
   * PUT /api/settings, GET /api/export/all.json и POST /api/developers/key/rotate. Приостановка
   * лишь временно блокирует доступ, после реактивации та же запись снова действует. Окончательно
   * сеанс завершался только по истечении 30 дней либо через sqlite3.
   *
   * Маршрут входа от имени цеха теперь привязывает реального участника, поэтому новые сеансы удаляются
   * выше. Здесь удаляем старые записи: все сеансы до появления members и до исправления,
   * которые разрешились бы в участника, только что сменившего пароль.
   */
  const m = getMemberById(id)
  if (m && firstOwnerId(m.tenant_id) === Number(id)) {
    control.prepare('DELETE FROM sessions WHERE member_id IS NULL AND tenant_id = ?').run(Number(m.tenant_id))
  }
}

/**
 * Проверить вход по таблице members. Возвращает { member, tenant } или null. Единый путь
 * аутентификации для владельцев и сотрудников: адрес соответствует ровно одному цеху.
 *
 * ПРАВИЛЬНЫЙ пароль приостановленного цеха или сотрудника с отозванным доступом возвращает
 * { blocked } вместо null. Раньше возвращался null, как при любой ошибке, маршрут входа
 * выполнял `if (!r)` и отвечал "Wrong email or password", а следующая строка
 * `if (r.tenant.status === 'suspended') …` была недостижимым кодом.
 * Владелец приостановленного цеха вводил правильный пароль, получал сообщение об ошибке, повторял
 * попытку и попадал под ограничение попыток входа. На экранах не было выхода: единственное сообщение
 * с объяснением причины и контакта для решения было недостижимо.
 *
 * Проверки статуса намеренно перемещены НИЖЕ verifyPassword. Ответ "suspended" при неверном пароле
 * превратил бы маршрут /login в средство определения существования аккаунта.
 */
let dummyHashValue = null
const dummyHash = async () => (dummyHashValue ||= await hashPassword(crypto.randomBytes(18).toString('base64url')))
export async function authMember(email, password) {
  let m = getMemberByEmail(email)
  // Неизвестный адрес возвращал ответ до хэширования: ~1 мс вместо ~38 мс для реального аккаунта,
  // что позволяло любому посетителю /login определять зарегистрированные адреса. Выполняем одинаковую работу.
  if (!m) { await verifyPassword(String(password ?? ''), await dummyHash()); return null }
  if (!await verifyPassword(password, m.password_hash)) return null
  if(restrictedMember(m)){
    const identity=restrictedIdentity(m),fresh=getMemberById(m.id)
    if(!fresh||fresh.role!==m.role||!identity||restrictedIdentity(fresh)!==identity||fresh.scoped_epoch!==m.scoped_epoch||fresh.password_hash!==m.password_hash)return null
    m=fresh
  }
  const tenant = getTenantById(m.tenant_id)
  if (!tenant) return null
  if (!memberActive(m)) return { member: memberPublic(m), tenant, blocked: 'member_disabled' }
  if (tenant.status !== 'active') return { member: memberPublic(m), tenant, blocked: `tenant_${tenant.status}` }
  control.prepare('UPDATE members SET last_login = CURRENT_TIMESTAMP WHERE id = ?').run(m.id)
  return { member: memberPublic(m), tenant, ...(restrictedMember(m)?{workerEpoch:m.scoped_epoch}:{}) }
}

/**
 * Разовое заполнение: каждому цеху старого формата без members создаём запись владельца из прежнего логина,
 * чтобы существующие аккаунты работали после обновления. Идемпотентно: пропускаем уже созданные записи.
 */
export function backfillOwnerMembers() {
  const tenants = control.prepare('SELECT * FROM tenants').all()
  for (const t of tenants) {
    const has = control.prepare('SELECT 1 FROM members WHERE tenant_id = ?').get(t.id)
    if (has || !t.owner_email || !t.password_hash) continue
    try {
      insertMember({ tenantId: t.id, email: String(t.owner_email).toLowerCase(), hash: t.password_hash, name: t.owner_name || 'Owner', role: 'owner', status: 'active' })
    } catch { /* Конфликт e-mail между цехами: пропускаем; владелец этого цеха входит через аккаунт, занявший адрес первым. */ }
  }
}

/** Проверить вход. Возвращает организацию или null. Старый путь только для владельца сохранён для совместимости. */
export async function authTenant(email, password) {
  const r = await authMember(email, password)
  return r && !r.blocked && !restrictedMember(r.member) ? r.tenant : null
}

export async function setPassword(tenantId, password) {
  control.prepare('UPDATE tenants SET password_hash = ? WHERE id = ?').run(await hashPassword(password), Number(tenantId))
}

export function saveOnboarding(tenantId, obj) {
  control.prepare('UPDATE tenants SET onboarding = ? WHERE id = ?').run(JSON.stringify(obj || {}), Number(tenantId))
}

/* ---------- сеансы ---------- */

const SESSION_DAYS = 30

/**
 * Участник, в которого разрешается сеанс без member_id. Старые сеансы до появления members не имеют этого поля,
 * и до сих пор его не имели сеансы администратора "sign in as this shop"; поэтому функция экспортируется:
 * очистка при смене пароля должна находить их.
 */
export const firstOwner = (tenantId) =>
  control.prepare("SELECT * FROM members WHERE tenant_id = ? AND role = 'owner' ORDER BY id LIMIT 1").get(Number(tenantId))
export const firstOwnerId = (tenantId) => firstOwner(tenantId)?.id ?? null

export function createSession(tenantId, memberId = null, source = 'unknown', workerEpoch=undefined) {
  const token = crypto.randomBytes(24).toString('base64url')
  // Сеанс оператора "sign in as this shop" — сеанс владельца в учёте клиента.
  // Двух часов достаточно для поддержки; тридцать дней означали постоянный доступ.
  const life = source === 'support' ? 2 * 36e5 : SESSION_DAYS * 864e5
  const expires = new Date(Date.now() + life).toISOString().replace('T', ' ').slice(0, 19)
  const origin=source==='member'?'member':source==='support'?'support':'legacy'
  const insert=()=>control.prepare('INSERT INTO sessions (token, tenant_id, member_id, expires_at, auth_origin) VALUES (?,?,?,?,?)').run(token, Number(tenantId), memberId != null ? Number(memberId) : null, expires, origin)
  if(workerEpoch!==undefined||restrictedMember(getMemberById(memberId)))workerTransaction(()=>{
    const m=getMemberById(memberId)
    if(!memberActive(m)||!restrictedMember(m)||m.tenant_id!==Number(tenantId)||!tenantOpen(getTenantById(m.tenant_id))||source!=='member'||!Number.isSafeInteger(workerEpoch)||m.scoped_epoch!==workerEpoch)throw revokedWorker()
    insert()
  })
  else insert()
  usage.session(token, source)
  return token
}

/** Получить актуальные { tenant, member } по токену сеанса или null при отсутствии, истечении или неактивности. */
export function getSession(token) {
  if (!token) return null
  const s = control.prepare("SELECT * FROM sessions WHERE token = ? AND expires_at > datetime('now')").get(String(token))
  if (!s) return null
  const tenant = getTenantById(s.tenant_id)
  if (!tenant || tenant.status !== 'active') return null
  // Старые сеансы (до members) не содержат member_id → используем владельца цеха.
  let member = s.member_id ? getMemberById(s.member_id) : null
  if (s.member_id && (!memberActive(member) || member.tenant_id !== tenant.id)) return null
  if (!s.member_id) member = firstOwner(tenant.id)
  if (!memberActive(member)) return null
  return { tenant, member: member ? memberPublic(member) : null }
}

/** Narrow proof for keyed quick-create. An old support session can outlive a role change,
 * so even a legacy explicit member_id cannot prove personal sign-in. Require the authoritative
 * origin created at sign-in; additional credentials are not required for ordinary API operations.
 */
export function orderInlineContactSessionIdentity(token){
  if(typeof token!=='string'||!token)return null
  const row=control.prepare("SELECT tenant_id,member_id,auth_origin FROM sessions WHERE token=? AND expires_at>datetime('now')").get(token)
  if(!row||!Number.isSafeInteger(row.member_id)||row.member_id<=0||row.auth_origin==='support')return null
  const s=getSession(token)
  if(!s||s.tenant.id!==row.tenant_id||s.member?.id!==row.member_id||s.member.tenant_id!==row.tenant_id||
    !['owner','manager','staff'].includes(s.member.role))return null
  if(row.auth_origin==='member')return {tenant_id:row.tenant_id,member_id:row.member_id}
  return null
}

/** Получить актуальную организацию по токену сеанса либо null. Сохранено для слоя обновлений в реальном времени. */
export function getSessionTenant(token) {
  const session=getSession(token)
  return session && !restrictedMember(session.member) ? session.tenant : null
}

export function deleteSession(token) {
  if (token) control.prepare('DELETE FROM sessions WHERE token = ?').run(String(token))
}

/** Удалять просроченные сеансы, чтобы control.db не росла бесконечно. Периодически вызывается в цикле обслуживания. */
export function purgeExpiredSessions() {
  try { return control.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run().changes } catch { return 0 }
}

export function tenantCount() {
  return control.prepare('SELECT COUNT(*) AS n FROM tenants').get().n
}

/** Slug активных цехов для выполнения цикла автоматизаций в собственной БД каждой организации. */
export function activeTenantSlugs() {
  return control.prepare("SELECT slug FROM tenants WHERE status = 'active'").all().map((r) => r.slug)
}

/* ---------- оплата подписки ---------- */

/** Получить текущее состояние подписки организации с расчётом истечения пробного периода в реальном времени. */
export function billingState(tenant) {
  const t = tenant && tenant.id ? getTenantById(tenant.id) : tenant
  if (!t) return { status: 'unknown', subscribed: false }
  let status = t.subscription_status || 'trialing'
  const trialEnds = t.trial_ends_at ? new Date(`${String(t.trial_ends_at).replace(' ', 'T')}Z`) : null
  // Автономная установка не находится на пробном периоде, поскольку ей нечего покупать.
  //
  // Без ключа Stripe платформы (который .env.example как раз предписывает оставлять пустым при самостоятельном
  // размещении) createCheckout отвечает 503, /api/billing/free — 410 plan_retired, а
  // PLAN_ORDER содержит единственный тариф, который у цеха уже есть. `locked` поэтому уже проверялся
  // через billingLive(): блокировать цех, который не может платить, было бы ловушкой. Но `status`
  // не проверялся, хотя именно его читают баннеры: app.js и views/billing.js
  // срабатывают на `status === 'trial_expired' || locked`. Поэтому на 31-й день каждая автономная установка получала
  // постоянную красную полосу во всю ширину всех экранов "Your free trial has ended — choose a plan
  // to keep working", ведущую на страницу, где выбирать нечего. Ни одно действие UI не убирало её;
  // единственный выход — UPDATE в control.db. README и HOSTING.md обещают "free forever, no
  // feature flags, no license key", и отсчёт до платного ограничения — именно то ограничение возможностей,
  // которого у продукта нет.
  //
  // Возвращаем ответ до расчётов пробного периода, а не после, чтобы никакое следующее поле не содержало
  // обратный отсчёт. При настроенном ключе платформы (облачный сервис) все значения
  // ниже остаются неизменными.
  if (!billingLive()) {
    return {
      status: 'active', subscribed: true, plan: t.plan_tier || '',
      trial_ends_at: t.trial_ends_at || null, trial_days_left: 0,
      stripe_customer_id: t.stripe_customer_id || '', locked: false,
    }
  }
  let trialing = status === 'trialing'
  const trialExpired = trialing && trialEnds && trialEnds.getTime() < Date.now()
  if (trialExpired) status = 'trial_expired'
  // Free — настоящий тариф без ежемесячной платы, поэтому цех на Free — просто клиент, а не истёкший
  // пробный аккаунт. Нормализация здесь, а не только исключение для `locked`, сохраняет согласованность автомата состояний:
  // иначе после даты пробного периода цех Free всё ещё сообщал 'trial_expired', приложение работало, но
  // каждый баннер показывал "your trial has ended — choose a plan to keep working".
  const onFree = t.plan_tier === 'free'
  if (onFree) { status = 'active'; trialing = false }
  const subscribed = status === 'active' || status === 'past_due'
  const daysLeft = trialEnds ? Math.max(0, Math.ceil((trialEnds.getTime() - Date.now()) / 864e5)) : 0
  return {
    status, subscribed, plan: t.plan_tier || '',
    trial_ends_at: t.trial_ends_at || null, trial_days_left: trialing ? daysLeft : 0,
    stripe_customer_id: t.stripe_customer_id || '',
    // Приложение доступно в пробном периоде и при подписке; блокирует новые операции только если пробный период
    // истёк и тарифа нет. Владельцам всегда остаётся доступен раздел оплаты для обновления тарифа.
    // Блокируем только при реальной возможности оплатить: без ключа Stripe платформы checkout отвечает 503,
    // поэтому блокировка одновременно лишила бы цех возможности работать И подписаться.
    locked: billingLive() && !onFree && (status === 'trial_expired' || status === 'canceled'),
  }
}

/**
 * Slug активных организаций, тариф которых включает автоматизации сопровождения. У облегчённой версии
 * автоматизации входят в тариф $99, поэтому цикл пропускает остальные цеха; пробные цеха получают их
 * для оценки полного продукта. У всех цехов Pro есть автоматизации, поэтому пропускаем их в обработку.
 */
export function automationTenantSlugs({ lite = false } = {}) {
  const rows = control.prepare("SELECT slug, plan_tier, subscription_status, trial_ends_at FROM tenants WHERE status = 'active'").all()
  if (!lite) return rows.map((r) => r.slug)
  // subscription_status остаётся 'trialing' после окончания пробного периода (истечение рассчитывается
  // в реальном времени в billingState), поэтому проверка одного 'trialing' бесконечно запускала бы автоматизации
  // цеха, который никогда не платил. Реальное условие допуска — дата.
  const stillTrialing = (r) => r.subscription_status === 'trialing'
    && r.trial_ends_at && new Date(`${String(r.trial_ends_at).replace(' ', 'T')}Z`).getTime() > Date.now()
  return rows.filter((r) => r.plan_tier === 'control_auto' || stillTrialing(r)).map((r) => r.slug)
}

/** Сохранить результат подписки от Stripe (вебхук или возврат из checkout). */
export function setSubscription(tenantId, { plan, status, customerId, subscriptionId }) {
  const cur = getTenantById(tenantId)
  if (!cur) return
  control.prepare(
    'UPDATE tenants SET plan_tier = ?, subscription_status = ?, stripe_customer_id = COALESCE(?, stripe_customer_id), stripe_subscription_id = COALESCE(?, stripe_subscription_id), plan = ?, hosting_revision = hosting_revision + 1 WHERE id = ?',
  ).run(plan ?? cur.plan_tier ?? '', status ?? cur.subscription_status, customerId ?? null, subscriptionId ?? null, status === 'active' ? 'paid' : (cur.plan || 'trial'), tenantId)
}

export function getTenantByStripeCustomer(customerId) {
  return control.prepare('SELECT * FROM tenants WHERE stripe_customer_id = ?').get(String(customerId || ''))
}

/* ---------- конфигурация платформы (учётные данные Stripe владельца платформы) ---------- */

export function getPlatformConfig() {
  const rows = control.prepare('SELECT key, value FROM platform_config').all()
  const out = {}
  for (const r of rows) out[r.key] = r.value
  return out
}
export function setPlatformConfig(obj) {
  const up = control.prepare('INSERT INTO platform_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  for (const [k, v] of Object.entries(obj || {})) up.run(k, String(v ?? ''))
}

/** Владелец платформы (вы): организация с адресом PSC_ADMIN_EMAIL может управлять настройками оплаты подписок. */
export function isAdminEmail(email) {
  // Убираем пробелы по краям и приводим к нижнему регистру ОБЕ стороны. createTenant нормализует сохраняемое значение,
  // поэтому без удаления пробелов "  OPERATOR@Example.COM " обходил защиту регистрации, а после
  // сохранения в БД совпадал с адресом владельца всей платформы.
  const admin = (process.env.PSC_ADMIN_EMAIL || '').trim().toLowerCase()
  return !!admin && String(email || '').trim().toLowerCase() === admin
}

/* ---------- серия писем для прогрева ---------- */

/** Добавить зарегистрированный лид в серию сообщений. Идемпотентно по e-mail: повторная регистрация не сбрасывает
 *  серию и не дублирует человека. Возвращает строку. `step` начинается с 1, поскольку день 0 отправляется при регистрации. */
export function enrollNurture({ email, name, shop, source }, nowMs) {
  email = String(email || '').trim().toLowerCase()
  if (!email) return null
  const existing = control.prepare('SELECT * FROM nurture_leads WHERE email = ?').get(email)
  if (existing) return existing
  const token = crypto.randomBytes(16).toString('hex')
  control.prepare('INSERT INTO nurture_leads (email, name, shop, source, enrolled_at, step, status, unsub_token) VALUES (?,?,?,?,?,?,?,?)')
    .run(email, String(name || ''), String(shop || ''), String(source || ''), Number(nowMs), 1, 'active', token)
  return control.prepare('SELECT * FROM nurture_leads WHERE email = ?').get(email)
}

/** Активные лиды, чьё следующее письмо должно быть отправлено не позже `nowMs` по смещениям дней расписания. */
export function dueNurture(nowMs, dayOffsets) {
  const DAY = 86400000
  const rows = control.prepare("SELECT * FROM nurture_leads WHERE status = 'active'").all()
  return rows.filter((r) => {
    const off = dayOffsets[r.step]
    if (off == null) return false
    // Срок шага определяется относительно даты включения в серию…
    if (Number(nowMs) < r.enrolled_at + off * DAY) return false
    // …НО вместе с тем должен быть выдержан предусмотренный интервал после ПРЕДЫДУЩЕЙ отправки. Без этого у лида,
    // чей enrolled_at находился в прошлом (задним числом или после импорта), уже истекали смещения
    // всех шагов, поэтому цикл выполнял по одной отправке за проход и рассылал все четыре примерно за 20
    // минут. Интервал от last_sent_at обеспечивает фактический ритм расписания (день 2,
    // затем +3, +5 и +10), независимо от давности включения в серию.
    if (r.last_sent_at) {
      const prevOff = dayOffsets[r.step - 1] ?? 0
      const gap = Math.max(0, off - prevOff) * DAY
      if (Number(nowMs) < r.last_sent_at + gap) return false
    }
    return true
  })
}

/** Записать отправку шага `r.step`: перейти к следующему или закончить, если серия исчерпана. */
export function advanceNurture(id, totalSteps, nowMs) {
  const r = control.prepare('SELECT * FROM nurture_leads WHERE id = ?').get(Number(id))
  if (!r) return
  const next = r.step + 1
  const status = next >= totalSteps ? 'done' : 'active'
  control.prepare('UPDATE nurture_leads SET step = ?, last_sent_at = ?, status = ? WHERE id = ?')
    .run(next, Number(nowMs), status, Number(id))
}

/** Остановить серию писем для адреса при регистрации или отписке лида. */
export function stopNurture(email, status = 'stopped') {
  control.prepare('UPDATE nurture_leads SET status = ? WHERE email = ?').run(status, String(email || '').trim().toLowerCase())
}
export function stopNurtureByToken(token) {
  const r = control.prepare('SELECT * FROM nurture_leads WHERE unsub_token = ?').get(String(token || ''))
  if (!r) return null
  control.prepare("UPDATE nurture_leads SET status = 'stopped' WHERE id = ?").run(r.id)
  return r
}
/** true, если адрес уже принадлежит зарегистрированному цеху или сотруднику (прекращаем маркетинговые письма). */
export function emailHasAccount(email) {
  return !!(getTenantByEmail(email) || getMemberByEmail(email))
}

/* ---------- администрирование платформы (панель суперадминистратора) ---------- */

/** Все цеха этой установки с небольшой сводкой по каждому — список в панели управления администратора. */
export function listTenantsAdmin() {
  const rows = control.prepare(`SELECT id, slug, shop_name, owner_name, owner_email, plan, status,
    created_at, last_login, trial_ends_at, subscription_status FROM tenants ORDER BY created_at DESC`).all()
  return rows.map((t) => {
    let invoices = 0, customers = 0, revenue = 0
    try {
      const dbh = openTenantDb(t.slug)
      invoices = dbh.prepare('SELECT COUNT(*) c FROM invoices').get().c
      customers = dbh.prepare('SELECT COUNT(*) c FROM contacts').get().c
      revenue = dbh.prepare('SELECT COALESCE(SUM(amount_paid),0) v FROM invoices').get().v
    } catch { /* Совершенно новый или пустой цех. */ }
    return { ...t, invoices, customers, revenue: Math.round((Number(revenue) || 0) * 100) / 100 }
  })
}

/** Приостановить или реактивировать цех. Приостановленный не может войти (getSession отклоняет неактивных). */
export function setTenantStatus(id, status) {
  const s = status === 'suspended' ? 'suspended' : 'active'
  control.prepare('UPDATE tenants SET status = ? WHERE id = ?').run(s, Number(id))
  return control.prepare('SELECT * FROM tenants WHERE id = ?').get(Number(id))
}

/** Навсегда удалить цех и всё его содержимое: управляющие записи и каталог изолированной БД. */
export function deleteTenantFully(id) {
  return deleteTenantInternal(id)
}

/** Проверка поставщика в режиме только чтения, затем то же защищённое синхронное удаление. */
export async function deleteTenantWithHostingCheck(id) {
  return hostingDeletion.remove(Number(id))
}

function deleteTenantInternal(id, deletionToken = null, deletionEvidence = null) {
  const t = control.prepare('SELECT slug FROM tenants WHERE id = ?').get(Number(id))
  if (!t) return hostingDeletion.tombstone(Number(id)) || false
  // Импорт и его фоновая операция контрольной точки удерживают эту БД. Отказ до удаления
  // строк реестра или закрытия основного соединения; повторить после освобождения их общей аренды ресурса.
  const importingDb = openDbs.get(t.slug)
  if (importingDb && importCheckpointActive(importingDb)) {
    throw Object.assign(new Error('This shop has an import in progress. Try deleting it after the import finishes.'), { status: 409, expose: true, code: 'import_in_progress' })
  }
  control.exec('BEGIN IMMEDIATE')
  try {
    hostingCheckouts.assertTenantDeletionAllowed(Number(id))
    hostingDeletion.authorizeCommit(Number(id), deletionToken, deletionEvidence)
    // Custom identities and their audit are immutable while the parent tenant exists.
    // After the existing hosting/tenant authorization, let SQLite delete the parent and
    // cascade its exact children in this same transaction. An ordinary member deletion
    // still cannot pass the trigger. Keep the legacy cleanup path for other shops.
    if (control.prepare("SELECT 1 FROM members WHERE tenant_id=? AND role='custom' LIMIT 1").get(Number(id)) ||
        control.prepare("SELECT 1 FROM custom_access_roles WHERE tenant_id=? LIMIT 1").get(Number(id))) {
      if (control.prepare('PRAGMA foreign_keys').get().foreign_keys !== 1) throw Error('Tenant deletion requires foreign key enforcement.')
    } else {
      control.prepare('DELETE FROM member_profiles WHERE member_id IN (SELECT id FROM members WHERE tenant_id = ?)').run(Number(id))
      control.prepare('DELETE FROM members WHERE tenant_id = ?').run(Number(id))
      control.prepare('DELETE FROM sessions WHERE tenant_id = ?').run(Number(id))
    }
    control.prepare('DELETE FROM tenants WHERE id = ?').run(Number(id))
    control.exec('COMMIT')
  } catch (error) { try { control.exec('ROLLBACK') } catch {} throw error }
  const dbh = openDbs.get(t.slug); try { dbh?.close?.() } catch { /* Без изменений. */ }
  openDbs.delete(t.slug)
  // Удалённый цех не может оставаться повреждённым. Если сохранить его slug, /health?strict=1
  // будет отвечать 503 до конца жизни процесса. Именно этот URL опрашивает ship.sh, поэтому каждое следующее
  // развёртывание будет автоматически откатываться из-за уже несуществующего цеха.
  brokenTenants.delete(t.slug)
  // Этот rmSync был обёрнут в `catch { /* already gone */ }`, и "already gone" — одна из возможных
  // причин. Другие — том только для чтения, изменение прав и открытое
  // соединение. Во всех случаях строки удалялись, но ДАННЫЕ оставались на диске, а
  // маршрут выше отвечал `{ ok: true }`. Следующий цех с тем же slug открывал старые данные.
  // Сообщаем фактический результат, чтобы Control Room мог его показать.
  const dir = join(TENANTS_DIR, t.slug)
  let dataRemoved = true, error = ''
  try {
    rmSync(dir, { recursive: true, force: true })
    // force:true подавляет ENOENT вместо подтверждения удаления дерева каталогов, поэтому проверяем.
    if (existsSync(dir)) { dataRemoved = false; error = 'the directory is still there after the delete' }
  } catch (e) {
    dataRemoved = false
    error = String((e && e.message) || e)
  }
  if (!dataRemoved) console.error(`deleteTenantFully: removed the shop "${t.slug}" but not its data at ${dir} — ${error}`)
  const result = { ok: true, slug: t.slug, dataRemoved, path: dir, error }
  hostingDeletion.recordResult(Number(id), result)
  return result
}

/* ---------- восстановление пароля ---------- */

/**
 * Восстановление забытого пароля.
 *
 * Продукт умел сменить известный пароль, но не давал вернуться тому, кто действительно забыл его.
 * Для единственного владельца это означало потерю доступа к цеху, его заказам и счетам.
 * Стандартное восстановление через отправленный на e-mail токен.
 *
 * Токен случайный, хранится в виде хэша, действует один час и одноразовый. Запрос нового токена
 * аннулирует все предыдущие неиспользованные токены участника, поэтому пересланное старое письмо перестаёт действовать.
 */
const RESET_TTL_MIN = 60
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex')

/**
 * Начать восстановление. Возвращает { token, member, tenant } для последующей отправки письма либо null,
 * если адресу не соответствует активный аккаунт. МАРШРУТ должен отвечать одинаково в обоих случаях,
 * чтобы функция не превращалась в средство определения существования аккаунта.
 */
export function createPasswordReset(email) {
  const m = getMemberByEmail(email)
  if (!memberActive(m)) return null
  const tenant = getTenantById(m.tenant_id)
  if (!tenant || tenant.status !== 'active') return null
  // Аннулируем все ещё действующие токены этого участника.
  control.prepare('DELETE FROM password_resets WHERE member_id = ? AND used_at IS NULL').run(m.id)
  const token = crypto.randomBytes(32).toString('base64url')
  const expires = new Date(Date.now() + RESET_TTL_MIN * 60_000).toISOString().replace('T', ' ').slice(0, 19)
  control.prepare('INSERT INTO password_resets (member_id, token_hash, expires_at) VALUES (?,?,?)').run(m.id, hashToken(token), expires)
  return { token, member: memberPublic(m), tenant }
}

/** Токен ещё действителен? Определяет, показать форму или сообщение "expired". */
export function checkPasswordReset(token) {
  if (!token) return null
  const r = control.prepare("SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')").get(hashToken(token))
  if (!r) return null
  const m = getMemberById(r.member_id)
  return memberActive(m) ? { reset: r, member: memberPublic(m) } : null
}

/**
 * Использовать токен и установить новый пароль. Все текущие сеансы участника удаляются:
 * если восстановление вызвано захватом аккаунта, сохранение чужой cookie свело бы защиту на нет.
 */
/**
 * Вызов ОБЯЗАТЕЛЬНО нужно ожидать. setMemberPassword и setPassword ожидают хэширование перед записью,
 * а эта функция раньше вызывала их без await, поэтому возвращалась до записи пароля, и маршрут
 * создавал сеанс и отвечал 200. Неожидаемый вызов завершался ~36 мс спустя, а его
 * `DELETE FROM sessions WHERE member_id` удалял только что созданный сеанс:
 * каждое восстановление сразу возвращало пользователя на форму входа, то есть на единственный
 * экран, к которому обращается потерявший доступ владелец.
 *
 * Порядок также важен. `used_at` и очистка сеансов фиксировались ПЕРВЫМИ, а пароль последним,
 * отдельным вызовом. При сбое хэширования токен расходовался, но ничего не менялось, а так как ссылка
 * одноразовая, путь восстановления исчезал без объяснения. Теперь сначала записываем пароль,
 * а токен расходуем только после успешной записи.
 */
/** The worker proof is re-read under the same lock as the credential write, after hashing. */
export async function setWorkerPassword(id,password,{sessionToken,resetToken}={}){
  const nextHash=await hashPassword(password)
  return workerTransaction(()=>{
    const m=getMemberById(id)
    if(!memberActive(m)||!restrictedMember(m)||!tenantOpen(getTenantById(m.tenant_id)))throw revokedWorker()
    if(typeof sessionToken==='string'&&resetToken===undefined){
      const s=getSession(sessionToken)
      if(s?.member?.id!==m.id||s.member.role!==m.role)throw revokedWorker()
    }else if(typeof resetToken==='string'&&sessionToken===undefined){
      const checked=checkPasswordReset(resetToken)
      if(checked?.member?.id!==m.id)throw Object.assign(new Error('That reset link has expired or already been used.'),{code:'bad_token'})
    }else throw revokedWorker()
    control.prepare('UPDATE members SET password_hash=? WHERE id=?').run(nextHash,m.id)
    const changed=getMemberById(m.id)
    return {member:memberPublic(changed),tenant:getTenantById(m.tenant_id),workerEpoch:changed.scoped_epoch}
  })
}

export async function consumePasswordReset(token, password) {
  const found = checkPasswordReset(token)
  if (!found) { const e = new Error('That reset link has expired or already been used.'); e.code = 'bad_token'; throw e }
  if (String(password || '').length < MIN_PASSWORD) { const e = new Error(`Password must be at least ${MIN_PASSWORD} characters.`); e.code = 'weak_password'; throw e }
  const m = getMemberById(found.reset.member_id)
  if(restrictedMember(m))return setWorkerPassword(m.id,password,{resetToken:token})
  // Сначала записываем учётные данные: всё ниже безопасно только после успешной записи.
  await setMemberPassword(m.id, password)
  // Владельцы также имеют прежний хэш в строке организации; оставив его старым, сохраним работу старого пароля
  // через authTenant.
  if (m.role === 'owner') await setPassword(m.tenant_id, password)
  control.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?").run(found.reset.id)
  // setMemberPassword уже завершил все сеансы участника. Повтор здесь безопасен
  // и явно сохраняет гарантию, даже если контракт вспомогательной функции изменится.
  control.prepare('DELETE FROM sessions WHERE member_id = ?').run(m.id)
  return { member: memberPublic(m), tenant: getTenantById(m.tenant_id) }
}

// Обновляем существующие установки при загрузке: каждому старому цеху создаём участника-владельца, чтобы вход продолжал работать.
backfillOwnerMembers()
