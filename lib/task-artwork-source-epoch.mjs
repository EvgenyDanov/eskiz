// Source changes are latched by SQLite, including writes made by the previous
// executable after rollback. Returning mutable fields to their former values
// cannot revive an earlier file release. The key is metadata, not a workflow
// relation: use source_job_key and no FK so older draft-dependency checks do
// not mistake a newly created epoch for a commercial/production document.
// Preserve tombstones.
export function initTaskArtworkSourceEpoch(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS task_artwork_source_epochs(
  source_job_key INTEGER PRIMARY KEY CHECK(source_job_key>0),revision INTEGER NOT NULL CHECK(revision>0)
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS task_artwork_source_epoch_step BEFORE UPDATE ON task_artwork_source_epochs
 WHEN NEW.source_job_key!=OLD.source_job_key OR NEW.revision!=OLD.revision+1
 BEGIN SELECT RAISE(ABORT,'Artwork source epoch must advance'); END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_source_epoch_keep BEFORE DELETE ON task_artwork_source_epochs
 BEGIN SELECT RAISE(ABORT,'Artwork source epoch is preserved'); END;
 CREATE TABLE IF NOT EXISTS task_artwork_currency_epoch(
  id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL CHECK(revision>=0)
 ) STRICT;
 INSERT OR IGNORE INTO task_artwork_currency_epoch(id,revision) VALUES(1,0);
 CREATE TRIGGER IF NOT EXISTS task_artwork_currency_epoch_step BEFORE UPDATE ON task_artwork_currency_epoch
 WHEN NEW.id!=OLD.id OR NEW.revision!=OLD.revision+1
 BEGIN SELECT RAISE(ABORT,'Artwork currency epoch must advance'); END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_currency_epoch_keep BEFORE DELETE ON task_artwork_currency_epoch
 BEGIN SELECT RAISE(ABORT,'Artwork currency epoch is preserved'); END;
 `)
 const bump=(expr,where='1')=>`INSERT INTO task_artwork_source_epochs(source_job_key,revision)
 SELECT ${expr},1 WHERE typeof(${expr})='integer' AND ${expr}>0 AND ${where}
 ON CONFLICT(source_job_key) DO UPDATE SET revision=revision+1;`
 const linked=(condition)=>`INSERT INTO task_artwork_source_epochs(source_job_key,revision)
 SELECT DISTINCT j.id,1 FROM jobs j WHERE j.id>0 AND (${condition})
 ON CONFLICT(source_job_key) DO UPDATE SET revision=revision+1;`
 const columns=['title','decoration','garment','sizes','line_sizes','quantities','due_date','notes','rush','status','job_number','estimate_id','contact_id','art_revision','art_approved_at','art_release_required']
 const differs=fields=>fields.map(k=>`OLD.${k} IS NOT NEW.${k}`).join(' OR ')
 const estimateFields=['contact_id','estimate_number','items','commercial_revision','subtotal','tax','total','terms_snapshot','notes','rush_days']
 db.exec(`
 CREATE TRIGGER IF NOT EXISTS task_artwork_job_insert AFTER INSERT ON jobs BEGIN ${bump('NEW.id')} END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_job_delete AFTER DELETE ON jobs BEGIN ${bump('OLD.id')} END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_job_update AFTER UPDATE OF ${columns.join(',')} ON jobs
 WHEN ${differs(columns)} BEGIN ${bump('NEW.id')} END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_estimate_update AFTER UPDATE OF ${estimateFields.join(',')} ON estimates
 WHEN ${differs(estimateFields)} BEGIN ${linked('j.estimate_id=NEW.id')} END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_estimate_insert AFTER INSERT ON estimates BEGIN ${linked('j.estimate_id=NEW.id')} END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_estimate_delete AFTER DELETE ON estimates BEGIN ${linked('j.estimate_id=OLD.id')} END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_currency_insert AFTER INSERT ON settings WHEN NEW.key='currency'
 BEGIN UPDATE task_artwork_currency_epoch SET revision=revision+1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_currency_delete AFTER DELETE ON settings WHEN OLD.key='currency'
 BEGIN UPDATE task_artwork_currency_epoch SET revision=revision+1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_currency_update AFTER UPDATE ON settings
 WHEN (OLD.key='currency' OR NEW.key='currency') AND (OLD.key IS NOT NEW.key OR OLD.value IS NOT NEW.value)
 BEGIN UPDATE task_artwork_currency_epoch SET revision=revision+1 WHERE id=1; END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_variant_archive AFTER UPDATE OF archived ON inventory_variants WHEN OLD.archived IS NOT NEW.archived
 BEGIN ${linked('EXISTS(SELECT 1 FROM production_demands d WHERE d.job_id=j.id AND d.variant_id=NEW.id)')} END;
 CREATE TRIGGER IF NOT EXISTS task_artwork_item_archive AFTER UPDATE OF archived ON inventory_items WHEN OLD.archived IS NOT NEW.archived
 BEGIN ${linked('EXISTS(SELECT 1 FROM production_demands d JOIN inventory_variants v ON v.id=d.variant_id WHERE d.job_id=j.id AND v.item_id=NEW.id)')} END;
 `)
 for(const table of ['art_versions','art_assets','art_releases','production_tasks']){
  const update=table==='production_tasks'?'UPDATE OF job_id':'UPDATE'
  db.exec(`
   CREATE TRIGGER IF NOT EXISTS task_artwork_${table}_insert AFTER INSERT ON ${table} BEGIN ${bump('NEW.job_id')} END;
   CREATE TRIGGER IF NOT EXISTS task_artwork_${table}_delete AFTER DELETE ON ${table} BEGIN ${bump('OLD.job_id')} END;
   CREATE TRIGGER IF NOT EXISTS task_artwork_${table}_update AFTER ${update} ON ${table}
   BEGIN ${bump('OLD.job_id')} ${bump('NEW.job_id','NEW.job_id IS NOT OLD.job_id')} END;`)
 }
}
