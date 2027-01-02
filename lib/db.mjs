import {initTaskArtworkSourceEpoch} from './task-artwork-source-epoch.mjs'
import {initCustomTaskArtworkSchema} from './custom-task-artwork-schema.mjs'
import {initCustomProcurementCancelSchema} from './custom-procurement-cancel-schema.mjs'
import {initCustomProcurementReceiveSchema} from './custom-procurement-receive-schema.mjs'
import {initCustomProcurementConfirmSchema} from './custom-procurement-confirm-schema.mjs'
import {initCustomProcurementCreateSchema} from './custom-procurement-create-schema.mjs'
import {initCustomDefectReportSchema} from './custom-defect-report-schema.mjs'
import {initCustomDefectReplacementSchema} from './custom-defect-replacement-schema.mjs'
import {initCustomDefectSchema} from './custom-defect-schema.mjs'
import {initCustomHandoffSchema} from './custom-handoff-schema.mjs'
import {initCustomPickingWorkSchema} from './custom-picking-work-schema.mjs'
import {initIssuedPrimaryDocumentSchema} from './issued-primary-document-schema.mjs'
import {initCustomPrimaryDocumentSchema} from './custom-primary-document-schema.mjs'
import {initCustomInvoiceProposalSchema} from './custom-invoice-proposal-schema.mjs'
import {initCustomInvoiceIssueSchema} from './custom-invoice-issue-schema.mjs'
import {initCustomInvoicePrintSchema} from './custom-invoice-print-schema.mjs'
import {initCustomSalesDraftSchema} from './custom-sales-draft-schema.mjs'
import {initCustomSalesContactsSchema} from './custom-sales-contacts-schema.mjs'
import {initCustomSalesOrdersSchema} from './custom-sales-orders-schema.mjs'
import {initHandlingBinReturnSchema} from './handling-bin-return-schema.mjs'
import { coreOnly, optionalSetting } from './optional-modules.mjs'
import {initHandlingGroupSchema} from './handling-group-schema.mjs'
import {initOrderTrackingWorkSchema} from './order-tracking-work-schema.mjs'
import { initProcurementSchema } from './procurement-schema.mjs'
import { initDocumentFormSchema } from './document-form-schema.mjs'
import { initContactCounterpartySchema } from './contact-counterparty-schema.mjs'
import { initContactChannelsSchema } from './contact-channels-schema.mjs'
import { initTaskPlanningSchema } from './task-planning-window.mjs'
import { initProductionExecutionSchema } from './production-execution-schema.mjs'
import { initHandlingCustodySchema } from './handling-custody-schema.mjs'
import { initHandlingSchema } from './handling-schema.mjs'
import { initCatalogSchema } from './catalog-schema.mjs'
import { initInventorySchema } from './inventory-schema.mjs'
import { initWarehouseTransferSchema } from './warehouse-transfer-schema.mjs'
import { initSpecMaterialDemandSchema } from './spec-material-demand-schema.mjs'
import { initReplacementSchema } from './replacement-schema.mjs'
import { initQuarantineSchema } from './quarantine-schema.mjs'
import { initPickingSchema } from './picking-schema.mjs'
import { initStorageSchema } from './storage-schema.mjs'
import { initProductionDemandSchema } from './production-demand-schema.mjs'
import { initPaymentCollectionSchema } from './payment-collection-schema.mjs'
import { API_RETRY_SCHEMA } from './api-retries.mjs'
import { initAddressSchema } from './addresses.mjs'
import { initPaymentTermsSchema } from './payment-terms.mjs'
import { initDirectInvoiceSchema } from './direct-invoice-schema.mjs'
import { initBillingRecipientSchema } from './billing-recipient-schema.mjs'
import { initShippingSchema } from './shipping-schema.mjs'
import { initPickupProofSchema } from './pickup-proof-schema.mjs'
import { initEstimateApprovalSchema, DEFAULT_ESTIMATE_TERMS } from './estimate-approval-schema.mjs'
import { initSpecRevisionSchema } from './spec-revision-schema.mjs'
import { initConstructorIntakeSchema } from './constructor-intake-schema.mjs'
import { initStructuredJobCreateSchema } from './structured-job-create-schema.mjs'
import { initOrderCodeSchema } from './order-code-schema.mjs'
import { initOrderTrackingSchema } from './order-tracking-schema.mjs'
import { initEstimateCopySchema } from './estimate-copy-schema.mjs'
import { initSlackOperator } from './slack-operator-schema.mjs'
import { initCostingSchema } from './costing-schema.mjs'
import { initProductionSchema } from './production-schema.mjs'
import { initProductionResourceSchema } from './production-resource-registry.mjs'
import { initPricingProfileSchema } from './pricing-profile-schema.mjs'
import { initDepartmentCalendarSchema } from './department-calendar.mjs'
import { initDepartmentRegistrySchema } from './department-registry.mjs'
import { initReleasePaymentPolicySchema } from './release-payment-policy.mjs'
import { initShiftSummarySchema } from './shift-summary-schema.mjs'
import { initOperationNormSchema } from './operation-planning-norms.mjs'
import { initRouteRuleSchema } from './route-rule-schema.mjs'
import { initJobStatusSchema } from './job-status-schema.mjs'
import { isoInZone, addDaysIso, requestZoneHint, utcStampOfLocalMidnight } from './shop-time.mjs'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, existsSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AsyncLocalStorage } from 'node:async_hooks'
import { NEW_DB_NAME, resolveDatabasePath } from './db-paths.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REQUESTED_DB_PATH = process.env.PSC_DB || join(ROOT, 'data', NEW_DB_NAME)
const selectDatabasePath = () => {
  try {
    const path = resolveDatabasePath(REQUESTED_DB_PATH)
    if (path !== REQUESTED_DB_PATH) console.warn(`[eskiz] Existing legacy database selected: ${path}; no files renamed.`)
    return path
  } catch (error) {
    console.error(`\n  ЭСКИЗ will not start — ${error.message}\n  Nothing has been overwritten.\n`)
    process.exit(1)
  }
}
export const DB_PATH = selectDatabasePath()

// Выполняется при импорте, ещё до установки обработчиков ошибок server.mjs, поэтому неверный PSC_DB
// выдавал необработанную трассировку Node, заканчивавшуюся mkdirSync, с которой владелец мастерской ничего не мог сделать.
// Это наиболее вероятная причина сбоя при первом самостоятельном запуске: несуществующий путь
// или том Docker/Fly, который смонтирован не туда, куда указывает конфигурация.
try {
  mkdirSync(dirname(DB_PATH), { recursive: true })
} catch (err) {
  const why =
    err?.code === 'EACCES' || err?.code === 'EPERM'
      ? 'this user does not have permission to write there'
      : err?.code === 'EROFS'
        ? 'that location is read-only — on Docker, Fly or Render it usually means the persistent volume is not mounted'
        : err?.code === 'ENOTDIR'
          ? 'part of that path is a file, not a directory'
          : err?.message || String(err)
  console.error(`\n  ЭСКИЗ could not create its data directory:\n    ${dirname(DB_PATH)}\n`)
  console.error(`  ${why}.\n`)
  console.error(`  PSC_DB is currently ${process.env.PSC_DB ? `set to ${DB_PATH}` : `unset, so it defaults to ${DB_PATH}`}.`)
  console.error(`  Point it somewhere writable, for example:  PSC_DB=./data/eskiz.db npm start\n`)
  process.exit(1)
}

/**
 * Действительно ли этот файл является БД?
 *
 * Первые шестнадцать байт. Каждый файл SQLite начинается с одной и той же строки заголовка.
 *
 * Эта проверка была приватной в lib/tenants.mjs и защищала control.db и все отдельные БД мастерских,
 * но не дескриптор по умолчанию, который при однопользовательской установке содержит ВСЮ мастерскую.
 * tenants.mjs импортирует этот файл, поэтому обратный импорт невозможен. Правило, обязательное для любой
 * операции открытия, должно быть доступно каждому открывающему БД — по той же причине здесь находятся
 * statusForStage и stampShipDate.
 */
export const isSqliteFile = (path) => {
  let fd
  try {
    if (statSync(path).size === 0) return false
    fd = openSync(path, 'r')
    const b = Buffer.alloc(16)
    return readSync(fd, b, 0, 16, 0) === 16 && b.toString('latin1') === 'SQLite format 3\0'
  } catch { return false } finally { try { if (fd !== undefined) closeSync(fd) } catch { /* нечего закрывать */ } }
}

/* ---------- маршрутизация БД в многопользовательском режиме ----------
 * Каждая мастерская получает свою БД SQLite (полная изоляция данных и конфигурации —
 * «каждая мастерская имеет уникальную систему»). Запрос выполняется внутри tenantStore.run({ db }),
 * а расположенные ниже вспомогательные функции получают из него дескриптор текущей мастерской.
 * Вне контекста мастерской (разработка, заполнение данных, разовые скрипты) они используют БД по умолчанию. */
export const tenantStore = new AsyncLocalStorage()
let defaultDb = null
export const getDb = () => tenantStore.getStore()?.db || defaultDb
export const setDefaultDb = (d) => { defaultDb = d }

