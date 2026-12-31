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
 ) STRICT;`)
}
