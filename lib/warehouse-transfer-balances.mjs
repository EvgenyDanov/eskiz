// Physical stock remains at the dispatching warehouse until actual receipt. Inbound
// quantity is informational and reserves numeric capacity, never usable stock.
import {get} from './db.mjs'
export const transferOutbound=(warehouse,variant)=>get('SELECT coalesce(sum(remaining_minor),0) n FROM warehouse_transfer_current WHERE from_warehouse_id=? AND variant_id=?',warehouse,variant).n
export const transferInbound=(warehouse,variant)=>get('SELECT coalesce(sum(remaining_minor),0) n FROM warehouse_transfer_current WHERE to_warehouse_id=? AND variant_id=?',warehouse,variant).n
export const hasPendingWarehouseTransfer=warehouse=>!!get('SELECT 1 FROM warehouse_transfer_current WHERE remaining_minor>0 AND (from_warehouse_id=? OR to_warehouse_id=?) LIMIT 1',warehouse,warehouse)