export const SCHEMA = API_RETRY_SCHEMA + `
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  company TEXT,
  notes TEXT,
  tags TEXT DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS estimates (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
  estimate_number TEXT UNIQUE,
  status TEXT DEFAULT 'draft',
  items TEXT DEFAULT '[]',
  subtotal REAL DEFAULT 0,
  tax REAL DEFAULT 0,
  total REAL DEFAULT 0,
  notes TEXT,
  sent_at DATETIME,
  approved_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY,
  estimate_id INTEGER REFERENCES estimates(id) ON DELETE SET NULL,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
  invoice_number TEXT UNIQUE,
  status TEXT DEFAULT 'unpaid',
  amount_due REAL DEFAULT 0,
  amount_paid REAL DEFAULT 0,
  due_date DATE,
  paid_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE CASCADE,
  amount REAL NOT NULL,
  method TEXT DEFAULT 'other',
  note TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Explicit currency declarations for new manual payments only. No historic backfill.
CREATE TABLE IF NOT EXISTS manual_payment_denominations (
  payment_id INTEGER PRIMARY KEY REFERENCES payments(id) ON DELETE CASCADE,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL,
  currency TEXT NOT NULL CHECK(length(currency)=3),
  amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
  declared_by INTEGER NOT NULL CHECK(declared_by>0),
  declared_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS manual_payment_denominations_no_update
BEFORE UPDATE ON manual_payment_denominations BEGIN
  SELECT RAISE(ABORT, 'Manual payment denomination cannot be changed');
END;

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
  estimate_id INTEGER REFERENCES estimates(id) ON DELETE SET NULL,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  job_number TEXT UNIQUE,
  title TEXT,
  status TEXT DEFAULT 'active',
  stage TEXT DEFAULT 'new',
  decoration TEXT,
  art_files TEXT DEFAULT '[]',
  sizes TEXT DEFAULT '{}',
  quantities TEXT,
  due_date DATE,
  notes TEXT,
  assigned_to TEXT,
  rush INTEGER DEFAULT 0,
  sort_order REAL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS art_versions (
  id INTEGER PRIMARY KEY,
  job_id INTEGER REFERENCES jobs(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  filename TEXT,
  original_name TEXT,
  mime TEXT,
  size INTEGER,
  status TEXT DEFAULT 'draft',
  notes TEXT,
  sent_at DATETIME,
  decided_at DATETIME,
  decided_by TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Source artwork and machine handoff files are independent of customer-facing proof versions.
-- A technical release records staff review, not a claim that a machine has validated the file.
CREATE TABLE IF NOT EXISTS art_assets (
  id INTEGER PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('source','production')),
  filename TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL CHECK(size > 0),
  sha256 TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_by_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_art_assets_job ON art_assets(job_id,id);
CREATE TRIGGER IF NOT EXISTS trg_art_assets_immutable BEFORE UPDATE ON art_assets
  BEGIN SELECT RAISE(ABORT,'Artwork asset metadata is immutable; upload a new file'); END;

CREATE TABLE IF NOT EXISTS art_releases (
  id INTEGER PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  art_revision INTEGER NOT NULL,
  proof_id INTEGER REFERENCES art_versions(id) ON DELETE SET NULL,
  proof_snapshot TEXT NOT NULL,
  source_manifest TEXT NOT NULL,
  production_manifest TEXT NOT NULL,
  specs TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL,
  reviewed_by_id INTEGER,
  reviewed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT,
  revoked_reason TEXT,
  revoked_by TEXT,
  revoked_by_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_art_releases_job ON art_releases(job_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_art_releases_active ON art_releases(job_id) WHERE revoked_at IS NULL;
CREATE TRIGGER IF NOT EXISTS trg_art_releases_immutable BEFORE UPDATE ON art_releases
  WHEN NEW.id IS NOT OLD.id OR NEW.job_id IS NOT OLD.job_id OR NEW.art_revision IS NOT OLD.art_revision
    OR (NEW.proof_id IS NOT OLD.proof_id AND NEW.proof_id IS NOT NULL)
    OR NEW.proof_snapshot IS NOT OLD.proof_snapshot OR NEW.source_manifest IS NOT OLD.source_manifest
    OR NEW.production_manifest IS NOT OLD.production_manifest OR NEW.specs IS NOT OLD.specs
    OR NEW.notes IS NOT OLD.notes OR NEW.reviewed_by IS NOT OLD.reviewed_by
    OR NEW.reviewed_by_id IS NOT OLD.reviewed_by_id OR NEW.reviewed_at IS NOT OLD.reviewed_at
    OR (OLD.revoked_at IS NOT NULL AND (NEW.revoked_at IS NOT OLD.revoked_at
      OR NEW.revoked_reason IS NOT OLD.revoked_reason OR NEW.revoked_by IS NOT OLD.revoked_by OR NEW.revoked_by_id IS NOT OLD.revoked_by_id))
  BEGIN SELECT RAISE(ABORT,'Artwork release snapshots are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_art_release_proof_delete BEFORE DELETE ON art_versions
  BEGIN UPDATE art_releases SET revoked_at=CURRENT_TIMESTAMP,revoked_reason='Referenced customer proof deleted',revoked_by='System'
    WHERE proof_id=OLD.id AND revoked_at IS NULL; END;

-- A browser retry returns the existing draft instead of duplicating its files and proof.
-- Keep the receipt after proof deletion so a reused row id cannot adopt that request.
CREATE TABLE IF NOT EXISTS mockup_composition_receipts (
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  proof_id INTEGER REFERENCES art_versions(id) ON DELETE SET NULL,
  proof_filename TEXT NOT NULL,
  proof_sha256 TEXT NOT NULL,
  proof_version INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  composition_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(job_id,request_id)
);
CREATE INDEX IF NOT EXISTS idx_mockup_composition_proof ON mockup_composition_receipts(proof_id);
CREATE TRIGGER IF NOT EXISTS trg_mockup_composition_receipts_immutable BEFORE UPDATE ON mockup_composition_receipts
  WHEN NEW.job_id IS NOT OLD.job_id OR NEW.request_id IS NOT OLD.request_id OR NEW.request_hash IS NOT OLD.request_hash
    OR (NEW.proof_id IS NOT OLD.proof_id AND NEW.proof_id IS NOT NULL)
    OR NEW.proof_filename IS NOT OLD.proof_filename OR NEW.proof_sha256 IS NOT OLD.proof_sha256
    OR NEW.proof_version IS NOT OLD.proof_version OR NEW.revision IS NOT OLD.revision
    OR NEW.composition_json IS NOT OLD.composition_json OR NEW.created_at IS NOT OLD.created_at
  BEGIN SELECT RAISE(ABORT,'Mockup composition receipts are immutable'); END;

CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
  job_id INTEGER REFERENCES jobs(id) ON DELETE CASCADE,
  type TEXT,
  description TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- One-shot DATA restatements, latched so they run exactly once per database.
-- Schema migrations are idempotent by construction (a guarded ALTER, a CREATE ... IF NOT EXISTS).
-- Rewriting somebody's DATA is not: applyMigrations runs on every process start, so an UPDATE
-- guarded by "does this still look untouched?" re-fires forever, and any value a person later
-- types that happens to satisfy the predicate is silently rewritten again on the next restart.
CREATE TABLE IF NOT EXISTS schema_migrations (
  name TEXT PRIMARY KEY,
  applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS email_log (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER,
  to_email TEXT,
  subject TEXT,
  body TEXT,
  kind TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS opportunities (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
  estimate_id INTEGER REFERENCES estimates(id) ON DELETE SET NULL,
  title TEXT,
  stage TEXT DEFAULT 'lead',
  value REAL DEFAULT 0,
  source TEXT DEFAULT 'manual',
  notes TEXT,
  sort_order REAL DEFAULT 0,
  won_at DATETIME,
  lost_at DATETIME,
  lost_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
  direction TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'email',
  subject TEXT,
  body TEXT,
  kind TEXT,
  read INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Outbound webhook subscriptions (public API). events is a comma list of trigger names or '*'.
-- secret signs every delivery (X-PSC-Signature: sha256=…) so receivers can verify origin.
CREATE TABLE IF NOT EXISTS webhook_subscriptions (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL,
  events TEXT DEFAULT '*',
  secret TEXT NOT NULL,
  active INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id INTEGER PRIMARY KEY,
  subscription_id INTEGER REFERENCES webhook_subscriptions(id) ON DELETE CASCADE,
  event TEXT,
  payload TEXT,
  status TEXT DEFAULT 'pending',
  attempts INTEGER DEFAULT 0,
  last_error TEXT,
  delivered_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- QuickBooks reconciliation queue: every push attempt is a row a human can see, retry, or fix.
-- The incumbents' QBO syncs fail silently and bookkeepers re-key by hand; this one keeps receipts.
CREATE TABLE IF NOT EXISTS qbo_sync (
  id INTEGER PRIMARY KEY,
  entity TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  action TEXT DEFAULT 'push',
  status TEXT DEFAULT 'pending',
  qbo_id TEXT,
  error TEXT,
  attempts INTEGER DEFAULT 0,
  next_attempt_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Shop-floor scan events. A scan is a timestamped stage transition made from a phone; the deltas
-- between production scans are the labor ACTUALS that turn ROI from an estimate into a measurement.
CREATE TABLE IF NOT EXISTS job_scans (
  id INTEGER PRIMARY KEY,
  job_id INTEGER REFERENCES jobs(id) ON DELETE CASCADE,
  from_stage TEXT,
  to_stage TEXT,
  actor TEXT,
  note TEXT,
  -- 'scan' = a physical scan on the floor (counts as a labor measurement) | 'board' = a kanban
  -- drag | 'api'. Only 'scan' feeds ROI actuals; see lib/roi.mjs laborActualMinutes.
  source TEXT DEFAULT 'board',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- The shop's own price sheets, in whatever shape its trade uses. A matrix has NO built-in meaning:
-- the row and column headers are free text ("11 oz mug", "Both sides", "1–11"), and the cells are
-- prices. This is what lets a shop that sells mug printing or laser engraving hold its real pricing
-- instead of bending it into a screen-printing calculator. See lib/matrices.mjs.
--
-- The grid is stored DENSE and POSITIONAL (cells[r][c]) rather than keyed by header text, so
-- renaming a column or reordering rows can never orphan a price.
CREATE TABLE IF NOT EXISTS price_matrices (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  row_label TEXT DEFAULT 'Quantity',      -- what the rows mean, in the shop's words
  col_label TEXT DEFAULT 'Option',        -- what the columns mean
  -- 'piece' = the cell is a per-piece price (line total = price × qty)
  -- 'flat'  = the cell is the whole charge for the line, whatever the quantity
  unit TEXT DEFAULT 'piece',
  grid_rows TEXT DEFAULT '[]',            -- JSON array of row header strings
  grid_cols TEXT DEFAULT '[]',            -- JSON array of column header strings
  cells TEXT DEFAULT '[]',                -- JSON 2-D array of numbers, null = no price set
  is_default INTEGER DEFAULT 0,           -- pre-selected on new quotes; at most one row has this
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_webhook_del_sub ON webhook_deliveries(subscription_id, created_at);
-- Retention sweep filters on created_at alone, which the composite index above can't serve.
CREATE INDEX IF NOT EXISTS idx_webhook_del_created ON webhook_deliveries(created_at);
CREATE INDEX IF NOT EXISTS idx_qbo_sync_status ON qbo_sync(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_job_scans_job ON job_scans(job_id, created_at);

CREATE INDEX IF NOT EXISTS idx_est_contact ON estimates(contact_id);
CREATE INDEX IF NOT EXISTS idx_inv_contact ON invoices(contact_id);
CREATE INDEX IF NOT EXISTS idx_jobs_stage ON jobs(stage);
CREATE INDEX IF NOT EXISTS idx_jobs_contact ON jobs(contact_id);
-- Profitability asks each run which other runs share its order. Without this that is a full scan
-- of jobs PER JOB, and /api/roi blocked the event loop for 18.7s on a five-year shop.
CREATE INDEX IF NOT EXISTS idx_jobs_estimate ON jobs(estimate_id);
CREATE INDEX IF NOT EXISTS idx_act_contact ON activities(contact_id);
-- The dashboard and the activity feed both ORDER BY created_at DESC, id DESC with no filter, and
-- job timelines filter by job_id — all full scans of a table that grows without bound (one prod
-- shop is past 100k rows). The recent-activity feed alone was ~160ms of blocked event loop on the
-- dashboard, which every shop hits on login; these take it to single-digit milliseconds.
CREATE INDEX IF NOT EXISTS idx_act_recent ON activities(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_act_job ON activities(job_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_art_job ON art_versions(job_id);
CREATE INDEX IF NOT EXISTS idx_pay_invoice ON payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_inv_status_due ON invoices(status, due_date);
CREATE INDEX IF NOT EXISTS idx_msg_contact_dir ON messages(contact_id, direction);
-- Contact lookup is by lower(email) and lower(name) in a dozen places — the CSV order import
-- matches every row that way, the receptionist and the assistant resolve a customer that way, and
-- the unauthenticated embed/quickquote paths hit it too. Without an index each is a full scan, so
-- a 3,000-row import ran 6,000 scans inside one synchronous transaction and froze the event loop
-- for the whole fleet for seconds to minutes. Expression indexes on the exact match expressions
-- used (measured 2,449ms → 14ms on the import loop).
CREATE INDEX IF NOT EXISTS idx_contacts_lower_email ON contacts(lower(email));
CREATE INDEX IF NOT EXISTS idx_contacts_lower_name ON contacts(lower(name));
`

/* ---------- вспомогательные функции запросов (определяют БД текущей мастерской для каждого запроса) ---------- */

/**
 * Защита от неполной привязки параметров запроса.
 *
 * node:sqlite НЕ выбрасывает исключение при недостаточном числе аргументов относительно заполнителей `?` —
 * оставшиеся параметры связываются с NULL. В Autopilot был INSERT с 16 заполнителями и 15 аргументами,
 * что незаметно смещало все столбцы после десятого и неделями повреждало создаваемые задания.
 * Эта защита превращает скрытый сбой в явную ошибку. Считает `?` вне строковых литералов и комментариев;
 * именованные параметры и привязка одним объектом остаются без изменений.
 */
const countPlaceholders = (sql) =>
  (String(sql)
    .replace(/'(?:[^']|'')*'/g, "''")      // удалить литералы в одинарных кавычках
    .replace(/"(?:[^"]|"")*"/g, '""')      // удалить идентификаторы в кавычках
    .replace(/--[^\n]*/g, '')              // удалить однострочные комментарии
    .replace(/\/\*[\s\S]*?\*\//g, '')      // удалить многострочные комментарии
    .match(/\?/g) || []).length

const checkParams = (sql, p) => {
  if (p.length === 1 && p[0] !== null && typeof p[0] === 'object' && !Array.isArray(p[0])) return // именованная привязка / привязка объектом
  const want = countPlaceholders(sql)
  if (want !== p.length) {
    throw new Error(`SQL parameter mismatch: ${want} placeholder(s) but ${p.length} argument(s) — ${String(sql).replace(/\s+/g, ' ').trim().slice(0, 120)}`)
  }
}

export const all = (sql, ...p) => { checkParams(sql, p); return getDb().prepare(sql).all(...p) }
export const get = (sql, ...p) => { checkParams(sql, p); return getDb().prepare(sql).get(...p) }
export const run = (sql, ...p) => { checkParams(sql, p); return getDb().prepare(sql).run(...p) }
// Построчная итерация для больших экспортов: выгрузка всей мастерской не держит каждую строку
// или огромную форматированную строку в памяти одновременно. Проверка параметров такая же, как у остальных функций.
export const iterate = (sql, ...p) => { checkParams(sql, p); return getDb().prepare(sql).iterate(...p) }

// Небольшой сигнал создания контакта позволяет функциям ИИ (receptionist, quick-quote) запускать те же
// автоматизации, что и ручное создание и API. lib/agent.mjs и lib/quickquote.mjs не могут
// импортировать server.mjs из-за циклической зависимости и создают контакты напрямую, поэтому стандартное
// правило «New lead nurture» не срабатывало для лида от бота. server.mjs регистрирует реальный
// диспетчер здесь при запуске; до этого отправка сигнала ничего не делает. Обработчик никогда не должен
// выбрасывать ошибку в вызывающий код, находящийся в процессе INSERT.
let contactCreatedHook = null
export const onContactCreated = (fn) => { contactCreatedHook = fn }
export const emitContactCreated = (contact) => { try { contactCreatedHook?.(contact) } catch (e) { console.error('contact.created hook:', e && e.message) } }

// Аналогичный механизм для поступления денег. POST /api/invoices/:id/payments после INSERT выполняет четыре действия,
// недоступные из lib/: advanceOrder, fireAuto('invoice.paid'), отправку вебхука внутри неё
// и enqueueQbo — все четыре приватны для server.mjs. Поэтому платёж, записанный
// через встроенного помощника, не был виден QuickBooks, поставляемому правилу «Thank
// the customer when they pay», подписчикам invoice.paid и доске заказов.
// `before` — статус счёта ДО оплаты, позволяющий слушателю вызвать invoice.paid
// ровно один раз, при платеже, который действительно погасил счёт.
let paymentRecordedHook = null
export const onPaymentRecorded = (fn) => { paymentRecordedHook = fn }
export const emitPaymentRecorded = (p) => { try { paymentRecordedHook?.(p) } catch (e) { console.error('payment.recorded hook:', e && e.message) } }

// Третий аналогичный сигнал — переход сделки в другой этап. `opportunity.won` и
// `opportunity.lost` объявлены как триггеры, опубликованные события вебхуков и две из одиннадцати стартовых
// автоматизаций, но срабатывали только в маршруте ручного перетаскивания в server.mjs. Сделки
// фактически выигрываются при СОГЛАСОВАНИИ ПРЕДЛОЖЕНИЯ, через lib/pipeline.mjs setStage(), где
// fireAuto недоступна. Поэтому setStage отправляет сигнал, а server.mjs слушает, восстанавливая единый путь.
// `from` — прежний этап сделки, позволяющий отличить реальный переход от отсутствия изменений.
let opportunityStageHook = null
export const onOpportunityStage = (fn) => { opportunityStageHook = fn }
export const emitOpportunityStage = (e) => { try { opportunityStageHook?.(e) } catch (err) { console.error('opportunity.stage hook:', err && err.message) } }

// Четвёртый сигнал — переход задания в другой столбец. Перетаскивание на доске, POST /api/scan и API v1 записывают
// строку хронологии job_scans, вызывают `job.stage` (автоматизации и вебхуки) и отправляют обновление доски
// в реальном времени — всё это приватно для server.mjs. Команда помощника «перевести X в производство» и завершение
// задачи маршрута (lib/production.mjs) меняют этап из lib/ и не выполняли ни одного из этих действий:
// правило мастерской «Tell the customer it shipped» не срабатывало, в хронологии задания был пробел,
// а остальные открытые доски оставались устаревшими. `source` помечает строку job_scans (не 'scan' — только реальные
// сканирования используются для измерения трудозатрат в ROI).
//
// Внутри tx() обработчик ждёт завершения транзакции (микрозадача выполняется после синхронного COMMIT),
// а слушатель повторно читает задание, поэтому откатившийся переход не приводит к отправке события.
let jobStageHook = null
export const onJobStage = (fn) => { jobStageHook = fn }
export function emitJobStage(e) {
  if (!e || e.from === e.to) return
  const fire = () => { try { jobStageHook?.(e) } catch (err) { console.error('job.stage hook:', err && err.message) } }
  if (inTransaction()) queueMicrotask(fire)
  else fire()
}

/**
 * Выполнить синхронный callback в одной транзакции SQLite на дескрипторе текущей мастерской.
 *
 * node:sqlite синхронен, поэтому если в `fn` нет `await`, BEGIN IMMEDIATE … COMMIT
 * атомарно охватывает все выполняемые запросы; сбой или исключение откатывает всё вместо
 * частично записанной цепочки предложение→счёт→задание или мастерской без владельца. Callback ОБЯЗАН
 * оставаться синхронным; await внутри позволил бы другим запросам вклиниться в транзакцию,
 * и именно от этого мы защищаемся. Возвращает результат `fn`.
 */
