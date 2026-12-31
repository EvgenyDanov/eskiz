export function initDocumentFormSchema(db) {
 db.exec(`
 CREATE TABLE IF NOT EXISTS document_seller_versions (
  profile_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot)), created_at TEXT NOT NULL, actor_id INTEGER,
  PRIMARY KEY(profile_id,version)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS document_template_versions (
  template_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
  form_type TEXT NOT NULL CHECK(form_type='payment_invoice'),
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot)), created_at TEXT NOT NULL, actor_id INTEGER,
  PRIMARY KEY(template_id,version)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS invoice_print_forms (
  id TEXT PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE, created_at TEXT NOT NULL, actor_id INTEGER,
  fingerprint TEXT NOT NULL, snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
  UNIQUE(invoice_id,fingerprint)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS invoice_print_forms_invoice ON invoice_print_forms(invoice_id,created_at);
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('document-forms-v1');
 `)
 // Documents are append-only. A later template edit is a new revision, even for an old invoice.
 for(const table of ['document_seller_versions','document_template_versions','invoice_print_forms']){
   db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_immutable_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'document revision immutable'); END;
    ${table==='invoice_print_forms'?'':`CREATE TRIGGER IF NOT EXISTS ${table}_immutable_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'document revision immutable'); END;`}`)
 }
}
