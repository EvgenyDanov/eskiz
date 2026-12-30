// Physical stock allocation: one known warehouse and one stable demand/SKU per handling unit.
// The latest immutable event is the current state; no second mutable stock ledger.
export function initHandlingSchema(db) {
 db.exec(`
 CREATE TABLE IF NOT EXISTS handling_units (
   id TEXT PRIMARY KEY CHECK(length(id)=36),
   demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE RESTRICT,
   warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
   variant_id INTEGER NOT NULL REFERENCES inventory_variants(id) ON DELETE RESTRICT,
   prefix TEXT NOT NULL, prefix_key TEXT NOT NULL, serial INTEGER NOT NULL CHECK(serial>0),
   display_code TEXT NOT NULL, code_key TEXT NOT NULL UNIQUE,
   sku TEXT NOT NULL,item_name TEXT NOT NULL,unit TEXT NOT NULL,precision INTEGER NOT NULL CHECK(precision BETWEEN 0 AND 3),
   created_at TEXT NOT NULL, UNIQUE(prefix_key,serial)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS hu_position ON handling_units(warehouse_id,variant_id);
 CREATE INDEX IF NOT EXISTS hu_demand ON handling_units(demand_id);
 CREATE TABLE IF NOT EXISTS handling_commands (
   id INTEGER PRIMARY KEY,request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
   kind TEXT NOT NULL CHECK(kind IN ('create','pack','unpack','split','merge','close')),
   actor_id INTEGER,actor TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS handling_events (
   unit_id TEXT NOT NULL REFERENCES handling_units(id) ON DELETE RESTRICT,
   revision INTEGER NOT NULL CHECK(revision>0),command_id INTEGER NOT NULL REFERENCES handling_commands(id) ON DELETE RESTRICT,
   quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 0 AND 1000000000000),
   state TEXT NOT NULL CHECK(state IN ('open','closed') AND (state!='closed' OR quantity_minor=0)),
   PRIMARY KEY(unit_id,revision),UNIQUE(unit_id,command_id)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS hu_event_command ON handling_events(command_id);
 CREATE VIEW IF NOT EXISTS handling_current AS SELECT u.*,e.revision,e.quantity_minor,e.state,e.command_id
   FROM handling_units u JOIN handling_events e ON e.unit_id=u.id AND e.revision=(SELECT max(x.revision) FROM handling_events x WHERE x.unit_id=u.id);
 CREATE TRIGGER IF NOT EXISTS hu_unit_immutable BEFORE UPDATE ON handling_units BEGIN SELECT RAISE(ABORT,'Handling unit identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS hu_unit_no_delete BEFORE DELETE ON handling_units BEGIN SELECT RAISE(ABORT,'Handling unit identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS hu_command_immutable BEFORE UPDATE ON handling_commands BEGIN SELECT RAISE(ABORT,'Handling commands are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS hu_command_no_delete BEFORE DELETE ON handling_commands BEGIN SELECT RAISE(ABORT,'Handling commands are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS hu_event_immutable BEFORE UPDATE ON handling_events BEGIN SELECT RAISE(ABORT,'Handling events are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS hu_event_no_delete BEFORE DELETE ON handling_events BEGIN SELECT RAISE(ABORT,'Handling events are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS hu_unit_scope BEFORE INSERT ON handling_units WHEN
   NOT EXISTS(SELECT 1 FROM production_demands d WHERE d.id=NEW.demand_id AND d.variant_id=NEW.variant_id AND d.sku=NEW.sku AND d.unit=NEW.unit AND d.precision=NEW.precision)
   OR NOT EXISTS(SELECT 1 FROM inventory_warehouses w WHERE w.id=NEW.warehouse_id AND w.archived=0)
   BEGIN SELECT RAISE(ABORT,'Handling unit scope is invalid'); END;
 CREATE TRIGGER IF NOT EXISTS hu_event_order BEFORE INSERT ON handling_events WHEN
   NEW.revision!=COALESCE((SELECT revision+1 FROM handling_current WHERE id=NEW.unit_id),1)
   OR EXISTS(SELECT 1 FROM handling_current WHERE id=NEW.unit_id AND state='closed')
   OR (NEW.revision=1 AND NEW.state!='open')
   BEGIN SELECT RAISE(ABORT,'Handling event revision or state is invalid'); END;
 CREATE TRIGGER IF NOT EXISTS hu_event_stock BEFORE INSERT ON handling_events WHEN
   NEW.quantity_minor>COALESCE((SELECT quantity_minor FROM handling_current WHERE id=NEW.unit_id),0) AND NOT EXISTS(
     SELECT 1 FROM handling_units u
     JOIN inventory_positions p ON p.warehouse_id=u.warehouse_id AND p.variant_id=u.variant_id
     JOIN inventory_warehouses w ON w.id=u.warehouse_id AND w.archived=0
     JOIN inventory_variants v ON v.id=u.variant_id AND v.archived=0
     JOIN inventory_items i ON i.id=v.item_id AND i.archived=0
     JOIN production_demands d ON d.id=u.demand_id
     WHERE u.id=NEW.unit_id
     AND NOT EXISTS(SELECT 1 FROM production_demand_events c WHERE c.demand_id=d.id AND c.action='cancelled')
     AND (d.kind='stock_replenishment' OR EXISTS(SELECT 1 FROM jobs j WHERE j.id=d.job_id AND j.status='active'))
     AND NEW.quantity_minor+COALESCE((SELECT SUM(c.quantity_minor) FROM handling_current c WHERE c.warehouse_id=u.warehouse_id AND c.variant_id=u.variant_id AND c.id!=u.id),0)<=p.quantity_minor
     AND NEW.quantity_minor+COALESCE((SELECT SUM(c.quantity_minor) FROM handling_current c WHERE c.demand_id=u.demand_id AND c.id!=u.id),0)<=d.quantity_minor
   ) BEGIN SELECT RAISE(ABORT,'Handling allocation exceeds available recorded stock or demand'); END;
 CREATE TRIGGER IF NOT EXISTS hu_stock_floor BEFORE UPDATE OF quantity_minor ON inventory_positions WHEN
   NEW.quantity_minor<COALESCE((SELECT SUM(c.quantity_minor) FROM handling_current c WHERE c.warehouse_id=OLD.warehouse_id AND c.variant_id=OLD.variant_id),0)
   BEGIN SELECT RAISE(ABORT,'Inventory quantity is allocated to handling units'); END;
 CREATE TRIGGER IF NOT EXISTS hu_warehouse_archive BEFORE UPDATE OF archived ON inventory_warehouses WHEN NEW.archived=1 AND EXISTS(
   SELECT 1 FROM handling_current c WHERE c.warehouse_id=OLD.id AND c.state='open')
   BEGIN SELECT RAISE(ABORT,'Warehouse has open handling units'); END;
 CREATE TRIGGER IF NOT EXISTS hu_variant_archive BEFORE UPDATE OF archived ON inventory_variants WHEN NEW.archived=1 AND EXISTS(
   SELECT 1 FROM handling_current c WHERE c.variant_id=OLD.id AND c.state='open')
   BEGIN SELECT RAISE(ABORT,'Variant has open handling units'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('handling-stock-v1');
 `)
}
