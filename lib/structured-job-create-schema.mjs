// A creation receipt survives order deletion. Lost HTTP acknowledgements must not duplicate orders.
export function initStructuredJobCreateSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS structured_job_create_receipts(
  request_id TEXT PRIMARY KEY CHECK(length(request_id) BETWEEN 16 AND 120),
  actor_key TEXT NOT NULL CHECK(length(actor_key) BETWEEN 1 AND 100),
  request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
  original_job_id INTEGER NOT NULL CHECK(original_job_id>0),
  job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  job_number TEXT NOT NULL,
  created_at TEXT NOT NULL
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS structured_job_receipt_immutable BEFORE UPDATE ON structured_job_create_receipts
 WHEN NOT (OLD.job_id IS NOT NULL AND NEW.job_id IS NULL AND NEW.request_id=OLD.request_id AND NEW.actor_key=OLD.actor_key AND NEW.request_hash=OLD.request_hash AND NEW.original_job_id=OLD.original_job_id AND NEW.job_number=OLD.job_number AND NEW.created_at=OLD.created_at)
 BEGIN SELECT RAISE(ABORT,'Structured order creation receipt is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS structured_job_receipt_no_delete BEFORE DELETE ON structured_job_create_receipts
 BEGIN SELECT RAISE(ABORT,'Structured order creation receipt is immutable'); END;`)
}
