import {initStorageCountReportSchema} from './storage-count-report-schema.mjs'
export function initStorageCountSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS storage_counts (
 request_id TEXT PRIMARY KEY NOT NULL CHECK(length(request_id)=36),
 location_uid TEXT NOT NULL REFERENCES storage_locations(uid),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 preview_sha256 TEXT NOT NULL CHECK(length(preview_sha256)=64),
 actor_id INTEGER,actor TEXT NOT NULL,created_at TEXT NOT NULL,
 result TEXT NOT NULL CHECK(json_valid(result) AND json_type(result)='object')
 ) STRICT;
 CREATE INDEX IF NOT EXISTS storage_counts_cell ON storage_counts(location_uid,created_at);
 CREATE TRIGGER IF NOT EXISTS storage_counts_no_update BEFORE UPDATE ON storage_counts BEGIN SELECT RAISE(ABORT,'Storage count receipts are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS storage_counts_no_delete BEFORE DELETE ON storage_counts BEGIN SELECT RAISE(ABORT,'Storage count receipts are immutable'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('storage-cycle-count-v1');
 `);initStorageCountReportSchema(db)}
