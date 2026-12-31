import {initManufacturedReceiptSchema} from './manufactured-receipt-schema.mjs'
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
 -- Only a new assignment event explicitly pinned to a restricted account grants that account access.
 -- Missing historical proof is never inferred from a raw integer employee ID.
 CREATE TABLE IF NOT EXISTS production_worker_assignment_proofs(
   event_id INTEGER PRIMARY KEY REFERENCES production_execution_events(id),
   member_id INTEGER NOT NULL,
   worker_uid TEXT NOT NULL CHECK(length(worker_uid)=32 AND worker_uid NOT GLOB '*[^0-9a-f]*')
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS production_worker_proof_match BEFORE INSERT ON production_worker_assignment_proofs
 WHEN NOT EXISTS(SELECT 1 FROM production_execution_events WHERE id=NEW.event_id AND action='assign' AND assignee_id=NEW.member_id)
 BEGIN SELECT RAISE(ABORT,'Worker proof requires an exact assignment event'); END;
 CREATE TRIGGER IF NOT EXISTS production_worker_proof_no_update BEFORE UPDATE ON production_worker_assignment_proofs
 BEGIN SELECT RAISE(ABORT,'Worker proof is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_worker_proof_no_delete BEFORE DELETE ON production_worker_assignment_proofs
 BEGIN SELECT RAISE(ABORT,'Worker proof is immutable'); END;
 CREATE TABLE IF NOT EXISTS production_execution_rebindings(
   id INTEGER PRIMARY KEY,
   plan_id INTEGER NOT NULL REFERENCES production_execution_plans(id),
   previous_event_id INTEGER REFERENCES production_execution_rebindings(id),
   from_spec_revision_id INTEGER NOT NULL,
   from_spec_sha256 TEXT NOT NULL CHECK(length(from_spec_sha256)=64),
   from_position_index INTEGER NOT NULL CHECK(from_position_index>=0),
   to_spec_revision_id INTEGER NOT NULL CHECK(to_spec_revision_id<>from_spec_revision_id),
   to_spec_sha256 TEXT NOT NULL CHECK(length(to_spec_sha256)=64),
   to_position_index INTEGER NOT NULL CHECK(to_position_index>=0),
   raw_position_sha256 TEXT NOT NULL CHECK(length(raw_position_sha256)=64),
   position_sha256 TEXT NOT NULL CHECK(length(position_sha256)=64),
   review TEXT NOT NULL CHECK(json_valid(review)),
   review_sha256 TEXT NOT NULL CHECK(length(review_sha256)=64),
   actor_id INTEGER NOT NULL,
   actor TEXT NOT NULL,
   reason TEXT NOT NULL,
   created_at TEXT NOT NULL,
   request_id TEXT NOT NULL UNIQUE,
   request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
   UNIQUE(plan_id,to_spec_revision_id),
   UNIQUE(to_spec_revision_id,to_position_index)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS production_execution_rebinding_plan ON production_execution_rebindings(plan_id,id);
 CREATE TRIGGER IF NOT EXISTS production_execution_rebinding_no_update BEFORE UPDATE ON production_execution_rebindings BEGIN SELECT RAISE(ABORT,'Execution rebindings are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_rebinding_no_delete BEFORE DELETE ON production_execution_rebindings BEGIN SELECT RAISE(ABORT,'Execution rebindings are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_rebinding_chain BEFORE INSERT ON production_execution_rebindings
 WHEN NEW.previous_event_id IS NOT (SELECT id FROM production_execution_rebindings WHERE plan_id=NEW.plan_id ORDER BY id DESC LIMIT 1)
 OR NEW.from_spec_revision_id IS NOT COALESCE((SELECT to_spec_revision_id FROM production_execution_rebindings WHERE plan_id=NEW.plan_id ORDER BY id DESC LIMIT 1),(SELECT spec_revision_id FROM production_execution_plans WHERE id=NEW.plan_id))
 OR NEW.from_spec_sha256 IS NOT COALESCE((SELECT to_spec_sha256 FROM production_execution_rebindings WHERE plan_id=NEW.plan_id ORDER BY id DESC LIMIT 1),(SELECT spec_sha256 FROM production_execution_plans WHERE id=NEW.plan_id))
 OR NEW.from_position_index IS NOT COALESCE((SELECT to_position_index FROM production_execution_rebindings WHERE plan_id=NEW.plan_id ORDER BY id DESC LIMIT 1),(SELECT position_index FROM production_execution_plans WHERE id=NEW.plan_id))
 OR NEW.position_sha256 IS NOT (SELECT position_sha256 FROM production_execution_plans WHERE id=NEW.plan_id)
 OR EXISTS(SELECT 1 FROM production_execution_plans WHERE spec_revision_id=NEW.to_spec_revision_id AND position_index=NEW.to_position_index AND id<>NEW.plan_id)
 BEGIN SELECT RAISE(ABORT,'Execution rebinding does not match the previous binding'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_no_rebound_position BEFORE INSERT ON production_execution_plans
 WHEN EXISTS(SELECT 1 FROM production_execution_rebindings WHERE to_spec_revision_id=NEW.spec_revision_id AND to_position_index=NEW.position_index)
 BEGIN SELECT RAISE(ABORT,'Execution position already rebound'); END;
 CREATE INDEX IF NOT EXISTS production_execution_event_task ON production_execution_events(task_id,id);
 CREATE TRIGGER IF NOT EXISTS production_execution_plan_no_update BEFORE UPDATE ON production_execution_plans BEGIN SELECT RAISE(ABORT,'Execution plans are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_plan_no_delete BEFORE DELETE ON production_execution_plans BEGIN SELECT RAISE(ABORT,'Execution plans are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_task_no_update BEFORE UPDATE ON production_execution_tasks BEGIN SELECT RAISE(ABORT,'Execution tasks are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_task_no_delete BEFORE DELETE ON production_execution_tasks BEGIN SELECT RAISE(ABORT,'Execution tasks are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_event_no_update BEFORE UPDATE ON production_execution_events BEGIN SELECT RAISE(ABORT,'Execution events are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS production_execution_event_no_delete BEFORE DELETE ON production_execution_events BEGIN SELECT RAISE(ABORT,'Execution events are immutable'); END;
 `)
 initManufacturedReceiptSchema(db)
}
