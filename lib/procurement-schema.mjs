// Additive, tenant-local manual procurement for exact catalog demand variants. This does not
// connect legacy purchase orders to stock, create supplier communications or post accounting.
export function initProcurementSchema(db){db.exec(`
CREATE TABLE IF NOT EXISTS procurement_orders(
 uid TEXT PRIMARY KEY CHECK(length(uid)=36),
 demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE RESTRICT,
 warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
 variant_id INTEGER NOT NULL REFERENCES inventory_variants(id) ON DELETE RESTRICT,
 quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 1 AND 1000000000000),
 supplier_reference TEXT NOT NULL CHECK(length(supplier_reference) BETWEEN 1 AND 160),
 created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS procurement_demand_orders ON procurement_orders(demand_id);
CREATE TABLE IF NOT EXISTS procurement_events(
 id INTEGER PRIMARY KEY,
 order_uid TEXT NOT NULL REFERENCES procurement_orders(uid) ON DELETE RESTRICT,
 revision INTEGER NOT NULL CHECK(revision>0),
 kind TEXT NOT NULL CHECK(kind IN ('created','confirmed','receipt','cancelled')),
 request_id TEXT NOT NULL UNIQUE,
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 actor_id INTEGER,
 actor TEXT NOT NULL,
 reference TEXT NOT NULL CHECK(length(reference)<=500),
 quantity_minor INTEGER NOT NULL DEFAULT 0 CHECK(quantity_minor BETWEEN 0 AND 1000000000000),
 inventory_document_id INTEGER UNIQUE REFERENCES inventory_documents(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL,
 UNIQUE(order_uid,revision),
 CHECK((kind='receipt')=(inventory_document_id IS NOT NULL)),
 CHECK((kind='receipt')=(quantity_minor>0)),
 CHECK(kind='created' OR length(reference)>0)
) STRICT;
CREATE INDEX IF NOT EXISTS procurement_event_order ON procurement_events(order_uid,id);
CREATE VIEW IF NOT EXISTS procurement_current AS
 SELECT o.*,coalesce(max(e.revision),0) revision,
 coalesce(max(e.kind='confirmed'),0) confirmed,
 coalesce(max(e.kind='cancelled'),0) cancelled,
 coalesce(sum(CASE WHEN e.kind='receipt' AND rev.id IS NULL THEN e.quantity_minor ELSE 0 END),0) received_minor
 FROM procurement_orders o LEFT JOIN procurement_events e ON e.order_uid=o.uid
 LEFT JOIN inventory_documents rev ON rev.reversal_of=e.inventory_document_id
 GROUP BY o.uid;
CREATE TRIGGER IF NOT EXISTS procurement_order_scope BEFORE INSERT ON procurement_orders WHEN NOT EXISTS(
 SELECT 1 FROM production_demands d JOIN inventory_variants v ON v.id=d.variant_id AND v.archived=0
 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0 JOIN inventory_warehouses w ON w.id=NEW.warehouse_id AND w.archived=0
 WHERE d.id=NEW.demand_id AND d.source='purchased' AND d.variant_id=NEW.variant_id
 AND NOT EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled')
 AND (d.kind='stock_replenishment' OR EXISTS(SELECT 1 FROM jobs j WHERE j.id=d.job_id AND j.status='active'))
 AND NEW.quantity_minor+coalesce((SELECT sum(CASE WHEN p.cancelled=1 THEN p.received_minor ELSE p.quantity_minor END) FROM procurement_current p WHERE p.demand_id=d.id),0)<=d.quantity_minor
) BEGIN SELECT RAISE(ABORT,'Procurement demand scope or quantity mismatch'); END;
CREATE TRIGGER IF NOT EXISTS procurement_event_sequence BEFORE INSERT ON procurement_events WHEN NOT EXISTS(
 SELECT 1 FROM procurement_current p WHERE p.uid=NEW.order_uid AND NEW.revision=p.revision+1
 AND p.cancelled=0 AND (
 (NEW.kind='created' AND p.revision=0) OR
 (NEW.kind='confirmed' AND p.revision=1 AND p.confirmed=0) OR
 (NEW.kind='receipt' AND p.confirmed=1 AND p.received_minor+NEW.quantity_minor<=p.quantity_minor) OR
 (NEW.kind='cancelled' AND p.revision>0 AND p.received_minor<p.quantity_minor)
 )
) BEGIN SELECT RAISE(ABORT,'Procurement event sequence mismatch'); END;
CREATE TRIGGER IF NOT EXISTS procurement_receipt_identity BEFORE INSERT ON procurement_events WHEN NEW.kind='receipt' AND NOT EXISTS(
 SELECT 1 FROM procurement_orders o JOIN inventory_documents d ON d.id=NEW.inventory_document_id AND d.kind='receipt'
 JOIN inventory_movements m ON m.document_id=d.id AND m.variant_id=o.variant_id AND m.warehouse_id=o.warehouse_id
 WHERE o.uid=NEW.order_uid AND m.delta_minor=NEW.quantity_minor AND NOT EXISTS(SELECT 1 FROM inventory_movements other WHERE other.document_id=d.id AND other.id!=m.id)
 AND NOT EXISTS(SELECT 1 FROM inventory_documents r WHERE r.reversal_of=d.id)
) BEGIN SELECT RAISE(ABORT,'Procurement receipt must match one exact inventory movement'); END;
CREATE TRIGGER IF NOT EXISTS procurement_order_no_update BEFORE UPDATE ON procurement_orders BEGIN SELECT RAISE(ABORT,'Procurement identity is immutable'); END;
CREATE TRIGGER IF NOT EXISTS procurement_order_no_delete BEFORE DELETE ON procurement_orders BEGIN SELECT RAISE(ABORT,'Procurement identity is immutable'); END;
CREATE TRIGGER IF NOT EXISTS procurement_event_no_update BEFORE UPDATE ON procurement_events BEGIN SELECT RAISE(ABORT,'Procurement events are immutable'); END;
CREATE TRIGGER IF NOT EXISTS procurement_event_no_delete BEFORE DELETE ON procurement_events BEGIN SELECT RAISE(ABORT,'Procurement events are immutable'); END;
INSERT OR IGNORE INTO schema_migrations(name) VALUES('exact-procurement-v1');
`)}
