// Explicit demand records, NOT stock movements, reservations, purchase orders or production tasks.
export function initProductionDemandSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS production_demands(
      id INTEGER PRIMARY KEY,
      uid TEXT NOT NULL UNIQUE CHECK(length(uid)=36),
      kind TEXT NOT NULL CHECK(kind IN ('job','stock_replenishment')),
      job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
      original_job_id INTEGER,
      job_number TEXT,
      variant_id INTEGER NOT NULL REFERENCES inventory_variants(id) ON DELETE RESTRICT,
      sku TEXT NOT NULL,
      item_name TEXT NOT NULL,
      unit TEXT NOT NULL,
      precision INTEGER NOT NULL CHECK(precision BETWEEN 0 AND 3),
      quantity_minor INTEGER NOT NULL CHECK(quantity_minor BETWEEN 1 AND 1000000000000),
      source TEXT NOT NULL CHECK(source IN ('from_stock','manufactured','purchased')),
      purpose TEXT NOT NULL,
      created_at TEXT NOT NULL,
      CHECK((kind='job' AND original_job_id IS NOT NULL AND job_number IS NOT NULL AND length(job_number)>0
        AND (job_id IS NULL OR job_id=original_job_id))
        OR (kind='stock_replenishment' AND job_id IS NULL AND original_job_id IS NULL AND job_number IS NULL AND source!='from_stock'))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS production_demand_job ON production_demands(job_id,id);
 CREATE INDEX IF NOT EXISTS production_demand_variant ON production_demands(variant_id,id);
    CREATE INDEX IF NOT EXISTS production_demand_kind ON production_demands(kind,id);
    CREATE TABLE IF NOT EXISTS production_demand_events(
      id INTEGER PRIMARY KEY,
      demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE RESTRICT,
      action TEXT NOT NULL CHECK(action IN ('created','cancelled')),
      request_id TEXT NOT NULL UNIQUE,
      fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
      actor_id INTEGER,
      actor TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(demand_id,action)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS production_demand_identity BEFORE UPDATE ON production_demands
      WHEN NEW.id!=OLD.id OR NEW.uid!=OLD.uid OR NEW.kind!=OLD.kind
        OR NEW.original_job_id IS NOT OLD.original_job_id OR NEW.job_number IS NOT OLD.job_number
        OR NEW.variant_id!=OLD.variant_id OR NEW.sku!=OLD.sku OR NEW.item_name!=OLD.item_name
        OR NEW.unit!=OLD.unit OR NEW.precision!=OLD.precision OR NEW.quantity_minor!=OLD.quantity_minor
        OR NEW.source!=OLD.source OR NEW.purpose!=OLD.purpose OR NEW.created_at!=OLD.created_at
        OR (NEW.job_id IS NOT OLD.job_id AND (NEW.job_id IS NOT NULL OR EXISTS(SELECT 1 FROM jobs WHERE id=OLD.job_id)))
      BEGIN SELECT RAISE(ABORT,'Production demand identity is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS production_demand_no_delete BEFORE DELETE ON production_demands
      BEGIN SELECT RAISE(ABORT,'Production demand history is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS production_demand_event_no_update BEFORE UPDATE ON production_demand_events
      BEGIN SELECT RAISE(ABORT,'Production demand events are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS production_demand_event_no_delete BEFORE DELETE ON production_demand_events
      BEGIN SELECT RAISE(ABORT,'Production demand events are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS production_demand_event_order BEFORE INSERT ON production_demand_events
      WHEN NEW.action='cancelled' AND NOT EXISTS(SELECT 1 FROM production_demand_events WHERE demand_id=NEW.demand_id AND action='created')
      BEGIN SELECT RAISE(ABORT,'Production demand must be created before cancellation'); END;
    INSERT OR IGNORE INTO schema_migrations(name) VALUES('production-demand-v1');
  `)
}
