// Canonical order and created event remain authoritative. Stable custom
// account and the previously reviewed supplier identity are additional proof.
export function initCustomProcurementCreateSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS procurement_custom_draft_proofs(
  order_uid TEXT PRIMARY KEY REFERENCES procurement_orders(uid),
  actor_id INTEGER NOT NULL CHECK(actor_id>0),
  account_uid TEXT NOT NULL CHECK(length(account_uid)=36),
  supplier_basis_order_uid TEXT NOT NULL REFERENCES procurement_orders(uid),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
  CHECK(order_uid!=supplier_basis_order_uid)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_draft_guard BEFORE INSERT ON procurement_custom_draft_proofs
 WHEN NOT EXISTS(SELECT 1 FROM procurement_current o
 JOIN procurement_events e ON e.order_uid=o.uid AND e.kind='created' AND e.revision=1
 JOIN procurement_counterparties p ON p.order_uid=o.uid
 JOIN procurement_counterparties b ON b.order_uid=NEW.supplier_basis_order_uid
 WHERE o.uid=NEW.order_uid AND o.revision=1 AND o.confirmed=0 AND o.cancelled=0
 AND e.actor_id=NEW.actor_id AND p.actor_id=NEW.actor_id AND p.contact_id IS NOT NULL AND p.contact_id=b.contact_id
 AND p.contact_generation=b.contact_generation AND p.identity_sha256=b.identity_sha256 AND p.source_contact_id=b.source_contact_id)
 BEGIN SELECT RAISE(ABORT,'Custom purchase draft must match reviewed supplier and canonical creation'); END;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_draft_no_update BEFORE UPDATE ON procurement_custom_draft_proofs
 BEGIN SELECT RAISE(ABORT,'Custom purchase draft proof is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS procurement_custom_draft_no_delete BEFORE DELETE ON procurement_custom_draft_proofs
 BEGIN SELECT RAISE(ABORT,'Custom purchase draft proof is immutable'); END;
 `)
}
