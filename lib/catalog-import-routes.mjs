import multer from 'multer'
import {reviewCatalogImport,writeCatalogImport,catalogSourceDetails} from './catalog-import.mjs'
import {XLSX_LIMITS} from './catalog-xlsx-package.mjs'
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:XLSX_LIMITS.file_bytes,files:1,fields:6,parts:8,fieldSize:40000,fieldNameSize:40,fieldNestingDepth:0,fieldArrayIndexLimit:0}}).single('file')
const noStore=(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()}
const error=(res,status,code)=>res.status(status).json({error:code,code})
export function registerCatalogImportRoutes(app,{requireRole,reTenant}){
 let active=0
 const select=(req,res,next)=>{
  if(Number(req.headers['content-length']||0)>XLSX_LIMITS.file_bytes+128*1024)return error(res,413,'catalog_write_limit')
  if(!req.is('multipart/form-data'))return error(res,400,'catalog_write_file')
  if(active>=2){res.setHeader('Retry-After','3');return error(res,429,'catalog_write_busy')}
  active++
  let released=false,timedOut=false
  const timer=setTimeout(()=>{timedOut=true;if(!res.headersSent)error(res,408,'catalog_write_file');req.destroy()},30000);timer.unref?.()
  const cleanup=()=>{if(!released){released=true;clearTimeout(timer);active--}}
  res.once('finish',cleanup);res.once('close',cleanup)
  upload(req,res,err=>{
   if(timedOut||res.headersSent||res.destroyed)return
   if(err)return error(res,err.code==='LIMIT_FILE_SIZE'?413:400,err.code==='LIMIT_FILE_SIZE'?'catalog_write_limit':'catalog_write_file')
   next()
  })
 }
 const actor=req=>Number.isSafeInteger(req.member?.id)?req.member.id:null
 const context=req=>JSON.stringify([req.tenant?.slug||'single-shop',actor(req)])
 const handle=(fn,needsFile=true)=>(req,res,next)=>{
  try{
   if(needsFile&&(!req.file?.buffer||!/\.xlsx$/i.test(req.file.originalname||'')))return error(res,400,'catalog_write_file')
   res.json(fn(req))
  }catch(e){if(e?.status&&e?.code)return error(res,e.status,e.code);next(e)}
  finally{if(req.file)delete req.file.buffer}
 }
 const manager=requireRole('manager')
 app.post('/api/catalog/import-review',noStore,manager,select,reTenant,handle(req=>{if(Object.keys(req.body||{}).length)throw Object.assign(Error('Invalid preview fields'),{status:400,code:'catalog_write_file'});return reviewCatalogImport(req.file.buffer,context(req))}))
 app.post('/api/catalog/import',noStore,manager,select,reTenant,handle(req=>{const fields=['review_hash','selected','parent_reviews','request_id','confirmed','ack_warnings'];if(Object.keys(req.body||{}).length!==fields.length||fields.some(k=>typeof req.body[k]!=='string'))throw Object.assign(Error('Invalid import fields'),{status:400,code:'catalog_write_confirmation'});return writeCatalogImport(req.file.buffer,context(req),req.body,actor(req))}))
 app.get('/api/catalog/import-source/:kind/:id',noStore,manager,handle(req=>catalogSourceDetails(req.params.kind,req.params.id),false))
}
