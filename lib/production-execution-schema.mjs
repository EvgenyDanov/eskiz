// Материализация только явно проверенного плана. Не создаёт складских документов или старых задач.
export function initProductionExecutionSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS production_execution_plans(
   id INTEGER PRIMARY KEY,
   uid TEXT NOT NULL UNIQUE CHECK(length(uid)=36),
   demand_id INTEGER NOT NULL UNIQUE REFERENCES production_demands(id),
   original_job_id INTEGER,
   spec_revision_id INTEGER,
   spec_sha256 TEXT,
   position_index INTEGER,
   position_sha256 TEXT,
   binding TEXT NOT NULL CHECK(json_valid(binding)),
   plan TEXT NOT NULL CHECK(json_valid(plan)),
   plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256)=64),
   actor_id INTEGER NOT NULL,
   actor TEXT NOT NULL,
   release_note TEXT NOT NULL,
   created_at TEXT NOT NULL,
   request_id TEXT NOT NULL UNIQUE,
   request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
   CHECK((original_job_id IS NULL AND spec_revision_id IS NULL AND spec_sha256 IS NULL AND position_index IS NULL AND position_sha256 IS NULL)
    OR (original_job_id IS NOT NULL AND spec_revision_id IS NOT NULL AND length(spec_sha256)=64 AND position_index>=0 AND length(position_sha256)=64)),
   UNIQUE(original_job_id,spec_revision_id,position_index)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS production_execution_tasks(
   id INTEGER PRIMARY KEY,
   plan_id INTEGER NOT NULL REFERENCES production_execution_plans(id),
   node_id TEXT NOT NULL,
   UNIQUE(plan_id,node_id)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS production_execution_events(
   id INTEGER PRIMARY KEY,
   task_id INTEGER NOT NULL REFERENCES production_execution_tasks(id),
   action TEXT NOT NULL CHECK(action IN ('assign','start','pause','finish')),
   assignee_id INTEGER,
   reported_minor INTEGER NOT NULL CHECK(reported_minor>=0),
   actor_id INTEGER NOT NULL,
   actor TEXT NOT NULL,
   created_at TEXT NOT NULL,
   request_id TEXT NOT NULL UNIQUE,
   request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
   CHECK((action='assign' AND reported_minor=0) OR (action='finish' AND assignee_id IS NULL AND reported_minor>0)
     OR (action IN ('start','pause') AND assignee_id IS NULL AND reported_minor=0))
 ) STRICT;
 CREATE INDEX IF NOT EXISTS production_execution_event_task ON production_execution_events(task_id,id);
 CREATE TRIGGER IF NOT EXISTS production_execution_plan_no_update BEFORE UPDATE ON production_execution_plans BEGIN SELECT RAISE(ABORT,'Execution plans are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_plan_no_delete BEFORE DELETE ON production_execution_plans BEGIN SELECT RAISE(ABORT,'Execution plans are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_task_no_update BEFORE UPDATE ON production_execution_tasks BEGIN SELECT RAISE(ABORT,'Execution tasks are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_task_no_delete BEFORE DELETE ON production_execution_tasks BEGIN SELECT RAISE(ABORT,'Execution tasks are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_event_no_update BEFORE UPDATE ON production_execution_events BEGIN SELECT RAISE(ABORT,'Execution events are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_event_no_delete BEFORE DELETE ON production_execution_events BEGIN SELECT RAISE(ABORT,'Execution events are immutable'); END;
 `)
}
