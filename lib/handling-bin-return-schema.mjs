// Reviewed return of unused goods from an existing handling unit into a storage bin.
// Links canonical allocation movements; never creates a second physical ledger.
export function initHandlingBinReturnSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS handling_bin_returns(
  request_id TEXT PRIMARY KEY NOT NULL CHECK(length(request_id)=36),
  unit_id TEXT NOT NULL REFERENCES handling_units(id),location_uid TEXT NOT NULL REFERENCES storage_locations(uid),
  warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id),variant_id INTEGER NOT NULL REFERENCES inventory_variants(id),
  quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 1 AND 1000000000000),
  handling_revision_before INTEGER NOT NULL CHECK(handling_revision_before>0),
  storage_revision_before INTEGER NOT NULL CHECK(storage_revision_before>=0),
  handling_command_id INTEGER NOT NULL UNIQUE REFERENCES handling_commands(id),
  storage_command_id INTEGER NOT NULL UNIQUE REFERENCES storage_commands(id),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),actor_id INTEGER,created_at TEXT NOT NULL,
  result TEXT NOT NULL CHECK(json_valid(result) AND json_type(result)='object')
 ) STRICT;
 CREATE INDEX IF NOT EXISTS handling_bin_returns_unit ON handling_bin_returns(unit_id,created_at);
 CREATE TRIGGER IF NOT EXISTS handling_bin_return_guard BEFORE INSERT ON handling_bin_returns WHEN NOT EXISTS(
  SELECT 1 FROM handling_units u JOIN production_demands d ON d.id=u.demand_id
  JOIN handling_commands h ON h.id=NEW.handling_command_id JOIN handling_events he ON he.command_id=h.id AND he.unit_id=u.id
  JOIN handling_events hp ON hp.unit_id=u.id AND hp.revision=he.revision-1
  JOIN handling_current hc ON hc.id=u.id AND hc.revision=he.revision
  JOIN storage_commands s ON s.id=NEW.storage_command_id JOIN storage_events se ON se.command_id=s.id
  JOIN storage_current sc ON sc.location_uid=se.location_uid AND sc.variant_id=se.variant_id AND sc.revision=se.revision
  JOIN storage_locations l ON l.uid=se.location_uid
  WHERE u.id=NEW.unit_id AND d.kind='job' AND d.source='from_stock' AND u.variant_id=NEW.variant_id AND u.warehouse_id=NEW.warehouse_id
  AND h.kind='unpack' AND h.request_id='bin-return-unpack:'||NEW.request_id AND h.actor_id IS NEW.actor_id
  AND he.state='open' AND he.revision=NEW.handling_revision_before+1 AND hp.quantity_minor-he.quantity_minor=NEW.quantity_minor
  AND s.kind='place' AND s.request_id='bin-return-place:'||NEW.request_id AND s.actor_id IS NEW.actor_id
  AND s.variant_id=NEW.variant_id AND s.warehouse_id=NEW.warehouse_id AND s.quantity_minor=NEW.quantity_minor
  AND se.variant_id=NEW.variant_id AND se.location_uid=NEW.location_uid AND se.revision=NEW.storage_revision_before+1 AND se.delta_minor=NEW.quantity_minor
  AND l.kind='bin' AND l.warehouse_id=NEW.warehouse_id AND l.archived=0
 ) BEGIN SELECT RAISE(ABORT,'Handling bin return does not match exact allocation movements'); END;
 CREATE TRIGGER IF NOT EXISTS handling_bin_return_no_update BEFORE UPDATE ON handling_bin_returns BEGIN SELECT RAISE(ABORT,'Handling bin returns are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS handling_bin_return_no_delete BEFORE DELETE ON handling_bin_returns BEGIN SELECT RAISE(ABORT,'Handling bin returns are immutable'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('handling-bin-return-v1');
 `)}
