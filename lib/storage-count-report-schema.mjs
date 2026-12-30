// Derived observation index. Immutable source storage_counts remains the
// audit receipt. Projection backfills once and is populated atomically on
// every subsequent receipt; never infer rows from current inventory.
const columns='request_id,warehouse_id,location_uid,variant_id,created_at,sku,item_name,unit,precision,recorded_minor,observed_minor,delta_minor,resolution,outcome,warehouse_minor,warehouse_revision,cell_revision_after,cell_record_before,command_id'
const projection=(receipt,from)=>`SELECT ${receipt}.request_id,l.warehouse_id,${receipt}.location_uid,json_extract(j.value,'$.variant_id'),${receipt}.created_at,
 json_extract(j.value,'$.sku'),json_extract(j.value,'$.item_name'),json_extract(j.value,'$.unit'),json_extract(j.value,'$.precision'),
 json_extract(j.value,'$.recorded_minor'),json_extract(j.value,'$.observed_minor'),json_extract(j.value,'$.delta_minor'),
 json_extract(j.value,'$.resolution'),json_extract(j.value,'$.outcome'),json_extract(j.value,'$.position.quantity_minor'),json_extract(j.value,'$.position.revision'),
 json_extract(j.value,'$.cell_revision')+CASE WHEN json_extract(j.value,'$.command_id') IS NULL THEN 0 ELSE 1 END,
 CASE WHEN json_type(j.value,'$.cell')='object' THEN 1 ELSE 0 END,json_extract(j.value,'$.command_id')
 ${from}`
export function initStorageCountReportSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS storage_count_observations(
 id INTEGER PRIMARY KEY,
 request_id TEXT NOT NULL REFERENCES storage_counts(request_id) ON DELETE RESTRICT,
 warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id),
 location_uid TEXT NOT NULL REFERENCES storage_locations(uid),
 variant_id INTEGER NOT NULL REFERENCES inventory_variants(id),
 created_at TEXT NOT NULL,sku TEXT NOT NULL,item_name TEXT NOT NULL,unit TEXT NOT NULL,precision INTEGER NOT NULL CHECK(precision BETWEEN 0 AND 3),
 recorded_minor INTEGER NOT NULL CHECK(recorded_minor BETWEEN 0 AND 1000000000000),
 observed_minor INTEGER NOT NULL CHECK(observed_minor BETWEEN 0 AND 1000000000000),
 delta_minor INTEGER NOT NULL CHECK(delta_minor=observed_minor-recorded_minor),
 resolution TEXT NOT NULL CHECK(resolution IN ('record','reconcile')),
 outcome TEXT NOT NULL CHECK(outcome IN ('recorded','unresolved','reconciled')),
 warehouse_minor INTEGER CHECK(warehouse_minor BETWEEN 0 AND 1000000000000),
 warehouse_revision INTEGER CHECK(warehouse_revision>0),
 cell_revision_after INTEGER NOT NULL CHECK(cell_revision_after>=0),
 cell_record_before INTEGER NOT NULL CHECK(cell_record_before IN (0,1)),
 command_id INTEGER REFERENCES storage_commands(id),
 CHECK((warehouse_minor IS NULL)=(warehouse_revision IS NULL)),
 CHECK((outcome='reconciled')=(command_id IS NOT NULL)),
 UNIQUE(request_id,variant_id)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS storage_count_observation_period ON storage_count_observations(warehouse_id,created_at,id);
 CREATE INDEX IF NOT EXISTS storage_count_observation_pair ON storage_count_observations(warehouse_id,location_uid,variant_id,created_at,id);
 CREATE INDEX IF NOT EXISTS storage_count_observation_cell ON storage_count_observations(warehouse_id,location_uid,created_at,id);
 CREATE TRIGGER IF NOT EXISTS storage_count_observation_scope BEFORE INSERT ON storage_count_observations WHEN NOT EXISTS(
 SELECT 1 FROM storage_counts r JOIN storage_locations l ON l.uid=r.location_uid JOIN json_each(r.result,'$.rows') j
 WHERE r.request_id=NEW.request_id AND r.location_uid=NEW.location_uid AND r.created_at=NEW.created_at AND l.warehouse_id=NEW.warehouse_id
 AND json_extract(j.value,'$.variant_id')=NEW.variant_id AND json_extract(j.value,'$.sku')=NEW.sku AND json_extract(j.value,'$.item_name')=NEW.item_name
 AND json_extract(j.value,'$.unit')=NEW.unit AND json_extract(j.value,'$.precision')=NEW.precision
 AND json_extract(j.value,'$.recorded_minor')=NEW.recorded_minor AND json_extract(j.value,'$.observed_minor')=NEW.observed_minor AND json_extract(j.value,'$.delta_minor')=NEW.delta_minor
 AND json_extract(j.value,'$.resolution')=NEW.resolution AND json_extract(j.value,'$.outcome')=NEW.outcome
 AND json_extract(j.value,'$.position.quantity_minor') IS NEW.warehouse_minor AND json_extract(j.value,'$.position.revision') IS NEW.warehouse_revision
 AND json_extract(j.value,'$.command_id') IS NEW.command_id
 AND json_extract(j.value,'$.cell_revision')+CASE WHEN NEW.command_id IS NULL THEN 0 ELSE 1 END=NEW.cell_revision_after
 AND CASE WHEN json_type(j.value,'$.cell')='object' THEN 1 ELSE 0 END=NEW.cell_record_before
 ) BEGIN SELECT RAISE(ABORT,'Count report observation must match its immutable receipt'); END;
 CREATE TRIGGER IF NOT EXISTS storage_count_observation_no_update BEFORE UPDATE ON storage_count_observations BEGIN SELECT RAISE(ABORT,'Count report observations are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS storage_count_observation_no_delete BEFORE DELETE ON storage_count_observations BEGIN SELECT RAISE(ABORT,'Count report observations are immutable'); END;
 `)
 if(!db.prepare("SELECT 1 FROM schema_migrations WHERE name='storage-count-report-v1'").get()){
  db.exec(`INSERT INTO storage_count_observations(${columns}) ${projection('s',"FROM storage_counts s JOIN storage_locations l ON l.uid=s.location_uid JOIN json_each(s.result,'$.rows') j ORDER BY s.rowid,CAST(j.key AS INTEGER)")};
  INSERT INTO schema_migrations(name) VALUES('storage-count-report-v1');`)
 }
 db.exec(`
 CREATE TRIGGER IF NOT EXISTS storage_count_observation_project AFTER INSERT ON storage_counts BEGIN
 INSERT INTO storage_count_observations(${columns}) ${projection('NEW',"FROM storage_locations l JOIN json_each(NEW.result,'$.rows') j WHERE l.uid=NEW.location_uid")};
 END;
 `)
}
