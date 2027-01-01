import {listPricingProfiles,pricingProfileDetail,savePricingProfile,archivePricingProfile,previewPricingProfile} from './pricing-profile-service.mjs'
export function registerPricingProfileRoutes(app,{requireRole,authEnabled}){
 const privateResponse=(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()}
 const actor=req=>authEnabled?{id:req.member?.id,name:req.member?.name}:{id:null,name:'Local manager'}
 const handle=fn=>(req,res,next)=>{
  try{res.json(fn(req))}
  catch(e){if(e.expose&&e.status)return res.status(e.status).json({error:e.message,code:e.code});next(e)}
 }
 const guard=[privateResponse,requireRole('manager')]
 app.get('/api/pricing/profiles',...guard,handle(req=>listPricingProfiles(req.query)))
 app.get('/api/pricing/profiles/:id',...guard,handle(req=>pricingProfileDetail(req.params.id,req.query)))
 app.post('/api/pricing/profiles',...guard,handle(req=>savePricingProfile(req.body,actor(req))))
 app.post('/api/pricing/profiles/:id/archive',...guard,handle(req=>archivePricingProfile(req.params.id,req.body,actor(req))))
 app.post('/api/pricing/profiles/:id/quote',...guard,handle(req=>previewPricingProfile(req.params.id,req.body)))
}
