import {get} from './db.mjs'
import {specMaterialSourceCurrent} from './spec-revisions.mjs'
export const materialDemandLink=demandId=>get('SELECT * FROM spec_material_demands WHERE demand_id=?',demandId)??null
// null means the demand is not linked to a recorded specification (existing manual paths).
// Replacement child demands also inherit a stale original's hold.
export function materialDemandSourceOpen(demandId){
 const l=get(`SELECT l.spec_revision_id,l.spec_sha256,d.job_id FROM spec_material_demands l
 JOIN production_demands d ON d.id=l.demand_id
 WHERE l.demand_id=? OR l.demand_id=(SELECT original_demand_id FROM quarantine_replacements WHERE replacement_demand_id=?)`,demandId,demandId)
 if(!l)return null
 return Number.isSafeInteger(l.job_id)&&l.job_id>0&&specMaterialSourceCurrent(l.job_id,l.spec_revision_id,l.spec_sha256)
}
