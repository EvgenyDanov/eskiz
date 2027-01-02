// Stable contact identity and explicitly owner-managed sales responsibility.
// Existing contacts are only given an identity; no assignments are inferred.
export function initCustomSalesContactsSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS sales_contact_identities(
   contact_id INTEGER PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
   contact_uid TEXT NOT NULL UNIQUE CHECK(length(contact_uid)=32 AND contact_uid NOT GLOB '*[^0-9a-f]*')
 ) STRICT;
 CREATE TABLE IF NOT EXISTS sales_contact_responsibility(
   contact_uid TEXT PRIMARY KEY REFERENCES sales_contact_identities(contact_uid) ON DELETE CASCADE,
   revision INTEGER NOT NULL CHECK(revision>0),member_id INTEGER,member_uid TEXT,
   department_code TEXT,actor_id INTEGER NOT NULL CHECK(actor_id>0),actor_name TEXT NOT NULL,changed_at TEXT NOT NULL,
   CHECK((member_id IS NULL AND member_uid IS NULL) OR (member_id IS NOT NULL AND member_uid IS NOT NULL AND member_id>0 AND length(member_uid)=36))
 ) STRICT;
 CREATE INDEX IF NOT EXISTS sales_contact_responsibility_member ON sales_contact_responsibility(member_uid,member_id);
 CREATE INDEX IF NOT EXISTS sales_contact_responsibility_department ON sales_contact_responsibility(department_code);
 CREATE TABLE IF NOT EXISTS sales_contact_responsibility_events(
   contact_uid TEXT NOT NULL,revision INTEGER NOT NULL,member_id INTEGER,member_uid TEXT,department_code TEXT,
   actor_id INTEGER NOT NULL,actor_name TEXT NOT NULL,changed_at TEXT NOT NULL,PRIMARY KEY(contact_uid,revision)
 ) STRICT;
 -- Request receipts deliberately outlive a deleted contact, so an old retry cannot
 -- create a replacement record. No FK to a mutable/deletable business object.
 CREATE TABLE IF NOT EXISTS custom_sales_contact_creations(
  request_id TEXT PRIMARY KEY NOT NULL CHECK(length(request_id) BETWEEN 16 AND 120),
  member_id INTEGER NOT NULL CHECK(member_id>0),member_uid TEXT NOT NULL CHECK(length(member_uid)=36),
  contact_uid TEXT NOT NULL UNIQUE CHECK(length(contact_uid)=32 AND contact_uid NOT GLOB '*[^0-9a-f]*'),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
  created_at TEXT NOT NULL
 ) STRICT;
 -- Full order form quick-create receipts survive contact deletion and normal cache pruning.
 CREATE TABLE IF NOT EXISTS order_inline_contact_receipts(
  principal TEXT NOT NULL CHECK(length(principal) BETWEEN 1 AND 120),
  key_sha256 TEXT NOT NULL CHECK(length(key_sha256)=64 AND key_sha256 NOT GLOB '*[^0-9a-f]*'),
  request_sha256 TEXT NOT NULL CHECK(length(request_sha256)=64 AND request_sha256 NOT GLOB '*[^0-9a-f]*'),
  contact_id INTEGER NOT NULL CHECK(contact_id>0),
  contact_uid TEXT NOT NULL UNIQUE CHECK(length(contact_uid)=32 AND contact_uid NOT GLOB '*[^0-9a-f]*'),
  created_at TEXT NOT NULL,
  PRIMARY KEY(principal,key_sha256)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS order_inline_contact_receipt_proof BEFORE INSERT ON order_inline_contact_receipts
 WHEN NOT EXISTS(SELECT 1 FROM sales_contact_identities WHERE contact_id=NEW.contact_id AND contact_uid=NEW.contact_uid)
 BEGIN SELECT RAISE(ABORT,'inline contact receipt identity must match'); END;
 CREATE TRIGGER IF NOT EXISTS order_inline_contact_receipt_no_update BEFORE UPDATE ON order_inline_contact_receipts
 BEGIN SELECT RAISE(ABORT,'inline contact receipt is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS order_inline_contact_receipt_no_delete BEFORE DELETE ON order_inline_contact_receipts
 BEGIN SELECT RAISE(ABORT,'inline contact receipt is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS custom_sales_contact_creation_proof BEFORE INSERT ON custom_sales_contact_creations
 WHEN NOT EXISTS(SELECT 1 FROM sales_contact_identities i JOIN sales_contact_responsibility r ON r.contact_uid=i.contact_uid
 WHERE i.contact_uid=NEW.contact_uid AND r.revision=1 AND r.member_id=NEW.member_id AND r.member_uid=NEW.member_uid
 AND r.actor_id=NEW.member_id AND r.department_code IS NULL)
 BEGIN SELECT RAISE(ABORT,'contact creation must match its initial self responsibility'); END;
 CREATE TRIGGER IF NOT EXISTS custom_sales_contact_creation_immutable BEFORE UPDATE ON custom_sales_contact_creations
 BEGIN SELECT RAISE(ABORT,'contact creation receipt is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS custom_sales_contact_creation_no_delete BEFORE DELETE ON custom_sales_contact_creations
 BEGIN SELECT RAISE(ABORT,'contact creation receipt is immutable'); END;
 INSERT INTO sales_contact_identities(contact_id,contact_uid)
 SELECT c.id,lower(hex(randomblob(16))) FROM contacts c
 WHERE NOT EXISTS(SELECT 1 FROM sales_contact_identities i WHERE i.contact_id=c.id);
 CREATE TRIGGER IF NOT EXISTS sales_contact_identity_create AFTER INSERT ON contacts
 BEGIN INSERT INTO sales_contact_identities VALUES(NEW.id,lower(hex(randomblob(16)))); END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_id_immutable BEFORE UPDATE OF id ON contacts
 WHEN NEW.id IS NOT OLD.id AND EXISTS(SELECT 1 FROM sales_contact_identities WHERE contact_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'sales contact id is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_identity_immutable BEFORE UPDATE ON sales_contact_identities
 BEGIN SELECT RAISE(ABORT,'sales contact identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_identity_delete AFTER DELETE ON contacts
 BEGIN DELETE FROM sales_contact_identities WHERE contact_id=OLD.id; END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_identity_no_delete BEFORE DELETE ON sales_contact_identities
 WHEN EXISTS(SELECT 1 FROM contacts WHERE id=OLD.contact_id)
 BEGIN SELECT RAISE(ABORT,'sales contact identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_responsibility_first BEFORE INSERT ON sales_contact_responsibility
 WHEN NEW.revision!=1 OR NOT EXISTS(SELECT 1 FROM sales_contact_identities WHERE contact_uid=NEW.contact_uid)
 BEGIN SELECT RAISE(ABORT,'invalid sales contact responsibility revision'); END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_responsibility_revision BEFORE UPDATE ON sales_contact_responsibility
 WHEN NEW.contact_uid!=OLD.contact_uid OR NEW.revision!=OLD.revision+1
 BEGIN SELECT RAISE(ABORT,'invalid sales contact responsibility revision'); END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_responsibility_no_delete BEFORE DELETE ON sales_contact_responsibility
 WHEN EXISTS(SELECT 1 FROM sales_contact_identities WHERE contact_uid=OLD.contact_uid)
 BEGIN SELECT RAISE(ABORT,'sales contact responsibility must be reassigned'); END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_responsibility_cleanup AFTER DELETE ON sales_contact_identities
 BEGIN DELETE FROM sales_contact_responsibility WHERE contact_uid=OLD.contact_uid; END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_responsibility_first_event AFTER INSERT ON sales_contact_responsibility
 BEGIN INSERT INTO sales_contact_responsibility_events VALUES(NEW.contact_uid,NEW.revision,NEW.member_id,NEW.member_uid,NEW.department_code,NEW.actor_id,NEW.actor_name,NEW.changed_at); END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_responsibility_event AFTER UPDATE ON sales_contact_responsibility
 BEGIN INSERT INTO sales_contact_responsibility_events VALUES(NEW.contact_uid,NEW.revision,NEW.member_id,NEW.member_uid,NEW.department_code,NEW.actor_id,NEW.actor_name,NEW.changed_at); END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_responsibility_event_immutable BEFORE UPDATE ON sales_contact_responsibility_events
 BEGIN SELECT RAISE(ABORT,'sales contact responsibility history is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS sales_contact_responsibility_event_no_delete BEFORE DELETE ON sales_contact_responsibility_events
 BEGIN SELECT RAISE(ABORT,'sales contact responsibility history is immutable'); END;
 `)
}
