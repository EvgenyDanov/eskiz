import multer from 'multer'
import {previewConstructorManifest,CONSTRUCTOR_MANIFEST_LIMITS,ConstructorManifestError} from './constructor-manifest-preview.mjs'
import {saveConstructorIntake,listConstructorIntake,getConstructorIntake,reviewConstructorIntake,previewConstructorOrder,createConstructorOrder,ConstructorIntakeError} from './constructor-intake.mjs'
import {tenantStore} from './db.mjs'

const upload=fields=>multer({storage:multer.memoryStorage(),limits:{fileSize:CONSTRUCTOR_MANIFEST_LIMITS.file_bytes,files:1,fields,parts:fields+2,fieldSize:128,fieldNameSize:40,fieldNestingDepth:0,fieldArrayIndexLimit:0}}).single('file')
const errors={
  constructor_manifest_invalid:'Некорректный файл манифеста конструктора.',
  constructor_manifest_unsupported:'Поддерживается только корневой manifest.json многопозиционного архива конструктора версии 1.',
  constructor_manifest_limit:'Манифест превышает ограничения предварительного просмотра.',
  constructor_manifest_busy:'Предварительный просмотр занят. Повторите запрос немного позже.',
  constructor_manifest_auth_required:'Для предварительного просмотра необходим вход руководителя в организацию.',
  constructor_manifest_file:'Выберите один JSON-файл манифеста.',
  constructor_intake_confirmation_required:'Подтвердите сохранение предварительно просмотренного файла.',
  constructor_intake_source_changed:'Файл изменился после предпросмотра. Просмотрите его заново.',
  constructor_intake_conflict:'Для этого источника и номера уже сохранён другой файл. Оригинал не изменён.',
  constructor_intake_capacity:'Достигнут предел хранения входящих заявок. Существующие заявки не удалены.',
  constructor_intake_invalid:'Проверьте параметры действия с входящей заявкой.',
  constructor_intake_stale:'Состояние заявки изменилось. Обновите её перед действием.',
  constructor_intake_not_found:'Входящая заявка недоступна.',
  constructor_order_invalid:'Проверьте параметры нового заказа.',
  constructor_order_mapping_invalid:'Укажите соответствие каждого исходного размера размеру заказа.',
  constructor_order_confirmation_required:'Подтвердите проверенное предложение создания заказа.',
  constructor_order_review_required:'Сначала рассмотрите входящую заявку.',
  constructor_order_customer_missing:'Выбранный контрагент недоступен.',
  constructor_order_preview_changed:'Предпросмотр изменился. Проверьте его заново.',
  constructor_order_linked:'Для заявки уже создан заказ. Повторное создание запрещено.',
  constructor_intake_integrity:'Сохранённые данные не прошли проверку целостности.'
}
const reply=(res,status,code,field=null,details=null)=>res.status(status).json({code,error:errors[code],...(field?{field}: {}),...(details?{details}:{})})

