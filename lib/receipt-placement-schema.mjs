export function initReceiptPlacementSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS receipt_placements (
 request_id TEXT PRIMARY KEY NOT NULL CHECK(length(request_id)=36),
 document_id INTEGER NOT NULL REFERENCES inventory_documents(id),
 warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id),
 variant_id INTEGER NOT NULL REFERENCES inventory_variants(id),
 location_uid TEXT NOT NULL REFERENCES storage_locations(uid),
 quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 1 AND 1000000000000),
 command_id INTEGER NOT NULL UNIQUE REFERENCES storage_commands(id),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 actor_id INTEGER,created_at TEXT NOT NULL,
 result TEXT NOT NULL CHECK(json_valid(result) AND json_type(result)='object')
 ) STRICT;
 CREATE INDEX IF NOT EXISTS receipt_placements_line ON receipt_placements(document_id,warehouse_id,variant_id);
 CREATE TRIGGER IF NOT EXISTS receipt_placement_guard BEFORE INSERT ON receipt_placements WHEN NOT EXISTS(
 SELECT 1 FROM inventory_documents d JOIN inventory_movements m ON m.document_id=d.id
 JOIN storage_commands c ON c.id=NEW.command_id JOIN storage_events e ON e.command_id=c.id
 WHERE d.id=NEW.document_id AND d.kind='receipt' AND NOT EXISTS(SELECT 1 FROM inventory_documents r WHERE r.reversal_of=d.id)
 AND m.warehouse_id=NEW.warehouse_id AND m.variant_id=NEW.variant_id
 AND c.kind='place' AND c.warehouse_id=NEW.warehouse_id AND c.variant_id=NEW.variant_id AND c.quantity_minor=NEW.quantity_minor
 AND c.actor_id IS NEW.actor_id AND e.location_uid=NEW.location_uid AND e.delta_minor=NEW.quantity_minor
 AND m.delta_minor>=NEW.quantity_minor+coalesce((SELECT sum(p.quantity_minor) FROM receipt_placements p WHERE p.document_id=d.id AND p.warehouse_id=m.warehouse_id AND p.variant_id=m.variant_id),0)
 ) BEGIN SELECT RAISE(ABORT,'Receipt allocation scope or limit is invalid'); END;
 CREATE TRIGGER IF NOT EXISTS receipt_placement_no_update BEFORE UPDATE ON receipt_placements BEGIN SELECT RAISE(ABORT,'Receipt placement receipts are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS receipt_placement_no_delete BEFORE DELETE ON receipt_placements BEGIN SELECT RAISE(ABORT,'Receipt placement receipts are immutable'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('receipt-placement-v1');
 `)}
