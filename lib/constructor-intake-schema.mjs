// An inbound design request is not a job, quote, contact, approval or stock movement.
// Both the original source capture and the review history are immutable.
export function initConstructorIntakeSchema(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS constructor_intake_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT NOT NULL UNIQUE,
      source_label TEXT NOT NULL CHECK(length(source_label) BETWEEN 1 AND 64),
      source_order_id INTEGER NOT NULL CHECK(source_order_id>0),
      source_draft_id TEXT NOT NULL,
      source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
      source_bytes BLOB NOT NULL,
      source_size INTEGER NOT NULL CHECK(source_size BETWEEN 1 AND 4194304 AND source_size=length(source_bytes)),
      preview_json TEXT NOT NULL CHECK(json_valid(preview_json) AND json_type(preview_json)='object'),
      preview_sha256 TEXT NOT NULL CHECK(length(preview_sha256)=64),
      preview_size INTEGER NOT NULL CHECK(preview_size BETWEEN 1 AND 262144 AND preview_size=length(CAST(preview_json AS BLOB))),
      positions INTEGER NOT NULL CHECK(positions BETWEEN 1 AND 10),
      quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 100000),
      unpriced_positions INTEGER NOT NULL CHECK(unpriced_positions BETWEEN 0 AND positions),
      created_at TEXT NOT NULL,
      created_by_id INTEGER NOT NULL CHECK(created_by_id>0),
      created_by TEXT NOT NULL,
      UNIQUE(source_label,source_order_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS constructor_intake_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES constructor_intake_requests(id) ON DELETE RESTRICT,
      revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 3),
      action TEXT NOT NULL CHECK(action IN ('saved','reviewed','discarded')),
      actor_id INTEGER NOT NULL CHECK(actor_id>0),
      actor TEXT NOT NULL,
      at TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=500),
      request_key TEXT,
      request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
      UNIQUE(request_id,revision), UNIQUE(request_id,request_key),
      CHECK((revision=1 AND action='saved' AND request_key IS NULL AND note='') OR
            (revision>1 AND action IN ('reviewed','discarded') AND request_key IS NOT NULL)),
      CHECK(action!='discarded' OR length(trim(note))>0)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS constructor_intake_event_lookup ON constructor_intake_events(request_id,revision DESC);
    CREATE TRIGGER IF NOT EXISTS constructor_intake_request_no_update BEFORE UPDATE ON constructor_intake_requests
      BEGIN SELECT RAISE(ABORT,'Constructor intake source is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS constructor_intake_request_no_delete BEFORE DELETE ON constructor_intake_requests
      BEGIN SELECT RAISE(ABORT,'Constructor intake source is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS constructor_intake_event_no_update BEFORE UPDATE ON constructor_intake_events
      BEGIN SELECT RAISE(ABORT,'Constructor intake history is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS constructor_intake_event_no_delete BEFORE DELETE ON constructor_intake_events
      BEGIN SELECT RAISE(ABORT,'Constructor intake history is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS constructor_intake_event_sequence BEFORE INSERT ON constructor_intake_events
    WHEN NOT (
      (NEW.revision=1 AND NEW.action='saved' AND NOT EXISTS(SELECT 1 FROM constructor_intake_events WHERE request_id=NEW.request_id)) OR
      (NEW.revision=2 AND NEW.action IN ('reviewed','discarded') AND EXISTS(SELECT 1 FROM constructor_intake_events WHERE request_id=NEW.request_id AND revision=1 AND action='saved')) OR
      (NEW.revision=3 AND NEW.action='discarded' AND EXISTS(SELECT 1 FROM constructor_intake_events WHERE request_id=NEW.request_id AND revision=2 AND action='reviewed'))
    )
    BEGIN SELECT RAISE(ABORT,'Invalid constructor intake transition'); END;
    INSERT OR IGNORE INTO schema_migrations(name) VALUES('constructor-intake-v1');
  `)
}
