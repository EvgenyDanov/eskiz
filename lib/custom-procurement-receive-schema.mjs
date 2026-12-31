// Canonical receipt event and inventory movement are authoritative. The
// extra proof binds the accepted physical receipt to the stable custom UID.
export function initCustomProcurementReceiveSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS procurement_custom_receipt_proofs(
  event_id INTEGER PRIMARY KEY REFERENCES procurement_events(id),
  actor_id INTEGER NOT NULL CHECK(actor_id>0),
  account_uid TEXT NOT NULL CHECK(length(account_uid)=36),
  position_revision_before INTEGER NOT NULL CHECK(position_revision_before>0),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_receipt_guard BEFORE INSERT ON procurement_custom_receipt_proofs
 WHEN NOT EXISTS(SELECT 1 FROM procurement_events e JOIN procurement_current o ON o.uid=e.order_uid
 JOIN inventory_documents doc ON doc.id=e.inventory_document_id AND doc.kind='receipt'
 JOIN inventory_movements m ON m.document_id=doc.id AND m.variant_id=o.variant_id AND m.warehouse_id=o.warehouse_id
 JOIN inventory_positions pos ON pos.variant_id=o.variant_id AND pos.warehouse_id=o.warehouse_id
 JOIN procurement_counterparties p ON p.order_uid=o.uid AND p.contact_id IS NOT NULL
 JOIN procurement_contact_generation g ON g.contact_id=p.contact_id AND g.generation=p.contact_generation
 WHERE e.id=NEW.event_id AND e.kind='receipt' AND e.actor_id=NEW.actor_id AND doc.actor_id=NEW.actor_id
 AND e.quantity_minor=m.delta_minor AND e.quantity_minor>0 AND o.confirmed=1 AND o.cancelled=0 AND o.revision=e.revision
 AND m.revision_after=NEW.position_revision_before+1 AND pos.revision=m.revision_after AND pos.last_document_id=doc.id
 AND NOT EXISTS(SELECT 1 FROM inventory_documents r WHERE r.reversal_of=doc.id)
 AND (SELECT count(*) FROM inventory_movements z WHERE z.document_id=doc.id)=1)
 BEGIN SELECT RAISE(ABORT,'Custom purchase receipt proof must match one exact canonical movement'); END;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_receipt_no_update BEFORE UPDATE ON procurement_custom_receipt_proofs
 BEGIN SELECT RAISE(ABORT,'Custom purchase receipt proof is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_receipt_no_delete BEFORE DELETE ON procurement_custom_receipt_proofs
 BEGIN SELECT RAISE(ABORT,'Custom purchase receipt proof is immutable'); END;
 `)
}
