// Owner approval is an immutable per-role/version pairing of one current seller
// profile and one current invoice template. Revocation is an appended null event.
export function initCustomInvoicePrintSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS custom_invoice_print_policy_events(
  role_id TEXT NOT NULL CHECK(length(role_id)=36),
  revision INTEGER NOT NULL CHECK(revision>0),role_revision INTEGER NOT NULL CHECK(role_revision>0),
  seller_id TEXT,seller_version INTEGER,template_id TEXT,template_version INTEGER,
  actor_id INTEGER NOT NULL CHECK(actor_id>0),created_at TEXT NOT NULL,
  PRIMARY KEY(role_id,revision),
  CHECK((seller_id IS NULL AND seller_version IS NULL AND template_id IS NULL AND template_version IS NULL)
    OR (seller_id IS NOT NULL AND seller_version IS NOT NULL AND seller_version>0 AND template_id IS NOT NULL AND template_version IS NOT NULL AND template_version>0))
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_print_policy_append BEFORE INSERT ON custom_invoice_print_policy_events
 WHEN NEW.revision!=COALESCE((SELECT MAX(revision) FROM custom_invoice_print_policy_events WHERE role_id=NEW.role_id),0)+1
 BEGIN SELECT RAISE(ABORT,'Invoice print policy revision invalid'); END;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_print_policy_immutable BEFORE UPDATE ON custom_invoice_print_policy_events
 BEGIN SELECT RAISE(ABORT,'Invoice print policy history is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_print_policy_no_delete BEFORE DELETE ON custom_invoice_print_policy_events
 BEGIN SELECT RAISE(ABORT,'Invoice print policy history is immutable'); END;
 `)}
