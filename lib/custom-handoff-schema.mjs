// Only a new explicit owner dispatch may bind a custom recipient. The existing
// immutable dispatch itself remains canonical custody evidence, including rollback.
export function initCustomHandoffSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS handling_custom_recipient_proofs(
  dispatch_id INTEGER PRIMARY KEY REFERENCES handling_custody_events(id),
  receiver_id INTEGER NOT NULL CHECK(receiver_id>0),
  account_uid TEXT NOT NULL CHECK(length(account_uid)=36),
  owner_id INTEGER NOT NULL CHECK(owner_id>0)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS handling_custom_recipient_account ON handling_custom_recipient_proofs(account_uid,receiver_id,dispatch_id);
 CREATE TRIGGER IF NOT EXISTS handling_custom_recipient_guard BEFORE INSERT ON handling_custom_recipient_proofs
 WHEN NOT EXISTS(SELECT 1 FROM handling_custody_events d JOIN handling_custody_current c ON c.id=d.id
 WHERE d.id=NEW.dispatch_id AND d.kind='dispatch' AND d.receiver_id=NEW.receiver_id AND d.actor_id=NEW.owner_id)
 BEGIN SELECT RAISE(ABORT,'Handling custom recipient must match current explicit dispatch'); END;
 CREATE TRIGGER IF NOT EXISTS handling_custom_recipient_no_update BEFORE UPDATE ON handling_custom_recipient_proofs
 BEGIN SELECT RAISE(ABORT,'Handling custom recipient proof is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS handling_custom_recipient_no_delete BEFORE DELETE ON handling_custom_recipient_proofs
 BEGIN SELECT RAISE(ABORT,'Handling custom recipient proof is immutable'); END;
 `)
}
