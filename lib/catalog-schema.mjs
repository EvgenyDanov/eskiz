// Additive commercial/organisational metadata around the existing inventory identities.
// A catalog edit never posts an inventory document. Services cannot own variant SKUs.
export function initCatalogSchema(db) {
 db.exec(`
 CREATE TABLE IF NOT EXISTS catalog_groups (
   id INTEGER PRIMARY KEY,
   parent_id INTEGER REFERENCES catalog_groups(id) ON DELETE RESTRICT,
   name TEXT NOT NULL,name_key TEXT NOT NULL,
   revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),created_at TEXT NOT NULL
 ) STRICT;
 CREATE UNIQUE INDEX IF NOT EXISTS catalog_group_sibling ON catalog_groups(COALESCE(parent_id,0),name_key);
 CREATE TRIGGER IF NOT EXISTS catalog_group_parent_immutable BEFORE UPDATE OF parent_id ON catalog_groups
 WHEN NEW.parent_id IS NOT OLD.parent_id BEGIN SELECT RAISE(ABORT,'Catalog group parent is immutable'); END;
 CREATE TABLE IF NOT EXISTS catalog_item_details (
   item_id INTEGER PRIMARY KEY REFERENCES inventory_items(id) ON DELETE RESTRICT,
   group_id INTEGER REFERENCES catalog_groups(id) ON DELETE RESTRICT,
   product_type TEXT NOT NULL DEFAULT 'stock' CHECK(product_type IN ('stock','service')),
   catalog_article TEXT NOT NULL DEFAULT '',catalog_article_key TEXT NOT NULL DEFAULT '',
   external_code TEXT NOT NULL DEFAULT '',external_code_key TEXT NOT NULL DEFAULT '',
   description TEXT NOT NULL DEFAULT '',country TEXT NOT NULL DEFAULT '',supplier TEXT NOT NULL DEFAULT '',
   vat TEXT NOT NULL DEFAULT '',attributes TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(attributes) AND json_type(attributes)='object'),
   currency TEXT NOT NULL DEFAULT 'RUB' CHECK(length(currency)=3),
   sale_minor INTEGER CHECK(sale_minor BETWEEN 0 AND 1000000000000),
   purchase_minor INTEGER CHECK(purchase_minor BETWEEN 0 AND 1000000000000),
   minimum_minor INTEGER CHECK(minimum_minor BETWEEN 0 AND 1000000000000),
   revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS catalog_item_group ON catalog_item_details(group_id);
 CREATE TABLE IF NOT EXISTS catalog_variant_details (
   variant_id INTEGER PRIMARY KEY REFERENCES inventory_variants(id) ON DELETE RESTRICT,
   catalog_article TEXT NOT NULL DEFAULT '',catalog_article_key TEXT NOT NULL DEFAULT '',
   external_code TEXT NOT NULL DEFAULT '',external_code_key TEXT NOT NULL DEFAULT '',
   description TEXT NOT NULL DEFAULT '',
   currency TEXT NOT NULL DEFAULT 'RUB' CHECK(length(currency)=3),
   sale_minor INTEGER CHECK(sale_minor BETWEEN 0 AND 1000000000000),
   purchase_minor INTEGER CHECK(purchase_minor BETWEEN 0 AND 1000000000000),
   minimum_minor INTEGER CHECK(minimum_minor BETWEEN 0 AND 1000000000000),
   revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS catalog_barcodes (
   code TEXT PRIMARY KEY,search_key TEXT NOT NULL,
   type TEXT NOT NULL CHECK(type IN ('EAN13','EAN8','CODE128','UPC','GTIN','OTHER')),
   item_id INTEGER REFERENCES inventory_items(id) ON DELETE RESTRICT,
   variant_id INTEGER REFERENCES inventory_variants(id) ON DELETE RESTRICT,
   CHECK((item_id IS NULL)!=(variant_id IS NULL))
 ) STRICT;
 CREATE INDEX IF NOT EXISTS catalog_barcode_item ON catalog_barcodes(item_id);
 CREATE INDEX IF NOT EXISTS catalog_barcode_variant ON catalog_barcodes(variant_id);
 CREATE TRIGGER IF NOT EXISTS catalog_service_not_stock BEFORE INSERT ON catalog_item_details WHEN NEW.product_type='service'
 AND (EXISTS(SELECT 1 FROM inventory_variants WHERE item_id=NEW.item_id)
   OR NOT EXISTS(SELECT 1 FROM inventory_items WHERE id=NEW.item_id AND kind='other' AND unit='piece' AND precision=0 AND supply_mode='unspecified'))
 BEGIN SELECT RAISE(ABORT,'A service cannot own a stock variant'); END;
 CREATE TRIGGER IF NOT EXISTS catalog_type_immutable BEFORE UPDATE OF product_type ON catalog_item_details WHEN NEW.product_type!=OLD.product_type
 BEGIN SELECT RAISE(ABORT,'Catalog product type is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS catalog_service_marker_guard BEFORE DELETE ON catalog_item_details WHEN OLD.product_type='service'
 BEGIN SELECT RAISE(ABORT,'Catalog service marker cannot be removed'); END;
 CREATE TRIGGER IF NOT EXISTS catalog_service_variant_guard BEFORE INSERT ON inventory_variants
 WHEN EXISTS(SELECT 1 FROM catalog_item_details WHERE item_id=NEW.item_id AND product_type='service')
 BEGIN SELECT RAISE(ABORT,'A service cannot own a stock variant'); END;
 CREATE TRIGGER IF NOT EXISTS catalog_service_core_guard BEFORE UPDATE OF kind,supply_mode ON inventory_items
 WHEN (NEW.kind!='other' OR NEW.supply_mode!='unspecified')
 AND EXISTS(SELECT 1 FROM catalog_item_details WHERE item_id=NEW.id AND product_type='service')
 BEGIN SELECT RAISE(ABORT,'A service is not a stock product'); END;
 CREATE TABLE IF NOT EXISTS catalog_photos (
   id INTEGER PRIMARY KEY,
   item_id INTEGER UNIQUE REFERENCES inventory_items(id) ON DELETE CASCADE,
   variant_id INTEGER UNIQUE REFERENCES inventory_variants(id) ON DELETE CASCADE,
   mime TEXT NOT NULL CHECK(mime IN ('image/png','image/jpeg','image/webp')),
   width INTEGER NOT NULL CHECK(width BETWEEN 1 AND 1600),
   height INTEGER NOT NULL CHECK(height BETWEEN 1 AND 1600),
   sha256 TEXT NOT NULL CHECK(length(sha256)=64),
   bytes BLOB NOT NULL CHECK(length(bytes) BETWEEN 1 AND 524288),
   CHECK((item_id IS NULL)!=(variant_id IS NULL))
 ) STRICT;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('catalog-photos-v1');
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('catalog-details-v1');
 `)
 initCatalogImportSchema(db)
}

