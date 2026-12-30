// Confirmed interwarehouse hand-off. T locks source stock in the physical ledger until
// the designated receiver confirms actual receipt or a manager confirms physical return.
export function initWarehouseTransferSchema(db){db.exec(`
CREATE TABLE IF NOT EXISTS warehouse_transfer_tasks(
 id INTEGER PRIMARY KEY,uid TEXT NOT NULL UNIQUE CHECK(length(uid)=36),
 from_warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id),
 to_warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id),
 variant_id INTEGER NOT NULL REFERENCES inventory_variants(id),sku TEXT NOT NULL,item_name TEXT NOT NULL,unit TEXT NOT NULL,precision INTEGER NOT NULL CHECK(precision BETWEEN 0 AND 3),
 quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 1 AND 1000000000000),
 sender_id INTEGER NOT NULL CHECK(sender_id>0),sender_name TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,
 CHECK(from_warehouse_id!=to_warehouse_id)
) STRICT;
CREATE INDEX IF NOT EXISTS warehouse_transfer_source ON warehouse_transfer_tasks(from_warehouse_id,variant_id);
CREATE INDEX IF NOT EXISTS warehouse_transfer_destination ON warehouse_transfer_tasks(to_warehouse_id,variant_id);
CREATE TABLE IF NOT EXISTS warehouse_transfer_commands(
 id INTEGER PRIMARY KEY,transfer_id INTEGER NOT NULL REFERENCES warehouse_transfer_tasks(id),
 revision INTEGER NOT NULL CHECK(revision>0),request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 kind TEXT NOT NULL CHECK(kind IN ('dispatch','receive','return','discrepancy','reassign')),
 quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 0 AND 1000000000000),
 remaining_minor INTEGER NOT NULL CHECK(remaining_minor BETWEEN 0 AND 1000000000000),
 received_minor INTEGER NOT NULL CHECK(received_minor BETWEEN 0 AND 1000000000000),
 returned_minor INTEGER NOT NULL CHECK(returned_minor BETWEEN 0 AND 1000000000000),
 receiver_id INTEGER NOT NULL CHECK(receiver_id>0),receiver_name TEXT NOT NULL,
 from_revision INTEGER CHECK(from_revision>0),to_revision INTEGER CHECK(to_revision>0),
 actor_id INTEGER NOT NULL CHECK(actor_id>0),actor TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(transfer_id,revision)
) STRICT;
CREATE TABLE IF NOT EXISTS warehouse_transfer_materializations(
 command_id INTEGER PRIMARY KEY REFERENCES warehouse_transfer_commands(id),
 inventory_document_id INTEGER NOT NULL UNIQUE REFERENCES inventory_documents(id)
) STRICT;
CREATE TABLE IF NOT EXISTS warehouse_transfer_receipts(
 command_id INTEGER PRIMARY KEY REFERENCES warehouse_transfer_commands(id),response TEXT NOT NULL CHECK(json_valid(response))
) STRICT;
CREATE VIEW IF NOT EXISTS warehouse_transfer_current AS SELECT t.*,c.id command_id,c.revision,c.remaining_minor,c.received_minor,c.returned_minor,c.receiver_id,c.receiver_name,
 CASE WHEN c.remaining_minor>0 THEN 'in_transit' WHEN c.received_minor=t.quantity_minor THEN 'received' WHEN c.returned_minor=t.quantity_minor THEN 'returned' ELSE 'resolved' END status
 FROM warehouse_transfer_tasks t JOIN warehouse_transfer_commands c ON c.transfer_id=t.id AND c.revision=(SELECT max(x.revision) FROM warehouse_transfer_commands x WHERE x.transfer_id=t.id);
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_identity_scope BEFORE INSERT ON warehouse_transfer_tasks WHEN NOT EXISTS(
 SELECT 1 FROM inventory_positions p JOIN inventory_positions dest ON dest.warehouse_id=NEW.to_warehouse_id AND dest.variant_id=p.variant_id
 JOIN inventory_warehouses w ON w.id=p.warehouse_id AND w.archived=0 JOIN inventory_warehouses dw ON dw.id=dest.warehouse_id AND dw.archived=0
 JOIN inventory_variants v ON v.id=p.variant_id AND v.archived=0 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0
 WHERE p.warehouse_id=NEW.from_warehouse_id AND v.id=NEW.variant_id AND NEW.sku=v.sku AND NEW.item_name=i.name AND NEW.unit=i.unit AND NEW.precision=i.precision
 ) BEGIN SELECT RAISE(ABORT,'Warehouse transfer requires exact known positions and active variant'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_command_guard BEFORE INSERT ON warehouse_transfer_commands WHEN
 NEW.revision!=coalesce((SELECT revision+1 FROM warehouse_transfer_current WHERE id=NEW.transfer_id),1)
 OR ((NEW.revision=1)!=(NEW.kind='dispatch'))
 OR (NEW.revision>1 AND NOT EXISTS(SELECT 1 FROM warehouse_transfer_current c JOIN warehouse_transfer_receipts r ON r.command_id=c.command_id WHERE c.id=NEW.transfer_id AND c.remaining_minor>0))
 OR NOT EXISTS(SELECT 1 FROM warehouse_transfer_tasks t LEFT JOIN warehouse_transfer_current c ON c.id=t.id
 JOIN inventory_positions src ON src.warehouse_id=t.from_warehouse_id AND src.variant_id=t.variant_id
 JOIN inventory_positions dest ON dest.warehouse_id=t.to_warehouse_id AND dest.variant_id=t.variant_id
 JOIN inventory_warehouses w ON w.id=src.warehouse_id AND w.archived=0 JOIN inventory_warehouses dw ON dw.id=dest.warehouse_id AND dw.archived=0
 JOIN inventory_variants v ON v.id=t.variant_id AND v.archived=0 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0
 WHERE t.id=NEW.transfer_id AND NEW.receiver_id!=t.sender_id
 AND NEW.remaining_minor+NEW.received_minor+NEW.returned_minor=t.quantity_minor
 AND (
  (NEW.kind='dispatch' AND NEW.actor_id=t.sender_id AND NEW.quantity_minor=t.quantity_minor AND NEW.remaining_minor=t.quantity_minor
    AND NEW.received_minor=0 AND NEW.returned_minor=0 AND NEW.from_revision=src.revision AND NEW.to_revision=dest.revision
    AND NEW.remaining_minor+coalesce((SELECT sum(x.remaining_minor) FROM warehouse_transfer_current x WHERE x.from_warehouse_id=src.warehouse_id AND x.variant_id=t.variant_id),0)
    +coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=src.warehouse_id AND h.variant_id=t.variant_id),0)
    +coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=src.warehouse_id AND s.variant_id=t.variant_id),0)
    +coalesce((SELECT sum(q.quarantined_minor) FROM quarantine_current q WHERE q.warehouse_id=src.warehouse_id AND q.variant_id=t.variant_id),0)<=src.quantity_minor
    AND dest.quantity_minor+NEW.remaining_minor+coalesce((SELECT sum(x.remaining_minor) FROM warehouse_transfer_current x WHERE x.to_warehouse_id=dest.warehouse_id AND x.variant_id=t.variant_id),0)<=1000000000000)
  OR (NEW.kind='receive' AND NEW.actor_id=c.receiver_id AND NEW.receiver_id=c.receiver_id AND NEW.receiver_name=c.receiver_name
    AND NEW.quantity_minor>0 AND NEW.quantity_minor<=c.remaining_minor AND NEW.from_revision=src.revision AND NEW.to_revision=dest.revision
    AND NEW.remaining_minor=c.remaining_minor-NEW.quantity_minor AND NEW.received_minor=c.received_minor+NEW.quantity_minor AND NEW.returned_minor=c.returned_minor)
  OR (NEW.kind='return' AND NEW.receiver_id=c.receiver_id AND NEW.receiver_name=c.receiver_name
    AND NEW.quantity_minor>0 AND NEW.quantity_minor<=c.remaining_minor AND NEW.from_revision=src.revision AND NEW.to_revision IS NULL
    AND NEW.remaining_minor=c.remaining_minor-NEW.quantity_minor AND NEW.received_minor=c.received_minor AND NEW.returned_minor=c.returned_minor+NEW.quantity_minor)
  OR (NEW.kind IN ('discrepancy','reassign') AND NEW.quantity_minor=0 AND NEW.from_revision IS NULL AND NEW.to_revision IS NULL
    AND NEW.remaining_minor=c.remaining_minor AND NEW.received_minor=c.received_minor AND NEW.returned_minor=c.returned_minor
    AND ((NEW.kind='discrepancy' AND NEW.receiver_id=c.receiver_id AND NEW.receiver_name=c.receiver_name)
      OR (NEW.kind='reassign' AND NEW.receiver_id!=c.receiver_id)))
 )) BEGIN SELECT RAISE(ABORT,'Warehouse transfer quantity, position, receiver or revision is invalid'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_materialization_guard BEFORE INSERT ON warehouse_transfer_materializations WHEN NOT EXISTS(
 SELECT 1 FROM warehouse_transfer_commands c JOIN warehouse_transfer_tasks t ON t.id=c.transfer_id
 JOIN inventory_documents d ON d.id=NEW.inventory_document_id AND d.kind='transfer' AND d.actor_id=c.actor_id AND d.created_at>=c.created_at
 JOIN inventory_movements src ON src.document_id=d.id AND src.warehouse_id=t.from_warehouse_id AND src.counterparty_warehouse_id=t.to_warehouse_id AND src.variant_id=t.variant_id
 JOIN inventory_movements dst ON dst.document_id=d.id AND dst.warehouse_id=t.to_warehouse_id AND dst.counterparty_warehouse_id=t.from_warehouse_id AND dst.variant_id=t.variant_id
 JOIN inventory_positions sp ON sp.warehouse_id=src.warehouse_id AND sp.variant_id=src.variant_id AND sp.last_document_id=d.id AND sp.revision=src.revision_after
 JOIN inventory_positions dp ON dp.warehouse_id=dst.warehouse_id AND dp.variant_id=dst.variant_id AND dp.last_document_id=d.id AND dp.revision=dst.revision_after
 WHERE c.id=NEW.command_id AND c.kind='receive' AND src.delta_minor=-c.quantity_minor AND dst.delta_minor=c.quantity_minor
 AND src.revision_after=c.from_revision+1 AND dst.revision_after=c.to_revision+1
 AND (SELECT count(*) FROM inventory_movements m WHERE m.document_id=d.id)=2
 AND NOT EXISTS(SELECT 1 FROM warehouse_transfer_receipts r WHERE r.command_id=c.id)
 ) BEGIN SELECT RAISE(ABORT,'Warehouse receipt does not match an exact physical transfer'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_receipt_guard BEFORE INSERT ON warehouse_transfer_receipts WHEN NOT EXISTS(
 SELECT 1 FROM warehouse_transfer_commands c WHERE c.id=NEW.command_id
 AND (c.kind!='receive' OR EXISTS(SELECT 1 FROM warehouse_transfer_materializations m WHERE m.command_id=c.id))
 ) BEGIN SELECT RAISE(ABORT,'Warehouse transfer receipt is incomplete'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_position_floor BEFORE UPDATE OF quantity_minor ON inventory_positions WHEN
 EXISTS(SELECT 1 FROM warehouse_transfer_current t WHERE t.from_warehouse_id=OLD.warehouse_id AND t.variant_id=OLD.variant_id AND t.remaining_minor>0)
 AND NEW.quantity_minor<coalesce((SELECT sum(t.remaining_minor) FROM warehouse_transfer_current t WHERE t.from_warehouse_id=OLD.warehouse_id AND t.variant_id=OLD.variant_id),0)
 +coalesce((SELECT sum(q.quarantined_minor) FROM quarantine_current q WHERE q.warehouse_id=OLD.warehouse_id AND q.variant_id=OLD.variant_id),0)
 +coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=OLD.warehouse_id AND s.variant_id=OLD.variant_id),0)
 +coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=OLD.warehouse_id AND h.variant_id=OLD.variant_id),0)
 BEGIN SELECT RAISE(ABORT,'Inventory quantity is allocated to pending warehouse transfers'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_destination_capacity BEFORE UPDATE OF quantity_minor ON inventory_positions WHEN NEW.quantity_minor>OLD.quantity_minor
 AND NEW.quantity_minor+coalesce((SELECT sum(t.remaining_minor) FROM warehouse_transfer_current t WHERE t.to_warehouse_id=OLD.warehouse_id AND t.variant_id=OLD.variant_id),0)>1000000000000
 BEGIN SELECT RAISE(ABORT,'Incoming warehouse transfers would exceed the stock quantity limit'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_storage_floor BEFORE INSERT ON storage_events WHEN
 EXISTS(SELECT 1 FROM storage_locations l JOIN warehouse_transfer_current t ON t.from_warehouse_id=l.warehouse_id AND t.variant_id=NEW.variant_id WHERE l.uid=NEW.location_uid AND t.remaining_minor>0)
 AND NOT EXISTS(SELECT 1 FROM storage_locations l JOIN inventory_positions p ON p.warehouse_id=l.warehouse_id AND p.variant_id=NEW.variant_id WHERE l.uid=NEW.location_uid
 AND NEW.quantity_minor+coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=l.warehouse_id AND s.variant_id=NEW.variant_id AND s.location_uid!=l.uid),0)
 +coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=l.warehouse_id AND h.variant_id=NEW.variant_id),0)
 +coalesce((SELECT sum(q.quarantined_minor) FROM quarantine_current q WHERE q.warehouse_id=l.warehouse_id AND q.variant_id=NEW.variant_id),0)
 +coalesce((SELECT sum(t.remaining_minor) FROM warehouse_transfer_current t WHERE t.from_warehouse_id=l.warehouse_id AND t.variant_id=NEW.variant_id),0)<=p.quantity_minor)
 BEGIN SELECT RAISE(ABORT,'Storage stock is locked by pending warehouse transfers'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_handling_floor BEFORE INSERT ON handling_events WHEN NEW.quantity_minor>coalesce((SELECT quantity_minor FROM handling_current WHERE id=NEW.unit_id),0)
 AND EXISTS(SELECT 1 FROM handling_units u JOIN warehouse_transfer_current t ON t.from_warehouse_id=u.warehouse_id AND t.variant_id=u.variant_id WHERE u.id=NEW.unit_id AND t.remaining_minor>0)
 AND NOT EXISTS(SELECT 1 FROM handling_units u JOIN inventory_positions p ON p.warehouse_id=u.warehouse_id AND p.variant_id=u.variant_id WHERE u.id=NEW.unit_id
 AND NEW.quantity_minor+coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=u.warehouse_id AND h.variant_id=u.variant_id AND h.id!=u.id),0)
 +coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=u.warehouse_id AND s.variant_id=u.variant_id),0)
 +coalesce((SELECT sum(q.quarantined_minor) FROM quarantine_current q WHERE q.warehouse_id=u.warehouse_id AND q.variant_id=u.variant_id),0)
 +coalesce((SELECT sum(t.remaining_minor) FROM warehouse_transfer_current t WHERE t.from_warehouse_id=u.warehouse_id AND t.variant_id=u.variant_id),0)<=p.quantity_minor)
 BEGIN SELECT RAISE(ABORT,'Handling stock is locked by pending warehouse transfers'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_quarantine_floor BEFORE INSERT ON quarantine_commands WHEN NEW.kind='accept'
 AND EXISTS(SELECT 1 FROM quarantine_reports r JOIN warehouse_transfer_current t ON t.from_warehouse_id=r.warehouse_id AND t.variant_id=r.variant_id WHERE r.id=NEW.report_id AND t.remaining_minor>0)
 AND NOT EXISTS(SELECT 1 FROM quarantine_reports r JOIN inventory_positions p ON p.warehouse_id=r.warehouse_id AND p.variant_id=r.variant_id WHERE r.id=NEW.report_id
 AND NEW.quarantined_minor+coalesce((SELECT sum(q.quarantined_minor) FROM quarantine_current q WHERE q.warehouse_id=r.warehouse_id AND q.variant_id=r.variant_id),0)
 +coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=r.warehouse_id AND h.variant_id=r.variant_id),0)
 +coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=r.warehouse_id AND s.variant_id=r.variant_id),0)
 +coalesce((SELECT sum(t.remaining_minor) FROM warehouse_transfer_current t WHERE t.from_warehouse_id=r.warehouse_id AND t.variant_id=r.variant_id),0)<=p.quantity_minor)
 BEGIN SELECT RAISE(ABORT,'Quarantine stock is locked by pending warehouse transfers'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_warehouse_archive BEFORE UPDATE OF archived ON inventory_warehouses WHEN NEW.archived=1 AND EXISTS(
 SELECT 1 FROM warehouse_transfer_current t WHERE (t.from_warehouse_id=OLD.id OR t.to_warehouse_id=OLD.id) AND t.remaining_minor>0)
 BEGIN SELECT RAISE(ABORT,'Warehouse has pending outgoing or incoming transfers'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_variant_archive BEFORE UPDATE OF archived ON inventory_variants WHEN NEW.archived=1 AND EXISTS(
 SELECT 1 FROM warehouse_transfer_current t WHERE t.variant_id=OLD.id AND t.remaining_minor>0)
 BEGIN SELECT RAISE(ABORT,'Variant has pending warehouse transfers'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_item_archive BEFORE UPDATE OF archived ON inventory_items WHEN NEW.archived=1 AND EXISTS(
 SELECT 1 FROM warehouse_transfer_current t JOIN inventory_variants v ON v.id=t.variant_id WHERE v.item_id=OLD.id AND t.remaining_minor>0)
 BEGIN SELECT RAISE(ABORT,'Item has pending warehouse transfers'); END;
CREATE TRIGGER IF NOT EXISTS warehouse_transfer_no_reversal BEFORE INSERT ON inventory_documents WHEN NEW.kind='reversal' AND EXISTS(
 SELECT 1 FROM warehouse_transfer_materializations m WHERE m.inventory_document_id=NEW.reversal_of
 ) BEGIN SELECT RAISE(ABORT,'Physically confirmed warehouse transfer requires a new reviewed movement, not reversal'); END;
INSERT OR IGNORE INTO schema_migrations(name) VALUES('confirmed-warehouse-transfer-v1');
`)
 for(const t of ['warehouse_transfer_tasks','warehouse_transfer_commands','warehouse_transfer_materializations','warehouse_transfer_receipts']){
  db.exec(`CREATE TRIGGER IF NOT EXISTS ${t}_no_update BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT,'Warehouse transfer history is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT,'Warehouse transfer history is immutable'); END;`)
 }
}
