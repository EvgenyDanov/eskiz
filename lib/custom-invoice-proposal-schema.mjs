// A proposal is not an invoice: no FK to invoices/jobs, no amount_due or payment fields.
// Evidence survives deletion of a business object, exactly like immutable creation receipts.
export function initCustomInvoiceProposalSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS custom_invoice_price_proposals(
  id INTEGER PRIMARY KEY,proposal_uid TEXT NOT NULL UNIQUE CHECK(length(proposal_uid)=32),
  order_uid TEXT NOT NULL CHECK(length(order_uid)=32),author_uid TEXT NOT NULL CHECK(length(author_uid)=36),
  author_id INTEGER NOT NULL CHECK(author_id>0),author_name TEXT NOT NULL CHECK(length(author_name)<=250),request_id TEXT NOT NULL CHECK(length(request_id)=36),
  request_hash TEXT NOT NULL CHECK(length(request_hash)=64),source_hash TEXT NOT NULL CHECK(length(source_hash)=64),
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot) AND json_type(snapshot)='object'),created_at TEXT NOT NULL,
  UNIQUE(author_uid,request_id)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS custom_invoice_price_proposals_order ON custom_invoice_price_proposals(order_uid,id DESC);
 CREATE TRIGGER IF NOT EXISTS custom_invoice_price_proposals_immutable BEFORE UPDATE ON custom_invoice_price_proposals
 BEGIN SELECT RAISE(ABORT,'Price proposals are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_price_proposals_no_delete BEFORE DELETE ON custom_invoice_price_proposals
 BEGIN SELECT RAISE(ABORT,'Price proposals are immutable'); END;
 CREATE TABLE IF NOT EXISTS custom_invoice_price_reviews(
  proposal_uid TEXT PRIMARY KEY REFERENCES custom_invoice_price_proposals(proposal_uid),
  actor_id INTEGER NOT NULL CHECK(actor_id>0),decision TEXT NOT NULL CHECK(decision IN('reviewed_internal','returned')),
  created_at TEXT NOT NULL
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_price_reviews_immutable BEFORE UPDATE ON custom_invoice_price_reviews
 BEGIN SELECT RAISE(ABORT,'Price reviews are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_price_reviews_no_delete BEFORE DELETE ON custom_invoice_price_reviews
 BEGIN SELECT RAISE(ABORT,'Price reviews are immutable'); END;
 -- A durable version detects a change and return to the same value even under an older binary.
 CREATE TABLE IF NOT EXISTS custom_invoice_proposal_currency_version(
  id INTEGER PRIMARY KEY CHECK(id=1),revision TEXT NOT NULL CHECK(length(revision)=32)
 ) STRICT;
 INSERT OR IGNORE INTO custom_invoice_proposal_currency_version VALUES(1,lower(hex(randomblob(16))));
 CREATE TRIGGER IF NOT EXISTS custom_invoice_proposal_currency_insert AFTER INSERT ON settings WHEN NEW.key='currency'
 BEGIN UPDATE custom_invoice_proposal_currency_version SET revision=lower(hex(randomblob(16))) WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_proposal_currency_update AFTER UPDATE ON settings WHEN (NEW.key='currency' OR OLD.key='currency') AND (NEW.key IS NOT OLD.key OR NEW.value IS NOT OLD.value)
 BEGIN UPDATE custom_invoice_proposal_currency_version SET revision=lower(hex(randomblob(16))) WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_proposal_currency_delete AFTER DELETE ON settings WHEN OLD.key='currency'
 BEGIN UPDATE custom_invoice_proposal_currency_version SET revision=lower(hex(randomblob(16))) WHERE id=1; END;
 CREATE TABLE IF NOT EXISTS custom_invoice_proposal_contact_versions(
  contact_uid TEXT PRIMARY KEY REFERENCES sales_contact_identities(contact_uid) ON DELETE CASCADE,
  revision TEXT NOT NULL CHECK(length(revision)=32)
 ) STRICT;
 INSERT OR IGNORE INTO custom_invoice_proposal_contact_versions SELECT contact_uid,lower(hex(randomblob(16))) FROM sales_contact_identities;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_proposal_contact_insert AFTER INSERT ON sales_contact_identities
 BEGIN INSERT INTO custom_invoice_proposal_contact_versions VALUES(NEW.contact_uid,lower(hex(randomblob(16)))); END;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_proposal_contact_update AFTER UPDATE ON contacts
 BEGIN UPDATE custom_invoice_proposal_contact_versions SET revision=lower(hex(randomblob(16))) WHERE contact_uid=(SELECT contact_uid FROM sales_contact_identities WHERE contact_id=NEW.id); END;
 CREATE TRIGGER IF NOT EXISTS custom_invoice_proposal_contact_delete AFTER DELETE ON sales_contact_identities
 BEGIN DELETE FROM custom_invoice_proposal_contact_versions WHERE contact_uid=OLD.contact_uid; END;
 `)}
