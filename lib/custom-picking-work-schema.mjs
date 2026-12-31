// Permanent proof of an explicit owner reassign to a stable custom account.
// Older binaries can reassign the task normally, but only a newer explicit
// assignment has this proof. No historical integer assignee is inferred.
export function initCustomPickingWorkSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS picking_custom_assignment_proofs(
  command_id INTEGER PRIMARY KEY REFERENCES picking_commands(id),
  task_uid TEXT NOT NULL REFERENCES picking_tasks(uid),
  assigned_id INTEGER NOT NULL CHECK(assigned_id>0),
  account_uid TEXT NOT NULL CHECK(length(account_uid)=36),
  owner_id INTEGER NOT NULL CHECK(owner_id>0)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS picking_custom_assignment_account ON picking_custom_assignment_proofs(account_uid,assigned_id,task_uid);
 CREATE TRIGGER IF NOT EXISTS picking_custom_assignment_proof_guard BEFORE INSERT ON picking_custom_assignment_proofs
 WHEN NOT EXISTS(SELECT 1 FROM picking_commands c JOIN picking_current t ON t.uid=c.task_uid JOIN picking_receipts r ON r.command_id=c.id
 WHERE c.id=NEW.command_id AND c.kind='reassign' AND c.task_uid=NEW.task_uid AND c.assigned_id=NEW.assigned_id AND c.actor_id=NEW.owner_id
 AND t.command_id=c.id AND t.assigned_id=NEW.assigned_id)
 BEGIN SELECT RAISE(ABORT,'Picking custom assignment must match current explicit reassignment'); END;
 CREATE TRIGGER IF NOT EXISTS picking_custom_assignment_no_update BEFORE UPDATE ON picking_custom_assignment_proofs
 BEGIN SELECT RAISE(ABORT,'Picking custom assignment proof is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS picking_custom_assignment_no_delete BEFORE DELETE ON picking_custom_assignment_proofs
 BEGIN SELECT RAISE(ABORT,'Picking custom assignment proof is immutable'); END;
 `)
}
