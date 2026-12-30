import {inventoryBalancesCsv} from './inventory-export.mjs'
import {sendWarehouseCsv} from './warehouse-csv.mjs'
import * as inv from './inventory.mjs'
import {replenishment} from './replenishment.mjs'
export function registerInventoryRoutes(app,{requireRole,hasRole,broadcast}){
 const handle=(fn,write=false)=>(req,res,next)=>{try{res.set('Cache-Control','private, no-store');const result=fn(req);if(write&&!result?.replayed)broadcast?.('inventory',{});res.status(write?201:200).json(result)}catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'inventory_invalid'});next(e)}}
 const manager=requireRole('manager'),actor=req=>({id:req.member?.id??null,name:req.member?.name||'Shop operator'})
 app.get('/api/inventory/balances.csv',(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()},manager,(req,res,next)=>{try{const r=inventoryBalancesCsv(req.query);sendWarehouseCsv(res,r.buffer,r.filename)}catch(e){if(e.status)return res.status(e.status).json({error:e.code||'warehouse_export_invalid',code:e.code||'warehouse_export_invalid'});next(e)}})
 app.get('/api/inventory/replenishment',manager,handle(req=>replenishment(req.query)))
 app.get('/api/inventory/catalog',handle(req=>inv.catalog(req.query,hasRole(req,'manager'))))
 app.get('/api/inventory/items/:id/variants',handle(req=>inv.listVariants(req.params.id,req.query)))
 app.get('/api/inventory/warehouses',handle(req=>inv.listWarehouses(req.query)))
 app.get('/api/inventory/position',handle(req=>inv.getPosition(req.query)))
 app.get('/api/inventory/positions',handle(req=>inv.listPositions(req.query,hasRole(req,'manager'))))
 app.get('/api/inventory/journal',handle(req=>inv.listJournal(req.query)))
 app.get('/api/inventory/documents/:id',handle(req=>({document:inv.getDocument(req.params.id)})))
 app.post('/api/inventory/items',manager,handle(req=>({item:inv.createItem(req.body)}),true))
 app.put('/api/inventory/items/:id',manager,handle(req=>({item:inv.editItem(req.params.id,req.body)}),true))
 app.post('/api/inventory/items/:id/variants',manager,handle(req=>({variant:inv.createVariant(req.params.id,req.body)}),true))
 app.put('/api/inventory/variants/:id',manager,handle(req=>({variant:inv.editVariant(req.params.id,req.body)}),true))
 app.post('/api/inventory/warehouses',manager,handle(req=>({warehouse:inv.createWarehouse(req.body)}),true))
 app.put('/api/inventory/warehouses/:id',manager,handle(req=>({warehouse:inv.editWarehouse(req.params.id,req.body)}),true))
 app.post('/api/inventory/documents',manager,handle(req=>inv.postDocument(req.body,actor(req)),true))
 app.post('/api/inventory/documents/:id/reverse',manager,handle(req=>inv.reverseDocument(req.params.id,req.body,actor(req)),true))
}
