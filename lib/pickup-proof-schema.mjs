// Separate recipient verification and full-job handover receipt. No stock,
// production, shipping ledger or financial writes are performed here.
const ready=alias=>`COALESCE(((${alias}.stage='shipping' AND ${alias}.status='active') OR (${alias}.stage='complete' AND ${alias}.status='complete')),0)`
const openChallenge='revoked_at IS NULL AND consumed_at IS NULL'
function invalidate(where,reason){
 // where and reason are internal SQL fragments (never caller input).
 return `
   INSERT INTO pickup_events(challenge_id,generation,action,actor,reason,at)
     SELECT id,generation+1,'invalidated','System',${reason},CURRENT_TIMESTAMP
     FROM pickup_challenges WHERE ${openChallenge} AND (${where});
   UPDATE pickup_challenges SET revoked_at=CURRENT_TIMESTAMP,generation=generation+1,
     nonce=lower(hex(randomblob(32))) WHERE ${openChallenge} AND (${where});
 `
}
export function initPickupProofSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS pickup_challenges (
   id INTEGER PRIMARY KEY AUTOINCREMENT,
   uid TEXT NOT NULL UNIQUE CHECK(length(uid)=36),
   job_id INTEGER UNIQUE REFERENCES jobs(id) ON DELETE SET NULL,
   customer_id INTEGER NOT NULL,
   nonce TEXT NOT NULL CHECK(length(nonce)=64),
   generation INTEGER NOT NULL CHECK(generation>0),
   issued_at TEXT NOT NULL, expires_at TEXT NOT NULL,
   revoked_at TEXT, consumed_at TEXT,
   CHECK(revoked_at IS NULL OR consumed_at IS NULL)
 );
 CREATE TABLE IF NOT EXISTS pickup_receipts (
   id INTEGER PRIMARY KEY AUTOINCREMENT,
   challenge_id INTEGER NOT NULL UNIQUE REFERENCES pickup_challenges(id),
   generation INTEGER NOT NULL CHECK(generation>0),
   order_number TEXT NOT NULL,
   customer_id INTEGER NOT NULL,
   actor_id INTEGER NOT NULL, actor TEXT NOT NULL,
   collected_at TEXT NOT NULL,
   identity_checked INTEGER NOT NULL CHECK(identity_checked=1),
   method TEXT NOT NULL CHECK(method='single_use_code')
 );
 CREATE TABLE IF NOT EXISTS pickup_events (
   id INTEGER PRIMARY KEY AUTOINCREMENT,
   challenge_id INTEGER NOT NULL REFERENCES pickup_challenges(id),
   generation INTEGER NOT NULL CHECK(generation>0),
   action TEXT NOT NULL CHECK(action IN ('issue','rotate','revoke','invalidated','collect')),
   actor_id INTEGER, actor TEXT NOT NULL,
   reason TEXT NOT NULL DEFAULT '',
   at TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS pickup_event_history ON pickup_events(challenge_id,id DESC);
 CREATE TABLE IF NOT EXISTS pickup_requests (
   actor_id INTEGER NOT NULL, request_id TEXT NOT NULL,
   fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
   challenge_id INTEGER NOT NULL REFERENCES pickup_challenges(id),
   generation INTEGER NOT NULL,
   action TEXT NOT NULL CHECK(action IN ('issue','rotate','revoke','confirm')),
   PRIMARY KEY(actor_id,request_id)
 );
 CREATE TRIGGER IF NOT EXISTS pickup_receipt_no_update BEFORE UPDATE ON pickup_receipts
   BEGIN SELECT RAISE(ABORT,'Pickup receipt is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS pickup_receipt_no_delete BEFORE DELETE ON pickup_receipts
   BEGIN SELECT RAISE(ABORT,'Pickup receipt is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS pickup_event_no_update BEFORE UPDATE ON pickup_events
   BEGIN SELECT RAISE(ABORT,'Pickup audit is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS pickup_event_no_delete BEFORE DELETE ON pickup_events
   BEGIN SELECT RAISE(ABORT,'Pickup audit is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS pickup_request_no_update BEFORE UPDATE ON pickup_requests
   BEGIN SELECT RAISE(ABORT,'Pickup request receipt is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS pickup_request_no_delete BEFORE DELETE ON pickup_requests
   BEGIN SELECT RAISE(ABORT,'Pickup request receipt is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS pickup_receipt_scope BEFORE INSERT ON pickup_receipts
   WHEN NOT EXISTS(SELECT 1 FROM pickup_challenges c JOIN jobs j ON j.id=c.job_id AND j.contact_id=c.customer_id
     WHERE c.id=NEW.challenge_id AND c.generation=NEW.generation AND c.customer_id=NEW.customer_id
     AND c.revoked_at IS NULL AND c.consumed_at=NEW.collected_at AND j.job_number=NEW.order_number)
   BEGIN SELECT RAISE(ABORT,'Pickup receipt scope is invalid'); END;
 CREATE TRIGGER IF NOT EXISTS pickup_challenge_job_invalidated AFTER UPDATE OF contact_id,estimate_id,job_number,stage,status ON jobs
   WHEN OLD.contact_id IS NOT NEW.contact_id OR OLD.estimate_id IS NOT NEW.estimate_id OR OLD.job_number IS NOT NEW.job_number OR NOT ${ready('NEW')}
   BEGIN ${invalidate('job_id=NEW.id',"CASE WHEN OLD.contact_id IS NOT NEW.contact_id THEN 'customer_changed' WHEN OLD.estimate_id IS NOT NEW.estimate_id OR OLD.job_number IS NOT NEW.job_number THEN 'order_changed' ELSE 'readiness_changed' END")} END;
 CREATE TRIGGER IF NOT EXISTS pickup_challenge_estimate_invalidated AFTER UPDATE OF contact_id ON estimates
   WHEN OLD.contact_id IS NOT NEW.contact_id
   BEGIN ${invalidate('job_id IN (SELECT id FROM jobs WHERE estimate_id=NEW.id)',"'customer_changed'")} END;
 CREATE TRIGGER IF NOT EXISTS pickup_challenge_job_deleted BEFORE DELETE ON jobs
   BEGIN ${invalidate('job_id=OLD.id',"'job_deleted'")} END;
 -- A dated, currently recorded pickup is separate existing evidence, not
 -- something this pilot may claim a second time. Revoke a pending code if
 -- such a record is entered before verification; no shipping mutation here.
 CREATE TRIGGER IF NOT EXISTS pickup_challenge_shipping_insert AFTER INSERT ON shipping_records
   WHEN NEW.kind='pickup' AND NEW.status='recorded' AND trim(NEW.dispatched_on)<>''
   BEGIN ${invalidate('job_id=NEW.job_id OR (NEW.job_id IS NULL AND job_id IN (SELECT id FROM jobs WHERE estimate_id=NEW.estimate_id))',"'pickup_already_recorded'")} END;
 CREATE TRIGGER IF NOT EXISTS pickup_challenge_shipping_update AFTER UPDATE OF kind,status,dispatched_on,job_id,estimate_id ON shipping_records
   WHEN NEW.kind='pickup' AND NEW.status='recorded' AND trim(NEW.dispatched_on)<>''
   BEGIN ${invalidate('job_id=NEW.job_id OR (NEW.job_id IS NULL AND job_id IN (SELECT id FROM jobs WHERE estimate_id=NEW.estimate_id))',"'pickup_already_recorded'")} END;
 `)
}
