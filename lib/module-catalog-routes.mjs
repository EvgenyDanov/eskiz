import {catalogLimits,fetchModuleBytes,targetUrl} from './module-catalog.mjs'
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k))
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
/** Owner-only operations. Browser can explicitly select a verified publisher or review a
 * custom URL/public key without making any network request. Package bytes and publisher
 * identity are never supplied by a caller. Refresh and package transfer are explicit. Revalidate session after any await,
 * compare local snapshot/activation revision in atomic control DB transaction.
 */
export function registerModuleCatalogRoutes(app,{store,freshOwner,canRemove=()=>true,canInstall=()=>true,download=fetchModuleBytes}){
 let busy=false,lastStart=0
 const sameTrust=(t,b)=>{const a=store.trust(t);return a.mode==='signed'&&a.publisher===b.publisher&&a.settingsRevision===b.settingsRevision&&a.activationPublisher===b.activationPublisher}
 const guard=req=>{if(req.headers.authorization||!req.tenant||!req.member||req.role!=='owner'||!freshOwner(req))fail('module_catalog_forbidden',403)}
 const wrap=fn=>(req,res)=>{res.set('Cache-Control','private, no-store');Promise.resolve().then(()=>{guard(req);if(Object.keys(req.query).length||req.method==='POST'&&!req.is('application/json'))fail('module_catalog_invalid');return fn(req,res)}).catch(e=>{if(e.status)return res.status(e.status).json({code:e.code});return res.status(503).json({code:'module_catalog_download_failed'})})}
 app.get('/api/modules/catalog',wrap((req,res)=>res.json(store.projection(req.tenant))))
 app.post('/api/modules/catalog',wrap(async(req,res)=>{
  const t=req.tenant,b=req.body,trust=store.trust(t),actor=req.member.id
  if(b?.action==='source-preview'){
   const fields=b.source==='official'?['action','source']:['action','source','url','public_key']
   if(!exact(b,fields)||!['official','custom'].includes(b.source))fail('module_catalog_invalid')
   const source=b.source==='official'?{source:b.source}:{source:b.source,url:b.url,public_key:b.public_key}
   return res.json({source:store.sourcePreview(t,source)})
  }
  if(b?.confirmed!==true)fail('module_catalog_invalid')
  if(b.action==='source-configure'||b.action==='source-disable'){
   if(b.action==='source-disable'){
    if(!exact(b,['action','settings_revision','confirmed']))fail('module_catalog_invalid')
   }else{
    const fields=['action','source','settings_revision','fingerprint','confirmed',...(b.source==='custom'?['url','public_key']:[])]
    if(!exact(b,fields)||!['official','custom'].includes(b.source))fail('module_catalog_invalid')
   }
   if(!canRemove(t,'paykeeper'))fail('module_catalog_disable_first',409)
   return res.json(store.changeSource(t,b.action==='source-disable'?{source:'disabled',settings_revision:b.settings_revision}:b,actor))
  }
  if(b.action==='remove'){
   if(!exact(b,['action','id','revision','confirmed']))fail('module_catalog_invalid')
   if(!canRemove(t,b.id))fail('module_catalog_disable_first',409)
   return res.json(store.remove(t,trust,b,actor))
  }
  if(trust.mode!=='signed')fail('module_catalog_not_configured',409)
  if(b.action==='rollback'){
   if(!exact(b,['action','id','version','revision','confirmed']))fail('module_catalog_invalid')
   if(!canInstall(t,b.id))fail('module_catalog_disable_first',409)
   return res.json(store.rollback(t,trust,b,actor))
  }
  if(b.action!=='refresh'&&b.action!=='install'||b.action==='refresh'&&!exact(b,['action','confirmed'])||b.action==='install'&&!exact(b,['action','id','version','sequence','revision','confirmed']))fail('module_catalog_invalid')
  if(busy||Date.now()-lastStart<300)fail('module_catalog_busy',429)
  busy=true;lastStart=Date.now()
  try{
   if(b.action==='refresh'){
    let bytes;try{bytes=await download(trust.url,catalogLimits.catalog)}catch{fail('module_catalog_download_failed',503)}guard(req)
    if(!sameTrust(t,trust))fail('module_catalog_stale',409)
    return res.json(store.ingest(t,trust,bytes))
   }
   if(!canInstall(t,b.id))fail('module_catalog_disable_first',409)
   const x=store.plan(t,trust,b.sequence,b.id,b.version,b.revision)
   let bytes;try{bytes=await download(targetUrl(trust,x),x.size)}catch{fail('module_catalog_download_failed',503)}guard(req)
   if(!sameTrust(t,trust))fail('module_catalog_stale',409)
   if(!canInstall(t,b.id))fail('module_catalog_disable_first',409)
   return res.json(store.install(t,trust,b,bytes,actor))
  }finally{busy=false}
 }))
}
