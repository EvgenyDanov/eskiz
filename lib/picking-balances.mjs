// Shared reservation floor helpers. No dependency on storage or handling command services.
import {get} from './db.mjs'
export const cellReserved=(location,variant)=>get('SELECT coalesce(sum(reserved_minor),0) n FROM picking_line_current WHERE location_uid=? AND variant_id=?',location,variant).n
export const demandReserved=demand=>get('SELECT coalesce(sum(reserved_minor),0) n FROM picking_line_current WHERE demand_id=?',demand).n

export const warehouseReserved=(warehouse,variant)=>get('SELECT coalesce(sum(reserved_minor),0) n FROM picking_line_current WHERE warehouse_id=? AND variant_id=?',warehouse,variant).n
