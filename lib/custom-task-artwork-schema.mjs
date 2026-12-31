// Append-only owner review history. This does not authorize file serving.
export function initCustomTaskArtworkSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS task_artwork_review_events(
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL CHECK(tenant_id>0),
  task_id INTEGER NOT NULL REFERENCES production_execution_tasks(id),
  plan_uid TEXT NOT NULL CHECK(length(plan_uid)=36),
  previous_id INTEGER REFERENCES task_artwork_review_events(id),
  action TEXT NOT NULL CHECK(action IN ('bind','revoke')),
  evidence TEXT CHECK(evidence IS NULL OR json_valid(evidence)),
  actor_id INTEGER NOT NULL CHECK(actor_id>0),
  reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  request_sha256 TEXT NOT NULL CHECK(length(request_sha256)=64 AND request_sha256 NOT GLOB '*[^0-9a-f]*'),
  CHECK((action='bind' AND evidence IS NOT NULL) OR (action='revoke' AND evidence IS NULL))
 ) STRICT;
 CREATE INDEX IF NOT EXISTS task_artwork_events_by_task ON task_artwork_review_events(task_id,id);
 CREATE TRIGGER IF NOT EXISTS task_artwork_event_chain BEFORE INSERT ON task_artwork_review_events
 WHEN NOT EXISTS(SELECT 1 FROM production_execution_tasks t JOIN production_execution_plans p ON p.id=t.plan_id
   WHERE t.id=NEW.task_id AND p.uid=NEW.plan_uid)
  OR NEW.previous_id IS NOT (SELECT id FROM task_artwork_review_events WHERE task_id=NEW.task_id ORDER BY id DESC LIMIT 1)
  OR (NEW.action='revoke' AND NOT EXISTS(SELECT 1 FROM task_artwork_review_events
      WHERE id=NEW.previous_id AND action='bind' AND tenant_id=NEW.tenant_id))
  OR (NEW.previous_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM task_artwork_review_events
      WHERE id=NEW.previous_id AND tenant_id=NEW.tenant_id AND plan_uid=NEW.plan_uid))
 BEGIN SELECT RAISE(ABORT,'Artwork review must match exact task and previous review'); END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_event_no_update BEFORE UPDATE ON task_artwork_review_events
 BEGIN SELECT RAISE(ABORT,'Artwork review history is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_event_no_delete BEFORE DELETE ON task_artwork_review_events
 BEGIN SELECT RAISE(ABORT,'Artwork review history is immutable'); END;
 `)
}
