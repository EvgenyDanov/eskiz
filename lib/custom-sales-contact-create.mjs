import {createHash} from 'node:crypto'
import {get,run,tx,now,logActivity} from './db.mjs'
import {postalPatch} from './addresses.mjs'
import {billingDefaults} from './billing-recipients.mjs'
import {paymentTerm} from './payment-terms.mjs'
import {assignCreatedSalesContact,projectCreatedSalesContact} from './custom-sales-contacts.mjs'
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_contact_create_invalid')
const field=(v,required=false)=>{
 if(typeof v!=='string'||/[\u0000-\u001f\u007f\u2028\u2029<>]/.test(v)||v.length>120)invalid()
 const value=v.trim()
 if(required&&!value)invalid()
 return value
}
function normalizeInput(b){
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['request_id','name','company'].includes(k))||
 typeof b.request_id!=='string'||!/^[A-Za-z0-9._:-]{16,120}$/.test(b.request_id)||!Object.hasOwn(b,'name'))invalid()
 return {request_id:b.request_id,name:field(b.name,true),company:Object.hasOwn(b,'company')?field(b.company):''}
}
// Same contacts table and exact fixed defaults as the manual legacy contact insert. The
// restricted path deliberately does NOT call fireAuto/emitContactCreated or an outbound hook.
// It cannot supply any email, phone, postal, billing, tax, payment-term or other optional fields.
function insertBaseContact({name,company}){
 const postal=postalPatch({}),billing=billingDefaults({}),term=paymentTerm('net_15'),time=now()
 return Number(run('INSERT INTO contacts (name,email,phone,company,notes,tags,tax_exempt,tax_exempt_id,billing_address,shipping_address,billing_mode,billing_name,billing_email,payment_term,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  name,'','',company,'','',0,'',postal.billing_address,postal.shipping_address,billing.billing_mode,billing.billing_name,billing.billing_email,term,time,time).lastInsertRowid)
}
export function registerCustomSalesContactCreateRoutes(app,{access,create}){
 app.post('/api/custom-workspace/contacts',create((req,a,accountUid)=>{
  if(Object.keys(req.query).length)invalid()
  const b=normalizeInput(req.body),tenant=req.tenant.id,member=req.member.id
  const fingerprint=createHash('sha256').update(JSON.stringify([b.name,b.company])).digest('hex')
  return tx(()=>{
   const prior=get('SELECT * FROM custom_sales_contact_creations WHERE request_id=?',b.request_id)
   if(prior){
    if(prior.member_uid!==accountUid||prior.member_id!==member||prior.fingerprint!==fingerprint)fail('custom_contact_create_conflict',409)
    let contact
    try{contact=projectCreatedSalesContact(access,tenant,member,a,prior.contact_uid)}
    catch(e){if(e.code==='custom_contact_missing')fail('custom_contact_create_conflict',409);throw e}
    return {status:200,body:{contact,replayed:true}}
   }
   const id=insertBaseContact(b)
   if(!Number.isSafeInteger(id)||id<1)fail('custom_contact_create_conflict',409)
   const contact_uid=assignCreatedSalesContact(id,{id:member,uid:accountUid,name:req.member.name})
   run('INSERT INTO custom_sales_contact_creations(request_id,member_id,member_uid,contact_uid,fingerprint,created_at) VALUES(?,?,?,?,?,?)',
    b.request_id,member,accountUid,contact_uid,fingerprint,now())
   logActivity('contact','Создан контрагент — '+b.name,{contact_id:id})
   const contact=projectCreatedSalesContact(access,tenant,member,a,contact_uid)
   return {status:201,body:{contact,replayed:false}}
  })
 }))
}
