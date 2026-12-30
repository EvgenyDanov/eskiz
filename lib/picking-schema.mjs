// Pick reservations are a subset of confirmed loose cell allocation, never additional stock.
// All pick identities, commands, line outcomes and materialization links are immutable.
export function initPickingSchema(db){db.exec(`
CREATE TABLE IF NOT EXISTS picking_tasks(
 uid TEXT PRIMARY KEY CHECK(length(uid)=36),demand_id INTEGER NOT NULL REFERENCES production_demands(id),
 warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id),variant_id INTEGER NOT NULL REFERENCES inventory_variants(id),
 requested_minor INTEGER NOT NULL CHECK(requested_minor BETWEEN 1 AND 1000000000000),created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS picking_task_demand ON picking_tasks(demand_id);
 CREATE INDEX IF NOT EXISTS picking_task_position ON picking_tasks(warehouse_id,variant_id);
CREATE TABLE IF NOT EXISTS picking_commands(
 id INTEGER PRIMARY KEY,task_uid TEXT NOT NULL REFERENCES picking_tasks(uid),revision INTEGER NOT NULL CHECK(revision>0),
 request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 kind TEXT NOT NULL CHECK(kind IN ('reserve','pick','release','reassign')),
 assigned_id INTEGER NOT NULL CHECK(assigned_id>0),assigned_name TEXT NOT NULL,actor_id INTEGER NOT NULL CHECK(actor_id>0),
 actor TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(task_uid,revision)
) STRICT;
CREATE TABLE IF NOT EXISTS picking_lines(
 uid TEXT PRIMARY KEY CHECK(length(uid)=36),task_uid TEXT NOT NULL REFERENCES picking_tasks(uid),
 location_uid TEXT NOT NULL REFERENCES storage_locations(uid),quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 1 AND 1000000000000),
 UNIQUE(task_uid,location_uid)
) STRICT;
CREATE INDEX IF NOT EXISTS picking_line_location ON picking_lines(location_uid);
CREATE TABLE IF NOT EXISTS picking_line_results(
 line_uid TEXT PRIMARY KEY REFERENCES picking_lines(uid),command_id INTEGER NOT NULL REFERENCES picking_commands(id),
 picked_minor INTEGER NOT NULL CHECK(picked_minor BETWEEN 0 AND 1000000000000),
 shortage_minor INTEGER NOT NULL CHECK(shortage_minor BETWEEN 0 AND 1000000000000),
 released_minor INTEGER NOT NULL CHECK(released_minor BETWEEN 0 AND 1000000000000),
 unit_id TEXT REFERENCES handling_units(id),CHECK((picked_minor>0)=(unit_id IS NOT NULL))
) STRICT;
CREATE TABLE IF NOT EXISTS picking_materializations(
 line_uid TEXT PRIMARY KEY REFERENCES picking_line_results(line_uid),
 storage_command_id INTEGER NOT NULL UNIQUE REFERENCES storage_commands(id),
 handling_command_id INTEGER NOT NULL UNIQUE REFERENCES handling_commands(id)
) STRICT;
CREATE TABLE IF NOT EXISTS picking_receipts(
 command_id INTEGER PRIMARY KEY REFERENCES picking_commands(id),
 response TEXT NOT NULL CHECK(json_valid(response))
) STRICT;
CREATE VIEW IF NOT EXISTS picking_line_current AS SELECT l.*,t.demand_id,t.variant_id,t.warehouse_id,
 CASE WHEN r.line_uid IS NULL THEN l.quantity_minor ELSE 0 END reserved_minor,
 coalesce(r.picked_minor,0) picked_minor,coalesce(r.shortage_minor,0) shortage_minor,coalesce(r.released_minor,0) released_minor,
 CASE WHEN r.line_uid IS NULL THEN 1 ELSE 2 END revision,r.unit_id
 FROM picking_lines l JOIN picking_tasks t ON t.uid=l.task_uid LEFT JOIN picking_line_results r ON r.line_uid=l.uid;
CREATE VIEW IF NOT EXISTS picking_current AS SELECT t.*,c.assigned_id,c.assigned_name,c.revision,c.id command_id,
 CASE WHEN EXISTS(SELECT 1 FROM picking_line_current l WHERE l.task_uid=t.uid AND l.reserved_minor>0) THEN 'open' ELSE 'closed' END status
 FROM picking_tasks t JOIN picking_commands c ON c.task_uid=t.uid AND c.revision=(SELECT max(x.revision) FROM picking_commands x WHERE x.task_uid=t.uid);
CREATE TRIGGER IF NOT EXISTS picking_task_scope BEFORE INSERT ON picking_tasks WHEN NOT EXISTS(
 SELECT 1 FROM production_demands d JOIN jobs j ON j.id=d.job_id AND j.status='active'
 JOIN inventory_warehouses w ON w.id=NEW.warehouse_id AND w.archived=0
 JOIN inventory_variants v ON v.id=d.variant_id AND v.archived=0 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0
 JOIN inventory_positions p ON p.warehouse_id=w.id AND p.variant_id=v.id
 WHERE d.id=NEW.demand_id AND d.kind='job' AND d.source='from_stock' AND d.variant_id=NEW.variant_id
 AND NOT EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled')
 AND NEW.requested_minor+coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.demand_id=d.id),0)
 +coalesce((SELECT sum(r.reserved_minor) FROM picking_line_current r WHERE r.demand_id=d.id),0)<=d.quantity_minor
 ) BEGIN SELECT RAISE(ABORT,'Picking demand, warehouse or quantity is invalid'); END;
CREATE TRIGGER IF NOT EXISTS picking_command_order BEFORE INSERT ON picking_commands WHEN
 NEW.revision!=coalesce((SELECT revision+1 FROM picking_current WHERE uid=NEW.task_uid),1)
 OR ((NEW.revision=1)!=(NEW.kind='reserve')) OR (NEW.kind='pick' AND NEW.actor_id!=NEW.assigned_id)
 OR (NEW.revision>1 AND NOT EXISTS(SELECT 1 FROM picking_current t WHERE t.uid=NEW.task_uid AND t.status='open'
  AND EXISTS(SELECT 1 FROM picking_receipts WHERE command_id=t.command_id)
  AND (NEW.kind='reassign' OR (NEW.assigned_id=t.assigned_id AND NEW.assigned_name=t.assigned_name))))
 BEGIN SELECT RAISE(ABORT,'Picking command revision or state is invalid'); END;
CREATE TRIGGER IF NOT EXISTS picking_line_guard BEFORE INSERT ON picking_lines WHEN NOT EXISTS(
 SELECT 1 FROM picking_tasks t JOIN picking_commands c ON c.task_uid=t.uid AND c.kind='reserve' AND c.revision=1
 JOIN storage_locations l ON l.uid=NEW.location_uid AND l.kind='bin' AND l.archived=0 AND l.warehouse_id=t.warehouse_id
 JOIN storage_current s ON s.location_uid=l.uid AND s.variant_id=t.variant_id
 JOIN production_demands d ON d.id=t.demand_id JOIN jobs j ON j.id=d.job_id AND j.status='active'
 JOIN inventory_warehouses w ON w.id=t.warehouse_id AND w.archived=0
 JOIN inventory_variants v ON v.id=t.variant_id AND v.archived=0 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0
 WHERE t.uid=NEW.task_uid AND NOT EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled') AND NOT EXISTS(SELECT 1 FROM picking_receipts WHERE command_id=c.id)
 AND NEW.quantity_minor+coalesce((SELECT sum(r.quantity_minor) FROM picking_line_current r WHERE r.task_uid=t.uid),0)<=t.requested_minor
 AND NEW.quantity_minor+coalesce((SELECT sum(r.reserved_minor) FROM picking_line_current r WHERE r.location_uid=l.uid AND r.variant_id=t.variant_id),0)<=s.quantity_minor
 AND NEW.quantity_minor+coalesce((SELECT sum(r.reserved_minor) FROM picking_line_current r WHERE r.demand_id=d.id),0)
 +coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.demand_id=d.id),0)<=d.quantity_minor
 ) BEGIN SELECT RAISE(ABORT,'Picking line exceeds the cell or demand allocation'); END;
CREATE TRIGGER IF NOT EXISTS picking_line_result_guard BEFORE INSERT ON picking_line_results WHEN NOT EXISTS(
 SELECT 1 FROM picking_lines l JOIN picking_tasks t ON t.uid=l.task_uid JOIN picking_commands c ON c.task_uid=t.uid
 WHERE l.uid=NEW.line_uid AND c.id=NEW.command_id AND NOT EXISTS(SELECT 1 FROM picking_receipts WHERE command_id=c.id)
 AND NEW.picked_minor+NEW.shortage_minor+NEW.released_minor=l.quantity_minor
 AND ((c.kind='release' AND NEW.released_minor=l.quantity_minor) OR (c.kind='pick' AND NEW.released_minor=0
   AND NOT EXISTS(SELECT 1 FROM picking_line_results x WHERE x.command_id=c.id)
   AND EXISTS(SELECT 1 FROM production_demands d JOIN jobs j ON j.id=d.job_id AND j.status='active'
   JOIN inventory_variants v ON v.id=d.variant_id AND v.archived=0 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0
   JOIN inventory_warehouses w ON w.id=t.warehouse_id AND w.archived=0 JOIN storage_locations sl ON sl.uid=l.location_uid AND sl.archived=0
   WHERE d.id=t.demand_id AND NOT EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled'))
   AND (NEW.unit_id IS NULL OR EXISTS(SELECT 1 FROM handling_current h WHERE h.id=NEW.unit_id AND h.state='open' AND h.demand_id=t.demand_id AND h.warehouse_id=t.warehouse_id AND h.variant_id=t.variant_id))))
 ) BEGIN SELECT RAISE(ABORT,'Picking line result scope or quantity is invalid'); END;
CREATE TRIGGER IF NOT EXISTS picking_materialization_guard BEFORE INSERT ON picking_materializations WHEN NOT EXISTS(
 SELECT 1 FROM picking_line_results r JOIN picking_lines l ON l.uid=r.line_uid JOIN picking_tasks t ON t.uid=l.task_uid
 JOIN picking_commands pc ON pc.id=r.command_id
 JOIN storage_commands s ON s.id=NEW.storage_command_id AND s.kind='remove' AND s.quantity_minor=r.picked_minor AND s.warehouse_id=t.warehouse_id AND s.variant_id=t.variant_id
 JOIN storage_events se ON se.command_id=s.id AND se.location_uid=l.location_uid AND se.variant_id=t.variant_id AND se.delta_minor=-r.picked_minor
 JOIN handling_commands h ON h.id=NEW.handling_command_id AND h.kind='pack'
 JOIN handling_events he ON he.command_id=h.id AND he.unit_id=r.unit_id
 JOIN handling_events before ON before.unit_id=he.unit_id AND before.revision=he.revision-1
 WHERE r.line_uid=NEW.line_uid AND r.picked_minor>0 AND s.actor_id=pc.actor_id AND h.actor_id=pc.actor_id AND s.created_at>=pc.created_at AND h.created_at>=pc.created_at AND he.quantity_minor-before.quantity_minor=r.picked_minor
 AND NOT EXISTS(SELECT 1 FROM picking_receipts WHERE command_id=r.command_id)
 ) BEGIN SELECT RAISE(ABORT,'Picking result has no matching bin-to-container movement'); END;
CREATE TRIGGER IF NOT EXISTS picking_receipt_guard BEFORE INSERT ON picking_receipts WHEN NOT EXISTS(
 SELECT 1 FROM picking_commands c WHERE c.id=NEW.command_id
 AND (c.kind!='reserve' OR EXISTS(SELECT 1 FROM picking_lines l WHERE l.task_uid=c.task_uid))
 AND (c.kind!='pick' OR EXISTS(SELECT 1 FROM picking_line_results r WHERE r.command_id=c.id))
 AND (c.kind!='release' OR NOT EXISTS(SELECT 1 FROM picking_line_current r WHERE r.task_uid=c.task_uid AND r.reserved_minor>0))
 AND NOT EXISTS(SELECT 1 FROM picking_line_results r WHERE r.command_id=c.id AND r.picked_minor>0 AND NOT EXISTS(SELECT 1 FROM picking_materializations m WHERE m.line_uid=r.line_uid))
 ) BEGIN SELECT RAISE(ABORT,'Incomplete picking transaction'); END;
CREATE TRIGGER IF NOT EXISTS picking_cell_floor BEFORE INSERT ON storage_events WHEN
 NEW.quantity_minor<coalesce((SELECT sum(r.reserved_minor) FROM picking_line_current r WHERE r.location_uid=NEW.location_uid AND r.variant_id=NEW.variant_id),0)
 BEGIN SELECT RAISE(ABORT,'Cell stock is reserved for picking'); END;
CREATE TRIGGER IF NOT EXISTS picking_demand_floor BEFORE INSERT ON handling_events WHEN NEW.quantity_minor>coalesce((SELECT quantity_minor FROM handling_current WHERE id=NEW.unit_id),0)
 AND NOT EXISTS(SELECT 1 FROM handling_units u JOIN production_demands d ON d.id=u.demand_id WHERE u.id=NEW.unit_id
 AND NEW.quantity_minor+coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.demand_id=d.id AND h.id!=u.id),0)
 +coalesce((SELECT sum(r.reserved_minor) FROM picking_line_current r WHERE r.demand_id=d.id),0)<=d.quantity_minor)
 BEGIN SELECT RAISE(ABORT,'Demand quantity is reserved for picking'); END;
INSERT OR IGNORE INTO schema_migrations(name) VALUES('addressed-picking-v1');
`)
 for(const t of ['picking_tasks','picking_commands','picking_lines','picking_line_results','picking_materializations','picking_receipts']){
  db.exec(`CREATE TRIGGER IF NOT EXISTS ${t}_no_update BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT,'Picking history is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT,'Picking history is immutable'); END;`)
 }
}
