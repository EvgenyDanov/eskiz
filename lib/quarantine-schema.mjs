// Confirmed defective stock is a separate allocation Q of verified physical stock, never a
// new warehouse balance. Pending reports do not reserve or remove stock.
export function initQuarantineSchema(db){db.exec(`
CREATE TABLE IF NOT EXISTS quarantine_reports(
 id INTEGER PRIMARY KEY,uid TEXT NOT NULL UNIQUE CHECK(length(uid)=36),
 warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id),variant_id INTEGER NOT NULL REFERENCES inventory_variants(id),
 demand_id INTEGER REFERENCES production_demands(id),reported_minor INTEGER NOT NULL CHECK(reported_minor BETWEEN 1 AND 1000000000000),
 reported_by INTEGER NOT NULL CHECK(reported_by>0),reporter TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS quarantine_position ON quarantine_reports(warehouse_id,variant_id);
CREATE INDEX IF NOT EXISTS quarantine_reporter ON quarantine_reports(reported_by,id);
CREATE INDEX IF NOT EXISTS quarantine_demand ON quarantine_reports(demand_id);
CREATE TABLE IF NOT EXISTS quarantine_commands(
 id INTEGER PRIMARY KEY,report_id INTEGER NOT NULL REFERENCES quarantine_reports(id),revision INTEGER NOT NULL CHECK(revision>0),
 request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 kind TEXT NOT NULL CHECK(kind IN ('report','accept','reject','start_repair','release','scrap')),
 status TEXT NOT NULL CHECK(status IN ('reported','quarantine','repair','closed','rejected')),
 quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 0 AND 1000000000000),
 quarantined_minor INTEGER NOT NULL CHECK(quarantined_minor BETWEEN 0 AND 1000000000000),
 released_minor INTEGER NOT NULL CHECK(released_minor BETWEEN 0 AND 1000000000000),
 scrapped_minor INTEGER NOT NULL CHECK(scrapped_minor BETWEEN 0 AND 1000000000000),
 source_kind TEXT CHECK(source_kind IN ('unassigned','cell','handling')),source_uid TEXT,source_revision INTEGER,
 custody_revision INTEGER,storage_command_id INTEGER UNIQUE REFERENCES storage_commands(id),handling_command_id INTEGER UNIQUE REFERENCES handling_commands(id),
 position_revision INTEGER,
 actor_id INTEGER NOT NULL CHECK(actor_id>0),actor TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,
 UNIQUE(report_id,revision),
 CHECK((kind='accept')=(source_kind IS NOT NULL)),CHECK((kind='scrap')=(position_revision IS NOT NULL)),
 CHECK(source_revision IS NULL OR source_revision>0),CHECK(position_revision IS NULL OR position_revision>0),
 CHECK(custody_revision IS NULL OR custody_revision>=0)
) STRICT;
CREATE TABLE IF NOT EXISTS quarantine_scrap_links(
 command_id INTEGER PRIMARY KEY REFERENCES quarantine_commands(id),
 inventory_document_id INTEGER NOT NULL UNIQUE REFERENCES inventory_documents(id)
) STRICT;
CREATE TABLE IF NOT EXISTS quarantine_receipts(
 command_id INTEGER PRIMARY KEY REFERENCES quarantine_commands(id),response TEXT NOT NULL CHECK(json_valid(response))
) STRICT;
CREATE VIEW IF NOT EXISTS quarantine_current AS SELECT r.*,c.revision,c.id command_id,c.status,c.quarantined_minor,c.released_minor,c.scrapped_minor,
 ac.source_kind,ac.source_uid,ac.source_revision,ac.custody_revision
 FROM quarantine_reports r JOIN quarantine_commands c ON c.report_id=r.id AND c.revision=(SELECT max(x.revision) FROM quarantine_commands x WHERE x.report_id=r.id)
 LEFT JOIN quarantine_commands ac ON ac.report_id=r.id AND ac.kind='accept';
CREATE TRIGGER IF NOT EXISTS quarantine_report_scope BEFORE INSERT ON quarantine_reports WHEN NOT EXISTS(
 SELECT 1 FROM inventory_positions p JOIN inventory_warehouses w ON w.id=p.warehouse_id AND w.archived=0
 JOIN inventory_variants v ON v.id=p.variant_id AND v.archived=0 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0
 WHERE p.warehouse_id=NEW.warehouse_id AND p.variant_id=NEW.variant_id
 AND (NEW.demand_id IS NULL OR EXISTS(SELECT 1 FROM production_demands d WHERE d.id=NEW.demand_id AND d.variant_id=v.id))
 ) BEGIN SELECT RAISE(ABORT,'Quarantine report scope is invalid'); END;
CREATE TRIGGER IF NOT EXISTS quarantine_command_guard BEFORE INSERT ON quarantine_commands WHEN
 NEW.revision!=coalesce((SELECT revision+1 FROM quarantine_current WHERE id=NEW.report_id),1)
 OR ((NEW.revision=1)!=(NEW.kind='report'))
 OR (NEW.revision>1 AND NOT EXISTS(SELECT 1 FROM quarantine_current c JOIN quarantine_receipts r ON r.command_id=c.command_id WHERE c.id=NEW.report_id))
 OR (NEW.kind!='accept' AND (NEW.source_uid IS NOT NULL OR NEW.source_revision IS NOT NULL OR NEW.custody_revision IS NOT NULL OR NEW.storage_command_id IS NOT NULL OR NEW.handling_command_id IS NOT NULL))
 OR NOT EXISTS(SELECT 1 FROM quarantine_reports r LEFT JOIN quarantine_current c ON c.id=r.id WHERE r.id=NEW.report_id AND (
  (NEW.kind='report' AND NEW.status='reported' AND NEW.quantity_minor=r.reported_minor AND NEW.actor_id=r.reported_by
    AND NEW.quarantined_minor=0 AND NEW.released_minor=0 AND NEW.scrapped_minor=0)
  OR (NEW.kind='reject' AND c.status='reported' AND NEW.status='rejected' AND NEW.quantity_minor=0
    AND NEW.quarantined_minor=0 AND NEW.released_minor=0 AND NEW.scrapped_minor=0)
  OR (NEW.kind='accept' AND c.status='reported' AND NEW.status='quarantine' AND NEW.quantity_minor=r.reported_minor
    AND NEW.quarantined_minor=r.reported_minor AND NEW.released_minor=0 AND NEW.scrapped_minor=0
    AND EXISTS(SELECT 1 FROM inventory_positions p JOIN inventory_warehouses w ON w.id=p.warehouse_id AND w.archived=0
      JOIN inventory_variants v ON v.id=p.variant_id AND v.archived=0 JOIN inventory_items i ON i.id=v.item_id AND i.archived=0
      WHERE p.warehouse_id=r.warehouse_id AND p.variant_id=r.variant_id
      AND NEW.quarantined_minor+coalesce((SELECT sum(q.quarantined_minor) FROM quarantine_current q WHERE q.warehouse_id=r.warehouse_id AND q.variant_id=r.variant_id),0)
      +coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=r.warehouse_id AND s.variant_id=r.variant_id),0)
      +coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=r.warehouse_id AND h.variant_id=r.variant_id),0)<=p.quantity_minor
      AND ((NEW.source_kind='unassigned' AND NEW.source_uid IS NULL AND NEW.source_revision=p.revision AND NEW.custody_revision IS NULL AND NEW.storage_command_id IS NULL AND NEW.handling_command_id IS NULL)
        OR (NEW.source_kind='cell' AND NEW.custody_revision IS NULL AND NEW.handling_command_id IS NULL AND EXISTS(
          SELECT 1 FROM storage_commands sc JOIN storage_events se ON se.command_id=sc.id JOIN storage_locations l ON l.uid=se.location_uid
          WHERE sc.id=NEW.storage_command_id AND sc.kind='remove' AND sc.actor_id=NEW.actor_id AND sc.created_at>=c.created_at
          AND NOT EXISTS(SELECT 1 FROM picking_materializations pm WHERE pm.storage_command_id=sc.id)
          AND sc.variant_id=r.variant_id AND sc.warehouse_id=r.warehouse_id AND sc.quantity_minor=NEW.quantity_minor
          AND se.location_uid=NEW.source_uid AND l.kind='bin' AND l.warehouse_id=r.warehouse_id AND se.variant_id=r.variant_id AND se.revision=NEW.source_revision+1 AND se.delta_minor=-NEW.quantity_minor
          AND EXISTS(SELECT 1 FROM storage_current current WHERE current.location_uid=l.uid AND current.variant_id=r.variant_id AND current.revision=se.revision)))
        OR (NEW.source_kind='handling' AND NEW.storage_command_id IS NULL AND NEW.custody_revision IS NOT NULL AND EXISTS(
          SELECT 1 FROM handling_commands hc JOIN handling_events he ON he.command_id=hc.id JOIN handling_units h ON h.id=he.unit_id
          JOIN handling_events old ON old.unit_id=he.unit_id AND old.revision=he.revision-1
          WHERE hc.id=NEW.handling_command_id AND hc.kind='unpack' AND hc.actor_id=NEW.actor_id AND hc.created_at>=c.created_at
          AND h.id=NEW.source_uid AND h.variant_id=r.variant_id AND h.warehouse_id=r.warehouse_id AND h.demand_id=r.demand_id
          AND he.revision=NEW.source_revision+1 AND old.quantity_minor-he.quantity_minor=NEW.quantity_minor
          AND EXISTS(SELECT 1 FROM handling_current current WHERE current.id=h.id AND current.revision=he.revision AND current.state='open')
          AND NEW.custody_revision=coalesce((SELECT current.revision FROM handling_custody_current current WHERE current.unit_id=h.id),0)
          AND NOT EXISTS(SELECT 1 FROM handling_custody_current current WHERE current.unit_id=h.id AND current.custody_state='in_transit'))))
   ))
  OR (NEW.kind='start_repair' AND c.status='quarantine' AND c.quarantined_minor>0 AND NEW.status='repair' AND NEW.quantity_minor=0
    AND NEW.quarantined_minor=c.quarantined_minor AND NEW.released_minor=c.released_minor AND NEW.scrapped_minor=c.scrapped_minor)
  OR (NEW.kind IN ('release','scrap') AND c.status IN ('quarantine','repair') AND NEW.quantity_minor>0 AND NEW.quantity_minor<=c.quarantined_minor
    AND NEW.quarantined_minor=c.quarantined_minor-NEW.quantity_minor AND NEW.status=CASE WHEN NEW.quarantined_minor=0 THEN 'closed' ELSE c.status END
    AND NEW.released_minor=c.released_minor+CASE WHEN NEW.kind='release' THEN NEW.quantity_minor ELSE 0 END
    AND NEW.scrapped_minor=c.scrapped_minor+CASE WHEN NEW.kind='scrap' THEN NEW.quantity_minor ELSE 0 END
    AND (NEW.kind!='scrap' OR EXISTS(SELECT 1 FROM inventory_positions p WHERE p.warehouse_id=r.warehouse_id AND p.variant_id=r.variant_id AND p.revision=NEW.position_revision)))
 ))
 BEGIN SELECT RAISE(ABORT,'Quarantine command scope, revision or allocation is invalid'); END;
CREATE TRIGGER IF NOT EXISTS quarantine_scrap_link_guard BEFORE INSERT ON quarantine_scrap_links WHEN NOT EXISTS(
 SELECT 1 FROM quarantine_commands c JOIN quarantine_reports r ON r.id=c.report_id
 JOIN inventory_documents d ON d.id=NEW.inventory_document_id AND d.kind='issue' AND d.actor_id=c.actor_id AND d.created_at>=c.created_at
 JOIN inventory_movements m ON m.document_id=d.id AND m.warehouse_id=r.warehouse_id AND m.variant_id=r.variant_id
 WHERE c.id=NEW.command_id AND c.kind='scrap' AND m.delta_minor=-c.quantity_minor AND m.revision_after=c.position_revision+1
 AND NOT EXISTS(SELECT 1 FROM quarantine_receipts rr WHERE rr.command_id=c.id)
 AND (SELECT count(*) FROM inventory_movements x WHERE x.document_id=d.id)=1
 ) BEGIN SELECT RAISE(ABORT,'Quarantine scrap has no matching physical issue'); END;
CREATE TRIGGER IF NOT EXISTS quarantine_receipt_guard BEFORE INSERT ON quarantine_receipts WHEN NOT EXISTS(
 SELECT 1 FROM quarantine_commands c WHERE c.id=NEW.command_id AND (c.kind!='scrap' OR EXISTS(SELECT 1 FROM quarantine_scrap_links l WHERE l.command_id=c.id))
 ) BEGIN SELECT RAISE(ABORT,'Incomplete quarantine transaction'); END;
CREATE TRIGGER IF NOT EXISTS quarantine_position_floor BEFORE UPDATE OF quantity_minor ON inventory_positions WHEN
 EXISTS(SELECT 1 FROM quarantine_current q WHERE q.warehouse_id=OLD.warehouse_id AND q.variant_id=OLD.variant_id AND q.quarantined_minor>0) AND NEW.quantity_minor<coalesce((SELECT sum(q.quarantined_minor) FROM quarantine_current q WHERE q.warehouse_id=OLD.warehouse_id AND q.variant_id=OLD.variant_id),0)
 +coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=OLD.warehouse_id AND s.variant_id=OLD.variant_id),0)
 +coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=OLD.warehouse_id AND h.variant_id=OLD.variant_id),0)
 BEGIN SELECT RAISE(ABORT,'Inventory quantity is allocated to quarantine, storage or handling units'); END;
CREATE TRIGGER IF NOT EXISTS quarantine_storage_floor BEFORE INSERT ON storage_events WHEN
 EXISTS(SELECT 1 FROM storage_locations l JOIN quarantine_current q ON q.warehouse_id=l.warehouse_id AND q.variant_id=NEW.variant_id WHERE l.uid=NEW.location_uid AND q.quarantined_minor>0) AND NOT EXISTS(SELECT 1 FROM storage_locations l JOIN inventory_positions p ON p.warehouse_id=l.warehouse_id AND p.variant_id=NEW.variant_id WHERE l.uid=NEW.location_uid
 AND NEW.quantity_minor+coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=l.warehouse_id AND s.variant_id=NEW.variant_id AND s.location_uid!=l.uid),0)
 +coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=l.warehouse_id AND h.variant_id=NEW.variant_id),0)
 +coalesce((SELECT sum(q.quarantined_minor) FROM quarantine_current q WHERE q.warehouse_id=l.warehouse_id AND q.variant_id=NEW.variant_id),0)<=p.quantity_minor)
 BEGIN SELECT RAISE(ABORT,'Storage allocation exceeds stock after quarantine'); END;
CREATE TRIGGER IF NOT EXISTS quarantine_handling_floor BEFORE INSERT ON handling_events WHEN NEW.quantity_minor>coalesce((SELECT quantity_minor FROM handling_current WHERE id=NEW.unit_id),0)
 AND EXISTS(SELECT 1 FROM handling_units u JOIN quarantine_current q ON q.warehouse_id=u.warehouse_id AND q.variant_id=u.variant_id WHERE u.id=NEW.unit_id AND q.quarantined_minor>0) AND NOT EXISTS(SELECT 1 FROM handling_units u JOIN inventory_positions p ON p.warehouse_id=u.warehouse_id AND p.variant_id=u.variant_id WHERE u.id=NEW.unit_id
 AND NEW.quantity_minor+coalesce((SELECT sum(h.quantity_minor) FROM handling_current h WHERE h.warehouse_id=u.warehouse_id AND h.variant_id=u.variant_id AND h.id!=u.id),0)
 +coalesce((SELECT sum(s.quantity_minor) FROM storage_current s WHERE s.warehouse_id=u.warehouse_id AND s.variant_id=u.variant_id),0)
 +coalesce((SELECT sum(q.quarantined_minor) FROM quarantine_current q WHERE q.warehouse_id=u.warehouse_id AND q.variant_id=u.variant_id),0)<=p.quantity_minor)
 BEGIN SELECT RAISE(ABORT,'Handling allocation exceeds stock after quarantine'); END;
CREATE TRIGGER IF NOT EXISTS quarantine_warehouse_archive BEFORE UPDATE OF archived ON inventory_warehouses WHEN NEW.archived=1 AND EXISTS(
 SELECT 1 FROM quarantine_current q WHERE q.warehouse_id=OLD.id AND q.quarantined_minor>0) BEGIN SELECT RAISE(ABORT,'Warehouse has quarantined stock'); END;
CREATE TRIGGER IF NOT EXISTS quarantine_variant_archive BEFORE UPDATE OF archived ON inventory_variants WHEN NEW.archived=1 AND EXISTS(
 SELECT 1 FROM quarantine_current q WHERE q.variant_id=OLD.id AND q.quarantined_minor>0) BEGIN SELECT RAISE(ABORT,'Variant has quarantined stock'); END;
CREATE TRIGGER IF NOT EXISTS quarantine_item_archive BEFORE UPDATE OF archived ON inventory_items WHEN NEW.archived=1 AND EXISTS(
 SELECT 1 FROM quarantine_current q JOIN inventory_variants v ON v.id=q.variant_id WHERE v.item_id=OLD.id AND q.quarantined_minor>0) BEGIN SELECT RAISE(ABORT,'Item has quarantined stock'); END;
CREATE TRIGGER IF NOT EXISTS quarantine_no_scrap_reversal BEFORE INSERT ON inventory_documents WHEN NEW.kind='reversal' AND EXISTS(
 SELECT 1 FROM quarantine_scrap_links q WHERE q.inventory_document_id=NEW.reversal_of
 ) BEGIN SELECT RAISE(ABORT,'Quarantine scrap cannot be reversed as available stock'); END;
INSERT OR IGNORE INTO schema_migrations(name) VALUES('warehouse-quarantine-v1');
`)
 for(const t of ['quarantine_reports','quarantine_commands','quarantine_scrap_links','quarantine_receipts']){
  db.exec(`CREATE TRIGGER IF NOT EXISTS ${t}_no_update BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT,'Quarantine history is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT,'Quarantine history is immutable'); END;`)
 }
}
