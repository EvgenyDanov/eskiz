// Reviewed, immutable link between one exact recorded specification position and a new
// material demand. The original source row has no durable ID; its full fingerprint is
// the conservative identity within a specification scope, never guessed by index/SKU alone.
export function initSpecMaterialDemandSchema(db){db.exec(`
CREATE TABLE IF NOT EXISTS spec_material_demands(
 id INTEGER PRIMARY KEY,scope_id INTEGER NOT NULL REFERENCES spec_revision_scopes(id),
 spec_revision_id INTEGER NOT NULL REFERENCES spec_revisions(id),spec_sha256 TEXT NOT NULL CHECK(length(spec_sha256)=64),
 position_index INTEGER NOT NULL CHECK(position_index BETWEEN 0 AND 99),
 position_sha256 TEXT NOT NULL CHECK(length(position_sha256)=64),raw_position_sha256 TEXT NOT NULL CHECK(length(raw_position_sha256)=64),
 demand_id INTEGER NOT NULL UNIQUE REFERENCES production_demands(id),variant_id INTEGER NOT NULL REFERENCES inventory_variants(id),
 quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 1 AND 1000000000000),size TEXT NOT NULL CHECK(length(size) BETWEEN 1 AND 40),
 source TEXT NOT NULL CHECK(source IN ('from_stock','manufactured','purchased')),
 request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),review_sha256 TEXT NOT NULL CHECK(length(review_sha256)=64),
 actor_id INTEGER NOT NULL CHECK(actor_id>0),actor TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(spec_revision_id,position_index),UNIQUE(scope_id,raw_position_sha256)
) STRICT;
CREATE INDEX IF NOT EXISTS spec_material_scope ON spec_material_demands(scope_id);
CREATE TRIGGER IF NOT EXISTS spec_material_link_guard BEFORE INSERT ON spec_material_demands WHEN NOT EXISTS(
 SELECT 1 FROM spec_revisions r JOIN spec_revision_scopes ss ON ss.id=r.scope_id AND ss.kind='job'
 JOIN jobs j ON j.id=ss.job_id AND j.status='active'
 JOIN production_demands d ON d.id=NEW.demand_id AND d.kind='job' AND d.job_id=j.id AND d.original_job_id=j.id
 JOIN production_demand_events de ON de.demand_id=d.id AND de.action='created' AND de.actor_id=NEW.actor_id
 JOIN inventory_variants v ON v.id=d.variant_id AND v.archived=0 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0
 LEFT JOIN catalog_item_details m ON m.item_id=i.id
 WHERE r.id=NEW.spec_revision_id AND ss.id=NEW.scope_id AND r.hash=NEW.spec_sha256
 AND r.number=(SELECT max(x.number) FROM spec_revisions x WHERE x.scope_id=ss.id)
 AND (SELECT e.action FROM spec_revision_events e WHERE e.revision_id=r.id ORDER BY e.id DESC LIMIT 1)='approve'
 AND de.created_at>=(SELECT e.at FROM spec_revision_events e WHERE e.revision_id=r.id AND e.action='approve' ORDER BY e.id DESC LIMIT 1)
 AND json_extract(r.snapshot,'$.schema_version')=2 AND json_extract(r.snapshot,'$.position_source')='job_lines'
 AND json_array_length(r.snapshot,'$.warnings')=0
 AND NOT EXISTS(SELECT 1 FROM json_each(r.snapshot,'$.attachments') a WHERE json_extract(a.value,'$.integrity') IS NOT 'verified')
 AND json_array_length(r.snapshot,'$.raw_position_fingerprints')=json_array_length(r.snapshot,'$.positions')
 AND json_extract(r.snapshot,'$.raw_position_fingerprints['||NEW.position_index||']')=NEW.raw_position_sha256
 AND (SELECT count(*) FROM json_each(r.snapshot,'$.raw_position_fingerprints') f WHERE f.value=NEW.raw_position_sha256)=1
 AND NOT EXISTS(SELECT 1 FROM spec_material_demands l WHERE l.scope_id=ss.id AND (SELECT count(*) FROM json_each(r.snapshot,'$.raw_position_fingerprints') f WHERE f.value=l.raw_position_sha256)!=1)
 AND json_extract(r.snapshot,'$.positions['||NEW.position_index||'].catalog_variant_id')=NEW.variant_id
 AND json_extract(r.snapshot,'$.positions['||NEW.position_index||'].sku')=d.sku AND d.sku=v.sku
 AND json_extract(r.snapshot,'$.positions['||NEW.position_index||'].qty')=NEW.quantity_minor
 AND (SELECT count(*) FROM json_each(r.snapshot,'$.positions['||NEW.position_index||'].sizes') z WHERE z.value>0)=1
 AND EXISTS(SELECT 1 FROM json_each(r.snapshot,'$.positions['||NEW.position_index||'].sizes') z WHERE z.key=NEW.size AND z.type='integer' AND z.value=NEW.quantity_minor)
 AND CASE WHEN json_valid(j.line_sizes) THEN
 json_extract(j.line_sizes,'$['||NEW.position_index||'].catalog_variant_id')=NEW.variant_id
 AND json_extract(j.line_sizes,'$['||NEW.position_index||'].sku')=d.sku
 AND (SELECT count(*) FROM json_each(j.line_sizes,'$['||NEW.position_index||'].sizes') z WHERE z.value>0)=1
 AND EXISTS(SELECT 1 FROM json_each(j.line_sizes,'$['||NEW.position_index||'].sizes') z WHERE z.key=NEW.size AND z.type='integer' AND z.value=NEW.quantity_minor)
 ELSE 0 END
 AND NEW.variant_id=d.variant_id AND NEW.quantity_minor=d.quantity_minor AND NEW.source=d.source
 AND d.unit='piece' AND d.precision=0 AND i.unit='piece' AND i.precision=0 AND coalesce(m.product_type,'stock')='stock'
 AND NOT EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled')
 AND NOT EXISTS(SELECT 1 FROM quarantine_replacements l WHERE l.replacement_demand_id=d.id)
 AND NOT EXISTS(SELECT 1 FROM handling_current hc WHERE hc.demand_id=d.id)
 AND NOT EXISTS(SELECT 1 FROM picking_tasks pt WHERE pt.demand_id=d.id)
 AND NOT EXISTS(SELECT 1 FROM procurement_orders po WHERE po.demand_id=d.id)
 AND NOT EXISTS(SELECT 1 FROM production_execution_plans ep WHERE ep.demand_id=d.id)
 AND NOT EXISTS(SELECT 1 FROM production_demands other WHERE other.job_id=j.id AND other.variant_id=d.variant_id AND other.id!=d.id
  AND NOT EXISTS(SELECT 1 FROM spec_material_demands l WHERE l.demand_id=other.id)
  AND NOT EXISTS(SELECT 1 FROM quarantine_replacements l WHERE l.replacement_demand_id=other.id))
 ) BEGIN SELECT RAISE(ABORT,'Material demand requires exact approved unique specification position and no ambiguous manual demand'); END;
CREATE TRIGGER IF NOT EXISTS spec_material_no_update BEFORE UPDATE ON spec_material_demands BEGIN SELECT RAISE(ABORT,'Material demand mapping is immutable'); END;
CREATE TRIGGER IF NOT EXISTS spec_material_no_delete BEFORE DELETE ON spec_material_demands BEGIN SELECT RAISE(ABORT,'Material demand mapping is immutable'); END;
-- Rebinding changes only authorization, never the source demand or its original link.
CREATE TABLE IF NOT EXISTS spec_material_rebindings(
 id INTEGER PRIMARY KEY,link_id INTEGER NOT NULL REFERENCES spec_material_demands(id),
 previous_event_id INTEGER REFERENCES spec_material_rebindings(id),
 from_spec_revision_id INTEGER NOT NULL REFERENCES spec_revisions(id),from_spec_sha256 TEXT NOT NULL CHECK(length(from_spec_sha256)=64),from_position_index INTEGER NOT NULL CHECK(from_position_index BETWEEN 0 AND 99),
 to_spec_revision_id INTEGER NOT NULL REFERENCES spec_revisions(id),to_spec_sha256 TEXT NOT NULL CHECK(length(to_spec_sha256)=64),to_position_index INTEGER NOT NULL CHECK(to_position_index BETWEEN 0 AND 99),
 from_approval_id INTEGER NOT NULL REFERENCES spec_revision_events(id),to_approval_id INTEGER NOT NULL REFERENCES spec_revision_events(id),
 execution_rebinding_id INTEGER UNIQUE REFERENCES production_execution_rebindings(id),
 review TEXT NOT NULL CHECK(json_valid(review)),review_sha256 TEXT NOT NULL CHECK(length(review_sha256)=64),
 actor_id INTEGER NOT NULL CHECK(actor_id>0),actor TEXT NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),created_at TEXT NOT NULL,
 request_id TEXT NOT NULL UNIQUE,request_hash TEXT NOT NULL CHECK(length(request_hash)=64),UNIQUE(link_id,to_spec_revision_id),UNIQUE(to_spec_revision_id,to_position_index)
) STRICT;
CREATE INDEX IF NOT EXISTS spec_material_rebinding_link ON spec_material_rebindings(link_id,id);
CREATE TRIGGER IF NOT EXISTS spec_material_rebind_no_update BEFORE UPDATE ON spec_material_rebindings BEGIN SELECT RAISE(ABORT,'Material demand review is immutable'); END;
CREATE TRIGGER IF NOT EXISTS spec_material_rebind_no_delete BEFORE DELETE ON spec_material_rebindings BEGIN SELECT RAISE(ABORT,'Material demand review is immutable'); END;
CREATE VIEW IF NOT EXISTS spec_material_effective_links AS SELECT l.id,l.scope_id,
 coalesce(e.to_spec_revision_id,l.spec_revision_id) spec_revision_id,coalesce(e.to_spec_sha256,l.spec_sha256) spec_sha256,coalesce(e.to_position_index,l.position_index) position_index,
 l.position_sha256,l.raw_position_sha256,l.demand_id,l.variant_id,l.quantity_minor,l.size,l.source,e.id event_id,l.spec_revision_id origin_spec_revision_id
 FROM spec_material_demands l LEFT JOIN spec_material_rebindings e ON e.id=(SELECT id FROM spec_material_rebindings WHERE link_id=l.id ORDER BY id DESC LIMIT 1);
CREATE TRIGGER IF NOT EXISTS spec_material_rebind_guard BEFORE INSERT ON spec_material_rebindings WHEN NOT EXISTS(
 SELECT 1 FROM spec_material_effective_links l JOIN spec_revisions f ON f.id=l.spec_revision_id AND f.scope_id=l.scope_id
 JOIN spec_revisions r ON r.id=NEW.to_spec_revision_id AND r.scope_id=l.scope_id AND r.number>f.number
 JOIN spec_revision_scopes ss ON ss.id=l.scope_id JOIN jobs j ON j.id=ss.job_id AND j.status='active'
 JOIN production_demands d ON d.id=l.demand_id AND d.job_id=j.id AND d.variant_id=l.variant_id AND d.quantity_minor=l.quantity_minor AND d.source=l.source
 JOIN inventory_variants v ON v.id=d.variant_id AND v.sku=d.sku AND v.archived=0 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0 AND i.unit='piece' AND i.precision=0
 LEFT JOIN catalog_item_details m ON m.item_id=i.id
 WHERE l.id=NEW.link_id AND NEW.previous_event_id IS l.event_id AND NEW.from_spec_revision_id=l.spec_revision_id AND NEW.from_spec_sha256=l.spec_sha256 AND NEW.from_position_index=l.position_index
 AND f.hash=NEW.from_spec_sha256 AND r.hash=NEW.to_spec_sha256 AND r.number=(SELECT max(number) FROM spec_revisions WHERE scope_id=l.scope_id)
 AND NEW.from_approval_id=(SELECT id FROM spec_revision_events WHERE revision_id=f.id AND action='approve' ORDER BY id DESC LIMIT 1)
 AND NEW.to_approval_id=(SELECT id FROM spec_revision_events WHERE revision_id=r.id ORDER BY id DESC LIMIT 1)
 AND EXISTS(SELECT 1 FROM spec_revision_events WHERE id=NEW.to_approval_id AND action='approve')
 AND NOT EXISTS(SELECT 1 FROM production_demand_events WHERE demand_id=d.id AND action='cancelled')
 AND NOT EXISTS(SELECT 1 FROM quarantine_replacements WHERE original_demand_id=d.id OR replacement_demand_id=d.id)
 AND d.unit='piece' AND d.precision=0 AND coalesce(m.product_type,'stock')='stock'
 AND json_extract(f.snapshot,'$.raw_position_fingerprints['||NEW.from_position_index||']')=l.raw_position_sha256
 AND json_extract(r.snapshot,'$.raw_position_fingerprints['||NEW.to_position_index||']')=l.raw_position_sha256
 AND json_extract(r.snapshot,'$.positions['||NEW.to_position_index||']')=json_extract(f.snapshot,'$.positions['||NEW.from_position_index||']')
 AND json_extract(r.snapshot,'$.positions['||NEW.to_position_index||'].catalog_variant_id')=d.variant_id
 AND json_extract(r.snapshot,'$.positions['||NEW.to_position_index||'].sku')=d.sku
 AND json_extract(r.snapshot,'$.positions['||NEW.to_position_index||'].qty')=d.quantity_minor
 AND NOT EXISTS(SELECT 1 FROM spec_revisions rev WHERE rev.scope_id=l.scope_id AND rev.number BETWEEN f.number AND r.number AND (
  json_extract(rev.snapshot,'$.schema_version') IS NOT 2 OR json_extract(rev.snapshot,'$.position_source') IS NOT 'job_lines' OR json_array_length(rev.snapshot,'$.warnings')!=0
  OR EXISTS(SELECT 1 FROM json_each(rev.snapshot,'$.attachments') a WHERE json_extract(a.value,'$.integrity') IS NOT 'verified')
  OR (SELECT count(*) FROM json_each(rev.snapshot,'$.raw_position_fingerprints') f2 WHERE f2.value=l.raw_position_sha256)!=1
  OR (SELECT count(*) FROM json_each(rev.snapshot,'$.positions') p WHERE p.value=json_extract(f.snapshot,'$.positions['||NEW.from_position_index||']'))!=1
  OR NOT EXISTS(SELECT 1 FROM json_each(rev.snapshot,'$.raw_position_fingerprints') f2 JOIN json_each(rev.snapshot,'$.positions') p ON p.key=f2.key WHERE f2.value=l.raw_position_sha256 AND p.value=json_extract(f.snapshot,'$.positions['||NEW.from_position_index||']'))
 ))
 AND ((NEW.execution_rebinding_id IS NULL AND NOT EXISTS(SELECT 1 FROM production_execution_plans WHERE demand_id=d.id)) OR EXISTS(
 SELECT 1 FROM production_execution_plans p JOIN production_execution_rebindings e ON e.plan_id=p.id WHERE p.demand_id=d.id AND e.id=NEW.execution_rebinding_id
 AND e.id=(SELECT max(z.id) FROM production_execution_rebindings z WHERE z.plan_id=p.id) AND e.from_spec_revision_id=f.id AND e.from_spec_sha256=f.hash AND e.from_position_index=NEW.from_position_index
 AND e.to_spec_revision_id=r.id AND e.to_spec_sha256=r.hash AND e.to_position_index=NEW.to_position_index AND e.position_sha256=l.position_sha256 AND e.raw_position_sha256=l.raw_position_sha256 AND e.actor_id=NEW.actor_id
 ))
 ) BEGIN SELECT RAISE(ABORT,'Material demand review requires exact approved lineage and matching route'); END;
-- Refresh the view/one dependent guard on migration. Old links remain the initial effective binding.
DROP VIEW IF EXISTS spec_material_stale_origins;
DROP TRIGGER IF EXISTS spec_material_execution_binding;
-- SQL hard fence for known supersession/approval and selected size/SKU mismatch. Full canonical
-- source-row/metadata comparison is also performed by the service; file bytes are reverified
-- at generation and reviewed route release, not inferred from metadata in a SQL trigger.
CREATE VIEW IF NOT EXISTS spec_material_stale_origins AS SELECT l.demand_id FROM spec_material_effective_links l
 WHERE NOT EXISTS(
 SELECT 1 FROM spec_revisions r JOIN spec_revision_scopes ss ON ss.id=r.scope_id JOIN jobs j ON j.id=ss.job_id AND j.status='active'
 JOIN production_demands d ON d.id=l.demand_id AND d.job_id=j.id
 WHERE r.id=l.spec_revision_id AND r.hash=l.spec_sha256 AND r.number=(SELECT max(x.number) FROM spec_revisions x WHERE x.scope_id=ss.id)
 AND (SELECT e.action FROM spec_revision_events e WHERE e.revision_id=r.id ORDER BY e.id DESC LIMIT 1)='approve'
 AND NOT EXISTS(SELECT 1 FROM production_execution_plans p WHERE p.demand_id=l.demand_id AND (
  coalesce((SELECT to_spec_revision_id FROM production_execution_rebindings WHERE plan_id=p.id ORDER BY id DESC LIMIT 1),p.spec_revision_id) IS NOT l.spec_revision_id
  OR coalesce((SELECT to_spec_sha256 FROM production_execution_rebindings WHERE plan_id=p.id ORDER BY id DESC LIMIT 1),p.spec_sha256) IS NOT l.spec_sha256
  OR coalesce((SELECT to_position_index FROM production_execution_rebindings WHERE plan_id=p.id ORDER BY id DESC LIMIT 1),p.position_index) IS NOT l.position_index
  OR p.position_sha256 IS NOT l.position_sha256))
 AND CASE WHEN json_valid(j.line_sizes) THEN
 json_extract(j.line_sizes,'$['||l.position_index||'].catalog_variant_id')=l.variant_id
 AND json_extract(j.line_sizes,'$['||l.position_index||'].sku')=d.sku
 AND json_extract(j.line_sizes,'$['||l.position_index||'].description') IS json_extract(r.snapshot,'$.positions['||l.position_index||'].description')
 AND json_extract(j.line_sizes,'$['||l.position_index||'].garment') IS json_extract(r.snapshot,'$.positions['||l.position_index||'].garment')
 AND json_extract(j.line_sizes,'$['||l.position_index||'].style') IS json_extract(r.snapshot,'$.positions['||l.position_index||'].style')
 AND json_extract(j.line_sizes,'$['||l.position_index||'].color') IS json_extract(r.snapshot,'$.positions['||l.position_index||'].color')
 AND json_extract(j.line_sizes,'$['||l.position_index||'].garment_color') IS json_extract(r.snapshot,'$.positions['||l.position_index||'].garment_color')
 AND json_extract(j.line_sizes,'$['||l.position_index||'].decoration') IS json_extract(r.snapshot,'$.positions['||l.position_index||'].decoration')
 AND json_extract(j.line_sizes,'$['||l.position_index||'].detail') IS json_extract(r.snapshot,'$.positions['||l.position_index||'].detail')
 AND j.title IS json_extract(r.snapshot,'$.fields.title')
 AND j.notes IS json_extract(r.snapshot,'$.fields.notes')
 AND j.due_date IS json_extract(r.snapshot,'$.fields.due_date')
 AND (SELECT count(*) FROM json_each(j.line_sizes,'$['||l.position_index||'].sizes') z WHERE z.value>0)=1
 AND EXISTS(SELECT 1 FROM json_each(j.line_sizes,'$['||l.position_index||'].sizes') z WHERE z.key=l.size AND z.type='integer' AND z.value=l.quantity_minor)
 ELSE 0 END
 );
CREATE VIEW IF NOT EXISTS spec_material_stale_demands AS
 SELECT demand_id FROM spec_material_stale_origins
 UNION SELECT r.replacement_demand_id FROM quarantine_replacements r JOIN spec_material_stale_origins s ON s.demand_id=r.original_demand_id;
CREATE TRIGGER IF NOT EXISTS spec_material_hu_scope BEFORE INSERT ON handling_units WHEN EXISTS(
 SELECT 1 FROM spec_material_stale_demands s WHERE s.demand_id=NEW.demand_id)
 BEGIN SELECT RAISE(ABORT,'Approved material-demand specification requires review'); END;
CREATE TRIGGER IF NOT EXISTS spec_material_hu_event BEFORE INSERT ON handling_events WHEN NEW.quantity_minor>coalesce((SELECT quantity_minor FROM handling_current WHERE id=NEW.unit_id),0) AND EXISTS(
 SELECT 1 FROM handling_units h JOIN spec_material_stale_demands s ON s.demand_id=h.demand_id WHERE h.id=NEW.unit_id)
 BEGIN SELECT RAISE(ABORT,'Approved material-demand specification requires review'); END;
CREATE TRIGGER IF NOT EXISTS spec_material_pick_task BEFORE INSERT ON picking_tasks WHEN EXISTS(
 SELECT 1 FROM spec_material_stale_demands s WHERE s.demand_id=NEW.demand_id)
 BEGIN SELECT RAISE(ABORT,'Approved material-demand specification requires review'); END;
CREATE TRIGGER IF NOT EXISTS spec_material_pick_line BEFORE INSERT ON picking_lines WHEN EXISTS(
 SELECT 1 FROM picking_tasks t JOIN spec_material_stale_demands s ON s.demand_id=t.demand_id WHERE t.uid=NEW.task_uid)
 BEGIN SELECT RAISE(ABORT,'Approved material-demand specification requires review'); END;
CREATE TRIGGER IF NOT EXISTS spec_material_pick_result BEFORE INSERT ON picking_line_results WHEN EXISTS(
 SELECT 1 FROM picking_commands c JOIN picking_tasks t ON t.uid=c.task_uid JOIN spec_material_stale_demands s ON s.demand_id=t.demand_id WHERE c.id=NEW.command_id AND c.kind='pick')
 BEGIN SELECT RAISE(ABORT,'Approved material-demand specification requires review'); END;
CREATE TRIGGER IF NOT EXISTS spec_material_procurement_order BEFORE INSERT ON procurement_orders WHEN EXISTS(
 SELECT 1 FROM spec_material_stale_demands s WHERE s.demand_id=NEW.demand_id)
 BEGIN SELECT RAISE(ABORT,'Approved material-demand specification requires review'); END;
CREATE TRIGGER IF NOT EXISTS spec_material_procurement_event BEFORE INSERT ON procurement_events WHEN NEW.kind!='cancelled' AND EXISTS(
 SELECT 1 FROM procurement_orders p JOIN spec_material_stale_demands s ON s.demand_id=p.demand_id WHERE p.uid=NEW.order_uid)
 BEGIN SELECT RAISE(ABORT,'Approved material-demand specification requires review'); END;
CREATE TRIGGER IF NOT EXISTS spec_material_execution_binding BEFORE INSERT ON production_execution_plans WHEN
 EXISTS(SELECT 1 FROM spec_material_stale_demands s WHERE s.demand_id=NEW.demand_id)
 OR EXISTS(SELECT 1 FROM spec_material_effective_links l WHERE l.demand_id=NEW.demand_id AND
 (NEW.spec_revision_id IS NOT l.spec_revision_id OR NEW.spec_sha256 IS NOT l.spec_sha256 OR NEW.position_index IS NOT l.position_index OR NEW.position_sha256 IS NOT l.position_sha256))
 BEGIN SELECT RAISE(ABORT,'Execution must use the exact approved material-demand position'); END;
CREATE TRIGGER IF NOT EXISTS spec_material_execution_event BEFORE INSERT ON production_execution_events WHEN NEW.action!='pause' AND EXISTS(
 SELECT 1 FROM production_execution_tasks t JOIN production_execution_plans p ON p.id=t.plan_id JOIN spec_material_stale_demands s ON s.demand_id=p.demand_id WHERE t.id=NEW.task_id)
 BEGIN SELECT RAISE(ABORT,'Approved material-demand specification requires review'); END;
INSERT OR IGNORE INTO schema_migrations(name) VALUES('exact-spec-material-demand-v1'),('exact-spec-material-rebinding-v1');
`)}
