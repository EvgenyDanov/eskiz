import multer from 'multer'
import { previewCatalogXlsx } from './catalog-import-preview.mjs'
import { XLSX_LIMITS } from './catalog-xlsx-package.mjs'

const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:XLSX_LIMITS.file_bytes,files:1,fields:0,parts:2,fieldNameSize:40,fieldNestingDepth:0,fieldArrayIndexLimit:0}}).single('file')
const errors={
 catalog_preview_bad_file:'Choose one XLSX file for preview.',
 catalog_preview_format:'This XLSX is malformed or has an unsupported structure.',
 catalog_preview_limit:'The XLSX exceeds the preview limits.',
 catalog_preview_busy:'Catalogue preview is busy. Please retry shortly.'
}
const reply=(res,status,code)=>res.status(status).json({code,error:errors[code]})

// A small, authenticated, in-memory preview. Limit concurrent uploads before parsing
// multipart data, release on finish/close, and never store a filename or workbook in the DB.
export function registerCatalogImportPreviewRoutes(app,{requireRole}){
 let active=0
 const select=(req,res,next)=>{
  const length=Number(req.headers['content-length']||0)
  if(length>XLSX_LIMITS.file_bytes+64*1024)return reply(res,413,'catalog_preview_limit')
  if(!req.is('multipart/form-data'))return reply(res,400,'catalog_preview_bad_file')
  if(active>=2){res.setHeader('Retry-After','3');return reply(res,429,'catalog_preview_busy')}
  active++;let released=false,timedOut=false
  const timer=setTimeout(()=>{timedOut=true;if(!res.headersSent)reply(res,408,'catalog_preview_bad_file');req.destroy()},30000);timer.unref?.()
  const cleanup=()=>{if(!released){released=true;clearTimeout(timer);active--}}
  res.once('finish',cleanup);res.once('close',cleanup)
  upload(req,res,err=>{
   if(timedOut||res.headersSent||res.destroyed)return
   if(err)return reply(res,err.code==='LIMIT_FILE_SIZE'?413:400,err.code==='LIMIT_FILE_SIZE'?'catalog_preview_limit':'catalog_preview_bad_file')
   next()
  })
 }
 app.post('/api/catalog/import-preview',(_req,res,next)=>{res.setHeader('Cache-Control','private, no-store');next()},requireRole('manager'),select,(req,res,next)=>{
  try{
   if(!req.file?.buffer||!/\.xlsx$/i.test(req.file.originalname||''))return reply(res,400,'catalog_preview_bad_file')
   res.json(previewCatalogXlsx(req.file.buffer))
  }catch(error){
   if(error?.code==='catalog_preview_format'||error?.code==='catalog_preview_limit')return reply(res,error.status,error.code)
   next(error)
  }finally{if(req.file)delete req.file.buffer}
 })
}
