import {initInventoryOpeningImportSchema} from './inventory-opening-schema.mjs'
// Own inventory, distinct from supplier availability and purchase orders. No historical balance backfill.
export function initInventorySchema(db) {
 db.exec(`
 CREATE TABLE IF NOT EXISTS inventory_items (
  id INTEGER PRIMARY KEY,article TEXT NOT NULL,article_key TEXT NOT NULL UNIQUE,name TEXT NOT NULL,name_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('product','raw_material','consumable','semi_finished','other')),
  supply_mode TEXT NOT NULL CHECK(supply_mode IN ('manufactured','purchased','mixed','unspecified')),
  unit TEXT NOT NULL CHECK(unit IN ('piece','kg','g','m','cm','mm','l','ml','m2','cm2','pack','roll','set')),
  precision INTEGER NOT NULL CHECK(precision BETWEEN 0 AND 3 AND (unit NOT IN ('piece','pack','set') OR precision=0)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),created_at TEXT NOT NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS inventory_variants (
  id INTEGER PRIMARY KEY,item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
  sku TEXT NOT NULL,sku_key TEXT NOT NULL UNIQUE,parameters TEXT NOT NULL CHECK(json_valid(parameters)),parameter_key TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),created_at TEXT NOT NULL,
  UNIQUE(item_id,parameter_key)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS inventory_warehouses (
  id INTEGER PRIMARY KEY,code TEXT NOT NULL,code_key TEXT NOT NULL UNIQUE,name TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),created_at TEXT NOT NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS inventory_documents (
  id INTEGER PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('opening','receipt','issue','transfer','stocktake','reversal')),
  request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL,actor_id INTEGER,actor TEXT NOT NULL,
  reason TEXT NOT NULL,created_at TEXT NOT NULL,reversal_of INTEGER UNIQUE REFERENCES inventory_documents(id) ON DELETE RESTRICT,
  CHECK((kind='reversal')=(reversal_of IS NOT NULL))
 ) STRICT;
 CREATE TABLE IF NOT EXISTS inventory_positions (
  warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
  variant_id INTEGER NOT NULL REFERENCES inventory_variants(id) ON DELETE RESTRICT,
  quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 0 AND 1000000000000),revision INTEGER NOT NULL CHECK(revision>0),
  last_document_id INTEGER NOT NULL REFERENCES inventory_documents(id) ON DELETE RESTRICT,opened_at TEXT NOT NULL,
  PRIMARY KEY(warehouse_id,variant_id)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS inventory_position_variant ON inventory_positions(variant_id,warehouse_id);
 CREATE TABLE IF NOT EXISTS inventory_movements (
  id INTEGER PRIMARY KEY,document_id INTEGER NOT NULL REFERENCES inventory_documents(id) ON DELETE RESTRICT,seq INTEGER NOT NULL CHECK(seq>=0),
  warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,variant_id INTEGER NOT NULL REFERENCES inventory_variants(id) ON DELETE RESTRICT,
  delta_minor INTEGER NOT NULL CHECK(delta_minor BETWEEN -1000000000000 AND 1000000000000),
  quantity_after_minor INTEGER NOT NULL CHECK(quantity_after_minor BETWEEN 0 AND 1000000000000),revision_after INTEGER NOT NULL CHECK(revision_after>0),
  sku TEXT NOT NULL,item_name TEXT NOT NULL,warehouse TEXT NOT NULL,unit TEXT NOT NULL,precision INTEGER NOT NULL CHECK(precision BETWEEN 0 AND 3),
  counterparty_warehouse_id INTEGER REFERENCES inventory_warehouses(id) ON DELETE RESTRICT CHECK(counterparty_warehouse_id IS NULL OR counterparty_warehouse_id!=warehouse_id),
  UNIQUE(document_id,seq),UNIQUE(document_id,warehouse_id,variant_id)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS inventory_movement_position ON inventory_movements(warehouse_id,variant_id,document_id);
 CREATE INDEX IF NOT EXISTS inventory_movement_variant ON inventory_movements(variant_id,document_id);
 CREATE TRIGGER IF NOT EXISTS inventory_documents_no_update BEFORE UPDATE ON inventory_documents BEGIN SELECT RAISE(ABORT,'Inventory documents are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS inventory_documents_no_delete BEFORE DELETE ON inventory_documents BEGIN SELECT RAISE(ABORT,'Inventory documents are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS inventory_movements_no_update BEFORE UPDATE ON inventory_movements BEGIN SELECT RAISE(ABORT,'Inventory movements are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS inventory_movements_no_delete BEFORE DELETE ON inventory_movements BEGIN SELECT RAISE(ABORT,'Inventory movements are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS inventory_item_identity BEFORE UPDATE OF article,article_key,unit,precision ON inventory_items WHEN NEW.article!=OLD.article OR NEW.article_key!=OLD.article_key OR NEW.unit!=OLD.unit OR NEW.precision!=OLD.precision BEGIN SELECT RAISE(ABORT,'Inventory item identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS inventory_variant_identity BEFORE UPDATE OF item_id,sku,sku_key,parameters,parameter_key ON inventory_variants WHEN NEW.item_id!=OLD.item_id OR NEW.sku!=OLD.sku OR NEW.sku_key!=OLD.sku_key OR NEW.parameters!=OLD.parameters OR NEW.parameter_key!=OLD.parameter_key BEGIN SELECT RAISE(ABORT,'Inventory variant identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS inventory_warehouse_identity BEFORE UPDATE OF code,code_key ON inventory_warehouses WHEN NEW.code!=OLD.code OR NEW.code_key!=OLD.code_key BEGIN SELECT RAISE(ABORT,'Inventory warehouse identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS inventory_position_open_guard BEFORE INSERT ON inventory_positions
 WHEN NEW.revision!=1 OR NOT EXISTS (
   SELECT 1 FROM inventory_movements m JOIN inventory_documents d ON d.id=m.document_id
   WHERE m.document_id=NEW.last_document_id AND m.warehouse_id=NEW.warehouse_id AND m.variant_id=NEW.variant_id
   AND d.kind='opening' AND m.revision_after=1 AND m.delta_minor=NEW.quantity_minor AND m.quantity_after_minor=NEW.quantity_minor
 ) BEGIN SELECT RAISE(ABORT,'Inventory opening must match its ledger movement'); END;
 CREATE TRIGGER IF NOT EXISTS inventory_position_update_guard BEFORE UPDATE ON inventory_positions
 WHEN NEW.warehouse_id!=OLD.warehouse_id OR NEW.variant_id!=OLD.variant_id OR NEW.opened_at!=OLD.opened_at
 OR NEW.revision!=OLD.revision+1 OR NEW.last_document_id<=OLD.last_document_id OR NOT EXISTS (
   SELECT 1 FROM inventory_movements m JOIN inventory_documents d ON d.id=m.document_id
   WHERE m.document_id=NEW.last_document_id AND m.warehouse_id=NEW.warehouse_id AND m.variant_id=NEW.variant_id
   AND d.kind!='opening' AND m.revision_after=NEW.revision AND m.quantity_after_minor=NEW.quantity_minor AND m.delta_minor=NEW.quantity_minor-OLD.quantity_minor
 ) BEGIN SELECT RAISE(ABORT,'Inventory position must match its ledger movement'); END;
 CREATE TRIGGER IF NOT EXISTS inventory_position_no_delete BEFORE DELETE ON inventory_positions BEGIN SELECT RAISE(ABORT,'Inventory position history cannot be deleted'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('inventory-slice1-v1');
 `)
 initInventoryOpeningImportSchema(db)
}