// Source identity is retained independently from the editable catalog metadata.
// Catalog records have stable IDs; a future deletion must not silently free a source UUID.
export function initCatalogImportSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS catalog_import_source (
  source_uuid TEXT PRIMARY KEY NOT NULL CHECK(length(source_uuid)=36),
  source_type TEXT NOT NULL CHECK(source_type IN ('product','service','variant')),
  item_id INTEGER UNIQUE REFERENCES inventory_items(id) ON DELETE RESTRICT,
  variant_id INTEGER UNIQUE REFERENCES inventory_variants(id) ON DELETE RESTRICT,
  source_code TEXT NOT NULL,source_external TEXT NOT NULL,source_row_sha256 TEXT NOT NULL CHECK(length(source_row_sha256)=64),
  source_payload TEXT NOT NULL CHECK(json_valid(source_payload) AND json_type(source_payload)='object'),
  source_parent_uuid TEXT, resolved_parent_uuid TEXT REFERENCES catalog_import_source(source_uuid) ON DELETE RESTRICT,
  created_at TEXT NOT NULL, actor_id INTEGER,
  CHECK((source_type='variant' AND variant_id IS NOT NULL AND item_id IS NULL AND resolved_parent_uuid IS NOT NULL) OR
        (source_type!='variant' AND item_id IS NOT NULL AND variant_id IS NULL AND resolved_parent_uuid IS NULL))
 ) STRICT;
 CREATE TABLE IF NOT EXISTS catalog_import_receipts (
  request_id TEXT PRIMARY KEY NOT NULL,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  result TEXT NOT NULL CHECK(json_valid(result)),created_at TEXT NOT NULL,actor_id INTEGER
 ) STRICT;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('catalog-source-import-v1');
 `)
}
