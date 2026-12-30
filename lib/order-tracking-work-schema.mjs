// Optional, coarse public evidence from committed route events, not a second production state.
// Install after both the order-tracking and production-execution schemas.
export function initOrderTrackingWorkSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS order_tracking_work_scopes(
  link_id INTEGER NOT NULL REFERENCES order_tracking_links(id),generation INTEGER NOT NULL CHECK(generation>0),
  event_floor INTEGER NOT NULL CHECK(event_floor>=0),actor_id INTEGER NOT NULL CHECK(actor_id>0),
  at TEXT NOT NULL,PRIMARY KEY(link_id,generation)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS order_tracking_work_events(
  link_id INTEGER NOT NULL,generation INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('work_started','work_reported')),
  execution_event_id INTEGER NOT NULL UNIQUE REFERENCES production_execution_events(id),
  day TEXT NOT NULL CHECK(length(day)=10),PRIMARY KEY(link_id,generation,kind),
  FOREIGN KEY(link_id,generation) REFERENCES order_tracking_work_scopes(link_id,generation)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS order_tracking_work_scope_insert BEFORE INSERT ON order_tracking_work_scopes WHEN
  NEW.event_floor!=(SELECT COALESCE(max(id),0) FROM production_execution_events) OR NOT EXISTS(
    SELECT 1 FROM order_tracking_links l JOIN jobs j ON j.id=l.job_id AND j.contact_id=l.contact_id JOIN contacts c ON c.id=j.contact_id
    WHERE l.id=NEW.link_id AND l.generation=NEW.generation AND l.revoked_at IS NULL AND l.expires_at>CURRENT_TIMESTAMP
  ) BEGIN SELECT RAISE(ABORT,'Tracking work scope invalid'); END;
 CREATE TRIGGER IF NOT EXISTS order_tracking_work_scope_no_update BEFORE UPDATE ON order_tracking_work_scopes BEGIN SELECT RAISE(ABORT,'Tracking work scope immutable'); END;
 CREATE TRIGGER IF NOT EXISTS order_tracking_work_scope_no_delete BEFORE DELETE ON order_tracking_work_scopes BEGIN SELECT RAISE(ABORT,'Tracking work scope immutable'); END;
 CREATE TRIGGER IF NOT EXISTS order_tracking_work_event_no_update BEFORE UPDATE ON order_tracking_work_events BEGIN SELECT RAISE(ABORT,'Tracking work event immutable'); END;
 CREATE TRIGGER IF NOT EXISTS order_tracking_work_event_no_delete BEFORE DELETE ON order_tracking_work_events BEGIN SELECT RAISE(ABORT,'Tracking work event immutable'); END;
 CREATE TRIGGER IF NOT EXISTS order_tracking_work_event_scope BEFORE INSERT ON order_tracking_work_events WHEN NOT EXISTS(
  SELECT 1 FROM production_execution_events e JOIN production_execution_tasks t ON t.id=e.task_id
  JOIN production_execution_plans p ON p.id=t.plan_id JOIN production_demands d ON d.id=p.demand_id
  JOIN jobs j ON j.id=d.job_id AND j.id=p.original_job_id AND j.status='active' JOIN order_tracking_links l ON l.job_id=j.id AND l.contact_id=j.contact_id
  JOIN contacts c ON c.id=j.contact_id JOIN order_tracking_work_scopes s ON s.link_id=l.id AND s.generation=l.generation
  WHERE e.id=NEW.execution_event_id AND e.id>s.event_floor AND d.kind='job' AND l.id=NEW.link_id AND l.generation=NEW.generation
  AND l.revoked_at IS NULL AND l.expires_at>CURRENT_TIMESTAMP AND date(e.created_at)=NEW.day
  AND ((e.action='start' AND NEW.kind='work_started') OR (e.action='finish' AND e.reported_minor>0 AND NEW.kind='work_reported'))
 ) BEGIN SELECT RAISE(ABORT,'Tracking work event scope invalid'); END;
 -- Only new committed route events for the current consenting generation. Do not copy previous events,
 -- employee identities, quantities, operation/department titles, or infer current readiness.
 CREATE TRIGGER IF NOT EXISTS order_tracking_capture_work AFTER INSERT ON production_execution_events
 WHEN (NEW.action='start' OR (NEW.action='finish' AND NEW.reported_minor>0)) AND date(NEW.created_at) IS NOT NULL
 BEGIN
  INSERT INTO order_tracking_work_events(link_id,generation,kind,execution_event_id,day)
  SELECT l.id,l.generation,CASE NEW.action WHEN 'start' THEN 'work_started' ELSE 'work_reported' END,NEW.id,date(NEW.created_at)
  FROM production_execution_tasks t JOIN production_execution_plans p ON p.id=t.plan_id JOIN production_demands d ON d.id=p.demand_id
  JOIN jobs j ON j.id=d.job_id AND j.id=p.original_job_id AND j.status='active' JOIN order_tracking_links l ON l.job_id=j.id AND l.contact_id=j.contact_id
  JOIN contacts c ON c.id=j.contact_id JOIN order_tracking_work_scopes s ON s.link_id=l.id AND s.generation=l.generation
  WHERE t.id=NEW.task_id AND d.kind='job' AND NEW.id>s.event_floor AND l.revoked_at IS NULL AND l.expires_at>CURRENT_TIMESTAMP
  ON CONFLICT(link_id,generation,kind) DO NOTHING;
 END;
 `)}
