// Separate from tracking: a durable identity can exist on a LAN or after
// public expiration/revocation. Only the exact bound tracking generation may be public.
export function initOrderCodeSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS order_code_identities (
  job_id INTEGER PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  locator TEXT NOT NULL CHECK(length(locator)=6),
  nonce TEXT NOT NULL CHECK(length(nonce)=64),
  digest TEXT NOT NULL UNIQUE CHECK(length(digest)=64),
  public_generation INTEGER CHECK(public_generation IS NULL OR public_generation>0),
  changed_at TEXT NOT NULL
 ) STRICT;
 CREATE TABLE IF NOT EXISTS order_code_suffix_index (
  job_id INTEGER PRIMARY KEY REFERENCES order_code_identities(job_id) ON DELETE CASCADE,
  identity_digest TEXT NOT NULL CHECK(length(identity_digest)=64),
  key_id TEXT NOT NULL CHECK(length(key_id)=64),
  suffix_digest TEXT CHECK(suffix_digest IS NULL OR length(suffix_digest)=64)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS idx_order_code_suffix ON order_code_suffix_index(key_id,suffix_digest);
 CREATE TRIGGER IF NOT EXISTS order_code_suffix_invalidate AFTER UPDATE OF nonce,locator,digest ON order_code_identities
 WHEN OLD.nonce<>NEW.nonce OR OLD.locator<>NEW.locator OR OLD.digest<>NEW.digest
 BEGIN DELETE FROM order_code_suffix_index WHERE job_id=NEW.job_id; END;`)
}