export function registerConstructorManifestPreviewRoutes(app,{requireRole,enabled,reTenant,onCreateOrder=()=>{}}){
  let active=0
  const select=fields=>(req,res,next)=>{
    if(!req.is('multipart/form-data'))return reply(res,400,'constructor_manifest_file')
    if(Number(req.headers['content-length']||0)>CONSTRUCTOR_MANIFEST_LIMITS.file_bytes+64*1024)
      return reply(res,413,'constructor_manifest_limit')
    if(active>=2){res.setHeader('Retry-After','3');return reply(res,429,'constructor_manifest_busy')}
    active++;let released=false,timedOut=false
    const cleanup=()=>{if(!released){released=true;clearTimeout(timer);active--}}
    const timer=setTimeout(()=>{timedOut=true;if(!res.headersSent)reply(res,408,'constructor_manifest_file');req.destroy()},30000);timer.unref?.()
    res.once('finish',cleanup);res.once('close',cleanup)
    upload(fields)(req,res,err=>{
      if(timedOut||res.headersSent||res.destroyed)return
      if(err)return reply(res,err.code==='LIMIT_FILE_SIZE'?413:400,err.code==='LIMIT_FILE_SIZE'?'constructor_manifest_limit':'constructor_manifest_file')
      next()
    })
  }
  const authorized=(req,res,next)=>{
    res.setHeader('Cache-Control','private, no-store')
    // An authenticated manager session, not a webhook or bearer token.
    if(!enabled || !req.member || !req.tenant || req.headers.authorization!==undefined)
      return reply(res,403,'constructor_manifest_auth_required')
    next()
  }
  const manager=requireRole('manager')
  const tenantOnly=(req,res,next)=>{
    const context=tenantStore.getStore()
    if(!context?.db||context.tenant?.id!==req.tenant?.id||context.slug!==req.tenant.slug)
      return reply(res,403,'constructor_manifest_auth_required')
    next()
  }
  const actor=req=>({id:req.member.id,name:req.member.name})
  const handle=fn=>(req,res,next)=>{
    try{
      const data=fn(req)
      res.status(data.status||200).json(data.value)
    }catch(error){
      if(error instanceof ConstructorIntakeError)return reply(res,error.status,error.code,null,error.details)
      if(error instanceof ConstructorManifestError)return reply(res,error.status,error.code,error.field)
      next(error)
    }finally{if(req.file)delete req.file.buffer}
  }
  const file=req=>{
    if(!req.file?.buffer||!/\.json$/i.test(req.file.originalname||''))throw new ConstructorIntakeError('constructor_manifest_file')
    return req.file.buffer
  }
  // A connector cannot act as the manager editing the queue. Authorization must be
  // a dedicated scoped key, resolved by the existing API gateway to a current member
  // and exact tenant. The immutable key name, not a caller field, identifies the source.
  app.post('/api/v1/constructor/intake',(req,res,next)=>{
    res.setHeader('Cache-Control','private, no-store')
    const key=req.agentKey
    if(!enabled || !req.apiKeyAuth || !req.member || !req.tenant || !key ||
       key.scopes?.length!==1 || key.scopes[0]!=='constructor:intake' ||
       !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(key.name || ''))
      return reply(res,403,'constructor_manifest_auth_required')
    next()
  },manager,reTenant,tenantOnly,(req,res,next)=>{
    try{
      const payload=req.body
      if(!payload||Array.isArray(payload)||Object.keys(payload).some(k=>!['manifest_base64','sha256'].includes(k)) ||
         typeof payload.sha256!=='string'||!/^[a-f0-9]{64}$/.test(payload.sha256)||
         typeof payload.manifest_base64!=='string'||!payload.manifest_base64.length)
        throw new ConstructorIntakeError('constructor_manifest_invalid')
      // Respect the global application's ordinary JSON body limit. Big archive manifests
      // remain available through the existing interactive, separately bounded upload.
      const max=512*1024, encoded=payload.manifest_base64
      if(encoded.length>Math.ceil(max/3)*4)throw new ConstructorIntakeError('constructor_manifest_limit',413)
      const bytes=Buffer.from(encoded,'base64')
      if(!bytes.length||bytes.length>max||bytes.toString('base64')!==encoded)
        throw new ConstructorIntakeError('constructor_manifest_invalid')
      const result=saveConstructorIntake(bytes,req.agentKey.name,payload.sha256,'true',{
        id:req.member.id,name:'Constructor key #'+req.agentKey.id+' · '+req.agentKey.name
      })
      // Do not return the full queue record, client data, existing conflicting hashes,
      // audit entries or the source bytes to an external submit-only integration.
      return res.status(result.replayed?200:201).json({
        request_id:result.request.uid,sha256:result.request.source_sha256,replayed:result.replayed
      })
    }catch(error){
      if(error instanceof ConstructorIntakeError)return reply(res,error.status,error.code)
      if(error instanceof ConstructorManifestError)return reply(res,error.status,error.code)
      next(error)
    }
  })
  app.post('/api/integrations/constructor/:source/manifest-preview',authorized,manager,select(0),handle(req=>({
    value:previewConstructorManifest(file(req),req.params.source)
  })))
  // Multer's completion callback is not guaranteed to preserve AsyncLocalStorage's
  // tenant context. The write must re-enter the exact session tenant and must not
  // fall back to the default DB if that context is missing.
  app.post('/api/integrations/constructor/:source/intake',authorized,manager,select(2),reTenant,tenantOnly,handle(req=>{
    if(!req.body||Object.keys(req.body).some(k=>!['expected_sha256','confirm'].includes(k)))
      throw new ConstructorIntakeError('constructor_intake_confirmation_required')
    const value=saveConstructorIntake(file(req),req.params.source,req.body.expected_sha256,req.body.confirm,actor(req))
    return {value,status:value.replayed?200:201}
  }))
  app.get('/api/integrations/constructor/intake',authorized,manager,reTenant,tenantOnly,handle(req=>({value:listConstructorIntake(req.query)})))
  app.get('/api/integrations/constructor/intake/:uid',authorized,manager,reTenant,tenantOnly,handle(req=>({value:getConstructorIntake(req.params.uid)})))
  app.post('/api/integrations/constructor/intake/:uid/events',authorized,manager,reTenant,tenantOnly,handle(req=>({
    value:reviewConstructorIntake(req.params.uid,req.body,actor(req))
  })))
  app.post('/api/integrations/constructor/intake/:uid/order-preview',authorized,manager,reTenant,tenantOnly,handle(req=>({value:previewConstructorOrder(req.params.uid,req.body,actor(req))})))
  app.post('/api/integrations/constructor/intake/:uid/order',authorized,manager,reTenant,tenantOnly,handle(req=>{
    const value=createConstructorOrder(req.params.uid,req.body,actor(req),job=>onCreateOrder(req,job))
    return {value,status:value.replayed?200:201}
  }))
}
