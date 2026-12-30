// A replacement demand is an explicit new demand, not an edit to the original. Its
// immutable allocation earmark prevents the same original deficit being filled twice.
export function initReplacementSchema(db){db.exec(`
CREATE TABLE IF NOT EXISTS quarantine_replacements(
 id INTEGER PRIMARY KEY,report_id INTEGER NOT NULL REFERENCES quarantine_reports(id),
 original_demand_id INTEGER NOT NULL REFERENCES production_demands(id),
 replacement_demand_id INTEGER NOT NULL UNIQUE REFERENCES production_demands(id),
 quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 1 AND 1000000000000),
 request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 actor_id INTEGER NOT NULL CHECK(actor_id>0),actor TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,
 CHECK(original_demand_id!=replacement_demand_id)
) STRICT;
CREATE INDEX IF NOT EXISTS replacement_report ON quarantine_replacements(report_id,id);
CREATE INDEX IF NOT EXISTS replacement_original ON quarantine_replacements(original_demand_id);
CREATE TRIGGER IF NOT EXISTS quarantine_replacement_guard BEFORE INSERT ON quarantine_replacements WHEN NOT EXISTS(
 SELECT 1 FROM quarantine_current q JOIN quarantine_commands ac ON ac.report_id=q.id AND ac.kind='accept' AND ac.source_kind='handling'
 JOIN handling_units h ON h.id=ac.source_uid AND h.demand_id=q.demand_id AND h.warehouse_id=q.warehouse_id AND h.variant_id=q.variant_id
 JOIN production_demands d ON d.id=q.demand_id AND d.kind='job' JOIN jobs j ON j.id=d.job_id AND j.status='active'
 JOIN production_demands child ON child.id=NEW.replacement_demand_id AND child.kind='job' AND child.job_id=d.job_id AND child.original_job_id=d.original_job_id
 JOIN production_demand_events ce ON ce.demand_id=child.id AND ce.action='created' AND ce.actor_id=NEW.actor_id
 JOIN inventory_variants v ON v.id=d.variant_id AND v.archived=0 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0
 WHERE q.id=NEW.report_id AND d.id=NEW.original_demand_id AND q.status IN ('quarantine','repair','closed')
 AND ce.created_at>=ac.created_at AND child.variant_id=d.variant_id AND child.sku=d.sku AND child.unit=d.unit AND child.precision=d.precision AND child.quantity_minor=NEW.quantity_minor
 AND NOT EXISTS(SELECT 1 FROM production_demand_events c WHERE c.demand_id IN (d.id,child.id) AND c.action='cancelled')
 AND NOT EXISTS(SELECT 1 FROM quarantine_replacements r WHERE r.replacement_demand_id=d.id OR r.original_demand_id=child.id)
 AND NOT EXISTS(SELECT 1 FROM handling_current hc WHERE hc.demand_id=child.id)
 AND NOT EXISTS(SELECT 1 FROM picking_tasks pt WHERE pt.demand_id=child.id)
 AND NOT EXISTS(SELECT 1 FROM production_execution_plans ep WHERE ep.demand_id=child.id)
 AND (SELECT count(*) FROM quarantine_replacements r WHERE r.report_id=q.id)<100
 AND NEW.quantity_minor+coalesce((SELECT sum(r.quantity_minor) FROM quarantine_replacements r WHERE r.report_id=q.id),0)<=q.reported_minor
 AND NEW.quantity_minor+coalesce((SELECT sum(r.quantity_minor) FROM quarantine_replacements r WHERE r.original_demand_id=d.id),0)
 +coalesce((SELECT sum(hc.quantity_minor) FROM handling_current hc WHERE hc.demand_id=d.id),0)
 +coalesce((SELECT sum(p.reserved_minor) FROM picking_line_current p WHERE p.demand_id=d.id),0)<=d.quantity_minor
 ) BEGIN SELECT RAISE(ABORT,'Replacement scope or available original demand quantity is invalid'); END;
CREATE TRIGGER IF NOT EXISTS replacement_no_update BEFORE UPDATE ON quarantine_replacements BEGIN SELECT RAISE(ABORT,'Replacement history is immutable'); END;
CREATE TRIGGER IF NOT EXISTS replacement_no_delete BEFORE DELETE ON quarantine_replacements BEGIN SELECT RAISE(ABORT,'Replacement history is immutable'); END;
CREATE VIEW IF NOT EXISTS replacement_inactive_children AS
 SELECT r.replacement_demand_id demand_id FROM quarantine_replacements r JOIN production_demands d ON d.id=r.original_demand_id
 WHERE NOT EXISTS(SELECT 1 FROM jobs j WHERE j.id=d.job_id AND j.status='active')
 OR EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled');
CREATE TRIGGER IF NOT EXISTS replacement_hu_scope BEFORE INSERT ON handling_units WHEN EXISTS(
 SELECT 1 FROM replacement_inactive_children x WHERE x.demand_id=NEW.demand_id)
 BEGIN SELECT RAISE(ABORT,'Replacement original demand is inactive'); END;
CREATE TRIGGER IF NOT EXISTS replacement_hu_floor BEFORE INSERT ON handling_events WHEN NEW.quantity_minor>coalesce((SELECT quantity_minor FROM handling_current WHERE id=NEW.unit_id),0)
 AND EXISTS(SELECT 1 FROM handling_units u JOIN production_demands d ON d.id=u.demand_id WHERE u.id=NEW.unit_id AND (
 EXISTS(SELECT 1 FROM replacement_inactive_children x WHERE x.demand_id=d.id)
 OR (EXISTS(SELECT 1 FROM quarantine_replacements l WHERE l.original_demand_id=d.id)
 AND NEW.quantity_minor+coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.demand_id=d.id AND h.id!=u.id),0)
 +coalesce((SELECT sum(p.reserved_minor) FROM picking_line_current p WHERE p.demand_id=d.id),0)
 +coalesce((SELECT sum(l.quantity_minor) FROM quarantine_replacements l WHERE l.original_demand_id=d.id),0)>d.quantity_minor)))
 BEGIN SELECT RAISE(ABORT,'Demand quantity is allocated to linked replacements or original demand is inactive'); END;
CREATE TRIGGER IF NOT EXISTS replacement_pick_task_floor BEFORE INSERT ON picking_tasks WHEN
 EXISTS(SELECT 1 FROM replacement_inactive_children x WHERE x.demand_id=NEW.demand_id)
 OR EXISTS(SELECT 1 FROM production_demands d WHERE d.id=NEW.demand_id AND EXISTS(SELECT 1 FROM quarantine_replacements l WHERE l.original_demand_id=d.id)
 AND NEW.requested_minor+coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.demand_id=d.id),0)
 +coalesce((SELECT sum(p.reserved_minor) FROM picking_line_current p WHERE p.demand_id=d.id),0)
 +coalesce((SELECT sum(l.quantity_minor) FROM quarantine_replacements l WHERE l.original_demand_id=d.id),0)>d.quantity_minor)
 BEGIN SELECT RAISE(ABORT,'Demand quantity is allocated to linked replacements or original demand is inactive'); END;
CREATE TRIGGER IF NOT EXISTS replacement_pick_line_floor BEFORE INSERT ON picking_lines WHEN EXISTS(
 SELECT 1 FROM picking_tasks t JOIN production_demands d ON d.id=t.demand_id WHERE t.uid=NEW.task_uid
 AND (EXISTS(SELECT 1 FROM replacement_inactive_children x WHERE x.demand_id=d.id)
 OR (EXISTS(SELECT 1 FROM quarantine_replacements l WHERE l.original_demand_id=d.id)
 AND NEW.quantity_minor+coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.demand_id=d.id),0)
 +coalesce((SELECT sum(p.reserved_minor) FROM picking_line_current p WHERE p.demand_id=d.id),0)
 +coalesce((SELECT sum(l.quantity_minor) FROM quarantine_replacements l WHERE l.original_demand_id=d.id),0)>d.quantity_minor)))
 BEGIN SELECT RAISE(ABORT,'Demand quantity is allocated to linked replacements or original demand is inactive'); END;
CREATE TRIGGER IF NOT EXISTS replacement_pick_result_scope BEFORE INSERT ON picking_line_results WHEN EXISTS(
 SELECT 1 FROM picking_commands c JOIN picking_tasks t ON t.uid=c.task_uid JOIN replacement_inactive_children x ON x.demand_id=t.demand_id
 WHERE c.id=NEW.command_id AND c.kind='pick')
 BEGIN SELECT RAISE(ABORT,'Replacement original demand is inactive'); END;
INSERT OR IGNORE INTO schema_migrations(name) VALUES('quarantine-replacement-v1');
`)}
