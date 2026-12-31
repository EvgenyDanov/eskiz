// Private per-customer channel records are kept separate from contacts.* projections (exports,
// customer portal, tracking, imports, integration API). Every customer gets a new identity token.
// Even if SQLite reuses a deleted numeric contact ID, the old editor cannot write into its successor.
export function initContactChannelsSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS contact_channels(
  contact_id INTEGER PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
  revision TEXT NOT NULL CHECK(length(revision)=32),
  profiles TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(profiles) AND json_type(profiles)='array'),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 ) STRICT;
 INSERT OR IGNORE INTO contact_channels(contact_id,revision)
  SELECT id,lower(hex(randomblob(16))) FROM contacts;
 CREATE TRIGGER IF NOT EXISTS contact_channels_new_contact AFTER INSERT ON contacts
 BEGIN INSERT INTO contact_channels(contact_id,revision) VALUES(NEW.id,lower(hex(randomblob(16)))); END;
 -- Keep the shared channel revision current even when a legacy contact editor changes
 -- only email/phone, including an older binary after rollback.
 CREATE TRIGGER IF NOT EXISTS contact_channels_address_revision AFTER UPDATE OF email,phone ON contacts
 WHEN NEW.email IS NOT OLD.email OR NEW.phone IS NOT OLD.phone
 BEGIN UPDATE contact_channels SET revision=lower(hex(randomblob(16))),updated_at=CURRENT_TIMESTAMP WHERE contact_id=NEW.id; END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('contact-channels-v1');`)
}
