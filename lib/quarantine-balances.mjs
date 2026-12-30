import {get} from './db.mjs'
export const quarantineAllocated=(warehouse,variant)=>get('SELECT coalesce(sum(quarantined_minor),0) n FROM quarantine_current WHERE warehouse_id=? AND variant_id=?',warehouse,variant).n
