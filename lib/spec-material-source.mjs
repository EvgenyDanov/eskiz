import {createHash} from 'node:crypto'
import {get} from './db.mjs'
import {specMaterialSourceCurrent} from './spec-revisions.mjs'
export const materialDemandLink=demandId=>get('SELECT * FROM spec_material_effective_links WHERE demand_id=?',demandId)??null
export function materialDemandReceiptValid(l){
 if(l.event_id===null)return true
 const e=get('SELECT * FROM spec_material_rebindings WHERE id=?',l.event_id)
 if(!e||e.link_id!==l.id||createHash('sha256').update(e.review).digest('hex')!==e.review_sha256)return false
 let r;try{r=JSON.parse(e.review)}catch{return false}
 return r?.link_id===l.id&&r.previous_event_id===e.previous_event_id&&r.from?.id===e.from_spec_revision_id&&r.from?.hash===e.from_spec_sha256&&r.from?.index===e.from_position_index&&r.to?.id===e.to_spec_revision_id&&r.to?.hash===e.to_spec_sha256&&r.to?.index===e.to_position_index&&r.raw_position_sha256===l.raw_position_sha256&&r.position_sha256===l.position_sha256&&r.variant?.id===l.variant_id&&r.quantity_minor===l.quantity_minor&&r.size===l.size&&r.source===l.source&&r.from_approval_id===e.from_approval_id&&r.to_approval_id===e.to_approval_id
}
// null means the demand is not linked to a recorded specification (existing manual paths).
// Replacement child demands also inherit a stale original's hold.
export function materialDemandSourceOpen(demandId){
 const l=get(`SELECT l.*,d.job_id FROM spec_material_effective_links l
 JOIN production_demands d ON d.id=l.demand_id
 WHERE l.demand_id=? OR l.demand_id=(SELECT original_demand_id FROM quarantine_replacements WHERE replacement_demand_id=?)`,demandId,demandId)
 if(!l)return null
 return materialDemandReceiptValid(l)&&!get('SELECT 1 FROM spec_material_stale_origins WHERE demand_id=?',l.demand_id)&&Number.isSafeInteger(l.job_id)&&l.job_id>0&&specMaterialSourceCurrent(l.job_id,l.spec_revision_id,l.spec_sha256)
}
