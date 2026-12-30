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
