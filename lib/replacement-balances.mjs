import {get} from './db.mjs'
export const replacementAllocated=demandId=>get('SELECT coalesce(sum(quantity_minor),0) n FROM quarantine_replacements WHERE original_demand_id=?',demandId).n
export const replacementSourceInactive=demandId=>!!get('SELECT 1 FROM replacement_inactive_children WHERE demand_id=?',demandId)
