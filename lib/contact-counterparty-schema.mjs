// Additive, tenant-local records for imported counterparty identity and source requisites.
// Only the manager-only detail endpoint reads requisites. Contact deletion removes them.
export function initContactCounterpartySchema(db) {
 db.exec(`
 CREATE TABLE IF NOT EXISTS contact_counterparty_details (
  contact_id INTEGER PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
  inn TEXT NOT NULL DEFAULT '', kpp TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL CHECK(json_valid(details)),
  imported_at TEXT NOT NULL, actor_id INTEGER
 ) STRICT;
 CREATE INDEX IF NOT EXISTS contact_counterparty_inn ON contact_counterparty_details(inn,kpp);
 CREATE TABLE IF NOT EXISTS contact_counterparty_identity (
  uuid_hash TEXT PRIMARY KEY NOT NULL CHECK(length(uuid_hash)=64),
  external_hash TEXT UNIQUE CHECK(external_hash IS NULL OR length(external_hash)=64),
  contact_id INTEGER UNIQUE REFERENCES contacts(id) ON DELETE SET NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS contact_counterparty_import_receipts (
  request_id TEXT PRIMARY KEY NOT NULL,
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  created INTEGER NOT NULL CHECK(created BETWEEN 1 AND 500),
  created_at TEXT NOT NULL, actor_id INTEGER
 ) STRICT;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('contact-counterparty-import-v1');
 `)
}
