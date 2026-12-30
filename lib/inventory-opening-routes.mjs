import multer from 'multer'
import {reviewOpeningImport,commitOpeningImport,openingImportReceipt,OPENING_IMPORT_LIMITS} from './inventory-opening-import.mjs'
import {openingCsvTemplate,openingXlsxTemplate} from './inventory-opening-template.mjs'
const ROOT='/api/inventory/opening-import'
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:OPENING_IMPORT_LIMITS.xlsx_bytes,files:1,fields:5,parts:7,fieldSize:4096,fieldNameSize:40,fieldNestingDepth:0,fieldArrayIndexLimit:0}}).single('file')
const noStore=(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()}
const error=(res,status,code)=>res.status(status).json({error:code,code})
export function registerInventoryOpeningRoutes(app,{requireRole,reTenant,broadcast}){
 const manager=requireRole('manager'),actor=req=>({id:Number.isSafeInteger(req.member?.id)?req.member.id:null,name:req.member?.name||'Shop operator'})
 const context=req=>JSON.stringify([req.tenant?.slug||'single-shop',actor(req).id])
 let active=0
 const select=(req,res,next)=>{
  if(Number(req.headers['content-length']||0)>OPENING_IMPORT_LIMITS.xlsx_bytes+64*1024)return error(res,413,'opening_import_limit')
  if(!req.is('multipart/form-data'))return error(res,400,'opening_import_file')
  if(active>=2){res.setHeader('Retry-After','3');return error(res,429,'opening_import_busy')}
  active++;let released=false,timedOut=false
  const timer=setTimeout(()=>{timedOut=true;if(!res.headersSent)error(res,408,'opening_import_file');req.destroy()},30000);timer.unref?.()
  const cleanup=()=>{if(!released){released=true;clearTimeout(timer);active--}}
  res.once('finish',cleanup);res.once('close',cleanup)
  upload(req,res,err=>{
   if(timedOut||res.headersSent||res.destroyed)return
   if(err)return error(res,err.code==='LIMIT_FILE_SIZE'?413:400,err.code==='LIMIT_FILE_SIZE'?'opening_import_limit':'opening_import_file')
   next()
  })
 }
 const handle=(fn,needsFile=true)=>(req,res,next)=>{
  try{
   const format=(req.file?.originalname||'').match(/\.(xlsx|csv)$/i)?.[1]?.toLowerCase()
   if(needsFile&&(!req.file?.buffer||!format))return error(res,400,'opening_import_file')
   res.json(fn(req,format))
  }catch(e){if(e?.status&&e?.code)return error(res,e.status,e.code);next(e)}
  finally{if(req.file)delete req.file.buffer}
 }
 const template=(type,fn)=>(_req,res)=>{res.set('Content-Disposition','attachment; filename="eskiz-opening-counts.'+type+'"');res.type(type==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv; charset=utf-8').send(fn())}
 app.get(ROOT+'/template.csv',noStore,manager,template('csv',openingCsvTemplate))
 app.get(ROOT+'/template.xlsx',noStore,manager,template('xlsx',openingXlsxTemplate))
 app.post(ROOT+'/review',noStore,manager,select,reTenant,handle((req,format)=>{
  if(Object.keys(req.body||{}).length)throw Object.assign(Error('Invalid preview fields'),{status:400,code:'opening_import_file'})
  return reviewOpeningImport(req.file.buffer,format,context(req))
 }))
 app.post(ROOT+'/commit',noStore,manager,select,reTenant,handle((req,format)=>{
  const fields=['review_sha256','request_id','selected','reason','confirmed']
  if(Object.keys(req.body||{}).length!==fields.length||fields.some(k=>typeof req.body[k]!=='string'))throw Object.assign(Error('Invalid import fields'),{status:400,code:'opening_import_confirmation'})
  const result=commitOpeningImport(req.file.buffer,format,context(req),req.body,actor(req))
  if(!result.replayed)try{broadcast?.('inventory',{})}catch{/* durable result is already committed */}
  return result
 }))
 app.get(ROOT+'/receipt/:id',noStore,manager,handle(req=>openingImportReceipt(req.params.id),false))
}
