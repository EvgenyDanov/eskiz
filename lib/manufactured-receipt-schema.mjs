// Reviewed output of one released internal manufacturing route. Not a second inventory ledger.
export function initManufacturedReceiptSchema(db){db.exec(`
 CREATE TABLE IF NOT EXISTS manufactured_stock_receipts(
  id INTEGER PRIMARY KEY,
  demand_id INTEGER NOT NULL REFERENCES production_demands(id),
  plan_id INTEGER NOT NULL REFERENCES production_execution_plans(id),
  terminal_task_id INTEGER NOT NULL REFERENCES production_execution_tasks(id),
  terminal_revision INTEGER NOT NULL CHECK(terminal_revision>0),
  proven_minor INTEGER NOT NULL CHECK(proven_minor>0),
  warehouse_id INTEGER NOT NULL REFERENCES inventory_warehouses(id),
  quantity_minor INTEGER NOT NULL CHECK(quantity_minor>0),
  document_id INTEGER NOT NULL UNIQUE REFERENCES inventory_documents(id),
  actor_id INTEGER NOT NULL CHECK(actor_id>0),actor TEXT NOT NULL,reason TEXT NOT NULL,
  attested_not_received INTEGER NOT NULL CHECK(attested_not_received=1),
  created_at TEXT NOT NULL,review_sha256 TEXT NOT NULL CHECK(length(review_sha256)=64),
  request_id TEXT NOT NULL UNIQUE,request_sha256 TEXT NOT NULL CHECK(length(request_sha256)=64)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS manufactured_receipt_demand ON manufactured_stock_receipts(demand_id,id);
 CREATE TRIGGER IF NOT EXISTS manufactured_receipt_no_update BEFORE UPDATE ON manufactured_stock_receipts BEGIN SELECT RAISE(ABORT,'Manufactured receipt history is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS manufactured_receipt_no_delete BEFORE DELETE ON manufactured_stock_receipts BEGIN SELECT RAISE(ABORT,'Manufactured receipt history is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS manufactured_receipt_proof BEFORE INSERT ON manufactured_stock_receipts WHEN NOT EXISTS(
  SELECT 1 FROM production_demands d JOIN production_execution_plans p ON p.demand_id=d.id
  JOIN production_execution_tasks t ON t.plan_id=p.id
  JOIN json_each(p.plan,'$.nodes') n ON json_extract(n.value,'$.id')=t.node_id
  JOIN inventory_documents i ON i.id=NEW.document_id AND i.kind='receipt' AND i.actor_id=NEW.actor_id
  JOIN inventory_movements m ON m.document_id=i.id AND m.variant_id=d.variant_id AND m.warehouse_id=NEW.warehouse_id AND m.delta_minor=NEW.quantity_minor
  WHERE d.id=NEW.demand_id AND p.id=NEW.plan_id AND t.id=NEW.terminal_task_id
   AND d.kind='stock_replenishment' AND d.source='manufactured'
   AND NOT EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled')
   AND NOT EXISTS(SELECT 1 FROM json_each(p.plan,'$.nodes') x WHERE json_extract(x.value,'$.line_id') IS NOT d.uid
    OR json_extract(x.value,'$.quantity.unit') IS NOT d.unit OR json_extract(x.value,'$.quantity.precision') IS NOT d.precision
    OR json_extract(x.value,'$.quantity.quantity_minor') IS NOT d.quantity_minor)
   AND NOT EXISTS(SELECT 1 FROM json_each(p.plan,'$.nodes') x,json_each(x.value,'$.requires') r WHERE json_extract(r.value,'$.node_id')=t.node_id)
   AND (SELECT count(*) FROM json_each(p.plan,'$.nodes') y WHERE NOT EXISTS(
    SELECT 1 FROM json_each(p.plan,'$.nodes') x,json_each(x.value,'$.requires') r WHERE json_extract(r.value,'$.node_id')=json_extract(y.value,'$.id')))=1
   AND NEW.terminal_revision=(SELECT max(e.id) FROM production_execution_events e WHERE e.task_id=t.id)
   AND NEW.proven_minor=(SELECT coalesce(sum(e.reported_minor),0) FROM production_execution_events e WHERE e.task_id=t.id AND e.action='finish')
   AND NEW.proven_minor<=d.quantity_minor
   AND NEW.quantity_minor+coalesce((SELECT sum(r.quantity_minor) FROM manufactured_stock_receipts r WHERE r.demand_id=d.id),0)<=NEW.proven_minor
   AND (SELECT count(*) FROM inventory_movements q WHERE q.document_id=i.id)=1
   AND NOT EXISTS(SELECT 1 FROM inventory_documents rev WHERE rev.reversal_of=i.id)
   AND NOT EXISTS(SELECT 1 FROM manufactured_stock_receipts r JOIN inventory_documents rev ON rev.reversal_of=r.document_id WHERE r.demand_id=d.id)
 ) BEGIN SELECT RAISE(ABORT,'Manufactured receipt does not match exact reported route output or inventory movement'); END;
 INSERT OR IGNORE INTO schema_migrations(name) VALUES('manufactured-stock-receipt-v1');
 `)}
