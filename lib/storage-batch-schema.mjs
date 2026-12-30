// A batch receipt records the exact reviewed address identities created by one manager.
export function initStorageBatchSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS storage_location_batches (
  request_id TEXT PRIMARY KEY NOT NULL CHECK(length(request_id)=36),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  preview_sha256 TEXT NOT NULL CHECK(length(preview_sha256)=64),
  actor_id INTEGER,actor TEXT NOT NULL,created_at TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(json_valid(scope) AND json_type(scope)='object'),
  result TEXT NOT NULL CHECK(json_valid(result) AND json_type(result)='object')
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS storage_batch_no_update BEFORE UPDATE ON storage_location_batches BEGIN SELECT RAISE(ABORT,'Storage location batches are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS storage_batch_no_delete BEFORE DELETE ON storage_location_batches BEGIN SELECT RAISE(ABORT,'Storage location batches are immutable'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('storage-location-batch-v1');
 `)
}
