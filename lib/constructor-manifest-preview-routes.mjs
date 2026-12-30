import multer from 'multer'
import {previewConstructorManifest,CONSTRUCTOR_MANIFEST_LIMITS,ConstructorManifestError} from './constructor-manifest-preview.mjs'

const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:CONSTRUCTOR_MANIFEST_LIMITS.file_bytes,files:1,fields:0,parts:2,fieldNameSize:40,fieldNestingDepth:0,fieldArrayIndexLimit:0}}).single('file')
const errors={
  constructor_manifest_invalid:'Некорректный файл манифеста конструктора.',
  constructor_manifest_unsupported:'Поддерживается только корневой manifest.json многопозиционного архива конструктора версии 1.',
  constructor_manifest_limit:'Манифест превышает ограничения предварительного просмотра.',
  constructor_manifest_busy:'Предварительный просмотр занят. Повторите запрос немного позже.',
  constructor_manifest_auth_required:'Для предварительного просмотра необходим вход руководителя в организацию.',
  constructor_manifest_file:'Выберите один JSON-файл манифеста.'
}
const reply=(res,status,code,field=null)=>res.status(status).json({code,error:errors[code],...(field?{field}: {})})

export function registerConstructorManifestPreviewRoutes(app,{requireRole,enabled}){
  let active=0
  function select(req,res,next){
    if(!req.is('multipart/form-data'))return reply(res,400,'constructor_manifest_file')
    if(Number(req.headers['content-length']||0)>CONSTRUCTOR_MANIFEST_LIMITS.file_bytes+64*1024)
      return reply(res,413,'constructor_manifest_limit')
    if(active>=2){res.setHeader('Retry-After','3');return reply(res,429,'constructor_manifest_busy')}
    active++;let released=false,timedOut=false
    const cleanup=()=>{if(!released){released=true;clearTimeout(timer);active--}}
    const timer=setTimeout(()=>{timedOut=true;if(!res.headersSent)reply(res,408,'constructor_manifest_file');req.destroy()},30000);timer.unref?.()
    res.once('finish',cleanup);res.once('close',cleanup)
    upload(req,res,err=>{
      if(timedOut||res.headersSent||res.destroyed)return
      if(err)return reply(res,err.code==='LIMIT_FILE_SIZE'?413:400,err.code==='LIMIT_FILE_SIZE'?'constructor_manifest_limit':'constructor_manifest_file')
      next()
    })
  }
  app.post('/api/integrations/constructor/:source/manifest-preview',
    (req,res,next)=>{
      res.setHeader('Cache-Control','private, no-store')
      // Do not expose this as an anonymous webhook receiver, including in the
      // application's legacy no-auth mode. No API key or agent scope is implied.
      if(!enabled || !req.member || !req.tenant)return reply(res,403,'constructor_manifest_auth_required')
      if(req.headers.authorization!==undefined)return reply(res,403,'constructor_manifest_auth_required')
      next()
    },requireRole('manager'),select,(req,res,next)=>{
      try{
        if(!req.file?.buffer||!/\.json$/i.test(req.file.originalname||''))return reply(res,400,'constructor_manifest_file')
        res.json(previewConstructorManifest(req.file.buffer,req.params.source))
      }catch(error){
        if(error instanceof ConstructorManifestError)return reply(res,error.status,error.code,error.field)
        next(error)
      }finally{if(req.file)delete req.file.buffer}
    })
}
