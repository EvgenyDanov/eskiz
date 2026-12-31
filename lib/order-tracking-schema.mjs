// Keep the public projection identical in the database triggers and the read path.
const projection=Object.freeze({new:'received',art_approval:'preparation',prepress:'preparation',production:'production',qc:'quality',shipping:'logistics',complete:'completed'})
export function projectOrderStage(stage,status){
  const expected=stage==='complete'?'complete':'active'
  return status===expected&&Object.hasOwn(projection,stage)?projection[stage]:'unknown'
}
function stageSql(record){
  // record is a fixed alias (j, OLD or NEW), never caller input.
  return `CASE ${record}.stage ${Object.entries(projection).map(([stage,publicStage])=>`WHEN '${stage}' THEN CASE WHEN ${record}.status='${stage==='complete'?'complete':'active'}' THEN '${publicStage}' ELSE 'unknown' END`).join(' ')} ELSE 'unknown' END`
}
// Отдельный, отзывный доступ к статусу одного производственного заказа.
// Сами заказы и их номера не изменяются; аудит остаётся после удаления заказа.
export function initOrderTrackingSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_tracking_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER UNIQUE REFERENCES jobs(id) ON DELETE SET NULL,
      public_id TEXT NOT NULL UNIQUE CHECK(length(public_id)=32),
      nonce TEXT NOT NULL CHECK(length(nonce)=64),
      contact_id INTEGER NOT NULL,
      generation INTEGER NOT NULL CHECK(generation>0),
      created_at TEXT NOT NULL,
      changed_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );
    -- Compact links keep the identical full HMAC bearer, indexed only by its SHA-256 digest.
    -- No migration writes or reissues existing tracking capabilities; those retain their long URL.
    CREATE TABLE IF NOT EXISTS order_tracking_compact_keys (
      link_id INTEGER PRIMARY KEY REFERENCES order_tracking_links(id) ON DELETE CASCADE,
      generation INTEGER NOT NULL CHECK(generation>0),
      digest TEXT NOT NULL UNIQUE CHECK(length(digest)=64)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS order_tracking_compact_invalidate AFTER UPDATE OF generation,nonce,revoked_at,public_id ON order_tracking_links
      WHEN OLD.generation<>NEW.generation OR OLD.nonce<>NEW.nonce OR OLD.revoked_at IS NOT NEW.revoked_at OR OLD.public_id<>NEW.public_id
      BEGIN DELETE FROM order_tracking_compact_keys WHERE link_id=NEW.id; END;
    CREATE TABLE IF NOT EXISTS order_tracking_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      link_id INTEGER NOT NULL REFERENCES order_tracking_links(id),
      generation INTEGER NOT NULL CHECK(generation>0),
      action TEXT NOT NULL CHECK(action IN ('create','rotate','revoke','customer_changed','job_deleted')),
      actor_id INTEGER,
      actor TEXT NOT NULL,
      order_number TEXT NOT NULL,
      at TEXT NOT NULL,
      UNIQUE(link_id,generation)
    );
    -- No backfill: pre-existing links may have no trustworthy customer-visible
    -- events. A fresh generation starts with an observation, not a claim that
    -- an earlier stage was reached at the time the link was issued.
    CREATE TABLE IF NOT EXISTS order_tracking_stage_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      link_id INTEGER NOT NULL REFERENCES order_tracking_links(id),
      generation INTEGER NOT NULL CHECK(generation>0),
      kind TEXT NOT NULL CHECK(kind IN ('observed','changed')),
      stage TEXT NOT NULL CHECK(stage IN ('received','preparation','production','quality','logistics','completed','unknown')),
      at TEXT NOT NULL CHECK(length(at)=19)
    );
    CREATE INDEX IF NOT EXISTS order_tracking_stage_generation
      ON order_tracking_stage_events(link_id,generation,id DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS order_tracking_stage_observation_once
      ON order_tracking_stage_events(link_id,generation) WHERE kind='observed';
    CREATE TRIGGER IF NOT EXISTS order_tracking_stage_no_update BEFORE UPDATE ON order_tracking_stage_events
      BEGIN SELECT RAISE(ABORT,'Tracking stage events are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS order_tracking_stage_no_delete BEFORE DELETE ON order_tracking_stage_events
      BEGIN SELECT RAISE(ABORT,'Tracking stage events are immutable'); END;
    -- The stage record can only refer to the current active link generation
    -- and its actual coarse job status; no customer, actor or internal stage
    -- name is stored in this limited journal.
    CREATE TRIGGER IF NOT EXISTS order_tracking_stage_scope BEFORE INSERT ON order_tracking_stage_events
      WHEN NOT EXISTS (
        SELECT 1 FROM order_tracking_links l JOIN jobs j ON j.id=l.job_id AND j.contact_id=l.contact_id
        JOIN contacts c ON c.id=j.contact_id
        WHERE l.id=NEW.link_id AND l.generation=NEW.generation AND l.revoked_at IS NULL
          AND l.expires_at>CURRENT_TIMESTAMP AND NEW.stage=(${stageSql('j')})
      )
      BEGIN SELECT RAISE(ABORT,'Tracking stage event scope is invalid'); END;
    CREATE TRIGGER IF NOT EXISTS order_tracking_stage_first AFTER INSERT ON order_tracking_links
      WHEN NEW.revoked_at IS NULL AND NEW.expires_at>CURRENT_TIMESTAMP
      BEGIN
        INSERT INTO order_tracking_stage_events(link_id,generation,kind,stage,at)
          SELECT NEW.id,NEW.generation,'observed',(${stageSql('j')}),CURRENT_TIMESTAMP
          FROM jobs j JOIN contacts c ON c.id=j.contact_id
          WHERE j.id=NEW.job_id AND j.contact_id=NEW.contact_id;
      END;
    CREATE TRIGGER IF NOT EXISTS order_tracking_stage_reissued AFTER UPDATE OF generation ON order_tracking_links
      WHEN NEW.generation>OLD.generation AND NEW.revoked_at IS NULL AND NEW.expires_at>CURRENT_TIMESTAMP
      BEGIN
        INSERT INTO order_tracking_stage_events(link_id,generation,kind,stage,at)
          SELECT NEW.id,NEW.generation,'observed',(${stageSql('j')}),CURRENT_TIMESTAMP
          FROM jobs j JOIN contacts c ON c.id=j.contact_id
          WHERE j.id=NEW.job_id AND j.contact_id=NEW.contact_id;
      END;
    -- Covers all existing job-writing entry points, not just the board/scan.
    -- The parent transaction rolls back the event along with any failed write.
    -- A customer change is never published to the previous customer.
    CREATE TRIGGER IF NOT EXISTS order_tracking_stage_changed AFTER UPDATE OF stage,status ON jobs
      WHEN OLD.contact_id IS NEW.contact_id AND (${stageSql('OLD')})<>(${stageSql('NEW')})
      BEGIN
        INSERT INTO order_tracking_stage_events(link_id,generation,kind,stage,at)
          SELECT l.id,l.generation,'changed',(${stageSql('NEW')}),CURRENT_TIMESTAMP
          FROM order_tracking_links l JOIN contacts c ON c.id=NEW.contact_id
          WHERE l.job_id=NEW.id AND l.contact_id=NEW.contact_id AND l.revoked_at IS NULL AND l.expires_at>CURRENT_TIMESTAMP;
      END;
    CREATE TRIGGER IF NOT EXISTS order_tracking_event_no_update BEFORE UPDATE ON order_tracking_events
      BEGIN SELECT RAISE(ABORT,'Tracking audit events are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS order_tracking_event_no_delete BEFORE DELETE ON order_tracking_events
      BEGIN SELECT RAISE(ABORT,'Tracking audit events are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS order_tracking_customer_changed AFTER UPDATE OF contact_id ON jobs
      WHEN OLD.contact_id IS NOT NEW.contact_id
      BEGIN
        INSERT INTO order_tracking_events(link_id,generation,action,actor,order_number,at)
          SELECT id,generation+1,'customer_changed','System',COALESCE(NEW.job_number,''),CURRENT_TIMESTAMP
          FROM order_tracking_links WHERE job_id=NEW.id AND revoked_at IS NULL;
        UPDATE order_tracking_links SET revoked_at=CURRENT_TIMESTAMP,changed_at=CURRENT_TIMESTAMP,
          generation=generation+1,nonce=lower(hex(randomblob(32))) WHERE job_id=NEW.id AND revoked_at IS NULL;
      END;
    CREATE TRIGGER IF NOT EXISTS order_tracking_job_deleted BEFORE DELETE ON jobs
      BEGIN
        INSERT INTO order_tracking_events(link_id,generation,action,actor,order_number,at)
          SELECT id,generation+1,'job_deleted','System',COALESCE(OLD.job_number,''),CURRENT_TIMESTAMP
          FROM order_tracking_links WHERE job_id=OLD.id AND revoked_at IS NULL;
        UPDATE order_tracking_links SET revoked_at=CURRENT_TIMESTAMP,changed_at=CURRENT_TIMESTAMP,
          generation=generation+1,nonce=lower(hex(randomblob(32))) WHERE job_id=OLD.id AND revoked_at IS NULL;
      END;
  `)
}
