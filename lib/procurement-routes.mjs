import {supplierContacts} from './procurement-counterparty.mjs'
import {receiptEvidenceDetail,recordReceiptEvidence} from './procurement-evidence.mjs'
import {listProcurementDemands,procurementDemandDetail,createProcurement,procurementCommand} from './procurement.mjs'
export function registerProcurementRoutes(app,{requireRole,broadcast}){
 const manager=requireRole('manager'),actor=req=>({id:req.member?.id??null,name:req.member?.name||'Shop operator',tenant:req.tenant?.slug||'local'})
 const handle=(fn,write=false)=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{const result=fn(req);if(write&&!result.replayed&&result.inventory_document_id)broadcast?.('inventory',{});res.status(write&&!result.replayed?201:200).json(result)}
  catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'procurement_invalid'});next(e)}
 }
 app.get('/api/procurement/suppliers',manager,handle(req=>supplierContacts(req.query,actor(req))))
 app.get('/api/procurement/demands',manager,handle(req=>listProcurementDemands(req.query)))
 app.get('/api/procurement/demands/:uid',manager,handle(req=>procurementDemandDetail(req.params.uid)))
 app.post('/api/procurement/demands/:uid',manager,handle(req=>createProcurement(req.params.uid,req.body,actor(req)),true))
 app.get('/api/procurement/orders/:uid/receipts/:id/evidence',manager,handle(req=>receiptEvidenceDetail(req.params.uid,req.params.id)))
 app.post('/api/procurement/orders/:uid/receipts/:id/evidence',manager,handle(req=>recordReceiptEvidence(req.params.uid,req.params.id,req.body,actor(req)),true))
 for(const [path,kind] of [['confirm','confirmed'],['receive','receipt'],['cancel','cancelled']])
  app.post('/api/procurement/orders/:uid/'+path,manager,handle(req=>procurementCommand(kind,req.params.uid,req.body,actor(req)),true))
}
