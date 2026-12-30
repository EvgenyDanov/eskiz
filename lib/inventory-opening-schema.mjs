// Reviewed initial counts are immutable audit receipts over ordinary inventory documents.
export function initInventoryOpeningImportSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS inventory_opening_imports (
  request_id TEXT PRIMARY KEY NOT NULL CHECK(length(request_id)=36),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
  review_sha256 TEXT NOT NULL CHECK(length(review_sha256)=64),
  actor_id INTEGER,actor TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,
  result TEXT NOT NULL CHECK(json_valid(result) AND json_type(result)='object'),
  audit_rows TEXT NOT NULL CHECK(json_valid(audit_rows) AND json_type(audit_rows)='array')
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS inventory_opening_import_no_update BEFORE UPDATE ON inventory_opening_imports BEGIN SELECT RAISE(ABORT,'Opening import receipt is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS inventory_opening_import_no_delete BEFORE DELETE ON inventory_opening_imports BEGIN SELECT RAISE(ABORT,'Opening import receipt is immutable'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('inventory-opening-import-v1');
 `)
}
