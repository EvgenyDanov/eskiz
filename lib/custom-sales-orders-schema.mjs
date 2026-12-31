// Access identity is independent of historical job IDs, creators and production departments.
// Persistent triggers also execute on older binaries; deletion cannot transfer a responsibility.
export function initCustomSalesOrdersSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS sales_order_identities(
   job_id INTEGER PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
   order_uid TEXT NOT NULL UNIQUE CHECK(length(order_uid)=32 AND order_uid NOT GLOB '*[^0-9a-f]*'),
   job_number TEXT NOT NULL CHECK(length(job_number)>0)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS custom_sales_order_creations(
  request_id TEXT PRIMARY KEY NOT NULL,member_uid TEXT NOT NULL CHECK(length(member_uid)=36),
  contact_uid TEXT NOT NULL CHECK(length(contact_uid)=32),order_uid TEXT NOT NULL UNIQUE CHECK(length(order_uid)=32),created_at TEXT NOT NULL
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS custom_sales_order_creations_immutable BEFORE UPDATE ON custom_sales_order_creations
 BEGIN SELECT RAISE(ABORT,'custom sales creation receipt is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS custom_sales_order_creations_no_delete BEFORE DELETE ON custom_sales_order_creations
 BEGIN SELECT RAISE(ABORT,'custom sales creation receipt is immutable'); END;
 CREATE TABLE IF NOT EXISTS sales_order_responsibility(
   order_uid TEXT PRIMARY KEY REFERENCES sales_order_identities(order_uid) ON DELETE CASCADE,
   revision INTEGER NOT NULL CHECK(revision>0), member_id INTEGER,member_uid TEXT,
   department_code TEXT,actor_id INTEGER NOT NULL CHECK(actor_id>0),
   actor_name TEXT NOT NULL,changed_at TEXT NOT NULL,
   CHECK((member_id IS NULL AND member_uid IS NULL) OR (member_id IS NOT NULL AND member_uid IS NOT NULL AND member_id>0 AND length(member_uid)=36))
 ) STRICT;
 CREATE INDEX IF NOT EXISTS sales_order_responsibility_member ON sales_order_responsibility(member_uid);
 CREATE INDEX IF NOT EXISTS sales_order_responsibility_department ON sales_order_responsibility(department_code);
 CREATE TABLE IF NOT EXISTS sales_order_responsibility_events(
   order_uid TEXT NOT NULL,revision INTEGER NOT NULL,job_number TEXT NOT NULL,
   member_id INTEGER,member_uid TEXT,department_code TEXT,actor_id INTEGER NOT NULL,
   actor_name TEXT NOT NULL,changed_at TEXT NOT NULL,
   PRIMARY KEY(order_uid,revision)
 ) STRICT;
 -- Legacy positions get identity only. No owner assignment is inferred.
 INSERT INTO sales_order_identities(job_id,order_uid,job_number)
   SELECT j.id,lower(hex(randomblob(16))),j.job_number FROM jobs j
   WHERE j.job_number IS NOT NULL AND length(j.job_number)>0
     AND NOT EXISTS(SELECT 1 FROM sales_order_identities i WHERE i.job_id=j.id);
 CREATE TRIGGER IF NOT EXISTS sales_order_identity_create AFTER INSERT ON jobs
 WHEN NEW.job_number IS NOT NULL AND length(NEW.job_number)>0
 BEGIN INSERT INTO sales_order_identities VALUES(NEW.id,lower(hex(randomblob(16))),NEW.job_number); END;
 CREATE TRIGGER IF NOT EXISTS sales_order_identity_number_immutable BEFORE UPDATE OF job_number ON jobs
 WHEN NEW.job_number IS NOT OLD.job_number AND EXISTS(SELECT 1 FROM sales_order_identities WHERE job_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'sales order number is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS sales_order_identity_job_id_immutable BEFORE UPDATE OF id ON jobs
 WHEN NEW.id IS NOT OLD.id AND EXISTS(SELECT 1 FROM sales_order_identities WHERE job_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'sales order job id is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS sales_order_identity_immutable BEFORE UPDATE ON sales_order_identities
 BEGIN SELECT RAISE(ABORT,'sales order identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS sales_order_identity_delete AFTER DELETE ON jobs
 BEGIN DELETE FROM sales_order_identities WHERE job_id=OLD.id; END;
 CREATE TRIGGER IF NOT EXISTS sales_order_identity_no_delete BEFORE DELETE ON sales_order_identities
 WHEN EXISTS(SELECT 1 FROM jobs WHERE id=OLD.job_id)
 BEGIN SELECT RAISE(ABORT,'sales order identity is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS sales_order_responsibility_first BEFORE INSERT ON sales_order_responsibility
 WHEN NEW.revision!=1 OR NOT EXISTS(SELECT 1 FROM sales_order_identities WHERE order_uid=NEW.order_uid)
 BEGIN SELECT RAISE(ABORT,'invalid sales responsibility revision'); END;
 CREATE TRIGGER IF NOT EXISTS sales_order_responsibility_revision BEFORE UPDATE ON sales_order_responsibility
 WHEN NEW.order_uid!=OLD.order_uid OR NEW.revision!=OLD.revision+1
 BEGIN SELECT RAISE(ABORT,'invalid sales responsibility revision'); END;
 CREATE TRIGGER IF NOT EXISTS sales_order_responsibility_no_delete BEFORE DELETE ON sales_order_responsibility
 WHEN EXISTS(SELECT 1 FROM sales_order_identities WHERE order_uid=OLD.order_uid)
 BEGIN SELECT RAISE(ABORT,'sales responsibility must be reassigned'); END;
 CREATE TRIGGER IF NOT EXISTS sales_order_responsibility_cleanup AFTER DELETE ON sales_order_identities
 BEGIN DELETE FROM sales_order_responsibility WHERE order_uid=OLD.order_uid; END;
 CREATE TRIGGER IF NOT EXISTS sales_order_responsibility_first_event AFTER INSERT ON sales_order_responsibility
 BEGIN INSERT INTO sales_order_responsibility_events SELECT NEW.order_uid,NEW.revision,i.job_number,NEW.member_id,NEW.member_uid,NEW.department_code,NEW.actor_id,NEW.actor_name,NEW.changed_at FROM sales_order_identities i WHERE i.order_uid=NEW.order_uid; END;
 CREATE TRIGGER IF NOT EXISTS sales_order_responsibility_event AFTER UPDATE ON sales_order_responsibility
 BEGIN INSERT INTO sales_order_responsibility_events SELECT NEW.order_uid,NEW.revision,i.job_number,NEW.member_id,NEW.member_uid,NEW.department_code,NEW.actor_id,NEW.actor_name,NEW.changed_at FROM sales_order_identities i WHERE i.order_uid=NEW.order_uid; END;
 CREATE TRIGGER IF NOT EXISTS sales_order_responsibility_event_immutable BEFORE UPDATE ON sales_order_responsibility_events
 BEGIN SELECT RAISE(ABORT,'sales responsibility history is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS sales_order_responsibility_event_no_delete BEFORE DELETE ON sales_order_responsibility_events
 BEGIN SELECT RAISE(ABORT,'sales responsibility history is immutable'); END;
 `)
}
