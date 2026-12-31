import {get} from './db.mjs'

// The latest reserve or reassign is authoritative, not the most recent pick.
// A legacy reassignment has no proof and therefore immediately closes access.
export const currentPickingProofSQL=`FROM picking_custom_assignment_proofs p
 JOIN picking_commands ac ON ac.id=p.command_id
 JOIN picking_current t ON t.uid=p.task_uid
 WHERE p.assigned_id=t.assigned_id AND ac.revision=(SELECT max(c.revision) FROM picking_commands c WHERE c.task_uid=t.uid AND c.kind IN ('reserve','reassign'))`
export function currentPickingProof(uid){
 return get('SELECT p.*,ac.revision assignment_revision '+currentPickingProofSQL+' AND t.uid=?',uid)
}
export function pickingOwnScope(scope){
 if(!scope||!Number.isSafeInteger(scope.member_id)||scope.member_id<1||typeof scope.account_uid!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(scope.account_uid))throw Object.assign(Error('custom_access_forbidden'),{code:'custom_access_forbidden',status:403})
 // Use a correlated filter on the outer canonical row. No user-supplied SQL.
 return {sql:`t.uid IN (SELECT p.task_uid ${currentPickingProofSQL} AND p.assigned_id=? AND p.account_uid=?)`,args:[scope.member_id,scope.account_uid]}
}
