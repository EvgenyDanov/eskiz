import {catalogTrust} from './module-catalog.mjs'
// PayKeeper JSON API. No redirect, no caller-supplied path, credentials only over verified TLS.
import https from 'node:https'
import dns from 'node:dns/promises'
import {isIP} from 'node:net'
import {createHash,timingSafeEqual} from 'node:crypto'
import {pinnedLookupFor} from './webhook.mjs'
export const paykeeperOrigin=v=>{
 if(typeof v!=='string'||!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.server\.paykeeper\.ru\/?$/.test(v))return null
 return new URL(v).origin
}
const bad=()=>{throw Error('PayKeeper response not verified')}
const id=v=>typeof v==='string'&&/^[0-9]{1,32}$/.test(v)
const dec=v=>typeof v==='string'&&/^(?:0|[1-9][0-9]{0,9})\.[0-9]{2}$/.test(v)?Number(v.replace('.','')):null
const exactMoney=n=>`${Math.floor(n/100)}.${String(n%100).padStart(2,'0')}`
// Limit to ordinary public IPv4; rejecting IPv6 in this first transport avoids transition ranges.
export const publicIp=v=>{if(isIP(v)!==4)return false;const [a,b,c]=v.split('.').map(Number);return a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0||b===2||b===88&&c===99))&&!(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113)}
export const paymentLink=(origin,invoiceId)=>{if(!paykeeperOrigin(origin)||!id(invoiceId))bad();return `${origin}/bill/${invoiceId}/`}
export function readPaykeeperConfig(tenant,env=process.env){
 // The installation's server administrator pins the merchant to exactly one real tenant id
 // and slug, so a separate tenant owner cannot enable another merchant's credentials.
 const origin=paykeeperOrigin(env.ESKIZ_PAYKEEPER_ORIGIN),user=env.ESKIZ_PAYKEEPER_USER,password=env.ESKIZ_PAYKEEPER_PASSWORD,secret=env.ESKIZ_PAYKEEPER_WEBHOOK_SECRET
 if(!tenant||String(tenant.id)!==env.ESKIZ_PAYKEEPER_TENANT||tenant.slug!==env.ESKIZ_PAYKEEPER_SLUG||env.PSC_AUTH!=='1'||!origin||typeof user!=='string'||!user.length||user.length>200||/[:\x00-\x1f\x7f]/.test(user)||typeof password!=='string'||!password.length||password.length>500||/[\x00-\x1f\x7f]/.test(password)||!(env.ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL==='2'||env.ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL==='1'&&catalogTrust(env).mode==='builtin'))return null
 return {origin,user,password,secret:typeof secret==='string'&&secret.length>=24&&secret.length<=500&&!/[\x00-\x1f\x7f]/.test(secret)?secret:null, merchant:createHash('sha256').update(JSON.stringify([origin,user])).digest('hex')}
}
export async function paykeeperRequest(config,method,path,fields,{resolver=dns,request=https.request,timeoutMs=8000}={}){
 const origin=paykeeperOrigin(config?.origin)
 if(!origin||!['GET','POST'].includes(method)||!(path==='/info/settings/token/'||path==='/change/invoice/preview/'||/^\/info\/(invoice|payments)\/byid\/\?id=[0-9]{1,32}$/.test(path)))bad()
 if((method==='POST')!==(path==='/change/invoice/preview/'))bad()
 const hostname=new URL(origin).hostname,body=fields?new URLSearchParams(fields).toString():null
 let timer
 try{
 const ips=await Promise.race([resolver.lookup(hostname,{family:4,all:true}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),timeoutMs);timer.unref?.()})])
 clearTimeout(timer)
 if(!Array.isArray(ips)||!ips.length||ips.some(r=>!publicIp(r.address)))bad()
 return await new Promise((resolve,reject)=>{
  const headers={Authorization:'Basic '+Buffer.from(`${config.user}:${config.password}`).toString('base64'),Accept:'application/json','User-Agent':'Eskiz-PayKeeper/1'}
  if(body!==null){headers['Content-Type']='application/x-www-form-urlencoded';headers['Content-Length']=Buffer.byteLength(body)}
  const req=request({hostname,servername:hostname,port:443,protocol:'https:',method,path,headers,lookup:pinnedLookupFor(ips[0].address),family:4,agent:false,rejectUnauthorized:true},res=>{
   if(res.statusCode!==200){res.destroy();reject(Error('PayKeeper HTTP failure'));return}
   let size=0;const chunks=[];res.on('data',chunk=>{size+=chunk.length;if(size>512*1024){res.destroy();reject(Error('PayKeeper response too large'));return}chunks.push(chunk)})
   res.on('error',reject);res.on('aborted',()=>reject(Error('PayKeeper interrupted')));res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))}catch{reject(Error('PayKeeper invalid JSON'))}})
  });req.on('error',reject);timer=setTimeout(()=>req.destroy(Error('PayKeeper timeout')),timeoutMs);timer.unref?.();req.end(body??undefined)
 })
 }finally{clearTimeout(timer)}
}
export function createPaykeeperClient(request=paykeeperRequest){
 const token=async c=>{const x=await request(c,'GET','/info/settings/token/');if(typeof x?.token!=='string'||!x.token.length||x.token.length>512||/[\x00-\x1f\x7f]/.test(x.token))bad();return x.token}
 const createWithToken=async(c,row,t,serviceName='Оплата заказа ЭСКИЗ')=>{const x=await request(c,'POST','/change/invoice/preview/',{pay_amount:exactMoney(row.total_minor),orderid:row.external_order,clientid:row.external_client,service_name:serviceName,token:t});if(!id(x?.invoice_id))bad();return x.invoice_id}
 return {token,createWithToken,test:async c=>{await token(c);return true},
  async create(c,row,beforePost=()=>{}){const t=await token(c);beforePost();return createWithToken(c,row,t)},
  async status(c,row,expectedPayment=null){
   if(!id(row.provider_invoice))bad();let x=await request(c,'GET',`/info/invoice/byid/?id=${row.provider_invoice}`)
   if(Array.isArray(x)){if(x.length!==1)bad();x=x[0]}
   if(x?.id!==row.provider_invoice||x.orderid!==row.external_order||x.clientid!==row.external_client||dec(x.pay_amount)!==row.total_minor)bad()
   if(x.status==='created'||x.status==='sent'){if(x.paymentid!=null||expectedPayment!==null)bad();return {state:'awaiting_payment',payment:null}}
   if(x.status==='expired'){if(x.paymentid!=null||expectedPayment!==null)bad();return {state:'expired',payment:null}}
   if(x.status!=='paid'||!id(x.paymentid)||expectedPayment!==null&&x.paymentid!==expectedPayment)bad()
   let p=await request(c,'GET',`/info/payments/byid/?id=${x.paymentid}`);if(Array.isArray(p)){if(p.length!==1)bad();p=p[0]}
   if(p?.id!==x.paymentid||p.orderid!==row.external_order||p.clientid!==row.external_client||dec(p.pay_amount)!==row.total_minor)bad()
   const refunded=dec(p.refund_amount);if(refunded===null||refunded>row.total_minor)bad()
   if(['success','obtained','stuck'].includes(p.status)&&refunded===0)return {state:'paid',payment:p.id}
   if(p.status==='refunded'&&refunded===row.total_minor)return {state:'refunded',payment:p.id}
   if(p.status==='partially_refunded'&&refunded>0&&refunded<row.total_minor)return {state:'partial_refund',payment:p.id}
   return {state:'unknown',payment:p.id}
  }
 }
}
// The documented callback example normalizes the received sum to exactly two decimals.
const noticeMoney=v=>typeof v==='string'&&/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/.test(v)?Number(v.split('.')[0])*100+Number((v.split('.')[1]||'').padEnd(2,'0')):null
const md5=v=>createHash('md5').update(v).digest('hex')
// Provider's documented legacy signature is MD5; it is only a wake authorization, never payment proof.
export function verifyPaykeeperNotice(body,secret){
 if(!secret||!body||typeof body!=='object'||!id(body.id)||noticeMoney(body.sum)===null||typeof body.clientid!=='string'||!/^eskiz-c-[a-f0-9]{32}$/.test(body.clientid)||typeof body.orderid!=='string'||!/^eskiz-o-[a-f0-9]{32}$/.test(body.orderid)||typeof body.key!=='string'||!/^[a-f0-9]{32}$/.test(body.key))return null
 const amount=noticeMoney(body.sum),expected=md5(body.id+exactMoney(amount)+body.clientid+body.orderid+secret)
 if(!timingSafeEqual(Buffer.from(expected),Buffer.from(body.key)))return null
 return {payment:body.id,amount,client:body.clientid,order:body.orderid,ack:'OK '+md5(body.id+secret)}
}
