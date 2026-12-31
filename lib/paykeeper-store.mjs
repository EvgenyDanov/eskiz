// Stored in the protected control database, never in ordinary tenant export/settings.
// Install state and payment-link receipts are durable across application upgrades/rollbacks.
// No provider passwords, secret or customer contact data are persisted here.
export function initPaykeeperStore(db){db.exec(`
 CREATE TABLE IF NOT EXISTS eskiz_paykeeper_modules(
  tenant_key INTEGER NOT NULL,tenant_slug TEXT NOT NULL,revision INTEGER NOT NULL,
  installed INTEGER NOT NULL CHECK(installed IN (0,1)),enabled INTEGER NOT NULL CHECK(enabled IN (0,1) AND enabled<=installed),
  actor INTEGER NOT NULL,recorded_at TEXT NOT NULL,PRIMARY KEY(tenant_key,tenant_slug,revision)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS eskiz_paykeeper_intents(
  tenant_key INTEGER NOT NULL,tenant_slug TEXT NOT NULL,order_uid TEXT NOT NULL,source_hash TEXT NOT NULL,
  invoice_number TEXT NOT NULL,total_minor INTEGER NOT NULL CHECK(total_minor>0),merchant_hash TEXT NOT NULL,
  external_order TEXT NOT NULL UNIQUE,external_client TEXT NOT NULL UNIQUE,actor INTEGER NOT NULL,created_at TEXT NOT NULL,
  PRIMARY KEY(tenant_key,tenant_slug,order_uid)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS eskiz_paykeeper_provider_ids(
  external_order TEXT PRIMARY KEY NOT NULL REFERENCES eskiz_paykeeper_intents(external_order),merchant_hash TEXT NOT NULL,provider_invoice TEXT NOT NULL,
  UNIQUE(merchant_hash,provider_invoice)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS eskiz_paykeeper_observations(
  observation_id INTEGER PRIMARY KEY AUTOINCREMENT,external_order TEXT NOT NULL REFERENCES eskiz_paykeeper_intents(external_order),
  result TEXT NOT NULL CHECK(result IN ('unknown','awaiting_payment','paid','expired','refunded','partial_refund')),
  provider_payment TEXT,checked_at TEXT NOT NULL,actor INTEGER
 ) STRICT;
 CREATE INDEX IF NOT EXISTS eskiz_paykeeper_observations_latest ON eskiz_paykeeper_observations(external_order,observation_id DESC);
 ${['modules','intents','provider_ids','observations'].map(t=>`CREATE TRIGGER IF NOT EXISTS eskiz_paykeeper_${t}_immutable_update BEFORE UPDATE ON eskiz_paykeeper_${t} BEGIN SELECT RAISE(ABORT,'PayKeeper evidence is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS eskiz_paykeeper_${t}_immutable_delete BEFORE DELETE ON eskiz_paykeeper_${t} BEGIN SELECT RAISE(ABORT,'PayKeeper evidence is immutable'); END;`).join('\n')}
 `)}
export const createPaykeeperStore=db=>{
 const now=()=>new Date().toISOString()
 const get=(q,...p)=>db.prepare(q).get(...p),run=(q,...p)=>db.prepare(q).run(...p)
 const keys=t=>[t.id,t.slug]
 const module=t=>get('SELECT * FROM eskiz_paykeeper_modules WHERE tenant_key=? AND tenant_slug=? ORDER BY revision DESC LIMIT 1',...keys(t))||{revision:0,installed:0,enabled:0}
 const intent=(t,uid)=>get('SELECT i.*,p.provider_invoice FROM eskiz_paykeeper_intents i LEFT JOIN eskiz_paykeeper_provider_ids p ON p.external_order=i.external_order WHERE i.tenant_key=? AND i.tenant_slug=? AND i.order_uid=?',...keys(t),uid)
 return {module,intent,
  change(t,expected,installed,enabled,actor){return run(`INSERT INTO eskiz_paykeeper_modules(tenant_key,tenant_slug,revision,installed,enabled,actor,recorded_at) SELECT ?,?,?,?,?,?,? WHERE ?=COALESCE((SELECT MAX(revision) FROM eskiz_paykeeper_modules WHERE tenant_key=? AND tenant_slug=?),0)`,...keys(t),expected+1,+installed,+enabled,actor,now(),expected,...keys(t)).changes===1},
  reserve(t,r){return run('INSERT OR IGNORE INTO eskiz_paykeeper_intents VALUES(?,?,?,?,?,?,?,?,?,?,?)',...keys(t),r.order_uid,r.source_hash,r.invoice_number,r.total_minor,r.merchant_hash,r.external_order,r.external_client,r.actor,now()).changes===1},
  assignProvider(row,provider){run('INSERT INTO eskiz_paykeeper_provider_ids VALUES(?,?,?)',row.external_order,row.merchant_hash,provider)},
  tenantByExternal(order){return get('SELECT tenant_key,tenant_slug FROM eskiz_paykeeper_intents WHERE external_order=?',order)},
  merchantCompatible(t,merchant){return !get('SELECT 1 FROM eskiz_paykeeper_intents WHERE tenant_key=? AND tenant_slug=? AND merchant_hash<>? LIMIT 1',...keys(t),merchant)},
  byExternal(t,order){return get('SELECT i.*,p.provider_invoice FROM eskiz_paykeeper_intents i LEFT JOIN eskiz_paykeeper_provider_ids p ON p.external_order=i.external_order WHERE i.tenant_key=? AND i.tenant_slug=? AND i.external_order=?',...keys(t),order)},
  observe(row,result,actor){run('INSERT INTO eskiz_paykeeper_observations(external_order,result,provider_payment,checked_at,actor) VALUES(?,?,?,?,?)',row.external_order,result.state,result.payment??null,now(),actor??null)},
  latest(row){return get('SELECT result,provider_payment,checked_at FROM eskiz_paykeeper_observations WHERE external_order=? ORDER BY observation_id DESC LIMIT 1',row.external_order)},
  count(t){return get(`SELECT count(*) n FROM eskiz_paykeeper_intents i WHERE tenant_key=? AND tenant_slug=? AND COALESCE((SELECT result FROM eskiz_paykeeper_observations o WHERE o.external_order=i.external_order ORDER BY observation_id DESC LIMIT 1),'unknown') NOT IN ('expired','refunded','paid')`,...keys(t)).n}
 }
}
