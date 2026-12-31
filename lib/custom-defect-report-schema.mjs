// The source manifest is immutable. Pending reports do not reserve stock.
// A prior executable retains this guard even though it has no scoped UI.
export function initCustomDefectReportSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS quarantine_custom_report_proofs(
  report_id INTEGER PRIMARY KEY REFERENCES quarantine_reports(id),
  receipt_id INTEGER NOT NULL REFERENCES handling_custody_events(id),
  account_uid TEXT NOT NULL CHECK(length(account_uid)=36),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS quarantine_custom_report_receipt ON quarantine_custom_report_proofs(receipt_id,report_id);
 CREATE TRIGGER IF NOT EXISTS quarantine_custom_report_guard BEFORE INSERT ON quarantine_custom_report_proofs
 WHEN NOT EXISTS(SELECT 1 FROM quarantine_reports q
 JOIN quarantine_current c ON c.id=q.id AND c.status='reported' AND c.revision=1
 JOIN quarantine_receipts qr ON qr.command_id=c.command_id
 JOIN handling_custody_current r ON r.id=NEW.receipt_id AND r.kind='receive'
 JOIN handling_custom_recipient_proofs p ON p.dispatch_id=r.dispatch_id AND p.receiver_id=r.receiver_id
 JOIN handling_current h ON h.id=r.unit_id AND h.state='open' AND h.revision=r.stock_revision AND h.quantity_minor=r.quantity_minor
 WHERE q.id=NEW.report_id AND q.reported_by=r.actor_id AND r.actor_id=p.receiver_id AND NEW.account_uid=p.account_uid
 AND q.warehouse_id=h.warehouse_id AND q.variant_id=h.variant_id AND q.demand_id=h.demand_id
 AND q.reported_minor+coalesce((SELECT sum(q2.reported_minor) FROM quarantine_custom_report_proofs p2 JOIN quarantine_current q2 ON q2.id=p2.report_id
 WHERE p2.receipt_id=r.id AND q2.status='reported'),0)<=h.quantity_minor)
 BEGIN SELECT RAISE(ABORT,'Custom report must match current received container'); END;
 CREATE TRIGGER IF NOT EXISTS quarantine_custom_report_no_update BEFORE UPDATE ON quarantine_custom_report_proofs
 BEGIN SELECT RAISE(ABORT,'Custom report proof is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS quarantine_custom_report_no_delete BEFORE DELETE ON quarantine_custom_report_proofs
 BEGIN SELECT RAISE(ABORT,'Custom report proof is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS quarantine_custom_report_accept_guard BEFORE INSERT ON quarantine_commands
 WHEN NEW.kind='accept' AND EXISTS(SELECT 1 FROM quarantine_custom_report_proofs WHERE report_id=NEW.report_id)
 AND NOT EXISTS(SELECT 1 FROM quarantine_custom_report_proofs p JOIN handling_custody_current r ON r.id=p.receipt_id
 WHERE p.report_id=NEW.report_id AND r.kind='receive' AND NEW.source_kind='handling' AND NEW.source_uid=r.unit_id
 AND NEW.source_revision=r.stock_revision AND NEW.custody_revision=r.revision)
 BEGIN SELECT RAISE(ABORT,'Defect receipt source changed; manual review required'); END;
 `)
}
