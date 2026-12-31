export function initCustomSalesDraftSchema(db){
 // Durable editor CAS covers writes from older binaries too. Reassigning the
 // order or ever moving its status/stage/link invalidates open editor drafts.
 db.exec(`
 CREATE TABLE IF NOT EXISTS custom_sales_order_draft_versions(
  order_uid TEXT PRIMARY KEY REFERENCES sales_order_identities(order_uid) ON DELETE CASCADE,
  revision TEXT NOT NULL CHECK(length(revision)=32 AND revision NOT GLOB '*[^0-9a-f]*'),
  permanently_closed INTEGER NOT NULL DEFAULT 0 CHECK(permanently_closed IN(0,1))
 ) STRICT;
 INSERT OR IGNORE INTO custom_sales_order_draft_versions(order_uid,revision,permanently_closed)
 SELECT c.order_uid,lower(hex(randomblob(16))),CASE WHEN j.stage IS NOT 'new' OR j.status IS NOT 'active' OR j.estimate_id IS NOT NULL OR j.invoice_id IS NOT NULL THEN 1 ELSE 0 END
 FROM custom_sales_order_creations c JOIN sales_order_identities i ON i.order_uid=c.order_uid JOIN jobs j ON j.id=i.job_id;
 CREATE TRIGGER IF NOT EXISTS custom_sales_order_draft_first AFTER INSERT ON custom_sales_order_creations
 BEGIN INSERT INTO custom_sales_order_draft_versions(order_uid,revision) VALUES(NEW.order_uid,lower(hex(randomblob(16)))); END;
 CREATE TRIGGER IF NOT EXISTS custom_sales_order_draft_job_revision AFTER UPDATE ON jobs
 BEGIN UPDATE custom_sales_order_draft_versions SET revision=lower(hex(randomblob(16))),
 permanently_closed=CASE WHEN permanently_closed=1 OR NEW.stage IS NOT OLD.stage OR NEW.status IS NOT OLD.status OR NEW.estimate_id IS NOT OLD.estimate_id OR NEW.invoice_id IS NOT OLD.invoice_id OR NEW.contact_id IS NOT OLD.contact_id OR NEW.art_revision IS NOT OLD.art_revision OR NEW.art_release_required IS NOT OLD.art_release_required THEN 1 ELSE 0 END
 WHERE order_uid=(SELECT order_uid FROM sales_order_identities WHERE job_id=NEW.id); END;
 CREATE TRIGGER IF NOT EXISTS custom_sales_order_draft_cleanup AFTER DELETE ON sales_order_identities
 BEGIN DELETE FROM custom_sales_order_draft_versions WHERE order_uid=OLD.order_uid; END;
 CREATE TRIGGER IF NOT EXISTS custom_sales_order_draft_assignment_revision AFTER UPDATE ON sales_order_responsibility
 BEGIN UPDATE custom_sales_order_draft_versions SET revision=lower(hex(randomblob(16))) WHERE order_uid=NEW.order_uid; END;
 `)
}
