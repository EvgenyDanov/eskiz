// Canonical cancellation records the outstanding part only. Preserve the
// reviewed quantities at that instant even if a receipt is reversed later.
export function initCustomProcurementCancelSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS procurement_custom_cancellation_proofs(
  event_id INTEGER PRIMARY KEY REFERENCES procurement_events(id),
  actor_id INTEGER NOT NULL CHECK(actor_id>0),
  account_uid TEXT NOT NULL CHECK(length(account_uid)=36),
  mode TEXT NOT NULL CHECK(mode IN ('discard_draft','cancel_unreceived')),
  received_minor INTEGER NOT NULL CHECK(received_minor BETWEEN 0 AND 1000000000000),
  remaining_minor INTEGER NOT NULL CHECK(remaining_minor BETWEEN 1 AND 1000000000000),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 240),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_cancellation_guard BEFORE INSERT ON procurement_custom_cancellation_proofs
 WHEN NOT EXISTS(SELECT 1 FROM procurement_events e JOIN procurement_current o ON o.uid=e.order_uid
 WHERE e.id=NEW.event_id AND e.kind='cancelled' AND e.actor_id=NEW.actor_id AND e.inventory_document_id IS NULL AND e.quantity_minor=0
 AND o.cancelled=1 AND o.revision=e.revision AND o.received_minor=NEW.received_minor AND o.quantity_minor-o.received_minor=NEW.remaining_minor
 AND ((NEW.mode='discard_draft' AND o.confirmed=0 AND NEW.received_minor=0 AND e.reference=NEW.reason)
 OR (NEW.mode='cancel_unreceived' AND o.confirmed=1 AND EXISTS(SELECT 1 FROM procurement_counterparties p
 JOIN procurement_contact_generation g ON g.contact_id=p.contact_id AND g.generation=p.contact_generation WHERE p.order_uid=o.uid))))
 BEGIN SELECT RAISE(ABORT,'Custom cancellation proof must match exact outstanding quantity'); END;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_cancellation_no_update BEFORE UPDATE ON procurement_custom_cancellation_proofs
 BEGIN SELECT RAISE(ABORT,'Custom procurement cancellation proof is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_cancellation_no_delete BEFORE DELETE ON procurement_custom_cancellation_proofs
 BEGIN SELECT RAISE(ABORT,'Custom procurement cancellation proof is immutable'); END;
 `)
}
