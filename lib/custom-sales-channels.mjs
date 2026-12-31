import {get,run,tx,now,logActivity} from './db.mjs'
import {oneRecipient,oneDestination} from './notify.mjs'
import {readContactChannels,saveContactChannels,normalizeContactProfiles} from './contact-channels.mjs'
import {contactForChannelAccess} from './custom-sales-contacts.mjs'

const read=['sales.contacts.read','sales.contacts.channels.read']
const edit=[...read,'sales.contacts.channels.edit']
const path=/^\/api\/custom-workspace\/contacts\/[a-f0-9]{32}\/channels$/
export const customSalesChannelPath=(method,url)=>['GET','PUT'].includes(method)&&path.test(url)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_contact_channels_invalid')
function body(b){
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==4||!['revision','email','phone','profiles'].every(k=>Object.hasOwn(b,k))||typeof b.revision!=='string'||!/^[a-f0-9]{32}$/.test(b.revision))invalid()
 function address(v,max,validate){
  if(typeof v!=='string'||v.length>max||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(v))invalid()
  const t=v.trim()
  if(t&&!validate(t))invalid()
  return t
 }
 let profiles
 try{profiles=normalizeContactProfiles(b.profiles)}catch(e){if(e.code==='contact_channel_invalid')invalid();throw e}
 return {revision:b.revision,email:address(b.email,254,oneRecipient),phone:address(b.phone,32,oneDestination),profiles}
}
function snapshot(id,uid,can_edit){
 const row=get('SELECT email,phone FROM contacts WHERE id=?',id)
 if(!row)fail('custom_contact_missing',404)
 const channels=readContactChannels(id)
 return {contact_uid:uid,email:row.email??'',phone:row.phone??'',profiles:channels.profiles,revision:channels.revision,can_edit}
}
export function registerCustomSalesChannelRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess}){
 const route='/api/custom-workspace/contacts/:uid/channels'
 const handle=write=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  if(Object.keys(req.query).length)invalid()
  const tenant=req.tenant.id,member=req.member.id,uid=req.params.uid
  const result=access.withSalesChannelsAccess(tenant,member,()=>freshWorker(req),(_a,actorUid)=>tx(()=>{
   const a=effectiveWorkspaceAccess(access,tenant,member)
   if(!a)fail('custom_access_forbidden',403)
   const scoped=permissions=>contactForChannelAccess(access,tenant,member,a,uid,permissions)
   const id=scoped(write?edit:read)
   let can_edit=write
   if(!write){
    try{scoped(edit);can_edit=true}catch(e){if(e.status!==403&&e.status!==404)throw e}
   }
   const before=snapshot(id,uid,can_edit)
   if(!write)return before
   const b=body(req.body)
   if(b.revision!==before.revision)fail('custom_contact_channels_stale',409)
   const socialChanged=JSON.stringify(before.profiles)!==JSON.stringify(b.profiles)
   const addressChanged=before.email!==b.email||before.phone!==b.phone
   if(socialChanged)saveContactChannels(id,{revision:b.revision,profiles:b.profiles})
   if(addressChanged)run('UPDATE contacts SET email=?,phone=?,updated_at=? WHERE id=?',b.email,b.phone,now(),id)
   if(socialChanged||addressChanged)logActivity('contact','Каналы связи изменены сотрудником '+member+' ('+actorUid+')',{contact_id:id})
   return snapshot(id,uid,true)
  }))
  res.json(result)
 })
 app.get(route,handle(false))
 app.put(route,handle(true))
}
