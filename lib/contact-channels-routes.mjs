import {contactChannelId,readContactChannels,saveContactChannels} from './contact-channels.mjs'

export function registerContactChannelRoutes(app,{requireRole}){
 const noStore=(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()}
 const handle=fn=>(req,res,next)=>{
  try{res.json(fn(contactChannelId(req.params.id),req.body))}
  catch(e){if(e.status&&e.expose)return res.status(e.status).json({error:e.message,code:e.code});next(e)}
 }
 app.get('/api/contacts/:id/channels',noStore,requireRole('staff'),handle(readContactChannels))
 app.put('/api/contacts/:id/channels',noStore,requireRole('manager'),handle(saveContactChannels))
}
