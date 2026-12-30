import {initStorageCountSchema} from './storage-count-schema.mjs'
import {initReceiptPlacementSchema} from './receipt-placement-schema.mjs'
import {initStorageBatchSchema} from './storage-batch-schema.mjs'
// Address allocations are a partition of physical confirmed stock, never a second stock ledger.
export function initStorageSchema(db){db.exec(`
CREATE TABLE IF NOT EXISTS storage_locations (
 uid TEXT PRIMARY KEY CHECK(length(uid)=36), warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id),
 parent_uid TEXT REFERENCES storage_locations(uid), kind TEXT NOT NULL CHECK(kind IN ('zone','rack','bin')),
 code TEXT NOT NULL,code_key TEXT NOT NULL,name TEXT NOT NULL,path TEXT NOT NULL,
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),created_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS storage_sibling_code ON storage_locations(warehouse_id,coalesce(parent_uid,''),code_key);
CREATE INDEX IF NOT EXISTS storage_tree ON storage_locations(parent_uid);
CREATE TABLE IF NOT EXISTS storage_commands (
 id INTEGER PRIMARY KEY,request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 kind TEXT NOT NULL CHECK(kind IN ('place','remove','move')),warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id),
 variant_id INTEGER NOT NULL REFERENCES inventory_variants(id),quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 1 AND 1000000000000),
 actor_id INTEGER,actor TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS storage_events (
 location_uid TEXT NOT NULL REFERENCES storage_locations(uid),variant_id INTEGER NOT NULL REFERENCES inventory_variants(id),
 revision INTEGER NOT NULL CHECK(revision>0),command_id INTEGER NOT NULL REFERENCES storage_commands(id),
 quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 0 AND 1000000000000),
 delta_minor INTEGER NOT NULL CHECK(delta_minor BETWEEN -1000000000000 AND 1000000000000 AND delta_minor!=0),
 PRIMARY KEY(location_uid,variant_id,revision),UNIQUE(location_uid,command_id)
) STRICT;
CREATE INDEX IF NOT EXISTS storage_event_variant ON storage_events(variant_id,location_uid);
CREATE INDEX IF NOT EXISTS storage_event_command ON storage_events(command_id);
CREATE VIEW IF NOT EXISTS storage_current AS SELECT l.warehouse_id,e.* FROM storage_events e JOIN storage_locations l ON l.uid=e.location_uid
 WHERE e.revision=(SELECT max(x.revision) FROM storage_events x WHERE x.location_uid=e.location_uid AND x.variant_id=e.variant_id);
CREATE TRIGGER IF NOT EXISTS storage_location_scope BEFORE INSERT ON storage_locations WHEN
 NOT EXISTS(SELECT 1 FROM inventory_warehouses w WHERE w.id=NEW.warehouse_id AND w.archived=0)
 OR (NEW.parent_uid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM storage_locations p WHERE p.uid=NEW.parent_uid AND p.warehouse_id=NEW.warehouse_id AND p.archived=0 AND p.kind!='bin'))
 OR NEW.archived!=0 OR NEW.revision!=1 OR (SELECT count(*) FROM storage_locations)>=10000
 BEGIN SELECT RAISE(ABORT,'Storage location scope is invalid'); END;
CREATE TRIGGER IF NOT EXISTS storage_location_identity BEFORE UPDATE ON storage_locations WHEN
 NEW.uid!=OLD.uid OR NEW.warehouse_id!=OLD.warehouse_id OR NEW.parent_uid IS NOT OLD.parent_uid OR NEW.kind!=OLD.kind
 OR NEW.code!=OLD.code OR NEW.code_key!=OLD.code_key OR NEW.path!=OLD.path OR NEW.created_at!=OLD.created_at
 OR NEW.revision!=OLD.revision+1 OR OLD.archived=1
 OR (NEW.archived=1 AND (NEW.name!=OLD.name OR EXISTS(SELECT 1 FROM storage_current c WHERE c.location_uid=OLD.uid AND c.quantity_minor>0)
 OR EXISTS(SELECT 1 FROM storage_locations l WHERE l.parent_uid=OLD.uid AND l.archived=0)))
 BEGIN SELECT RAISE(ABORT,'Storage identity is immutable; only empty leaf locations can be archived'); END;
CREATE TRIGGER IF NOT EXISTS storage_location_no_delete BEFORE DELETE ON storage_locations BEGIN SELECT RAISE(ABORT,'Storage location identity is immutable'); END;
CREATE TRIGGER IF NOT EXISTS storage_commands_no_update BEFORE UPDATE ON storage_commands BEGIN SELECT RAISE(ABORT,'Storage command is immutable'); END;
CREATE TRIGGER IF NOT EXISTS storage_commands_no_delete BEFORE DELETE ON storage_commands BEGIN SELECT RAISE(ABORT,'Storage command is immutable'); END;
CREATE TRIGGER IF NOT EXISTS storage_events_no_update BEFORE UPDATE ON storage_events BEGIN SELECT RAISE(ABORT,'Storage event is immutable'); END;
CREATE TRIGGER IF NOT EXISTS storage_events_no_delete BEFORE DELETE ON storage_events BEGIN SELECT RAISE(ABORT,'Storage event is immutable'); END;
CREATE TRIGGER IF NOT EXISTS storage_event_guard BEFORE INSERT ON storage_events WHEN
 NEW.revision!=coalesce((SELECT revision+1 FROM storage_current WHERE location_uid=NEW.location_uid AND variant_id=NEW.variant_id),1)
 OR (NEW.revision=1 AND (SELECT count(*) FROM storage_current WHERE location_uid=NEW.location_uid)>=2000)
 OR NEW.quantity_minor!=NEW.delta_minor+coalesce((SELECT quantity_minor FROM storage_current WHERE location_uid=NEW.location_uid AND variant_id=NEW.variant_id),0)
 OR NOT EXISTS(SELECT 1 FROM storage_locations l JOIN inventory_warehouses w ON w.id=l.warehouse_id AND w.archived=0
 JOIN inventory_variants v ON v.id=NEW.variant_id AND v.archived=0
 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0
 JOIN inventory_positions p ON p.warehouse_id=l.warehouse_id AND p.variant_id=v.id
 JOIN storage_commands c ON c.id=NEW.command_id AND c.warehouse_id=l.warehouse_id AND c.variant_id=v.id
 WHERE l.uid=NEW.location_uid AND l.kind='bin' AND l.archived=0 AND abs(NEW.delta_minor)=c.quantity_minor
 AND (c.kind='move' OR (c.kind='place' AND NEW.delta_minor>0) OR (c.kind='remove' AND NEW.delta_minor<0))
 AND NOT EXISTS(SELECT 1 FROM storage_events e WHERE e.command_id=c.id AND (c.kind!='move' OR e.delta_minor=NEW.delta_minor))
 AND NEW.quantity_minor+coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=l.warehouse_id AND s.variant_id=v.id AND s.location_uid!=l.uid),0)
 +coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=l.warehouse_id AND h.variant_id=v.id),0)<=p.quantity_minor)
 BEGIN SELECT RAISE(ABORT,'Invalid storage event or allocation exceeds recorded stock'); END;
CREATE TRIGGER IF NOT EXISTS storage_physical_floor BEFORE UPDATE OF quantity_minor ON inventory_positions WHEN
 NEW.quantity_minor < coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=OLD.warehouse_id AND s.variant_id=OLD.variant_id),0)
 +coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=OLD.warehouse_id AND h.variant_id=OLD.variant_id),0)
 BEGIN SELECT RAISE(ABORT,'Inventory quantity is allocated to storage cells or handling units'); END;
CREATE TRIGGER IF NOT EXISTS storage_handling_floor BEFORE INSERT ON handling_events WHEN NEW.quantity_minor>coalesce((SELECT quantity_minor FROM handling_current WHERE id=NEW.unit_id),0)
 AND NOT EXISTS(SELECT 1 FROM handling_units u JOIN inventory_positions p ON p.warehouse_id=u.warehouse_id AND p.variant_id=u.variant_id WHERE u.id=NEW.unit_id
 AND NEW.quantity_minor+coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=u.warehouse_id AND h.variant_id=u.variant_id AND h.id!=u.id),0)
 +coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=u.warehouse_id AND s.variant_id=u.variant_id),0)<=p.quantity_minor)
 BEGIN SELECT RAISE(ABORT,'Handling allocation exceeds unassigned stock'); END;
CREATE TRIGGER IF NOT EXISTS storage_warehouse_archive BEFORE UPDATE OF archived ON inventory_warehouses WHEN NEW.archived=1 AND EXISTS(
 SELECT 1 FROM storage_current c WHERE c.warehouse_id=OLD.id AND c.quantity_minor>0)
 BEGIN SELECT RAISE(ABORT,'Warehouse has stock allocated to storage cells'); END;
CREATE TRIGGER IF NOT EXISTS storage_variant_archive BEFORE UPDATE OF archived ON inventory_variants WHEN NEW.archived=1 AND EXISTS(
 SELECT 1 FROM storage_current c WHERE c.variant_id=OLD.id AND c.quantity_minor>0)
 BEGIN SELECT RAISE(ABORT,'Variant has stock allocated to storage cells'); END;
CREATE TRIGGER IF NOT EXISTS storage_item_archive BEFORE UPDATE OF archived ON inventory_items WHEN NEW.archived=1 AND EXISTS(
 SELECT 1 FROM storage_current c JOIN inventory_variants v ON v.id=c.variant_id WHERE v.item_id=OLD.id AND c.quantity_minor>0)
 BEGIN SELECT RAISE(ABORT,'Item has stock allocated to storage cells'); END;
INSERT OR IGNORE INTO schema_migrations(name) VALUES('storage-address-v1');
`);initStorageBatchSchema(db);initStorageCountSchema(db);initReceiptPlacementSchema(db)}
