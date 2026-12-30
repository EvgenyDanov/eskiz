// Stable contact generation prevents a deleted numeric SQLite contact ID
// being mistaken for the same supplier if later reused.
export function initProcurementCounterpartySchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS procurement_contact_generation(
 contact_id INTEGER PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
 generation TEXT NOT NULL UNIQUE CHECK(length(generation)=32)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS procurement_counterparties(
 order_uid TEXT PRIMARY KEY REFERENCES procurement_orders(uid) ON DELETE RESTRICT,
 contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
 source_contact_id INTEGER NOT NULL CHECK(source_contact_id>0),
 contact_generation TEXT NOT NULL CHECK(length(contact_generation)=32),
 identity_sha256 TEXT NOT NULL CHECK(length(identity_sha256)=64),
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 512),
 company TEXT NOT NULL CHECK(length(company)<=512),
 actor_id INTEGER,created_at TEXT NOT NULL,
 CHECK(contact_id IS NULL OR contact_id=source_contact_id)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS procurement_counterparty_contact ON procurement_counterparties(contact_id);
 CREATE TRIGGER IF NOT EXISTS procurement_contact_generation_no_update BEFORE UPDATE ON procurement_contact_generation
 BEGIN SELECT RAISE(ABORT,'Contact generation is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS procurement_counterparty_insert BEFORE INSERT ON procurement_counterparties WHEN
 NEW.contact_id IS NULL OR NOT EXISTS(SELECT 1 FROM procurement_contact_generation g JOIN contacts c ON c.id=g.contact_id
 WHERE g.contact_id=NEW.contact_id AND g.generation=NEW.contact_generation AND c.name=NEW.name AND coalesce(c.company,'')=NEW.company)
 BEGIN SELECT RAISE(ABORT,'Supplier contact generation or snapshot mismatch'); END;
 CREATE TRIGGER IF NOT EXISTS procurement_counterparty_update_guard BEFORE UPDATE ON procurement_counterparties WHEN
 OLD.contact_id IS NULL OR NEW.contact_id IS NOT NULL OR OLD.order_uid!=NEW.order_uid
 OR OLD.source_contact_id!=NEW.source_contact_id OR OLD.contact_generation!=NEW.contact_generation
 OR OLD.identity_sha256!=NEW.identity_sha256 OR OLD.name!=NEW.name OR OLD.company!=NEW.company
 OR OLD.actor_id IS NOT NEW.actor_id OR OLD.created_at!=NEW.created_at
 BEGIN SELECT RAISE(ABORT,'Supplier snapshot is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS procurement_counterparty_no_delete BEFORE DELETE ON procurement_counterparties
 BEGIN SELECT RAISE(ABORT,'Supplier snapshot is immutable'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('procurement-counterparty-v1');
 `)
 // Standalone schema tests may initialize the procurement slice without the
 // legacy contacts table. Real tenant initialization always creates it first.
 if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='contacts'").get())db.exec(`
 INSERT OR IGNORE INTO procurement_contact_generation(contact_id,generation) SELECT id,lower(hex(randomblob(16))) FROM contacts;
 CREATE TRIGGER IF NOT EXISTS procurement_contact_generation_create AFTER INSERT ON contacts
 BEGIN INSERT INTO procurement_contact_generation(contact_id,generation) VALUES(NEW.id,lower(hex(randomblob(16)))); END;
 `)
}
