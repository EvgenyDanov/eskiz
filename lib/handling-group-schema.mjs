// A logical membership register. No inventory quantity or physical movement is written here.
export function initHandlingGroupSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS handling_groups(
  id INTEGER PRIMARY KEY,uid TEXT NOT NULL UNIQUE CHECK(length(uid)=36),
  job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,original_job_id INTEGER NOT NULL,
  job_number TEXT NOT NULL,warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id) ON DELETE RESTRICT,
  location_id INTEGER NOT NULL REFERENCES handling_locations(id) ON DELETE RESTRICT,created_at TEXT NOT NULL,
  CHECK(job_id IS NULL OR job_id=original_job_id)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS handling_group_job ON handling_groups(job_id,id);
 CREATE TABLE IF NOT EXISTS handling_group_commands(
  id INTEGER PRIMARY KEY,group_id INTEGER NOT NULL REFERENCES handling_groups(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  actor_id INTEGER NOT NULL CHECK(actor_id>0),actor TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS handling_group_events(
  group_id INTEGER NOT NULL REFERENCES handling_groups(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL CHECK(revision>0),command_id INTEGER NOT NULL REFERENCES handling_group_commands(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK(kind IN ('create','add','remove','disband')),
  unit_id TEXT REFERENCES handling_units(id) ON DELETE RESTRICT,
  stock_revision INTEGER,custody_revision INTEGER,quantity_minor INTEGER,
  PRIMARY KEY(group_id,revision),UNIQUE(command_id,unit_id),
  CHECK((kind='add' AND unit_id IS NOT NULL AND stock_revision>0 AND custody_revision>0 AND quantity_minor>0)
   OR (kind='remove' AND unit_id IS NOT NULL AND stock_revision IS NULL AND custody_revision IS NULL AND quantity_minor IS NULL)
   OR (kind IN ('create','disband') AND unit_id IS NULL AND stock_revision IS NULL AND custody_revision IS NULL AND quantity_minor IS NULL))
 ) STRICT;
 CREATE INDEX IF NOT EXISTS handling_group_event_unit ON handling_group_events(unit_id,group_id,revision);
 CREATE VIEW IF NOT EXISTS handling_group_current AS
 SELECT g.*,e.revision,CASE WHEN e.kind='disband' THEN 0 ELSE 1 END active FROM handling_groups g JOIN handling_group_events e ON e.group_id=g.id AND e.revision=(SELECT max(x.revision) FROM handling_group_events x WHERE x.group_id=g.id);
 CREATE VIEW IF NOT EXISTS handling_group_members AS
 SELECT e.* FROM handling_group_events e JOIN handling_group_current g ON g.id=e.group_id AND g.active=1
 WHERE e.kind='add' AND e.revision=(SELECT max(x.revision) FROM handling_group_events x WHERE x.group_id=e.group_id AND x.unit_id=e.unit_id);
 CREATE TRIGGER IF NOT EXISTS handling_group_insert_scope BEFORE INSERT ON handling_groups WHEN NOT EXISTS(
 SELECT 1 FROM jobs j JOIN handling_locations l ON l.id=NEW.location_id JOIN inventory_warehouses w ON w.id=l.warehouse_id
 WHERE j.id=NEW.job_id AND j.id=NEW.original_job_id AND j.status='active' AND j.job_number=NEW.job_number AND l.warehouse_id=NEW.warehouse_id AND w.archived=0)
 BEGIN SELECT RAISE(ABORT,'Handling group scope invalid'); END;
 CREATE TRIGGER IF NOT EXISTS handling_group_immutable BEFORE UPDATE ON handling_groups WHEN
  NEW.id!=OLD.id OR NEW.uid!=OLD.uid OR NEW.original_job_id!=OLD.original_job_id OR NEW.job_number!=OLD.job_number OR NEW.warehouse_id!=OLD.warehouse_id OR NEW.location_id!=OLD.location_id OR NEW.created_at!=OLD.created_at OR
 (NEW.job_id IS NOT OLD.job_id AND (NEW.job_id IS NOT NULL OR EXISTS(SELECT 1 FROM jobs WHERE id=OLD.job_id)))
 BEGIN SELECT RAISE(ABORT,'Handling group identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS handling_group_no_delete BEFORE DELETE ON handling_groups BEGIN SELECT RAISE(ABORT,'Handling group identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS handling_group_command_immutable BEFORE UPDATE ON handling_group_commands BEGIN SELECT RAISE(ABORT,'Handling group command is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS handling_group_command_no_delete BEFORE DELETE ON handling_group_commands BEGIN SELECT RAISE(ABORT,'Handling group command is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS handling_group_event_immutable BEFORE UPDATE ON handling_group_events BEGIN SELECT RAISE(ABORT,'Handling group event is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS handling_group_event_no_delete BEFORE DELETE ON handling_group_events BEGIN SELECT RAISE(ABORT,'Handling group event is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS handling_group_event_order BEFORE INSERT ON handling_group_events WHEN
 NEW.revision!=COALESCE((SELECT revision+1 FROM handling_group_current WHERE id=NEW.group_id),1) OR
 NOT EXISTS(SELECT 1 FROM handling_group_commands c WHERE c.id=NEW.command_id AND c.group_id=NEW.group_id) OR
 (NEW.revision=1 AND NEW.kind!='create') OR (NEW.revision>1 AND NEW.kind='create') OR
 EXISTS(SELECT 1 FROM handling_group_current g WHERE g.id=NEW.group_id AND g.active=0)
 BEGIN SELECT RAISE(ABORT,'Handling group event order invalid'); END;
 CREATE TRIGGER IF NOT EXISTS handling_group_event_add BEFORE INSERT ON handling_group_events WHEN NEW.kind='add' AND (
 EXISTS(SELECT 1 FROM handling_group_members m WHERE m.unit_id=NEW.unit_id) OR
 (SELECT count(*) FROM handling_group_members m WHERE m.group_id=NEW.group_id)>=50 OR EXISTS(
 SELECT 1 FROM handling_group_members m JOIN handling_group_current g ON g.id=m.group_id
 JOIN handling_current x ON x.id=m.unit_id JOIN production_demands dx ON dx.id=x.demand_id
 LEFT JOIN handling_custody_current cx ON cx.unit_id=x.id
 WHERE m.group_id=NEW.group_id AND (x.state!='open' OR x.quantity_minor<=0 OR x.revision!=m.stock_revision OR dx.job_id IS NOT g.job_id OR dx.kind!='job' OR x.warehouse_id!=g.warehouse_id OR cx.custody_state IS NOT 'at_location' OR cx.location_id IS NOT g.location_id OR cx.revision IS NOT m.custody_revision OR EXISTS(SELECT 1 FROM production_demand_events de WHERE de.demand_id=dx.id AND de.action='cancelled'))
 ) OR NOT EXISTS(
 SELECT 1 FROM handling_group_current g JOIN jobs j ON j.id=g.job_id AND j.status='active'
 JOIN handling_current u ON u.id=NEW.unit_id JOIN production_demands d ON d.id=u.demand_id
 JOIN handling_custody_current c ON c.unit_id=u.id JOIN inventory_warehouses w ON w.id=u.warehouse_id
 WHERE g.id=NEW.group_id AND g.active=1 AND u.state='open' AND u.quantity_minor=NEW.quantity_minor AND u.revision=NEW.stock_revision
 AND d.kind='job' AND d.job_id=g.job_id AND NOT EXISTS(SELECT 1 FROM production_demand_events de WHERE de.demand_id=d.id AND de.action='cancelled') AND u.warehouse_id=g.warehouse_id AND w.archived=0
 AND c.custody_state='at_location' AND c.location_id=g.location_id AND c.revision=NEW.custody_revision))
 BEGIN SELECT RAISE(ABORT,'Handling group member scope or revision invalid'); END;
 CREATE TRIGGER IF NOT EXISTS handling_group_event_remove BEFORE INSERT ON handling_group_events WHEN NEW.kind='remove' AND NOT EXISTS(
 SELECT 1 FROM handling_group_members m WHERE m.group_id=NEW.group_id AND m.unit_id=NEW.unit_id)
 BEGIN SELECT RAISE(ABORT,'Handling group member missing'); END;
 `)}
