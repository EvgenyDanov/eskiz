// Stable custom account and reviewed request are attached to the existing
// immutable canonical replacement link. No second demand or stock ledger.
export function initCustomDefectReplacementSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS quarantine_custom_replacement_proofs(
  replacement_id INTEGER PRIMARY KEY REFERENCES quarantine_replacements(id),
  actor_id INTEGER NOT NULL CHECK(actor_id>0),
  account_uid TEXT NOT NULL CHECK(length(account_uid)=36),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND request_fingerprint NOT GLOB '*[^0-9a-f]*')
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS quarantine_custom_replacement_guard BEFORE INSERT ON quarantine_custom_replacement_proofs
 WHEN NOT EXISTS(SELECT 1 FROM quarantine_replacements r JOIN production_demand_events e ON e.demand_id=r.replacement_demand_id AND e.action='created'
 WHERE r.id=NEW.replacement_id AND r.actor_id=NEW.actor_id AND e.actor_id=NEW.actor_id)
 BEGIN SELECT RAISE(ABORT,'Custom replacement proof must match confirmed canonical demand link'); END;
 CREATE TRIGGER IF NOT EXISTS quarantine_custom_replacement_no_update BEFORE UPDATE ON quarantine_custom_replacement_proofs
 BEGIN SELECT RAISE(ABORT,'Custom replacement proof is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS quarantine_custom_replacement_no_delete BEFORE DELETE ON quarantine_custom_replacement_proofs
 BEGIN SELECT RAISE(ABORT,'Custom replacement proof is immutable'); END;
 `)
}
