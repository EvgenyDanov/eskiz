// Evidence of issuing one real canonical invoice through explicitly granted access.
// Do not use a job_id column: old draft guards treat it as a business dependency;
// the actual canonical invoice and link already permanently close their draft.
export function initCustomInvoiceIssueSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS custom_invoice_issue_receipts(
  order_uid TEXT PRIMARY KEY NOT NULL CHECK(length(order_uid)=32),
  buyer_uid TEXT NOT NULL CHECK(length(buyer_uid)=32),
  actor_uid TEXT NOT NULL CHECK(length(actor_uid)=36),actor_id INTEGER NOT NULL CHECK(actor_id>0),
  request_id TEXT NOT NULL CHECK(length(request_id)=36),request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
  invoice_id INTEGER NOT NULL CHECK(invoice_id>0),invoice_number TEXT NOT NULL,invoice_created_at TEXT NOT NULL,
  commercial_hash TEXT NOT NULL CHECK(length(commercial_hash)=64),
  UNIQUE(actor_uid,request_id),UNIQUE(invoice_id,invoice_number)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_issue_receipt_immutable BEFORE UPDATE ON custom_invoice_issue_receipts
 BEGIN SELECT RAISE(ABORT,'Invoice issue receipt is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_issue_receipt_no_delete BEFORE DELETE ON custom_invoice_issue_receipts
 BEGIN SELECT RAISE(ABORT,'Invoice issue receipt is immutable'); END;
 `)}
