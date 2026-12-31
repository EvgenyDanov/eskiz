// Черновики подготовки документов, не проведённые первичные документы.
// Не использовать job_id/invoice_id как FK бизнес-документов: собственная
// идентичность источника остаётся в неизменяемом снимке, а старые процессы
// не должны считать этот черновик коммерческим или складским обязательством.
export function initCustomPrimaryDocumentSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS primary_document_drafts(
  id INTEGER PRIMARY KEY,
  draft_uid TEXT NOT NULL UNIQUE CHECK(length(draft_uid)=32),
  source_order_uid TEXT NOT NULL CHECK(length(source_order_uid)=32),
  author_key TEXT NOT NULL CHECK(length(author_key) BETWEEN 1 AND 80),
  kind TEXT NOT NULL CHECK(kind IN('upd1','upd2','torg12','act')),
  request_id TEXT NOT NULL CHECK(length(request_id)=36),
  request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
  source_hash TEXT NOT NULL CHECK(length(source_hash)=64),
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot) AND json_type(snapshot)='object'),
  created_at TEXT NOT NULL,
  UNIQUE(author_key,request_id),
  UNIQUE(source_order_uid,author_key,kind,source_hash)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS primary_document_drafts_source ON primary_document_drafts(source_order_uid,id DESC);
 CREATE TRIGGER IF NOT EXISTS primary_document_drafts_no_update BEFORE UPDATE ON primary_document_drafts
 BEGIN SELECT RAISE(ABORT,'Primary document drafts are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS primary_document_drafts_no_delete BEFORE DELETE ON primary_document_drafts
 BEGIN SELECT RAISE(ABORT,'Primary document drafts are immutable'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('primary-document-drafts-v1');
 `)}
