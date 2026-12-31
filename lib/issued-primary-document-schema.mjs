// Local register of immutable, numbered paper UPD forms prepared for signing.
// This records a member's explicit transfer assertion, not a financial or stock posting.
// No legacy job_id/invoice_id FK-style columns: old apps must not guess business effects.
export function initIssuedPrimaryDocumentSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS issued_primary_documents(
  id INTEGER PRIMARY KEY,
  document_uid TEXT NOT NULL UNIQUE CHECK(length(document_uid)=32),
  source_order_uid TEXT NOT NULL UNIQUE CHECK(length(source_order_uid)=32),
  source_contact_uid TEXT NOT NULL CHECK(length(source_contact_uid)=32),
  source_hash TEXT NOT NULL CHECK(length(source_hash)=64),
  seller_inn TEXT NOT NULL CHECK(length(seller_inn) IN (10,12)),
  document_type TEXT NOT NULL CHECK(document_type='upd'),
  document_year INTEGER NOT NULL CHECK(document_year>=2026),
  sequence INTEGER NOT NULL CHECK(sequence BETWEEN 1 AND 999999),
  document_number TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('upd1','upd2')),
  document_date TEXT NOT NULL,transfer_date TEXT NOT NULL,
  actor_key TEXT NOT NULL CHECK(length(actor_key) BETWEEN 1 AND 80),actor_id INTEGER NOT NULL CHECK(actor_id>0),
  request_id TEXT NOT NULL CHECK(length(request_id)=36),request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot) AND json_type(snapshot)='object'),snapshot_hash TEXT NOT NULL CHECK(length(snapshot_hash)=64),
  created_at TEXT NOT NULL,
  UNIQUE(seller_inn,document_type,document_year,sequence),UNIQUE(seller_inn,document_type,document_year,document_number),
  UNIQUE(actor_key,request_id)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS issued_primary_documents_year ON issued_primary_documents(seller_inn,document_type,document_year,sequence DESC);
 CREATE TRIGGER IF NOT EXISTS issued_primary_documents_no_update BEFORE UPDATE ON issued_primary_documents
 BEGIN SELECT RAISE(ABORT,'Prepared primary documents are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS issued_primary_documents_no_delete BEFORE DELETE ON issued_primary_documents
 BEGIN SELECT RAISE(ABORT,'Prepared primary documents are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS issued_primary_documents_keep_source_order BEFORE DELETE ON jobs
 WHEN EXISTS(SELECT 1 FROM issued_primary_documents p JOIN sales_order_identities oi ON oi.order_uid=p.source_order_uid WHERE oi.job_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'Prepared UPD history must retain its source order'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('issued-primary-documents-paper-upd-v1');
 `)}
