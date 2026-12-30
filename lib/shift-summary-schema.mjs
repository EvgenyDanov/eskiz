// Voluntary personal shift notes. Separate from route sessions, stock and payroll.
export function initShiftSummarySchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS shift_summaries(
 id INTEGER PRIMARY KEY,uid TEXT NOT NULL UNIQUE,employee_id INTEGER NOT NULL CHECK(employee_id>0),employee_name TEXT NOT NULL,
 report_date TEXT NOT NULL CHECK(length(report_date)=10),created_at TEXT NOT NULL,UNIQUE(employee_id,report_date)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS shift_summary_events(
 id INTEGER PRIMARY KEY,summary_id INTEGER NOT NULL REFERENCES shift_summaries(id),revision INTEGER NOT NULL CHECK(revision>0),
 action TEXT NOT NULL CHECK(action IN ('submitted','corrected','reviewed','correction_requested')),
 actor_id INTEGER NOT NULL CHECK(actor_id>0),actor TEXT NOT NULL,created_at TEXT NOT NULL,reason TEXT NOT NULL CHECK(length(reason)<=500),
 snapshot TEXT CHECK(snapshot IS NULL OR (json_valid(snapshot) AND json_type(snapshot)='object')),
 snapshot_sha256 TEXT CHECK(snapshot_sha256 IS NULL OR length(snapshot_sha256)=64),request_id TEXT NOT NULL,request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 UNIQUE(summary_id,revision),UNIQUE(actor_id,request_id),
 CHECK((action IN ('submitted','corrected') AND snapshot IS NOT NULL AND snapshot_sha256 IS NOT NULL) OR (action IN ('reviewed','correction_requested') AND snapshot IS NULL AND snapshot_sha256 IS NULL)),
 CHECK(action='submitted' OR length(trim(reason))>0)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS shift_summary_employee_date ON shift_summaries(employee_id,report_date,id);
 CREATE INDEX IF NOT EXISTS shift_summary_date ON shift_summaries(report_date,id);
 CREATE TRIGGER IF NOT EXISTS shift_summary_no_update BEFORE UPDATE ON shift_summaries BEGIN SELECT RAISE(ABORT,'Shift report identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS shift_summary_no_delete BEFORE DELETE ON shift_summaries BEGIN SELECT RAISE(ABORT,'Shift report identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS shift_summary_event_no_update BEFORE UPDATE ON shift_summary_events BEGIN SELECT RAISE(ABORT,'Shift report history is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS shift_summary_event_no_delete BEFORE DELETE ON shift_summary_events BEGIN SELECT RAISE(ABORT,'Shift report history is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS shift_summary_event_sequence BEFORE INSERT ON shift_summary_events WHEN
 NEW.revision IS NOT coalesce((SELECT max(revision)+1 FROM shift_summary_events WHERE summary_id=NEW.summary_id),1)
 OR (NEW.revision=1 AND (NEW.action!='submitted' OR NEW.actor_id IS NOT (SELECT employee_id FROM shift_summaries WHERE id=NEW.summary_id)))
 OR (NEW.revision>1 AND NEW.action='submitted')
 OR (NEW.action IN ('reviewed','correction_requested') AND (SELECT action FROM shift_summary_events WHERE summary_id=NEW.summary_id ORDER BY revision DESC LIMIT 1)=NEW.action)
 OR (NEW.snapshot IS NOT NULL AND (json_type(NEW.snapshot,'$.minutes') IS NOT 'integer' OR json_extract(NEW.snapshot,'$.minutes') NOT BETWEEN 1 AND 1440 OR json_type(NEW.snapshot,'$.notes') IS NOT 'text' OR length(json_extract(NEW.snapshot,'$.notes')) NOT BETWEEN 1 AND 2000 OR json_type(NEW.snapshot,'$.task_refs') IS NOT 'array' OR json_array_length(NEW.snapshot,'$.task_refs')>10))
 BEGIN SELECT RAISE(ABORT,'Invalid shift report event'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('personal-shift-summaries-v1');
`)}
