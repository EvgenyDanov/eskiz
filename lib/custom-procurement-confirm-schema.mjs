// Canonical confirmation event is the durable fact. This proof binds that
// exact event to an authenticated stable custom account and reviewed request.
export function initCustomProcurementConfirmSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS procurement_custom_confirmation_proofs(
  event_id INTEGER PRIMARY KEY REFERENCES procurement_events(id),
  actor_id INTEGER NOT NULL CHECK(actor_id>0),
  account_uid TEXT NOT NULL CHECK(length(account_uid)=36),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_confirmation_guard BEFORE INSERT ON procurement_custom_confirmation_proofs
 WHEN NOT EXISTS(SELECT 1 FROM procurement_events e JOIN procurement_current o ON o.uid=e.order_uid
 JOIN procurement_counterparties p ON p.order_uid=o.uid AND p.contact_id IS NOT NULL
 JOIN procurement_contact_generation g ON g.contact_id=p.contact_id AND g.generation=p.contact_generation
 WHERE e.id=NEW.event_id AND e.kind='confirmed' AND e.revision=2 AND e.actor_id=NEW.actor_id
 AND e.inventory_document_id IS NULL AND e.quantity_minor=0 AND o.confirmed=1 AND o.revision=2 AND o.cancelled=0)
 BEGIN SELECT RAISE(ABORT,'Custom procurement confirmation must match canonical event'); END;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_confirmation_no_update BEFORE UPDATE ON procurement_custom_confirmation_proofs
 BEGIN SELECT RAISE(ABORT,'Custom procurement confirmation proof is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_confirmation_no_delete BEFORE DELETE ON procurement_custom_confirmation_proofs
 BEGIN SELECT RAISE(ABORT,'Custom procurement confirmation proof is immutable'); END;
 `)
}
