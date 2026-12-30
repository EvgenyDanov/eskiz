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
    CREATE TABLE IF NOT EXISTS constructor_intake_order_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      intake_id INTEGER NOT NULL UNIQUE REFERENCES constructor_intake_requests(id) ON DELETE RESTRICT,
      job_id INTEGER UNIQUE REFERENCES jobs(id) ON DELETE SET NULL,
      original_job_id INTEGER NOT NULL CHECK(original_job_id>0),
      job_number TEXT NOT NULL,
      contact_id_at_creation INTEGER NOT NULL CHECK(contact_id_at_creation>0),
      source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
      proposal_json TEXT NOT NULL CHECK(json_valid(proposal_json) AND json_type(proposal_json)='object'),
      proposal_sha256 TEXT NOT NULL CHECK(length(proposal_sha256)=64),
      request_key TEXT NOT NULL,
      request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
      actor_id INTEGER NOT NULL CHECK(actor_id>0),
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS constructor_intake_order_link_no_update BEFORE UPDATE ON constructor_intake_order_links
    WHEN NOT (OLD.job_id IS NOT NULL AND NEW.job_id IS NULL
      AND NEW.id IS OLD.id AND NEW.intake_id IS OLD.intake_id AND NEW.original_job_id IS OLD.original_job_id
      AND NEW.job_number IS OLD.job_number AND NEW.contact_id_at_creation IS OLD.contact_id_at_creation
      AND NEW.source_sha256 IS OLD.source_sha256 AND NEW.proposal_json IS OLD.proposal_json
      AND NEW.proposal_sha256 IS OLD.proposal_sha256 AND NEW.request_key IS OLD.request_key
      AND NEW.request_hash IS OLD.request_hash AND NEW.actor_id IS OLD.actor_id AND NEW.actor IS OLD.actor AND NEW.created_at IS OLD.created_at)
    BEGIN SELECT RAISE(ABORT,'Constructor intake order link is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS constructor_intake_order_link_no_delete BEFORE DELETE ON constructor_intake_order_links
      BEGIN SELECT RAISE(ABORT,'Constructor intake order link is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS constructor_intake_order_link_reviewed BEFORE INSERT ON constructor_intake_order_links
      WHEN NOT EXISTS(SELECT 1 FROM constructor_intake_events WHERE request_id=NEW.intake_id AND revision=2 AND action='reviewed')
        OR EXISTS(SELECT 1 FROM constructor_intake_events WHERE request_id=NEW.intake_id AND action='discarded')
        OR NOT EXISTS(SELECT 1 FROM constructor_intake_requests WHERE id=NEW.intake_id AND source_sha256=NEW.source_sha256)
        OR NEW.job_id IS NULL OR NEW.job_id!=NEW.original_job_id
        OR NOT EXISTS(SELECT 1 FROM jobs WHERE id=NEW.job_id AND job_number=NEW.job_number AND contact_id=NEW.contact_id_at_creation
          AND stage='new' AND status='active' AND estimate_id IS NULL AND invoice_id IS NULL AND art_release_required=1)
      BEGIN SELECT RAISE(ABORT,'Constructor intake requires reviewed source and a new unapproved order'); END;
    CREATE TRIGGER IF NOT EXISTS constructor_intake_event_after_order_link BEFORE INSERT ON constructor_intake_events
      WHEN EXISTS(SELECT 1 FROM constructor_intake_order_links WHERE intake_id=NEW.request_id)
      BEGIN SELECT RAISE(ABORT,'Linked constructor intake cannot change review state'); END;
    INSERT OR IGNORE INTO schema_migrations(name) VALUES('constructor-intake-v1');
    INSERT OR IGNORE INTO schema_migrations(name) VALUES('constructor-intake-order-link-v1');
  `)
}
