/** Immutable commercial source for an invoice that was not converted from an estimate. */
export function initDirectInvoiceSchema(db) {
  if (!db.prepare('PRAGMA table_info(invoices)').all().some(c => c.name === 'direct_commercial')) {
    db.exec('ALTER TABLE invoices ADD COLUMN direct_commercial TEXT')
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS direct_invoice_exclusive BEFORE INSERT ON invoices
    WHEN NEW.direct_commercial IS NOT NULL AND NEW.estimate_id IS NOT NULL
    BEGIN SELECT RAISE(ABORT,'Direct invoice cannot have an estimate source'); END;
    CREATE TRIGGER IF NOT EXISTS direct_invoice_immutable BEFORE UPDATE OF direct_commercial,estimate_id,contact_id ON invoices
    WHEN NEW.direct_commercial IS NOT OLD.direct_commercial OR (OLD.direct_commercial IS NOT NULL AND (NEW.estimate_id IS NOT OLD.estimate_id OR NEW.contact_id IS NOT OLD.contact_id))
    BEGIN SELECT RAISE(ABORT,'Direct invoice commercial source is immutable'); END;`)
}
