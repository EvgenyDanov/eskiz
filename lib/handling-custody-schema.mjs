// Addresses inside a single warehouse. No document/movement is created: the physical stock stays
// allocated to the same immutable unit+warehouse during transit and after receipt.
export function initHandlingCustodySchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS handling_locations(
   id INTEGER PRIMARY KEY,warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
   code TEXT NOT NULL,code_key TEXT NOT NULL,name TEXT NOT NULL,request_id TEXT NOT NULL UNIQUE,
   fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),actor_id INTEGER,created_at TEXT NOT NULL,
   UNIQUE(warehouse_id,code_key)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS handling_custody_events(
   id INTEGER PRIMARY KEY,unit_id TEXT NOT NULL REFERENCES handling_units(id) ON DELETE RESTRICT,
   revision INTEGER NOT NULL CHECK(revision>0),kind TEXT NOT NULL CHECK(kind IN ('place','split','dispatch','receive','return')),
   stock_revision INTEGER NOT NULL CHECK(stock_revision>0),quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 0 AND 1000000000000),
   from_location_id INTEGER REFERENCES handling_locations(id) ON DELETE RESTRICT,
   to_location_id INTEGER NOT NULL REFERENCES handling_locations(id) ON DELETE RESTRICT,
   receiver_id INTEGER,receiver TEXT,dispatch_id INTEGER UNIQUE REFERENCES handling_custody_events(id) ON DELETE RESTRICT,
   actor_id INTEGER,actor TEXT NOT NULL,request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
   reason TEXT NOT NULL,created_at TEXT NOT NULL,
   UNIQUE(unit_id,revision),
   CHECK((kind IN ('place','split') AND from_location_id IS NULL AND receiver_id IS NULL AND receiver IS NULL AND dispatch_id IS NULL)
      OR (kind='dispatch' AND from_location_id IS NOT NULL AND from_location_id!=to_location_id AND receiver_id IS NOT NULL AND receiver IS NOT NULL AND actor_id IS NOT NULL AND actor_id!=receiver_id AND dispatch_id IS NULL AND quantity_minor>0)
      OR (kind IN ('receive','return') AND from_location_id IS NOT NULL AND from_location_id!=to_location_id AND receiver_id IS NOT NULL AND receiver IS NOT NULL AND dispatch_id IS NOT NULL AND actor_id IS NOT NULL))
 ) STRICT;
 CREATE INDEX IF NOT EXISTS hu_custody_receiver ON handling_custody_events(receiver_id,kind,id);
 CREATE VIEW IF NOT EXISTS handling_custody_current AS
 SELECT e.*,CASE WHEN kind='dispatch' THEN 'in_transit' ELSE 'at_location' END custody_state,
   CASE WHEN kind='dispatch' THEN NULL WHEN kind='return' THEN from_location_id ELSE to_location_id END location_id
 FROM handling_custody_events e WHERE e.revision=(SELECT max(x.revision) FROM handling_custody_events x WHERE x.unit_id=e.unit_id);
 CREATE TRIGGER IF NOT EXISTS hu_location_immutable BEFORE UPDATE ON handling_locations BEGIN SELECT RAISE(ABORT,'Handling locations are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS hu_location_no_delete BEFORE DELETE ON handling_locations BEGIN SELECT RAISE(ABORT,'Handling locations are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS hu_location_scope BEFORE INSERT ON handling_locations
 WHEN NOT EXISTS(SELECT 1 FROM inventory_warehouses w WHERE w.id=NEW.warehouse_id AND w.archived=0)
 BEGIN SELECT RAISE(ABORT,'Handling location warehouse is unavailable'); END;
 CREATE TRIGGER IF NOT EXISTS hu_custody_immutable BEFORE UPDATE ON handling_custody_events BEGIN SELECT RAISE(ABORT,'Handling custody is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS hu_custody_no_delete BEFORE DELETE ON handling_custody_events BEGIN SELECT RAISE(ABORT,'Handling custody is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS hu_custody_scope BEFORE INSERT ON handling_custody_events WHEN NOT EXISTS(
   SELECT 1 FROM handling_current u JOIN handling_locations l ON l.id=NEW.to_location_id
    JOIN inventory_warehouses w ON w.id=u.warehouse_id AND w.archived=0
   WHERE u.id=NEW.unit_id AND u.state='open' AND u.revision=NEW.stock_revision AND u.quantity_minor=NEW.quantity_minor
   AND l.warehouse_id=u.warehouse_id AND (NEW.from_location_id IS NULL OR EXISTS(
     SELECT 1 FROM handling_locations f WHERE f.id=NEW.from_location_id AND f.warehouse_id=u.warehouse_id))
 ) BEGIN SELECT RAISE(ABORT,'Handling custody scope or quantity is invalid'); END;
 CREATE TRIGGER IF NOT EXISTS hu_custody_order BEFORE INSERT ON handling_custody_events WHEN
   NEW.revision!=COALESCE((SELECT revision+1 FROM handling_custody_current WHERE unit_id=NEW.unit_id),1)
   OR (NEW.kind IN ('place','split') AND NEW.revision!=1)
   OR (NEW.kind='dispatch' AND NOT EXISTS(SELECT 1 FROM handling_custody_current c WHERE c.unit_id=NEW.unit_id AND c.custody_state='at_location' AND c.location_id=NEW.from_location_id))
   OR (NEW.kind IN ('receive','return') AND NOT EXISTS(
       SELECT 1 FROM handling_custody_current c WHERE c.unit_id=NEW.unit_id AND c.kind='dispatch' AND c.id=NEW.dispatch_id
       AND c.from_location_id=NEW.from_location_id AND c.to_location_id=NEW.to_location_id AND c.quantity_minor=NEW.quantity_minor
       AND c.stock_revision=NEW.stock_revision AND c.receiver_id=NEW.receiver_id AND c.receiver=NEW.receiver
       AND (NEW.kind!='receive' OR NEW.actor_id=c.receiver_id)
   ))
 BEGIN SELECT RAISE(ABORT,'Handling custody state or manifest changed'); END;
 CREATE TRIGGER IF NOT EXISTS hu_custody_stock_lock BEFORE INSERT ON handling_events WHEN EXISTS(
   SELECT 1 FROM handling_custody_current c WHERE c.unit_id=NEW.unit_id AND c.custody_state='in_transit')
 BEGIN SELECT RAISE(ABORT,'Handling unit is in transit'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('handling-custody-v1');
 `)
}
