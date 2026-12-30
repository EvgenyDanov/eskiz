// Отдельная история ТЗ. Не обновляет и не заменяет коммерческие согласования, оплату или этапы производства.
export function initSpecRevisionSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS spec_revision_scopes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK(kind IN ('job','estimate')),
      job_id INTEGER UNIQUE REFERENCES jobs(id) ON DELETE SET NULL,
      estimate_id INTEGER UNIQUE REFERENCES estimates(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK((kind='job' AND estimate_id IS NULL) OR (kind='estimate' AND job_id IS NULL))
    );
    CREATE TABLE IF NOT EXISTS spec_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope_id INTEGER NOT NULL REFERENCES spec_revision_scopes(id),
      number INTEGER NOT NULL CHECK(number>0),
      parent_id INTEGER REFERENCES spec_revisions(id),
      hash TEXT NOT NULL CHECK(length(hash)=64),
      snapshot TEXT NOT NULL,
      created_at TEXT NOT NULL,
      actor_id INTEGER,
      created_by TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      request_id TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      UNIQUE(scope_id,number), UNIQUE(scope_id,request_id)
    );
    CREATE TABLE IF NOT EXISTS spec_revision_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope_id INTEGER NOT NULL REFERENCES spec_revision_scopes(id),
      revision_id INTEGER NOT NULL REFERENCES spec_revisions(id),
      action TEXT NOT NULL CHECK(action IN ('submit','approve','reject')),
      actor_id INTEGER,
      actor TEXT NOT NULL,
      at TEXT NOT NULL,
      source TEXT,
      client_name TEXT,
      client_at TEXT,
      evidence TEXT,
      request_id TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      UNIQUE(scope_id,request_id)
    );
    CREATE INDEX IF NOT EXISTS spec_events_revision ON spec_revision_events(revision_id,id);
    CREATE TRIGGER IF NOT EXISTS spec_revision_no_update BEFORE UPDATE ON spec_revisions
      BEGIN SELECT RAISE(ABORT,'Specification versions are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS spec_revision_no_delete BEFORE DELETE ON spec_revisions
      BEGIN SELECT RAISE(ABORT,'Specification versions are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS spec_event_no_update BEFORE UPDATE ON spec_revision_events
      BEGIN SELECT RAISE(ABORT,'Specification events are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS spec_event_no_delete BEFORE DELETE ON spec_revision_events
      BEGIN SELECT RAISE(ABORT,'Specification events are immutable'); END;
  `)
}
