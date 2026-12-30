import {countReportCsv} from './storage-count-export.mjs'
import {sendWarehouseCsv} from './warehouse-csv.mjs'
import {countReport,countReportReceipt} from './storage-count-report.mjs'
import {previewCount,applyCount,countHistory} from './storage-count.mjs'
export function registerStorageCountRoutes(app,{requireRole,broadcast}){
 const manager=requireRole('manager'),actor=req=>({id:req.member?.id??null,name:req.member?.name||'Shop operator'}),context=req=>JSON.stringify([req.tenant?.slug||'single-shop',actor(req).id])
 const noStore=(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()}
 const handle=(fn,write=false)=>(req,res,next)=>{try{const r=fn(req);if(write&&!r.replayed)try{broadcast?.('inventory',{})}catch{}
 res.status(write&&!r.replayed?201:200).json(r)}catch(e){if(e.status)return res.status(e.status).json({error:e.code||'storage_count_invalid',code:e.code||'storage_count_invalid'});next(e)}}
 app.get('/api/storage/count-report.csv',noStore,manager,(req,res,next)=>{try{const r=countReportCsv(req.query);sendWarehouseCsv(res,r.buffer,r.filename)}catch(e){if(e.status)return res.status(e.status).json({error:e.code||'warehouse_export_invalid',code:e.code||'warehouse_export_invalid'});next(e)}})
 app.get('/api/storage/count-report',noStore,manager,handle(req=>countReport(req.query)))
 app.get('/api/storage/counts/:uid/receipts/:requestId',noStore,manager,handle(req=>countReportReceipt(req.params.uid,req.params.requestId)))
 app.get('/api/storage/counts/:uid',noStore,manager,handle(req=>countHistory(req.params.uid)))
 app.post('/api/storage/counts/preview',noStore,manager,handle(req=>previewCount(req.body,context(req))))
 app.post('/api/storage/counts',noStore,manager,handle(req=>applyCount(req.body,context(req),actor(req)),true))
}