// В Node 22.13 нет DatabaseSync.isTransaction. Отслеживаем открытые этой функцией транзакции,
// чтобы модули изменений могли обеспечивать атомарное участие без отказа от поддержки этой версии.
const activeTransactions = new WeakSet()
export const inTransaction = (dbh = getDb()) => typeof dbh.isTransaction === 'boolean' ? dbh.isTransaction : activeTransactions.has(dbh)
let savepointSeq = 0
export function tx(fn) {
  const db = getDb()
  // Вложенная транзакция: SAVEPOINT внутри внешней транзакции, чтобы сама по себе атомарная функция
  // (например queueEmail) могла стать частью более крупной операции — «отметить отправленным и поставить письмо в очередь» —
  // без исключения внутреннего BEGIN «cannot start a transaction within a transaction». Внутренняя операция
  // может откатиться сама; внешний COMMIT определяет, будут ли изменения сохранены.
  if (activeTransactions.has(db)) {
    const name = `psc_tx_${++savepointSeq}`
    db.exec(`SAVEPOINT ${name}`)
    try {
      const out = fn()
      db.exec(`RELEASE ${name}`)
      return out
    } catch (e) {
      try { db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`) } catch { /* уже прервана */ }
      throw e
    }
  }
  db.exec('BEGIN IMMEDIATE')
  activeTransactions.add(db)
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (e) {
    try { db.exec('ROLLBACK') } catch { /* неудачный запрос мог уже прервать транзакцию */ }
    throw e
  } finally {
    activeTransactions.delete(db)
  }
}

/* ---------- инициализация схемы и миграции ----------
 * initDb(dbh) выполняется для каждой БД — общей по умолчанию и каждой мастерской, чтобы новая
 * мастерская получала полную актуальную схему. CREATE TABLE IF NOT EXISTS не меняет существующую
 * таблицу, поэтому новые столбцы добавляются через addColumn. Только расширение схемы: существующая БД сохраняет данные.
 */
function addColumn(dbh, table, col, decl) {
  const has = dbh.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
  if (!has) dbh.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`)
}
/**
 * Выполнить одноразовое преобразование данных строго один раз для данной БД.
 *
 * См. schema_migrations в SCHEMA: изменение существующих данных нельзя повторять при каждом запуске,
 * как добавочное изменение схемы. Очистка осиротевших записей намеренно не входит сюда, поскольку
 * она действительно идемпотентна, не требует субъективных решений и безопасна при повторном выполнении.
 */
function once(dbh, name, fn) {
  if (dbh.prepare('SELECT 1 AS x FROM schema_migrations WHERE name = ?').get(name)) return
  fn()
  dbh.prepare('INSERT OR IGNORE INTO schema_migrations (name) VALUES (?)').run(name)
}

function applyMigrations(dbh) {
  // Не включать существующие задания и не выводить готовность из старого согласования клиентом.
  // Мастерская включает это для каждого задания, и только новый выпуск сотрудником разрешает отдельный реестр производственных файлов.
  addColumn(dbh, 'jobs', 'art_revision', 'INTEGER NOT NULL DEFAULT 0')
  addColumn(dbh, 'jobs', 'art_release_required', 'INTEGER NOT NULL DEFAULT 0')
  addColumn(dbh, 'art_versions', 'purpose', "TEXT NOT NULL DEFAULT 'legacy_proof'")
  addColumn(dbh, 'art_versions', 'source_asset_id', 'INTEGER REFERENCES art_assets(id) ON DELETE SET NULL')
  addColumn(dbh, 'art_versions', 'composition_json', 'TEXT')
  addColumn(dbh, 'price_matrices', 'customer_supplied', 'INTEGER NOT NULL DEFAULT 0')
  addColumn(dbh, 'price_matrices', 'decoration', "TEXT NOT NULL DEFAULT ''")
  addColumn(dbh, 'jobs', 'sizes', "TEXT DEFAULT '{}'")
  addColumn(dbh, 'jobs', 'garment', 'TEXT')
  addColumn(dbh, 'jobs', 'ship_date', 'DATE')
  addColumn(dbh, 'estimates', 'quote_meta', "TEXT DEFAULT '{}'")
  // В редакторе есть налоговая ставка для каждого предложения, но сохранялась лишь итоговая СУММА налога.
  // Документы маркировали строку налога ТЕКУЩЕЙ настройкой мастерской, поэтому предложение без налога при перепродаже
  // печатало «Tax (7.75%) $0.00», а изменение ставки мастерской задним числом меняло подписи
  // всех исторических предложений. Сохраняем ставку, по которой действительно рассчитана сумма.
  addColumn(dbh, 'estimates', 'tax_rate', 'REAL')
  // Пробный макет может относиться к ПРЕДЛОЖЕНИЮ, а не только к производственному заданию. В облегчённой версии (Print Shop
  // Control) нет доски заданий, поэтому согласование макета привязано к предложению, которое клиент уже
  // просматривает. Допускает NULL: макеты задания работают как раньше.
  // Аннулирование счёта — единственный способ отозвать счёт, выставленный другому клиенту
  // или на неверную сумму. Ранее не было ни маршрута удаления, ни аннулирования, поэтому ошибка
  // бессрочно учитывалась как задолженность, а уведомления уходили неверному клиенту; исправить можно было лишь через sqlite3.
  // Состояние повторной доставки вебхука должно храниться в БД, а не в таймере процесса. Повтор неудачной доставки
  // был реализован через setTimeout, поэтому развёртывание или сбой во время ожидания 30 секунд или 5 минут теряли его навсегда,
  // оставляя строку в статусе 'retrying' без нового запуска. next_attempt_at позволяет циклу обработать
  // просроченные повторы — тот же надёжный подход уже используется в qbo_sync.
  addColumn(dbh, 'webhook_deliveries', 'next_attempt_at', 'DATETIME')
  addColumn(dbh, 'invoices', 'voided_at', 'DATETIME')
  addColumn(dbh, 'invoices', 'void_reason', 'TEXT')
  addColumn(dbh, 'invoices', 'payment_review', "TEXT DEFAULT ''")
  addColumn(dbh, 'invoices', 'credit_base', 'TEXT')
  // Когда invoice.paid в последний раз объявлялся для этого счёта: устанавливается в момент срабатывания и очищается
  // syncInvoiceStatus, если счёт перестаёт считаться оплаченным. Позволяет после завершения проверки платежа
  // объявить задержанный проверкой платёж ровно один раз, не объявляя повторно уже отправленное событие.
  // Счета, оплаченные до появления этого столбца, считаются объявленными,
  // кроме тех, которые сейчас проверяются: их объявление было подавлено проверкой.
  addColumn(dbh, 'invoices', 'paid_notified_at', 'DATETIME')
  once(dbh, 'invoice_paid_notified_backfill', () => {
    dbh.exec("UPDATE invoices SET paid_notified_at = COALESCE(paid_at, created_at, CURRENT_TIMESTAMP) WHERE status = 'paid' AND COALESCE(payment_review, '') = ''")
  })
  // Явное решение мастерской применить налог к освобождённому от налога покупателю в одном предложении. Без сохранения флага
  // следующее изменение, не отправляющее его (например примечание или дата), незаметно снова отменяло налог.
  addColumn(dbh, 'estimates', 'tax_exempt_override', 'INTEGER NOT NULL DEFAULT 0')
  addColumn(dbh, 'email_log', 'invoice_id', 'INTEGER')
  addColumn(dbh, 'email_log', 'payment_stale', 'INTEGER DEFAULT 0')
  dbh.exec(`CREATE TABLE IF NOT EXISTS invoice_credits (
    reference TEXT PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
    subtotal_cents INTEGER NOT NULL, tax_cents INTEGER NOT NULL, reason TEXT NOT NULL,
    currency TEXT NOT NULL, created_at TEXT NOT NULL, cancelled_at TEXT, cancel_reason TEXT
  ); CREATE INDEX IF NOT EXISTS idx_credit_invoice ON invoice_credits(invoice_id);`)
  dbh.exec(`CREATE TABLE IF NOT EXISTS payment_reversals (
    provider TEXT NOT NULL, provider_id TEXT NOT NULL, kind TEXT NOT NULL, attempt_ref TEXT NOT NULL,
    invoice_id INTEGER REFERENCES invoices(id) ON DELETE RESTRICT, amount_cents INTEGER NOT NULL,
    status TEXT NOT NULL, applied_cents INTEGER NOT NULL DEFAULT 0, is_test INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(provider,provider_id)
  ); CREATE INDEX IF NOT EXISTS idx_reversal_invoice ON payment_reversals(invoice_id);
     CREATE INDEX IF NOT EXISTS idx_reversal_attempt ON payment_reversals(attempt_ref);`)
  addColumn(dbh, 'art_versions', 'estimate_id', 'INTEGER')
  // ALTER TABLE не позволяет добавить REFERENCES, поэтому art_versions.estimate_id был единственной связью с родителем
  // в схеме без внешнего ключа, причём результатом был не просто осиротевший ряд.
  // estimates.id ЯВЛЯЕТСЯ rowid, и SQLite повторно использует max(rowid)+1 после удаления, поэтому макет,
  // оставшийся от удалённого предложения, ПОВТОРНО ПРИВЯЗЫВАЛСЯ к следующему предложению. В предложении следующего клиента
  // появлялся уже согласованный рисунок предыдущего клиента, а доска показывала
  // пройденное согласование — мастерская могла отправить в печать чужой макет.
  // Триггер заменяет внешний ключ, который нельзя объявить. DELETE сначала очищает уже существующие осиротевшие записи
  // в БД, включая ещё не столкнувшиеся с новым идентификатором.
  dbh.exec(`
    DELETE FROM art_versions WHERE estimate_id IS NOT NULL AND estimate_id NOT IN (SELECT id FROM estimates);
    CREATE TRIGGER IF NOT EXISTS trg_art_versions_estimate_delete AFTER DELETE ON estimates
      BEGIN DELETE FROM art_versions WHERE estimate_id = OLD.id; END;
  `)

  // Часто выполняемые фильтры панели, «Сегодня» и отчётов при каждой загрузке. `status NOT IN (…)` не может использовать
  // idx_inv_status_due, поэтому каждый запрос полностью сканировал счета; удаление задания обходило все
  // события производства и себестоимости, поскольку дочерняя сторона этих внешних ключей не индексировалась.
  dbh.exec(`
    CREATE INDEX IF NOT EXISTS idx_inv_open_due ON invoices(due_date) WHERE status NOT IN ('paid','void');
    CREATE INDEX IF NOT EXISTS idx_inv_created ON invoices(created_at);
  `)

  // Сделка, созданная предложением, также не должна пережить его. Для opportunities.estimate_id задано
  // ON DELETE SET NULL, а не CASCADE, поэтому удаление предложения оставляло сделку с пустой ссылкой:
  // со статусом 'quoted', стоимостью удалённого предложения в открытой воронке и взвешенном прогнозе,
  // недоступную для oppForEstimate. Её нельзя было пересчитать, а при создании нового предложения
  // тому же клиенту рядом появлялась ВТОРАЯ сделка.
  // BEFORE DELETE, поскольку SET NULL внешнего ключа очищает ссылку, по которой выполняется поиск.
  // Только source='estimate' — сделки, созданные lib/pipeline.mjs. 'manual' — сделка пользователя, а
  // 'ai-receptionist' создана агентом сайта. Ни одну из них здесь удалять нельзя.
  // Ретроспективной очистки нет: уже существующая осиротевшая сделка остаётся в столбце Quoted, а
  // DELETE /api/opportunities/:id позволяет удалить её вручную. Полная очистка
  // `estimate_id IS NULL AND source='estimate'` при каждом запуске удалила бы сделку, которую вызывающая сторона
  // API могла легитимно создать с таким источником.
  dbh.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_opportunities_estimate_delete BEFORE DELETE ON estimates
      BEGIN DELETE FROM opportunities WHERE estimate_id = OLD.id AND source = 'estimate'; END;
  `)

  // email_log.contact_id — ещё одна ссылка без внешнего ключа; сбой проявлялся при нажатии кнопки в исходящих.
  // У activities.contact_id внешний ключ ЕСТЬ (ON DELETE CASCADE), и внешние ключи включены. После удаления клиента
  // любая оставшаяся в исходящих запись при попытке «Send it» отвечала
  // FOREIGN KEY constraint failed → HTTP 500, без возможности очистить строку из интерфейса.
  // При настроенном SMTP письмо реально уходило, а мастерской сообщалось о неудачной отправке.
  // Очищаем уже оборванные ссылки; маршрут удаления с этого момента
  // обнуляет их.
  dbh.exec('UPDATE email_log SET contact_id = NULL WHERE contact_id IS NOT NULL AND contact_id NOT IN (SELECT id FROM contacts)')

  // qbo_sync.entity_id — ПОСЛЕДНЯЯ ссылка на родителя в схеме без внешнего ключа,
  // она полиморфная ('invoice' + rowid), поэтому внешний ключ невозможен. Повторное использование rowid аналогично
  // проблеме, исправленной триггером art_versions выше, но с ещё худшими последствиями.
  //
  // invoices.contact_id удаляется каскадно, а DELETE /api/contacts/:id разрешает удалять клиента, если его единственный
  // счёт АННУЛИРОВАН — это поддерживаемый способ отозвать ошибочно выставленный счёт. Так удаляется
  // счёт, и его строка qbo_sync продолжает ссылаться на rowid, который SQLite передаёт следующему
  // счёту мастерской. Три ошибки происходят одновременно и незаметно:
  //   - экран очереди QuickBooks соединяет счета через LEFT JOIN по entity_id, поэтому старый сбой
  //     получает номер и сумму счёта СЛЕДУЮЩЕГО клиента;
  //   - «Retry» в этой строке передаёт счёт, который никто не просил передавать;
  //   - самое страшное: enqueueQbo() досрочно возвращается, если для id уже есть строка 'pending'/'retrying'/
  //     'syncing', поэтому новый счёт НИКОГДА не ставится в очередь. Деньги поступают, QuickBooks об этом не узнаёт,
  //     и бухгалтерские данные расходятся без какой-либо ошибки — именно такой скрытый разрыв должна
  //     предотвращать очередь сверки.
  // Подтверждение отправки удалённого счёта не является подтверждением, а создаёт опасную ситуацию. Очищаем
  // осиротевшие записи существующей БД, затем триггер заменит внешний ключ, который нельзя объявить.
  dbh.exec(`
    DELETE FROM qbo_sync WHERE entity = 'invoice' AND entity_id NOT IN (SELECT id FROM invoices);
    CREATE TRIGGER IF NOT EXISTS trg_qbo_sync_invoice_delete AFTER DELETE ON invoices
      BEGIN DELETE FROM qbo_sync WHERE entity = 'invoice' AND entity_id = OLD.id; END;
  `)

  // Пересчитать стоимость сделок, сохранённую как итог предложения С УЧЁТОМ НАЛОГА.
  //
  // syncFromEstimate сохранял `estimate.total`, поэтому все прогнозные показатели — столбцы доски,
  // открытая/взвешенная/выигранная стоимость и KPI панели «открытые предложения» — включали налог с продаж
  // как выручку, которая останется у мастерской. Затрагиваются только строки, ВСЁ ЕЩЁ совпадающие с итогом,
  // на основе которого были записаны: стоимость сделки, изменённая вручную (PUT /api/pipeline/:id
  // или агентом), уже не совпадает. Это число принадлежит пользователю, исправлять его нельзя.
  //
  // ОДИН РАЗ. Условие «по-прежнему совпадает с итогом» не заменяет флаг выполнения, поскольку пользователь вправе
  // вводить сумму с налогом — именно столько заплатит клиент, и эта сумма
  // стоит в предложении перед пользователем. Без фиксации applyMigrations запускается при каждом старте процесса,
  // поэтому введённые $2,931.45 перезаписывались на $2,726.00 при следующем запуске, затем снова после ручного ввода,
  // бесконечно, без действия из интерфейса и без объяснения причин.
  // Восстановить сделки, попавшие в несуществующий этап.
  //
  // Агент сайта в нормальном сценарии записывал этап 'qualified', но такого нет
  // в STAGE_KEYS. pipelineBoard() строит столбцы из STAGES, поэтому карточка не отображалась НИ В ОДНОМ столбце:
  // её нельзя было открыть, править, перетаскивать или исправлять ни на одном экране приложения —
  // состояние, из которого пользователь не мог выйти. При этом заголовок доски учитывал её стоимость,
  // а KPI панели — нет; два экрана показывали разные значения открытой воронки при одной таблице.
  //
  // 'lead' — обоснованный этап: он скорее занижает прогноз, чем завышает его,
  // и это настоящий столбец, из которого карточку можно перенести. Выполняется однократно, поскольку этап,
  // уже изменённый вручную, принадлежит пользователю; исправление выше гарантирует, что неизвестный этап не будет записан вновь.
  once(dbh, 'opportunity_stage_is_a_real_stage', () => {
    dbh.exec("UPDATE opportunities SET stage = 'lead' WHERE stage NOT IN ('lead','quoted','sent','negotiation','won','lost')")
  })

  once(dbh, 'opportunity_value_excludes_tax', () => {
    dbh.exec(`UPDATE opportunities SET value = (SELECT round(e.subtotal, 2) FROM estimates e WHERE e.id = opportunities.estimate_id)
      WHERE estimate_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM estimates e WHERE e.id = opportunities.estimate_id
                      AND e.subtotal IS NOT NULL AND abs(opportunities.value - e.total) < 0.005 AND abs(e.total - e.subtotal) >= 0.005)`)
  })
  // Та же проблема повторного использования rowid на уровень выше: клиентская ссылка /p/ — HMAC(kind:id:slug), чистая
  // функция от ROWID. После удаления отменённого предложения следующее получает тот же id, и
  // ссылка, оставшаяся в почте первого клиента, открывает заказ ВТОРОГО клиента с ценой,
  // именем и рабочей кнопкой Approve. Согласование записывает событие и отправляет письмо мастерской.
  // Без аутентификации, по ссылке, отправленной самой мастерской, а затем незаметно: в хронологии
  // указан неверный, но правдоподобный клиент. Ни один экран приложения не позволяет отозвать или заменить ссылку.
  //
  // Теперь каждая запись, которой можно поделиться, содержит собственный случайный ключ, включённый в HMAC.
  // Записи до этой миграции сохраняют NULL в share_key, что точно воспроизводит СТАРЫЙ токен, поэтому ссылки
  // из писем клиентов продолжают работать. У всех новых записей есть ключ, и
  // повторно использованный id уже не создаст старый токен. Применён триггер вместо десятка мест INSERT
  // в четырёх файлах: пропуск одного оставил бы уязвимость открытой.
  for (const t of ['estimates', 'invoices', 'jobs', 'art_versions']) {
    addColumn(dbh, t, 'share_key', 'TEXT')
    dbh.exec(`CREATE TRIGGER IF NOT EXISTS trg_${t}_share_key AFTER INSERT ON ${t}
      BEGIN UPDATE ${t} SET share_key = lower(hex(randomblob(8))) WHERE id = NEW.id AND share_key IS NULL; END;`)
  }
  // Макет может храниться в Google Drive мастерской вместо нашего диска; сохраняем id файла и ссылку просмотра.
  addColumn(dbh, 'art_versions', 'drive_file_id', 'TEXT')
  addColumn(dbh, 'art_versions', 'drive_link', 'TEXT')
  // Собственный номер закупочного заказа клиента. Школы, команды и отделы расчётов с поставщиками, выдающие его,
  // не оплачивают счёт без этого номера, поэтому он должен быть указан в клиентском документе.
  addColumn(dbh, 'invoices', 'po_number', "TEXT DEFAULT ''")
  // Доска заказов облегчённой версии. Одно предложение = одна карточка, вручную перемещаемая между пятью
  // этапами. Хранится в `estimates`, поскольку на эту запись ссылается вся цепочка (счёт,
  // макеты и платежи); карточка существует на каждом этапе.
  addColumn(dbh, 'estimates', 'board_stage', "TEXT DEFAULT 'quote'")
  addColumn(dbh, 'estimates', 'tracking_number', "TEXT DEFAULT ''")
  addColumn(dbh, 'estimates', 'carrier', "TEXT DEFAULT ''")
  addColumn(dbh, 'estimates', 'stage_moved_at', 'DATETIME')
  // Оптовые покупатели и покупатели для перепродажи не платят налог с продаж. Указать флаг у КЛИЕНТА
  // вместо обнуления ставки в каждом предложении — именно то, что требуется мастерским: каждое предложение
  // оптовому покупателю по умолчанию без налога, а сертификат перепродажи хранится у его учётной записи.
  addColumn(dbh, 'contacts', 'tax_exempt', 'INTEGER DEFAULT 0')
  addColumn(dbh, 'contacts', 'tax_exempt_id', 'TEXT DEFAULT \'\'')
  // Планирование после согласования: условия любой мастерской говорят «N дней с момента согласования макета»,
  // но срок вводится при приёме и не меняется. Эти поля позволяют отражать реальный срок.
  addColumn(dbh, 'jobs', 'turnaround_days', 'INTEGER DEFAULT 10')
  // Срочность, учтённая в ЦЕНЕ, хранится в документе, по которому за неё начислено.
  //
  // В v1.18.0 и v1.19.0 все автоматические способы расчёта стали учитывать опубликованный тариф срочности
  // мастерской — +50% за 3 дня, двойная цена на следующий день. Но ни один не умел ПРОИЗВОДИТЬ срочно.
  // Задание из срочного предложения получало `rush 0` и стандартный срок 10 дней, поэтому
  // фильтр Rush на доске был всегда пуст, на производственном листе не было баннера RUSH, в режиме Floor Mode
  // не было метки, а критерий срочности lib/capacity.mjs никогда не срабатывал. В заказе на 300 изделий
  // за $4,280.00 вместо $2,870.00 при 3-дневном сроке обещали 2026-09-02,
  // при создании задания планировали 2026-09-11, а при согласовании меняли на 2026-09-14.
  // На восемь рабочих дней позже оплаченной клиентом даты. 0 — стандартный срок.
  addColumn(dbh, 'estimates', 'rush_days', 'INTEGER DEFAULT 0')
  addColumn(dbh, 'estimates', 'edit_revision', 'INTEGER DEFAULT 0') // увеличивается при каждом сохранении; защита редактора от потерянных обновлений
  addColumn(dbh, 'jobs', 'date_promised', 'DATE')      // что впервые сообщили клиенту
  addColumn(dbh, 'jobs', 'approval_gated', 'INTEGER DEFAULT 1')
  addColumn(dbh, 'jobs', 'art_approved_at', 'DATETIME')
  addColumn(dbh, 'jobs', 'spec', "TEXT DEFAULT '{}'")  // лист спецификации повторного заказа
  addColumn(dbh, 'jobs', 'separation', "TEXT")          // печатные формы/краски, записанные до удаления инструмента цветоделения;
                                                       // по-прежнему читаются модулями производительности и себестоимости, больше не записываются
  // Реальный статус доставки каждого исходящего сообщения (email/SMS). 'logged' означает записано, но не
  // отправлено (нет учётных данных или адресата); 'smtp'/'twilio' означает реальную отправку.
  addColumn(dbh, 'email_log', 'delivered', 'INTEGER DEFAULT 0')
  addColumn(dbh, 'email_log', 'via', "TEXT DEFAULT 'logged'")
  addColumn(dbh, 'email_log', 'delivery_error', 'TEXT')
  // POST /api/outbox/:id/send читал `delivered`, ждал SMTP и затем записывал результат, поэтому два нажатия «Send»
  // (двойное нажатие, повторное касание на медленном телефоне или два работника в одной очереди) проходили
  // проверку предыдущей отправки и клиент получал сообщение дважды из одной строки email_log.
  // Этот столбец — захват записи, такой же как в других очередях: qbo_sync переходит в 'syncing', вебхуки сдвигают
  // next_attempt_at, закупочные заказы переходят в 'submitting'. Отметка времени вместо флага нужна, чтобы процесс,
  // прерванный при отправке, освобождал строку, а не оставлял её заблокированной: очистить её больше некому.
  addColumn(dbh, 'email_log', 'sending_at', 'DATETIME')
  // Сбор аванса/остатка через собственный Stripe мастерской: id сессии Checkout
  // сохраняется у платежа, чтобы повторный переход или обновление страницы не записали одну оплату дважды.
  addColumn(dbh, 'payments', 'stripe_session', 'TEXT')

  // Связи сущностей QuickBooks. Без сохранённого qbo_id повторная синхронизация создаёт дубликаты,
  // а платёж не может следовать за своим счётом — именно на этот сбой жалуются бухгалтеры
  // («invoice amounts not matching for reconciliation» — суммы счетов не совпадают при сверке).
  addColumn(dbh, 'contacts', 'qbo_id', 'TEXT')
  addColumn(dbh, 'invoices', 'qbo_id', 'TEXT')
  addColumn(dbh, 'payments', 'qbo_id', 'TEXT')
  // QBO меняет SyncToken при каждой записи; обновление без ТЕКУЩЕГО токена отклоняется (5010).
  addColumn(dbh, 'invoices', 'qbo_sync_token', 'TEXT')

  // Источник импортированной записи. `source_ref` — номер заказа в прежней системе и
  // ключ идемпотентности повторного импорта выгрузки (заменил поиск подстроки LIKE в примечаниях,
  // который незаметно пропускал номера заказов, являющиеся префиксом другого номера). `imported_at` отмечает
  // исторические данные, чтобы автоматизации по времени не отправляли клиенту письмо о счёте 2024 года из системы,
  // которую мастерская только что покинула.
  addColumn(dbh, 'job_scans', 'source', "TEXT DEFAULT 'board'")
  addColumn(dbh, 'estimates', 'source_ref', 'TEXT')
  addColumn(dbh, 'estimates', 'imported_at', 'DATETIME')
  addColumn(dbh, 'invoices', 'imported_at', 'DATETIME')
  addColumn(dbh, 'jobs', 'imported_at', 'DATETIME')
  // Размерные сетки по изделиям: [{ description, garment, sizes }], одна запись на строку предложения с размерами.
  // jobs.sizes остаётся СВОДНЫМ итогом — его читают модули производительности и все подсчёты изделий, а изменение
  // структуры их сломает, поэтому это исключительно добавление. Задания, записанные до появления столбца,
  // читают '[]' и используют сначала позиции предложения, затем плоскую сетку; см.
  // jobLines() в server.mjs. Заполнять прежние записи не нужно.
  addColumn(dbh, 'jobs', 'line_sizes', "TEXT DEFAULT '[]'")

  // ── Индексы производительности ────────────────────────────────────────────────
  // Они ОБЯЗАТЕЛЬНО должны быть здесь, а не в SCHEMA: несколько индексов ссылаются на столбцы, созданные addColumn выше
  // (jobs.approval_gated, jobs.art_approved_at). SCHEMA выполняется ДО этой функции, поэтому частичный
  // индекс на мигрированном столбце там вызовет «no such column» внутри initDb — и каждая
  // БД мастерской не сможет ОТКРЫТЬСЯ. Этот урок уже пришлось усвоить.
  //
  // Почему это важно не только одной мастерской: node:sqlite синхронен, медленный запрос блокирует цикл
  // событий для ВСЕХ мастерских, а не только отправившей запрос.
  dbh.exec(`
    -- That query also ran a correlated subquery per row to find each job's latest sent proof.
    CREATE INDEX IF NOT EXISTS idx_art_job_status_ver ON art_versions(job_id, status, version DESC);
    -- Outstanding-balance sums, covering so the sum never touches the table.
    CREATE INDEX IF NOT EXISTS idx_inv_outstanding ON invoices(status, amount_due, amount_paid);
    -- Open-quote totals on the dashboard and follow-ups.
    CREATE INDEX IF NOT EXISTS idx_est_status_total ON estimates(status, total);
    -- Board and job lists order by due date within a status.
    CREATE INDEX IF NOT EXISTS idx_jobs_status_due ON jobs(status, due_date);
    -- /api/orders ran a correlated subquery for each estimate's latest proof and each estimate's
    -- invoice. estimate_id on both tables is created by addColumn above, so these are the FIRST
    -- indexes that GENUINELY require this placement — a full 30k-row scan per row (measured 35-61s,
    -- a fleet-wide freeze) collapses to 69ms with them.
    CREATE INDEX IF NOT EXISTS idx_art_estimate_ver ON art_versions(estimate_id, version DESC);
    -- Every GET /uploads/:file asks "is this filename ours?" — v1.19.0's tenant scoping, on the
    -- one route that serves bytes. Without this it is a full SCAN of art_versions, and on a
    -- default self-host (PSC_AUTH unset) that route is reachable with no session and no rate
    -- limit. Measured on 39,906 rows: 2.35ms -> 0.005ms per lookup, and the Art & Prepress page
    -- (which renders one <img> per version) 1.36ms -> 0.14ms per thumbnail.
    CREATE INDEX IF NOT EXISTS idx_art_filename ON art_versions(filename);
    CREATE INDEX IF NOT EXISTS idx_inv_estimate ON invoices(estimate_id);
    -- jobs.invoice_id was the one foreign key in the schema with no index behind it. invoices
    -- CASCADE from contacts, so deleting a customer runs its ON DELETE SET NULL over the WHOLE
    -- jobs table once per invoice, and POST /api/invoices/:id/void scans it on every void. Same
    -- reason idx_jobs_estimate and idx_opp_contact exist. node:sqlite is synchronous and every
    -- shop on the box shares the process, so that scan blocks the event loop for all of them.
    CREATE INDEX IF NOT EXISTS idx_jobs_invoice ON jobs(invoice_id);
    -- Import idempotency: one row per source order number. Partial so the many non-imported
    -- estimates (source_ref NULL) don't collide with each other.
    CREATE UNIQUE INDEX IF NOT EXISTS idx_est_source_ref ON estimates(source_ref) WHERE source_ref IS NOT NULL;

    -- Revenue MTD on /api/dashboard, the first screen after login. Its WHERE was
    -- date(p.created_at) >= ?, and wrapping the column in a function makes any index on it
    -- unusable — so the KPI scanned every payment the shop had ever taken. The query now compares
    -- the stored 'YYYY-MM-DD HH:MM:SS' text directly, which orders identically, and this seeks.
    CREATE INDEX IF NOT EXISTS idx_pay_created ON payments(created_at, amount);
    -- Floor Mode. GET /api/scan/:code matches on upper(job_number), which defeats the UNIQUE index
    -- on job_number, so every barcode scan on the shop floor full-scanned the jobs table. Indexing
    -- the same expression the query uses is what makes it seek; the query text does not change.
    CREATE INDEX IF NOT EXISTS idx_jobs_upper_number ON jobs(upper(job_number));
    -- Stripe's webhook idempotency check ("have I already recorded this session?") scanned every
    -- payment. Partial, because the overwhelming majority of payments are not card payments.
    CREATE INDEX IF NOT EXISTS idx_pay_stripe_session ON payments(stripe_session) WHERE stripe_session IS NOT NULL;
    -- The unread-message badge on /api/dashboard AND /api/today. messages is append-only, so this
    -- scan grows forever while the answer stays tiny. The index holds only unread inbound rows and
    -- shrinks again as the shop reads its mail.
    CREATE INDEX IF NOT EXISTS idx_msg_unread ON messages(id) WHERE direction = 'in' AND read = 0;
    -- email_log had no index of any kind, and it is append-only with no retention: /api/outbox
    -- full-scans the whole table twice on every load. Measured on a three-year shop (16k rows,
    -- ~30 MB): 25.42 ms -> 0.033 ms. Partial, in the style of idx_msg_unread above, because the
    -- Outbox only ever asks for what has not gone out yet.
    CREATE INDEX IF NOT EXISTS idx_email_undelivered ON email_log(id) WHERE delivered = 0;
    -- opportunities had no index of any kind. oppForEstimate() runs on the write path of every
    -- quote in the product — create, send, approve, convert, and the quick-quote path — and it was
    -- a full SCAN of a table the app appends to for every estimate the shop ever writes: 1.18ms
    -- per call at 29,910 rows, about 10% of a POST /api/estimates, growing forever. contact_id is
    -- an FK too, so deleting a customer scanned it for the cascade.
    CREATE INDEX IF NOT EXISTS idx_opp_estimate ON opportunities(estimate_id);
    CREATE INDEX IF NOT EXISTS idx_opp_contact ON opportunities(contact_id);
    -- The dashboard's Pipeline card is now one GROUP BY over stage; covering, so it never touches
    -- the table.
    CREATE INDEX IF NOT EXISTS idx_opp_stage_value ON opportunities(stage, value);
  `)
}

/** Применить PRAGMAs, схему и миграции к дескриптору БД. Идемпотентно. */
export function initDb(dbh) {
  // Сначала busy_timeout — именно порядок здесь важен.
  //
  // Ждать до 5 секунд блокировку записи, а не выдавать SQLITE_BUSY: пятиминутный цикл автоматизаций
  // и текущий запрос могут ненадолго конкурировать за БД одной мастерской. Раньше это задавалось запросом ПОСЛЕ
  // `journal_mode = WAL`, а установка journal_mode сама является блокирующей операцией: ей требуется
  // исключительная блокировка для преобразования файла. `VACUUM INTO`, используемый bin/snapshot.mjs
  // и всеми резервными копиями приложения, создаёт файл в `journal_mode=delete`, поэтому
  // каждая ВОССТАНОВЛЕННАЯ БД нуждается в таком преобразовании при первом открытии. При любом другом читателе
  // преобразование выдавало `database is locked` за 0 мс, без ожидания и повтора — точный сбой,
  // который должен предотвращать timeout, именно тогда, когда мастерская и так переживает худший день.
  // Замеры: исключение за 0 мс в прежнем порядке, успешное завершение за 1366 мс при установке timeout
  // до остальных запросов.
  dbh.exec('PRAGMA busy_timeout = 5000')
  dbh.exec('PRAGMA journal_mode = WAL')
  dbh.exec('PRAGMA foreign_keys = ON')
  // Отрицательное значение = КиБ, а не число страниц. Стандартные ~2 МБ на соединение расходуются на каждую мастерскую,
  // поэтому сотни мастерских держали бы сотни МБ кэша страниц на сервере с 4 ГБ. Рабочий набор каждой
  // мастерской мал; 1 МБ сохраняет востребованные страницы и ограничивает рост кэша при увеличении числа БД.
  dbh.exec('PRAGMA cache_size = -1024')
  // Частичная миграция не должна сохраняться после последующего сбоя. Пакетное выполнение также предотвращает
  // синхронизацию диска для каждого запроса схемы при новой установке (особенно в Windows).
  // PRAGMAs остаются снаружи; savepoint совместим с вызывающим кодом и миграциями отдельных функций.
  // На верхнем уровне нужен BEGIN IMMEDIATE. Savepoint открывает отложенную транзакцию DEFERRED: сначала читает,
  // и если другое соединение записывает до её первой записи, попытка повышения блокировки сразу завершается
  // SQLITE_BUSY_SNAPSHOT, который busy_timeout не ждёт. CLI или второй процесс, открывающий БД мастерской
  // во время записи сервером, терпел неудачу в 4 открытиях из 10, после чего мастерская
  // помечалась неисправной в /health до следующего успешного открытия. Захват блокировки записи заранее
  // позволяет busy_timeout работать; внутри транзакции вызывающего кода savepoint по-прежнему уместен.
  const nested = dbh.isTransaction === true || typeof dbh.isTransaction !== 'boolean'
  dbh.exec(nested ? 'SAVEPOINT bootstrap_schema' : 'BEGIN IMMEDIATE')
  try {
    dbh.exec(SCHEMA)
    applyMigrations(dbh)
    initAddressSchema(dbh)
    initContactCounterpartySchema(dbh)
    initDocumentFormSchema(dbh)
    initContactChannelsSchema(dbh)
    initPaymentTermsSchema(dbh)
    initEstimateApprovalSchema(dbh)
    initSpecRevisionSchema(dbh)
    initConstructorIntakeSchema(dbh)
    initStructuredJobCreateSchema(dbh)
    initOrderTrackingSchema(dbh)
    initOrderCodeSchema(dbh)
    initEstimateCopySchema(dbh)
    initBillingRecipientSchema(dbh)
    initDirectInvoiceSchema(dbh)
    initPaymentCollectionSchema(dbh)
    initProductionSchema(dbh)
    initRouteRuleSchema(dbh)
    initReleasePaymentPolicySchema(dbh)
    initOperationNormSchema(dbh)
    initDepartmentRegistrySchema(dbh)
    initCustomSalesOrdersSchema(dbh)
    initCustomSalesDraftSchema(dbh)
    initCustomSalesContactsSchema(dbh)
    initCustomInvoiceProposalSchema(dbh)
    initCustomInvoiceIssueSchema(dbh)
    initCustomPrimaryDocumentSchema(dbh)
    initIssuedPrimaryDocumentSchema(dbh)
    initCustomInvoicePrintSchema(dbh)
    initProductionResourceSchema(dbh)
    initPricingProfileSchema(dbh)
    initDepartmentCalendarSchema(dbh)
    initShippingSchema(dbh)
    initPickupProofSchema(dbh)
    initInventorySchema(dbh)
    initCatalogSchema(dbh)
    initProductionDemandSchema(dbh)
    initProcurementSchema(dbh)
    initCustomProcurementCreateSchema(dbh)
    initCustomProcurementConfirmSchema(dbh)
    initCustomProcurementReceiveSchema(dbh)
    initCustomProcurementCancelSchema(dbh)
    initProductionExecutionSchema(dbh)
    initCustomTaskArtworkSchema(dbh)
    initTaskArtworkSourceEpoch(dbh)
    initOrderTrackingWorkSchema(dbh)
    initTaskPlanningSchema(dbh)
    initShiftSummarySchema(dbh)
    initHandlingSchema(dbh)
    initHandlingCustodySchema(dbh)
    initCustomHandoffSchema(dbh)
    initHandlingGroupSchema(dbh)
    initStorageSchema(dbh)
    initPickingSchema(dbh)
    initCustomPickingWorkSchema(dbh)
    initQuarantineSchema(dbh)
    initCustomDefectSchema(dbh)
    initCustomDefectReportSchema(dbh)
    initHandlingBinReturnSchema(dbh)
    initReplacementSchema(dbh)
    initCustomDefectReplacementSchema(dbh)
    initWarehouseTransferSchema(dbh)
    initSpecMaterialDemandSchema(dbh)
    initSlackOperator(dbh)
    initCostingSchema(dbh)
    initJobStatusSchema(dbh)
    dbh.exec(nested ? 'RELEASE bootstrap_schema' : 'COMMIT')
  } catch (error) {
    try { dbh.exec(nested ? 'ROLLBACK TO bootstrap_schema; RELEASE bootstrap_schema' : 'ROLLBACK') } catch { /* SQLite уже могла прервать транзакцию */ }
    throw error
  }
  return dbh
}

/*
 * Файл нулевой длины — не БД, как и обрезанный файл.
 *
 * `new DatabaseSync(path)` СОЗДАЁТ файл при открытии, а initDb записывает полную текущую схему
 * в то, что было открыто. Поэтому пустой или частично записанный printshop.db — переполненный диск при записи,
 * прерванный cp, усечённое восстановление или вернувшийся пустой том — молча принимался за
 * новую мастерскую. На однопользовательской установке с клиентом, EST-1001, INV-1001 и
 * платежом $1,200 при обрезке до 0 байт отображался обычный баннер, /api/dashboard отвечал 200
 * с нулевыми KPI, /api/contacts возвращал [], ОБА /health и /health?strict=1 сообщали
 * ok — именно этот сигнал deploy/ship.sh опрашивает для определения необходимости отката релиза.
 * Развёртывание, потерявшее учёт, считалось успешным, а мастерская начинала вновь выдавать номера EST-1001,
 * которые уже были использованы.
 *
 * control.db и все отдельные БД мастерских отказываются от этого с появления lib/tenants.mjs
 * (`refuseControl` и `tenant_db_missing`). Дескриптор по умолчанию — вся мастерская в
 * однопользовательской установке, которую создаёт собственный быстрый запуск INSTALL.md — не имел защиты.
 *
 * Не выбрасываем исключение в области модуля до установки обработчиков запуска server.mjs: иначе
 * это необработанная трассировка до `PRAGMA journal_mode` в цикле Restart=always. Сообщаем, что произошло,
 * что ничего не перезаписано, и называем инструмент исправления.
 */
if (existsSync(DB_PATH) && !isSqliteFile(DB_PATH)) {
  let size = '?'
  try { size = String(statSync(DB_PATH).size) } catch { /* сообщаем всё, что возможно */ }
  console.error(`\n  ЭСКИЗ will not start — the database at ${DB_PATH} is not a database (${size} bytes).`)
  console.error(`\n  Starting anyway would write a fresh, empty schema over it and report itself healthy:`)
  console.error(`  every screen would load, every total would read zero, and /health would answer ok.`)
  console.error(`  Nothing has been overwritten. Restore it from a snapshot:\n`)
  console.error(`    npm run restore -- /path/to/backup\n`)
  process.exit(1)
}

// БД по умолчанию. В однопользовательском режиме разработки это всё приложение; в production к ней обращаются только
// вне контекста мастерской (не за её данными — промежуточный слой аутентификации всегда оборачивает
// защищённые запросы в собственную БД данной мастерской).
const newDefaultShop = DB_PATH !== ':memory:' && !existsSync(DB_PATH) && process.env.PSC_DEMO !== '1'
export const db = new DatabaseSync(DB_PATH)
initDb(db)
setDefaultDb(db)

export const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19)

/**
 * Может ли эта БД по-прежнему принимать ЗАПИСЬ?
 *
 * Раньше /health отвечал с помощью `SELECT 1`, то есть чтения, а на заполненном диске чтение прекрасно работает,
 * пока любая запись завершается ошибкой. Замеры на заполненном томе: 25 из 25 записей вернули 500,
 * при этом /health постоянно отвечал {"ok":true} 200. Это сигнал, который deploy/ship.sh опрашивает
 * для определения необходимости отката и который отслеживают мониторы доступности. Таким образом, сбой,
 * мешающий мастерской сохранять любые данные, оставался единственным не обнаруженным сбоем.
 *
 * Проверка записывает один фиксированный ключ настроек и удаляет его в одной транзакции,
 * поэтому занимает одну крошечную строку и не может накапливаться. Здесь выявляются ENOSPC и том только для чтения.
 */
export function canWrite(dbh = getDb()) {
  const probeAt = performance.now()
  try {
    dbh.exec("BEGIN IMMEDIATE; INSERT OR REPLACE INTO settings (key, value) VALUES ('__health', datetime('now')); DELETE FROM settings WHERE key = '__health'; COMMIT")
    if (process.env.PSC_IMPORT_DIAGNOSTICS === '1' && performance.now() - probeAt > 500) console.log('[import-diagnostics]', JSON.stringify({ health_write_ms: Math.round(performance.now() - probeAt), ended_at: Date.now() }))
    return { ok: true }
  } catch (e) {
    try { dbh.exec('ROLLBACK') } catch { /* ничего не открыто */ }
    const msg = String(e?.message || e)
    return {
      ok: false,
      error: /full|no space/i.test(msg) ? 'disk full'
        : /readonly|read-only/i.test(msg) ? 'database is read-only'
          : 'database unavailable',
      detail: msg,
    }
  }
}
// Резервный путь существовал потому, что строковый приём `n + 'e2'` возвращает NaN для очень больших или
// малых чисел, но `Math.round(Infinity * 100) / 100` даёт Infinity, поэтому денежная функция
// спокойно возвращала Infinity вызывающему коду. Одна сделка со стоимостью "1e400" помещала Inf
// в столбец, а SUM() затем обнулял отображение открытой воронки и взвешенных KPI ВСЕЙ мастерской,
// а не только этой карточки. Денежная функция должна возвращать исключительно конечное число.
export const round2 = (n) => {
  n = Number(n) || 0
  const v = Number(Math.round(n + 'e2') + 'e-2')
  if (Number.isFinite(v)) return v
  const w = Math.round(n * 100) / 100
  return Number.isFinite(w) ? w : 0
}

/* ---------- настройки ---------- */

const SETTING_DEFAULTS = {
  // Реквизиты мастерской и её налог с продаж намеренно изначально ПУСТЫЕ.
  //
  // Раньше использовались значения демонстрационной мастерской Rebel Ink Press: калифорнийский адрес и налог CA 7.75%.
  // createTenant() очищал их при регистрациях нескольких мастерских, с комментарием об этой ошибке. Но
  // однопользовательский режим не содержит регистрации, а именно его создают быстрый запуск README, локальная
  // пробная установка INSTALL, строка docker run и пример HOSTING для самостоятельного размещения;
  // README также описывает его как поддерживаемый рабочий режим.
  //
  // Поэтому каждая самостоятельно размещённая мастерская наследовала эти значения: счета с чужим названием,
  // адресом и телефоном, налог Калифорнии для клиентов в Техасе. Оба сбоя были незаметны.
  //
  // Пустые реквизиты не отображаются вместо неверных (lib/pdf.mjs), а ставка 0% очевидно
  // отсутствует, а не незаметно неверна. Первичная настройка запрашивает все поля. Демонстрационные значения
  // теперь в seed.mjs, где им и место.
  shop_name: '',
  shop_tagline: '',
  // Имя файла логотипа мастерской внутри public/uploads. Отображается во всём, что видит клиент:
  // предложениях, счетах, квитанциях и макетах. Пусто = только название мастерской, как прежде.
  shop_logo: '',
  shop_email: '',
  shop_phone: '',
  shop_address: '',
  tax_rate: '0',
  // Формат денежных сумм и дат мастерской. Каждая выводимая приложением сумма — экран, PDF, письмо,
  // помощник, публичное предложение и страницы оплаты, встраиваемый модуль раскладки принтов — проходит через
  // public/js/shared/format.js с этими параметрами. Код ISO 4217 и локаль BCP 47; значения, не распознаваемые
  // средой выполнения, заменяются этими стандартными настройками, а не приводят к ошибке в клиентском
  // документе. По умолчанию сохраняется прежнее поведение приложения, ничего не меняя для существующей мастерской.
  currency: 'USD',
  locale: 'en-US',
  // Часовой пояс IANA мастерской (America/Los_Angeles). Определяет «сегодня» для сроков,
  // просрочек, дат отгрузки и сроков оплаты — см. lib/shop-time.mjs. Пусто = пояс сервера.
  timezone: '',
  default_garment_cost: '',   // резервная стоимость заготовки, если нет соответствия поставщику и значение не извлечено (пусто = 3.20)
  // 6XL и удлинённые размеры включены в размерную сетку, поэтому им нужна цена; без неё 6XL или
  // 3XLT оплачивались по цене Medium.
  size_upcharges: JSON.stringify({ '2XL': 2, '3XL': 3, '4XL': 4, '5XL': 5, '6XL': 6, 'LT': 2, 'XLT': 2, '2XLT': 4, '3XLT': 5, '4XLT': 6 }),
  screen_fee: '25',
  default_markup: '2.0',
  // Параметры себестоимости. utilization_pct — ключевой параметр: печатные машины печатают лишь ~24–33%
  // рабочего времени, поэтому расчёт по номинальной ставке мастерской занижает стоимость труда примерно втрое.
  shop_hourly_rate: '75',
  utilization_pct: '30',
  spoilage_pct: '2',
  press_type: 'auto',
  target_margin_pct: '45',
  // Планировщик производительности. Продуктивные печатные минуты в день = станции × часы × 60 × utilization_pct.
  // Использует тот же показатель загрузки, что и себестоимость, чтобы согласовать график и цену.
  capacity_stations: '2',
  capacity_hours_per_day: '8',
  capacity_default_colors: '2',   // предполагаемое число печатных форм, пока у задания нет сохранённого цветоделения
  // DTF-конструктор раскладки принтов (встраиваемый клиентский инструмент) и СОБСТВЕННЫЙ Stripe мастерской.
  // Вышивка продаётся за 1 000 стежков с минимальной ценой изделия и разовой платой за оцифровку.
  emb_rate_per_1k: '1.00',
  emb_min_charge: '5.00',
  emb_digitizing_fee: '25',
  // DTF продаётся за квадратный дюйм плёнки плюс трудозатраты на нанесение каждого изделия.
  dtf_price_per_sq_in: '0.035',
  dtf_press_fee: '1.25',
  // Минимальная цена за ОДИН трансфер. Отличается от dtf_min_charge — минимума для
  // всей раскладки; использование этого значения ($10) здесь давало одинаковую цену любому размеру принта.
  dtf_min_per_piece: '1.50',
  dtf_sheet_width: '22',
  dtf_price_per_inch: '0.95',
  dtf_min_charge: '10',
  // Аванс, предлагаемый клиенту на странице оплаты, в процентах от счёта. Раньше 50
  // было жёстко задано в двух местах, и мастерские, принимающие 30% или 100% предоплаты, не могли указать это.
  deposit_percent: '50',
  // Рабочие дни от заказа до доставки, если предложение не указывает срочность. Раньше было жёстко задано 10.
  default_turnaround_days: '10',
  stripe_publishable: '',   // ключи Stripe МАСТЕРСКОЙ — оплата поступает на её счёт, а не наш
  stripe_secret: '',
  // Синхронизация QuickBooks Online (lib/quickbooks.mjs). Refresh token меняется при каждом обновлении — сохраняем его.
  qbo_realm_id: '', qbo_client_id: '', qbo_client_secret: '', qbo_access_token: '', qbo_refresh_token: '', qbo_token_expires: '',
  // Последняя организация QuickBooks, к которой подключалась мастерская, сохраняемая ПОСЛЕ отключения. Она
  // намеренно отсутствует в DISCONNECT_GROUPS.quickbooks: именно сохранение после отключения имеет значение.
  // См. защиту от смены организации в /api/qbo/callback.
  qbo_last_realm_id: '',
  // С каким API организации Intuit работает мастерская; организация-владелец токенов; истёк ли
  // вход; дата последней успешной передачи; способ учёта налога с продаж ('liability' — через
  // позицию, сопоставленную с Sales Tax Payable, 'income_line' — простая строка до v1.40).
  qbo_environment: 'production', qbo_company_name: '', qbo_needs_reconnect: '', qbo_last_sync_at: '', qbo_tax_mode: 'liability', qbo_tax_item_id: '',
  qbo_autosync: 'on',   // автоматически передавать счета и платежи в QBO по мере движения денег; 'off' — только вручную кнопкой
  // Хранение макетов в Google Drive (lib/gdrive.mjs). Каждая мастерская подключает СОБСТВЕННЫЙ Drive; макеты хранятся там,
  // чтобы не требовать неограниченного хранилища у нас. gdrive_connected — флаг интерфейса после завершения OAuth.
  gdrive_client_id: '', gdrive_client_secret: '', gdrive_refresh_token: '', gdrive_access_token: '', gdrive_token_expires: '', gdrive_root_folder: '', gdrive_connected: '',
  // Версия Print Shop Control (lite): мастерские не вставляют ключ, а подключают управляемую нами
  // учётную запись Stripe Express и платят 4% от полученных платежей (см. lib/connect.mjs).
  stripe_account_id: '',        // acct_… подключённого счёта мастерской (пусто = подключение не начато)
  stripe_charges_enabled: '',   // '1' после разрешения Stripe принимать платежи на этот счёт
  // Учётные данные оптовых поставщиков (S&S Activewear REST, SanMar PromoStandards) — актуальная стоимость заготовок и поиск закупочных заказов.
  ss_account: '',
  ss_api_key: '',
  sanmar_user: '',
  sanmar_pass: '',
  sanmar_cust: '',
  alpha_account: '',
  alpha_pass: '',
  // Реальные данные для отправки — собственные SMTP и Twilio мастерской. Пусто = сообщения записываются
  // в исходящие без отправки, и интерфейс об этом сообщает.
  smtp_host: '', smtp_port: '587', smtp_user: '', smtp_pass: '', smtp_from: '', smtp_secure: '',
  twilio_sid: '', twilio_token: '', twilio_from: '',
  // Собственный ИИ: каждая мастерская подключает своего поставщика и ключ, оплачивая использование модели сама,
  // а не за счёт платформы. Пусто = функции модели отключены, детерминированный парсер работает.
  payment_provider: 'stripe',
  payment_callback_key: '',
  stripe_webhook_secret: '',
  anet_login_id: '', anet_transaction_key: '', anet_signature_key: '', anet_environment: 'sandbox', anet_currency: 'USD',
  api_access: 'full', // сохранить существующие интеграции; настройка создаёт новые ключи агента только для чтения
  ai_provider: '',   // '' | 'anthropic' | 'openai' | 'cli'
  ai_api_key: '',
  ai_model: '',      // необязательное переопределение; по умолчанию согласно поставщику
  // Slack — СОБСТВЕННОЕ приложение Slack мастерской в её СОБСТВЕННОМ рабочем пространстве. Токен бота используется для сообщений
  // от её бота; секрет подписи подтверждает, что входящие запросы действительно пришли от Slack.
  slack_bot_token: '',
  slack_signing_secret: '',
  // ИИ или ручное подтверждение. Каждый процесс может работать автоматически или ждать человека.
  // 'ai' = система выполняет действие; 'manual' = готовит черновик, человек подтверждает.
  mode_intake: 'ai',      // автоматически разбирать входящие сообщения в черновики заказов
  mode_estimates: 'ai',   // разрешить помощнику/агенту составлять черновики предложений
  mode_followups: 'ai',   // автоматически отправлять напоминания или готовить черновики для проверки
  mode_agent: 'ai',       // агент сайта отвечает самостоятельно или только помогает
  mode_art: 'manual',     // макеты и согласование по умолчанию остаются за человеком
  estimate_terms: DEFAULT_ESTIMATE_TERMS,
  invoice_terms: 'Net 15. Late payments accrue 1.5% monthly. Make checks payable to the shop name above.',
  brand_primary: '',
  brand_secondary: '',
  brand_theme: '',
  brand_name: 'ЭСКИЗ',
  brand_tagline: 'Управление заказами и производством мерча',
  email_template_estimate: 'Hi {{first_name}},\n\nThanks for the opportunity to quote this one. Estimate {{estimate_number}} for {{total}} is ready to view and approve here:\n\n{{link}}\n\nApprove it and we will get you on the production schedule.\n\n— {{shop_name}}',
  email_template_art: 'Hi {{first_name}},\n\nProof v{{version}} for {{job_title}} is ready for your review. Check the placement, sizing, spelling, and colors — once you approve, this is exactly what we print.\n\n— {{shop_name}}',
  email_template_invoice: 'Hi {{first_name}},\n\nInvoice {{invoice_number}} for {{total}} is ready. Due {{due_date}}.\n\nThanks for the business.\n\n— {{shop_name}}',
  email_template_nudge: 'Hi {{first_name}},\n\nCircling back on estimate {{estimate_number}} for {{total}} — it is still good on our end, and we have room on the schedule.\n\nAnything you want changed, or want us to get it moving?\n\n— {{shop_name}}',
  email_template_overdue: 'Hi {{first_name}},\n\nInvoice {{invoice_number}} was due {{due_date}} and shows a balance of {{total}}.\n\nIf it is already on the way, ignore this. Otherwise a quick payment would be a big help.\n\n— {{shop_name}}',
  email_template_reorder: 'Hi {{first_name}},\n\nIt has been a little while since your last run ({{last_order}}). If you are running low or planning the next batch, we still have your art and specs on file, so a reorder is quick and easy.\n\nWant us to spin up a fresh quote? Just reply with the count.\n\n— {{shop_name}}',
  reorder_snooze: '{}',
  // Коэффициенты цены услуг (относительно базы шелкографии 1.0) — собственные правила мастерской
  // для расчёта стоимости вышивки / DTF / термоплёнки и т. д. относительно шелкографии. Пусто = встроенные значения.
  service_pricing: '{}',
  // Прайс-лист мастерской: ставки услуг, плата за подготовку и диапазоны количества, включая любую собственную услугу.
  // Пусто = стандартный прайс в lib/pricebook.mjs. Каждое числовое значение можно переопределить.
  price_book: '{}',
  // Необязательные фиксированные доплаты мастерской. Ранее скопированные цены не меняются.
  fee_presets: '[]',
  // Ход первичной настройки: { stepKey: 'done' | 'skipped' }. Позволяет завершить настройку позже.
  onboarding_progress: '{}',
}

export function getSettings() {
  const rows = all('SELECT key, value FROM settings')
  const out = { ...SETTING_DEFAULTS }
  for (const r of rows) out[r.key] = r.value
  return out
}

/**
 * Секретные параметры, которые НИКОГДА не должны попадать в браузер: ключи API, токены, пароли. Сервер
 * читает их через getSettings(); всё отправляемое клиенту проходит publicSettings(), которая
 * заменяет установленный секрет логическим флагом `<key>_set`, чтобы интерфейс мог показывать «подключено»,
 * никогда не получая самого значения. При сохранении пустое поле секрета означает «оставить без изменений».
 */
export const SECRET_KEYS = [
  'payment_callback_key', 'stripe_webhook_secret', 'anet_transaction_key', 'anet_signature_key',
  'ai_api_key', 'stripe_secret', 'smtp_pass', 'twilio_token',
  'ss_api_key', 'sanmar_pass', 'alpha_pass',
  'easypost_api_key',
  'slack_bot_token', 'slack_signing_secret',
  'qbo_client_secret', 'qbo_access_token', 'qbo_refresh_token',
  'gdrive_client_secret', 'gdrive_access_token', 'gdrive_refresh_token',
]

/**
 * Налоговая ставка для конкретного покупателя — ЕДИНСТВЕННЫЙ способ определения налога любым участком кода.
 *
 * Находится здесь, а не в server.mjs, где появилась изначально, потому что её постоянно обходили.
 * Каждый путь записи предложения должен учитывать флаг tax_exempt покупателя; два пути, не учитывавшие
 * его — агент сайта и встроенный помощник — начисляли налог на перепродажу оптовым покупателям.
 * Именно они замечают подобные ошибки.
 *
 * Передавайте итоговую ставку в computeTotals И сохраняйте в строке. Предложение с
 * NULL tax_rate не просто не содержит значения: публичная страница показывает *текущую* ставку
 * мастерской, а при редактировании ставка снова вычисляется из настроек, так что ошибку
 * нельзя исправить вручную впоследствии.
 */
/**
 * Ставка налога с продаж — процент. Нигде не взимают более 100%, а отрицательная ставка
 * является скидкой под видом налога. Оба значения принимались дословно: `tax_rate: 100000` в
 * предложении создавал реальную сохраняемую тысячекратную строку «налога» в документе, который подписывает клиент.
 */
export const clampRate = (n) => {
  const v = Number(n) || 0
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0
}

/**
 * Явное переопределение не может незаметно иметь приоритет над освобождением от налога. Оно проверялось ПЕРВЫМ,
 * завершало обработку ещё до чтения покупателя, а собственный редактор предложения всегда
 * отправляет `tax_rate` (public/js/views/estimates.js). Поэтому основной экран создания предложений
 * начислял 7.75% всем покупателям для перепродажи, одновременно показывая «Wholesale account. Sales tax off.»
 * Налог $310.00 при предложении $4,000 — именно у тех покупателей, которые это замечают.
 *
 * Мастерская МОЖЕТ намеренно обложить освобождённого покупателя налогом, например при покупке
 * не для перепродажи, но должна явно указать это через `allowExemptOverride`, а не получать
 * такой результат из-за поля формы со стандартной ставкой мастерской.
 */
export const taxRateFor = (contactId, override, { allowExemptOverride = false } = {}) => {
  const buyer = contactId ? get('SELECT tax_exempt FROM contacts WHERE id = ?', Number(contactId)) : null
  if (buyer?.tax_exempt && !allowExemptOverride) return 0
  if (override != null && override !== '') return clampRate(override)
  return clampRate(getSettings().tax_rate)
}

/**
 * Настройки, доступные шаблону сообщения для подстановки {{name}}.
 *
 * Это намеренно разрешительный список. Оба обработчика шаблонов прежде использовали всю
 * строку настроек при отсутствии значения, поэтому `{{stripe_secret}}` в тексте письма выводил действующий ключ Stripe мастерской.
 * Шаблоны при этом мог редактировать любой пользователь приложения с правом ответа в беседе.
 * Сформированный текст хранится в исходящих и доступен через API, поэтому это фактически полная
 * утечка учётных данных; с настроенным SMTP они отправлялись на любой выбранный отправителем адрес.
 *
 * Запретительный список SECRET_KEYS закрыл бы только обнаруженную брешь, оставив следующую открытой:
 * каждая добавленная интеграция помещает в эту строку новый токен. Поэтому правило обратное: параметр
 * недоступен из шаблона, пока не перечислен здесь, а учётных данных в списке нет. Здесь только
 * собственные реквизиты мастерской, которые и требуются шаблону.
 */
export const TEMPLATE_SETTING_KEYS = new Set([
  'shop_name', 'shop_tagline', 'shop_email', 'shop_phone', 'shop_address',
])

/** Подставить один {{key}} в шаблон сообщения: сначала переменные вызывающего кода, затем список разрешённых реквизитов. */
export function templateValue(key, vars, settings) {
  const v = vars?.[key]
  if (v != null) return v
  if (TEMPLATE_SETTING_KEYS.has(key)) return settings?.[key] ?? ''
  return ''
}

/** Настройки, безопасные для отправки клиенту: каждый секрет заменён на '' и флаг `<key>_set`. */
/**
 * Настройки, служащие собственным подтверждением СЕРВЕРА и никогда не отправляемые клиенту.
 *
 * Отличаются от SECRET_KEYS: те представляют учётные данные мастерской, и форме нужно знать,
 * установлено ли каждое значение (флаги `_set`), поэтому они очищаются, а не удаляются. Эти значения
 * вообще не принадлежат мастерской: это одноразовые nonce, генерируемые сервером для последующего сравнения.
 *
 * qbo_oauth_state / gdrive_oauth_state не были ни в одном списке, поэтому GET /api/settings без
 * requireRole (только массив `members` защищён) передавал действующее состояние OAuth любому вошедшему
 * пользователю любой роли. Оно является ЕДИНСТВЕННЫМ барьером доступа к
 * /api/qbo/callback: работник мог его прочитать, предоставить приложению Intuit мастерской согласие для
 * СВОЕЙ организации QuickBooks и переключить туда учёт мастерской. Для Drive последствия хуже:
 * с токеном gdrive_refresh_token такого пользователя все следующие клиентские макеты загружались в его аккаунт,
 * а локальная копия удалялась.
 */
export const INTERNAL_KEYS = ['qbo_oauth_state', 'gdrive_oauth_state']

export function publicSettings() {
  const s = getSettings()
  const out = { ...s }
  for (const k of SECRET_KEYS) { out[`${k}_set`] = !!String(s[k] || '').trim(); out[k] = '' }
  for (const k of INTERNAL_KEYS) delete out[k]
  if(coreOnly)for(const k of Object.keys(out))if(optionalSetting(k))delete out[k]
  return out
}

/**
 * Единственное значение, означающее «удалить эти учётные данные».
 *
 * Секретное поле формы настроек отображается пустым — браузер никогда не видит сохранённое
 * значение, поэтому пустое поле должно означать «не изменять», иначе каждое сохранение удаляло бы все ключи.
 * В результате НЕ БЫЛО значения «удалить»: мастерская, вставившая неверный ключ или только что
 * потерявшая администратора Slack, бухгалтера или офис-менеджера, не могла удалить эти
 * учётные данные через интерфейс. Очистка поля намеренно не влияла на результат.
 * Этот маркер задаёт отдельные значения для «не изменять» и «удалить».
 */
export const CLEAR_SECRET = '__CLEAR__'

/** Применить изменения настроек клиента, сохраняя неизменённые секреты (пустое поле = оставить). */
// Из клиентского запроса можно записывать только реальные ключи настроек. Иначе мастерская могла
// через POST записать произвольные ключи в строку настроек — подобным путём пользовательский адрес SanMar
// сохранялся и использовался для SSRF-проверки (теперь также блокируется при использовании в suppliers.mjs).
const SETTINGS_WRITABLE = new Set(Object.keys(SETTING_DEFAULTS))

/**
 * Настройки, ЗНАЧЕНИЯ которых сервер впоследствии воспринимает как доказательство факта. Это реальные настройки,
 * относящиеся к SETTING_DEFAULTS и отображаемые на экране настроек, но записывать их может только
 * маршрут, который устанавливает факт, а не клиентский запрос изменения.
 *
 * `shop_logo` — это имя файла, а `/uploads/:file` принимает `getSettings().shop_logo === f` как
 * доказательство владения файлом данной мастерской. Поскольку shop_logo разрешалось менять, владение
 * утверждалось самостоятельно: владелец мастерской B отправлял `PUT /api/settings {"shop_logo":"<A's proof filename>"}`,
 * затем читал клиентский макет мастерской A, получая 200 и побайтово идентичный файл — через контроль доступа,
 * выпущенный v1.19.0 именно для предотвращения этого. Хуже того, её собственная страница /p/ затем показывала логотип, поэтому
 * сервер СОЗДАВАЛ действительный анонимный fileToken для файла A с идентификатором мастерской B: постоянный публичный URL
 * чужого файла, доступный даже после удаления его мастерской A. При открытой регистрации атаковать мог
 * любой пользователь с электронной почтой.
 *
 * Ни один код из public/js никогда не отправлял shop_logo через PUT. POST/DELETE /api/settings/logo — единственные
 * записывающие маршруты, оба используют setSetting() напрямую, поэтому ограничение ничего не меняет для продукта.
 */
/*
 * То же правило для значений, устанавливаемых МАРШРУТОМ, а не вводимых человеком.
 *
 * stripe_account_id и stripe_charges_enabled — именно пара, проверяемая connectReady(),
 * а вместе они определяют, куда поступают деньги: createConnectedCheckout записывает stripe_account_id в
 * payment_intent_data.transfer_data.destination и on_behalf_of, поэтому это и получатель выплаты,
 * и ответственный продавец в карточной выписке клиента. Они находились в SETTING_DEFAULTS,
 * следовательно, в SETTINGS_WRITABLE, но не входили ни в SECRET_KEYS, ни в этот список. Один запрос
 * `PUT /api/settings {"stripe_account_id":"acct_…","stripe_charges_enabled":"1"}` менял получателя
 * всех платежей по картам мастерской. POST /api/stripe/connect и его маршрут статуса намеренно требуют
 * requireRole('owner'); это же действие становилось доступным менеджеру, и ни один экран не позволял его отменить.
 *
 * Сроки действия токенов Google и QuickBooks и gdrive_connected имеют тот же характер: записываются только
 * при обратных вызовах OAuth и обновлении токенов, читаются как подтверждение действующего подключения. Ни один код в
 * public/ не отправлял этих значений — страница настроек выводит их метками, а не
 * полями, поэтому отказ в записи ничего не меняет для продукта.
 */
const SETTINGS_NOT_PATCHABLE = new Set([
  'payment_callback_key',
  'shop_logo',
  'stripe_account_id', 'stripe_charges_enabled',
  'qbo_token_expires', 'gdrive_token_expires', 'gdrive_connected',
  'qbo_last_realm_id', 'qbo_company_name', 'qbo_needs_reconnect', 'qbo_last_sync_at', 'qbo_tax_item_id',
  'fee_presets', // only the validated, manager-only /api/fee-presets routes may write this
])
// Настройки, значение которых хранится как JSON-документ, а не скаляр. Расположены рядом с обработчиком изменений,
// поскольку этот список читает только ветвь обработки объектов ниже.
const JSON_SETTING_KEYS = new Set(['size_upcharges', 'service_pricing', 'price_book', 'reorder_snooze', 'onboarding_progress'])

export function applySettingsPatch(patch) {
  for (const [k, v] of Object.entries(patch || {})) {
    if (!SETTINGS_WRITABLE.has(k)) continue // полностью игнорировать неизвестные ключи
    if (SETTINGS_NOT_PATCHABLE.has(k)) continue // устанавливается маршрутом, подтверждающим факт, но не заявляется вручную
    if (SECRET_KEYS.includes(k) && String(v) === CLEAR_SECRET) { setSetting(k, ''); continue } // единственный способ удалить
    if (SECRET_KEYS.includes(k) && !String(v ?? '').trim()) continue // не очищать сохранённый секрет
    // Настройка в JSON может законно поступать в виде объекта — это её естественная форма,
    // именно её предполагают примеры настроек в docs/API.md и отправляет интеграция мастерской.
    // setSetting вызывает String(value), а String({}) даёт "[object Object]". Каждый читатель затем получает ошибку
    // JSON.parse и молча подставляет стандартное значение, так что PUT /api/settings отвечал
    // 200 на не состоявшееся изменение. Для size_upcharges это значит, что мастерская продолжает
    // начислять +$2.00 за 2XL, за который берёт +$3.00, во всех предложениях, счетах, PDF и экспортах,
    // имея успешный ответ. Вместо преобразования в строку выполняем сериализацию.
    if (JSON_SETTING_KEYS.has(k) && v !== null && typeof v === 'object') { setSetting(k, JSON.stringify(v)); continue }
    setSetting(k, v)
  }
}

/** Доплаты по размерам из настроек, при некорректном значении используются общие значения по умолчанию. */
export function getUpcharges() {
  try {
    const v = JSON.parse(getSettings().size_upcharges)
    return v && typeof v === 'object' ? v : DEFAULT_UPCHARGES
  } catch { return DEFAULT_UPCHARGES }
}

export function setSetting(key, value) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value ?? ''))
}

export function seedSettings({ newShop = false } = {}) {
  const dbh = getDb()
  // Один надёжный пакет, в том числе при инициализации мастерской внутри транзакции.
  dbh.exec('SAVEPOINT seed_settings')
  try {
    const insert = dbh.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
    for (const [k, v] of Object.entries(newShop ? { ...SETTING_DEFAULTS, ...NEW_SHOP_REGION } : SETTING_DEFAULTS)) insert.run(k, v)
    dbh.exec('RELEASE seed_settings')
  } catch (error) {
    try { dbh.exec('ROLLBACK TO seed_settings; RELEASE seed_settings') } catch { /* SQLite уже могла прервать транзакцию */ }
    throw error
  }
}

/* ---------- нумерация документов ---------- */

function nextNumber(table, column, prefix) {
  const row = get(`SELECT ${column} AS n FROM ${table} WHERE ${column} LIKE ? ORDER BY id DESC LIMIT 1`, `${prefix}-%`)
  const last = row ? parseInt(String(row.n).split('-').pop(), 10) : 1000
  // Однажды выданный номер больше не выдаётся. Чтение только самой новой сохранившейся строки приводило к тому,
  // что удаление последнего предложения передавало EST-1163 следующему клиентскому предложению — и всё ещё
  // ссылающееся на прежнее (письмо, магазин команды, собственные записи клиента)
  // теперь указывало на другой заказ. Максимальный выданный номер переживает строку.
  const key = `seq_${prefix}`
  const mark = Number(get('SELECT value FROM settings WHERE key = ?', key)?.value) || 0
  const next = Math.max(Number.isFinite(last) ? last : 1000, mark) + 1
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(next))
  return `${prefix}-${next}`
}

export const nextEstimateNumber = () => nextNumber('estimates', 'estimate_number', 'EST')
export const nextInvoiceNumber = () => nextNumber('invoices', 'invoice_number', 'INV')
export const nextJobNumber = () => nextNumber('jobs', 'job_number', 'JOB')

/* ---------- планирование ---------- */

/**
 * Добавить N рабочих дней к дате, пропуская субботу и воскресенье. Мастерские рассчитывают сроки в рабочих днях.
 */
export function addBusinessDays(from, days) {
  const d = new Date(`${String(from).slice(0, 10)}T12:00:00`)
  let left = Math.max(0, Number(days) || 0)
  while (left > 0) {
    d.setDate(d.getDate() + 1)
    if (d.getDay() !== 0 && d.getDay() !== 6) left--
  }
  // Локальные компоненты, а не toISOString: местный полдень соответствует ПРЕДЫДУЩЕМУ дню UTC восточнее UTC+12
  // (Окленд в летнее время), из-за чего каждый срок там наступал на день раньше.
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Рабочие дни между двумя датами, отрицательный результат, если `to` раньше `from`. */
export function businessDaysBetween(from, to) {
  // O(1) вместо изменения Date для каждого календарного дня. Прежний цикл считал среди дней после
  // `lo` до `hi` включительно те, которые приходятся на понедельник–пятницу. Каждая полная неделя даёт 5 дней,
  // остаток перебирается по индексу дня недели. На случайных парах подтверждено точное совпадение с перебором по дням.
  const a = new Date(`${String(from).slice(0, 10)}T12:00:00`)
  const b = new Date(`${String(to).slice(0, 10)}T12:00:00`)
  const sign = b < a ? -1 : 1
  const [lo, hi] = b < a ? [b, a] : [a, b]
  const days = Math.round((hi - lo) / 86400000)
  if (days <= 0) return 0
  const weeks = Math.floor(days / 7)
  let n = weeks * 5
  let dow = lo.getDay()
  for (let i = 0; i < days - weeks * 7; i++) {
    dow = (dow + 1) % 7
    if (dow !== 0 && dow !== 6) n++
  }
  return n * sign
}

/**
 * Реальный срок задания, ожидающего согласования: отсчёт начинается с согласования макета,
 * а не приёма заказа. Пока согласования нет, дата прогнозируется от сегодняшнего дня,
 * что соответствует условиям мастерских, но обычно не обеспечивается другими инструментами.
 */
export function scheduleFor(job) {
  const days = Number(job.turnaround_days) || 10
  // `slip` всегда вычисляется здесь, чтобы панель и страница задания не расходились
  // в оценке просрочки. Рабочие дни — единица расчёта срока изготовления,
  // календарные дни — то, что ощущает клиент; возвращаются оба значения.
  const withSlip = (o) => (job.due_date && o.due
    ? { ...o, slip: businessDaysBetween(job.due_date, o.due), slipCalendar: Math.round((new Date(`${o.due}T12:00:00`) - new Date(`${String(job.due_date).slice(0, 10)}T12:00:00`)) / 864e5) }
    : { ...o, slip: 0, slipCalendar: 0 })

  if (!job.approval_gated) return withSlip({ due: job.due_date, gated: false, projected: false, days })
  if (job.art_approved_at) {
    const approvedOn = localDateOf(job.art_approved_at)
    return withSlip({ due: addBusinessDays(approvedOn, days), gated: true, projected: false, days, approvedOn })
  }
  // Прогноз даты нужен только заданиям, ещё ожидающим согласования макета. Как только работа прошла
  // согласование, ограничение больше не действует; повторное прогнозирование от сегодняшнего дня создало бы
  // несуществующую просрочку.
  if (!AWAITING_APPROVAL.has(job.stage)) return withSlip({ due: job.due_date, gated: true, projected: false, days, stale: true })
  return withSlip({ due: addBusinessDays(todayIso(), days), gated: true, projected: true, days })
}

const AWAITING_APPROVAL = new Set(['new', 'art_approval'])

/* ---------- лента активности ---------- */

export function logActivity(type, description, { contact_id = null, job_id = null } = {}) {
  run('INSERT INTO activities (contact_id, job_id, type, description, created_at) VALUES (?, ?, ?, ?, ?)', contact_id, job_id, type, description, now())
}

/* ---------- денежные операции ---------- */

// Итоги поступают из общего модуля, также импортируемого браузером, поэтому число в редакторе
// предложения и число в счёте не могут разойтись.
export { computeTotals, lineAmount, lineQty, lineUpcharge, sizeTotal, sizeSummary, rollupSizes, garmentLines, SIZES, SIZE_KEY, sizeKeys } from '../public/js/shared/pricing.js'
import { DEFAULT_UPCHARGES, SIZE_KEY as UP_SIZE_KEY, setMoneyDigits, currencyDigits } from '../public/js/shared/pricing.js'
export { roundMoney, currencyDigits, moneyDigits } from '../public/js/shared/pricing.js'

// Точность денежных сумм соответствует валюте ТЕКУЩЕЙ мастерской (pricing.js currencyDigits): один процесс
// обслуживает много мастерских, поэтому настройка считывается при каждом вызове из БД текущего запроса,
// никогда не кэшируется между мастерскими. БД без строки (или ещё без таблицы настроек)
// возвращает 2, что соответствует прежнему поведению каждой мастерской.
setMoneyDigits(() => {
  try { return currencyDigits(get("SELECT value FROM settings WHERE key = 'currency'")?.value || 'USD') } catch { return 2 }
})
import { moneyFormatter, NEW_SHOP_REGION } from '../public/js/shared/format.js'

/**
 * Форматтер ТЕКУЩЕЙ мастерской: её валюта и локаль считываются при каждом вызове, чтобы изменение
 * в настройках действовало уже в следующем запросе. Это единственный способ преобразования
 * числа в денежную сумму в серверном коде: server.mjs, помощник, агент сайта, Slack, автоматизации и
 * механизм быстрого расчёта имели собственное `'$' + toLocaleString('en-US')`, из-за чего британская мастерская
 * выставляла счета в долларах.
 */
export const shopFormat = () => {
  const s = getSettings()
  return moneyFormatter({ currency: s.currency, locale: s.locale })
}

/**
 * Сохранить таблицу доплат, применяемую при расчёте группы позиций, в самих позициях.
 *
 * lineUpcharges() читает `item.size_upcharges`, если оно есть, иначе ТЕКУЩУЮ таблицу мастерской. Поэтому позиция
 * без снимка заново пересчитывает цену при каждом изменении обычной документированной настройки,
 * даже в документах, уже находящихся у клиента. sanitizeEstimateItems выполняет это с момента внедрения
 * фиксации, но защищает только два маршрута ручного редактирования; девять других записывающих путей
 * (повторный заказ, дублирование, автоматические расчёты, импорт CSV, API v1, раскладки принтов, быстрый расчёт,
 * агент сайта и помощник) сохраняли позиции без снимка. Автоматическое предложение на 300 футболок печатало
 * позиции на сумму $3,499.00 под собственным сохранённым итогом «Subtotal $3,369.00» после одного изменения доплаты,
 * а передача в QuickBooks затем бессрочно отклонялась — «lines total X but the invoice is Y» невозможно исправить
 * ни с одного экрана, так как изменившееся число не присутствует в счёте.
 *
 * Заполняет только пустое значение: документ, повторно сохранённый по несвязанной причине, не должен менять свои цены.
 */
export function freezeUpcharges(items, upcharges = getUpcharges()) {
  const snap = {}
  for (const [k, v] of Object.entries(upcharges || {})) {
    const key = String(k).trim().toUpperCase()
    const n = Number(v)
    if (UP_SIZE_KEY.test(key) && Number.isFinite(n) && n !== 0) snap[key] = n
  }
  return (items || []).map((it) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) return it
    if (it.size_upcharges != null) {
      // Вызывающая сторона не может отправить мусор в таблицу, по которой рассчитывается её собственная позиция.
      if (typeof it.size_upcharges !== 'object' || Array.isArray(it.size_upcharges)) {
        const { size_upcharges: _drop, ...rest } = it
        return rest
      }
      return it
    }
    if (!it.sizes || typeof it.sizes !== 'object' || Array.isArray(it.sizes) || !Object.keys(it.sizes).length) return it
    return { ...it, size_upcharges: snap }
  })
}

/**
 * Удалить историю доставки вебхуков за пределами срока хранения.
 *
 * Каждый исходящий вебхук записывает строку с полной полезной нагрузкой, и ранее они никогда не удалялись.
 * Мастерская с активным вебхуком Zapier бесконечно накапливала строки и тела запросов в файле SQLite,
 * который хранит и собственно бизнес-данные. Экран Developers показывает только последние 25.
 *
 * Возвращает число удалённых строк. `PSC_WEBHOOK_RETENTION_DAYS=0` полностью отключает очистку
 * для желающих хранить всё.
 */
// `??` использует резерв только при undefined/null, а `cp .env.example .env` — документированный первый шаг
// каждого варианта установки — задавал здесь ПУСТУЮ СТРОКУ. Number('') равно 0, а 0 означает «хранить
// всё», поэтому каждая установка по инструкции незаметно переключала срок хранения вебхуков с
// 30 дней на бессрочный в таблице, растущей с каждой исходящей доставкой. Пустое значение означает отсутствие настройки;
// явный "0" всё ещё означает хранить всё.
export function pruneWebhookDeliveries(days = Number(String(process.env.PSC_WEBHOOK_RETENTION_DAYS ?? '').trim() || 30)) {
  if (!Number.isFinite(days) || days <= 0) return 0
  const cutoff = new Date(Date.now() - days * 86400_000).toISOString().replace('T', ' ').slice(0, 19)
  // Никогда не удалять запись, доставка которой ещё повторяется: она не достигла конечного состояния.
  const r = run(`DELETE FROM webhook_deliveries WHERE created_at < ? AND status IN ('delivered','failed')`, cutoff)
  // Эта же ежедневная очистка удаляет данные из двух постоянно растущих кэшей: подтверждения идемпотентности API
  // (полное тело ответа на каждый Idempotency-Key; повтор спустя месяц по любым критериям считается новым запросом)
  // и результаты поиска поставщиков старше недели (устаревшие цены, которые нельзя использовать в предложениях). Любая из этих таблиц
  // может отсутствовать в БД, ни разу не использовавшей функцию.
  for (const [sql, arg] of [
    ['DELETE FROM api_create_receipts WHERE replace(substr(created_at, 1, 19), \'T\', \' \') < ?', new Date(Date.now() - 30 * 86400_000).toISOString().replace('T', ' ').slice(0, 19)],
    ['DELETE FROM blank_cache WHERE updated_at IS NOT NULL AND replace(substr(updated_at, 1, 19), \'T\', \' \') < ?', new Date(Date.now() - 7 * 86400_000).toISOString().replace('T', ' ').slice(0, 19)],
  ]) { try { run(sql, arg) } catch { /* таблица ещё не создана */ } }
  return Number(r?.changes || 0)
}

/**
 * Фактический статус счёта, вычисляемый в SQL.
 *
 * Сохранённый столбец `status` меняется только при записи счёта, но «просрочен» зависит
 * от календаря — счёт становится просроченным, пока его никто не трогает. Панель всегда вычисляла
 * деньги под риском по `due_date` динамически, а список счетов фильтровал по
 * сохранённому статусу, поэтому счёт, незаметно просрочивший оплату, попадал в итог панели,
 * но отсутствовал в Invoices → Overdue. Тот же приоритет, что у syncInvoiceStatus() ниже: оплата,
 * затем частичная оплата, затем просрочка. Передайте сегодняшнюю дату (YYYY-MM-DD) как параметр привязки.
 */
/**
 * Семь столбцов доски заданий и ЕДИНСТВЕННЫЕ допустимые значения `jobs.stage`.
 *
 * Список находился в server.mjs, который lib/automations.mjs не может импортировать из-за цикла, поэтому действие
 * автоматизации «Move the job to a stage» записывало произвольную строку из текстового поля. Задание
 * с неизвестным этапом исчезает с доски, хотя по-прежнему учитывается во всех подсчётах. Список находится
 * здесь, чтобы механизм, маршруты и конструктор использовали одни значения.
 */
export const JOB_STAGES = [
  { key: 'new', label: 'New' },
  { key: 'art_approval', label: 'Art Approval' },
  { key: 'prepress', label: 'Prepress' },
  { key: 'production', label: 'Production' },
  { key: 'qc', label: 'QC' },
  { key: 'shipping', label: 'Shipping' },
  { key: 'complete', label: 'Complete' },
]
export const JOB_STAGE_KEYS = JOB_STAGES.map((s) => s.key)
/** Задание 'complete' точно тогда, когда находится в столбце Complete. Четыре пути записи уже согласованы. */
export const statusForStage = (stage) => (stage === 'complete' ? 'complete' : 'active')

/**
 * Отметить дату фактической отправки задания при первом переходе в shipping или complete.
 *
 * jobs.ship_date существует с миграций v1, и долгое время НИЧТО его не записывало, поэтому ячейка DATE
 * упаковочного листа использовала день БРОНИРОВАНИЯ задания — устаревший на 70 дней в обычном
 * заказе, в документе, который подписывает принимающий груз сотрудник. Сначала дата стала записываться при
 * перетаскивании на доске, затем в POST /api/scan и POST /api/v1/jobs/:id/stage, а описание функции
 * утверждало, что она «вызывается всеми тремя, поэтому четвёртый путь записи не может забыть».
 *
 * Путей было пять. Действие `job.move` из lib/automations.mjs и doMoveJob из lib/assistant.mjs
 * писали `stage` напрямую и не отмечали дату: переход через автоматизацию печатал упаковочный лист с датой,
 * устаревшей на 72 дня, а «move JOB-1002 to shipping» в помощнике — на 122 дня. Ни один маршрут
 * или поле приложения не позволяет записать ship_date, значит, исправить это из интерфейса нельзя.
 *
 * Функция здесь, рядом со statusForStage, поскольку это ещё одно обязательное правило для любого записывающего этап,
 * и находится здесь по той же причине: действие автоматизации было одним из пяти путей изменения
 * этапа, забывшим и ТО правило. Функция в server.mjs недоступна двум пишущим путям в lib/.
 *
 * Отмечается лишь при первом пересечении: карточка, перетаскиваемая туда-обратно, или повторно отсканированный
 * на упаковочном столе лист не должны переписывать дату фактической отправки коробки.
 */
export function stampShipDate(job, stage) {
  if (stage !== 'shipping' && stage !== 'complete') return
  if (!job || job.ship_date) return
  run('UPDATE jobs SET ship_date = ? WHERE id = ?', todayIso(), job.id)
}

export const EFFECTIVE_STATUS_SQL = `(CASE
  WHEN i.status = 'void' THEN 'void'
  WHEN i.amount_paid >= i.amount_due - 0.005 THEN 'paid'
  WHEN i.due_date IS NOT NULL AND i.due_date != '' AND i.due_date < ? THEN 'overdue'
  WHEN i.amount_paid > 0 THEN 'partial'
  ELSE 'unpaid' END)`

/**
 * Теперь просрочка проверяется ДО частичной оплаты, изменяя группу частично оплаченного просроченного счёта;
 * раньше счёт оказывался в группе, которую невозможно было увидеть в нужном списке.
 *
 * На экране Invoices есть all / unpaid / overdue / partial / paid. Раньше 'partial' проверялся первым,
 * поэтому счёт с авансом и сроком оплаты три недели назад отображался как 'partial' и не попадал в Overdue,
 * хотя KPI суммы под риском и автоматический поиск для напоминаний, использующие
 * `status != 'paid' AND due_date < today`, учитывали его как просроченный. Панель сообщала о риске,
 * но ни один список не показывал соответствующий счёт.
 *
 * Именно просрочка требует действий. Аванс не делает просроченный счёт своевременным,
 * поэтому 'overdue' имеет приоритет, а строка показывает непогашенную сумму.
 */

/**
 * Сегодня в формате YYYY-MM-DD, используемом столбцом due_date, по календарю МАСТЕРСКОЙ.
 *
 * Раньше использовалась дата UTC, поэтому в 18:00 Калифорнии счёт со сроком сегодня отображался просроченным,
 * сроки оплаты сдвигались на день, а отправленное вечером задание датировалось завтра. Читается только одна строка
 * настроек (не getSettings), поскольку вызов выполняется внутри построчных циклов; форматтер зоны кэшируется в shop-time.
 */
export function shopTimezoneSetting() {
  let saved = ''
  try { saved = get("SELECT value FROM settings WHERE key = 'timezone'")?.value || '' } catch { saved = '' }
  return saved || requestZoneHint()
}
export const todayIso = () => isoInZone(shopTimezoneSetting())
/** Метка UTC локальной полуночи мастерской для `iso` — нижняя граница «с этой локальной даты» в столбце UTC. */
export const utcStartOfLocalDay = (iso) => utcStampOfLocalMidnight(shopTimezoneSetting(), iso)
/** Локальная дата мастерской через `n` дней от сегодняшнего дня (отрицательное = прошлое). Используйте привязку, а не SQL date('now'). */
export const isoDaysFrom = (n) => addDaysIso(todayIso(), n)
/**
 * Локальная календарная дата мастерской для сохранённой метки UTC ('YYYY-MM-DD HH:MM:SS', как записывает now()).
 * Отдельная дата передаётся без изменений — это уже календарная дата, а не момент времени.
 */
export function localDateOf(ts) {
  const s = String(ts || '')
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s)) return s.slice(0, 10)
  const at = new Date(s.replace(' ', 'T') + (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? '' : 'Z'))
  return Number.isFinite(at.getTime()) ? isoInZone(shopTimezoneSetting(), at) : s.slice(0, 10)
}

/** Пересчитать статус счёта по его платежам. Возвращает обновлённую строку. */
export function syncInvoiceStatus(invoiceId) {
  const inv = get('SELECT * FROM invoices WHERE id = ?', invoiceId)
  if (!inv) return null
  const paid = round2(get('SELECT COALESCE(SUM(amount), 0) AS p FROM payments WHERE invoice_id = ?', invoiceId).p)
  // Аннулированный счёт остаётся аннулированным: это бухгалтерская запись, а не непогашенное требование, и
  // поступивший по нему платёж не должен незаметно восстанавливать его.
  //
  // При этом деньги должны отображаться. Досрочный возврат без записи amount_paid означал, что строка
  // платежа могла существовать (учитываться в выручке за месяц и передаваться QuickBooks), а связанный счёт
  // показывал $0.00 оплачено, поэтому единственный документ, который смотрит человек, был единственным местом,
  // где оплата оставалась невидимой. Записываем сумму, оставляя статус.
  if (inv.status === 'void') {
    if (Math.abs(paid - (Number(inv.amount_paid) || 0)) > 0.005) {
      run('UPDATE invoices SET amount_paid = ? WHERE id = ?', paid, invoiceId)
      return get('SELECT * FROM invoices WHERE id = ?', invoiceId)
    }
    return inv
  }
  // Тот же приоритет, что у EFFECTIVE_STATUS_SQL — просрочка до частичной оплаты. Они должны совпадать, иначе
  // список и панель расходятся в оценке одного счёта, как уже случалось ранее.
  let status = 'unpaid'
  if (paid >= inv.amount_due - 0.005) status = 'paid'
  else if (inv.due_date && inv.due_date < todayIso()) status = 'overdue'
  else if (paid > 0) status = 'partial'
  // Выход из 'paid' снова активирует invoice.paid (paid_notified_at), чтобы погашение счёта повторно объявлялось.
  run('UPDATE invoices SET amount_paid = ?, status = ?, paid_at = ?, paid_notified_at = CASE WHEN ? THEN paid_notified_at ELSE NULL END WHERE id = ?',
    paid, status, status === 'paid' ? (inv.paid_at || now()) : null, status === 'paid' ? 1 : 0, invoiceId)
  return get('SELECT * FROM invoices WHERE id = ?', invoiceId)
}

seedSettings({ newShop: newDefaultShop })
