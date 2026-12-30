import {tx} from './db.mjs'
import {listCatalog,getCatalogItem} from './inventory-catalog.mjs'
import {collectCatalogExport,catalogXlsx} from './catalog-export.mjs'

export function registerCatalogExportRoutes(app,{requireRole}){
 app.get('/api/catalog/export.xlsx',requireRole('manager'),(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{
   // Short transaction guarantees that pages and parent/variant references are from
   // the same tenant snapshot; XML/ZIP is generated only after releasing the DB lock.
   const snapshot=tx(()=>collectCatalogExport(req.query,{listCatalog,getCatalogItem}))
   const xlsx=catalogXlsx(snapshot)
   res.set({
    'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition':'attachment; filename="eskiz-catalog.xlsx"',
    'X-Content-Type-Options':'nosniff'
   }).send(xlsx)
  }catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code??'catalog_export_invalid'});next(e)}
 })
}
