// Canonical quarantine command/receipt is authoritative; this immutable proof
// records the stable custom account, not an inferred legacy manager role.
export function initCustomDefectSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS quarantine_custom_accept_proofs(
  command_id INTEGER PRIMARY KEY REFERENCES quarantine_commands(id),
  actor_id INTEGER NOT NULL CHECK(actor_id>0),
  account_uid TEXT NOT NULL CHECK(length(account_uid)=36)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS quarantine_custom_accept_guard BEFORE INSERT ON quarantine_custom_accept_proofs
 WHEN NOT EXISTS(SELECT 1 FROM quarantine_commands c JOIN quarantine_current q ON q.command_id=c.id JOIN quarantine_receipts r ON r.command_id=c.id
 WHERE c.id=NEW.command_id AND c.kind='accept' AND c.actor_id=NEW.actor_id AND q.status='quarantine')
 BEGIN SELECT RAISE(ABORT,'Custom acceptance proof must match current confirmed quarantine command'); END;
 CREATE TRIGGER IF NOT EXISTS quarantine_custom_accept_no_update BEFORE UPDATE ON quarantine_custom_accept_proofs
 BEGIN SELECT RAISE(ABORT,'Custom acceptance proof is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS quarantine_custom_accept_no_delete BEFORE DELETE ON quarantine_custom_accept_proofs
 BEGIN SELECT RAISE(ABORT,'Custom acceptance proof is immutable'); END;
 `)
}
