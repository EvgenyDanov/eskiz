import * as catalog from './inventory-catalog.mjs'
export function registerCatalogRoutes(app,{requireRole,hasRole,broadcast}){
 const manager=requireRole('manager'),can=req=>hasRole(req,'manager')
 const handle=(fn,status=200,write=false)=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{const value=fn(req);if(write)broadcast?.('inventory',{});res.status(status).json(value)}
  catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'catalog_invalid'});next(e)}
 }
 // The same tenant/auth gate as the catalog itself; never a public uploads path.
 const photo=kind=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff')
  res.set('Cross-Origin-Resource-Policy','same-origin');res.set('Content-Security-Policy',"default-src 'none'; sandbox")
  try{const value=catalog.readCatalogPhoto(kind,req.params.id);res.type(value.mime).send(Buffer.from(value.bytes))}
  catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code});next(e)}
 }
 app.get('/api/catalog/items/:id/photo',photo('item'))
 app.get('/api/catalog/variants/:id/photo',photo('variant'))
 app.get('/api/catalog',handle(req=>catalog.listCatalog(req.query,can(req))))
 app.get('/api/catalog/groups',handle(req=>catalog.listCatalogGroups(can(req))))
 app.post('/api/catalog/groups',manager,handle(req=>({group:catalog.createCatalogGroup(req.body)}),201,true))
 app.put('/api/catalog/groups/:id',manager,handle(req=>({group:catalog.renameCatalogGroup(req.params.id,req.body)}),200,true))
 app.get('/api/catalog/items/:id',handle(req=>catalog.getCatalogItem(req.params.id,req.query,can(req))))
 app.post('/api/catalog/items',manager,handle(req=>({item:catalog.createCatalogItem(req.body)}),201,true))
 app.put('/api/catalog/items/:id',manager,handle(req=>({item:catalog.updateCatalogItem(req.params.id,req.body)}),200,true))
 app.post('/api/catalog/items/:id/variants',manager,handle(req=>({variant:catalog.createCatalogVariant(req.params.id,req.body)}),201,true))
 app.put('/api/catalog/variants/:id',manager,handle(req=>({variant:catalog.updateCatalogVariant(req.params.id,req.body)}),200,true))
}
