import {randomBytes} from 'node:crypto'
import {get,run,tx,now} from './db.mjs'

const MAX_PROFILES=20
const fields=new Set(['type','label','identifier','url','primary'])
const hosts={
 vk:new Set(['vk.com','www.vk.com','m.vk.com','vk.ru','www.vk.ru']),
 telegram:new Set(['t.me','telegram.me','www.telegram.me']),
 whatsapp:new Set(['wa.me','api.whatsapp.com'])
}
const types=new Set([...Object.keys(hosts),'other'])
const invalid=(message='Check channel, profile identifier and HTTPS link.')=>{throw Object.assign(Error(message),{status:400,code:'contact_channel_invalid',expose:true})}
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const record=v=>v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v))
const text=(v,max)=>{
 if(typeof v!=='string'||v.length>max||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(v))invalid()
 return v.trim()
}
const accountKey=v=>v.replace(/^@/,'').toLowerCase()
const phone=v=>v.replace(/[+()\s-]/g,'')
function safeUrl(type,raw,identifier){
 const url=text(raw,1000);if(!url)return ''
 if(!/^https:\/\//i.test(url)||/[\s\\]/.test(url)||/%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i.test(url))invalid('Use a valid HTTPS profile URL.')
 let u;try{u=new URL(url)}catch{invalid('Use a valid HTTPS profile URL.')}
 if(u.protocol!=='https:'||u.username||u.password||u.port||!u.hostname.includes('.')||!/[a-z]/i.test(u.hostname)||!/^[a-z0-9.-]+$/.test(u.hostname)||u.hostname.endsWith('.'))invalid('Use an HTTPS account URL with a valid domain and no credentials.')
 const host=u.hostname.toLowerCase(),kind=Object.keys(hosts).find(k=>hosts[k].has(host))
 if(type!=='other'&&kind!==type||type==='other'&&kind)invalid('The link must match the selected social network.')
 if(type==='other')return u.href
 // Known channels accept explicit profile/contact paths, not OAuth, redirectors, or generated
 // messages. One click merely opens the saved URL; no account lookup or external request here.
 if(u.hash)invalid('Use the direct account link without a fragment.')
 let account=''
 if(type==='vk'){
  const direct=/^\/([A-Za-z0-9_.-]{2,100})\/?$/.exec(u.pathname)
  if(direct&&!u.search&&!/^(away(?:\.php)?|login(?:\.php)?|join|oauth|apps|app\d+|settings|feed|im|search|share(?:\.php)?|video|audio|market)$/i.test(direct[1]))account=direct[1]
  else if(u.pathname==='/im'&&[...u.searchParams.keys()].length===1&&/^\d{1,20}$/.test(u.searchParams.get('sel')||''))account='id'+u.searchParams.get('sel')
  else invalid('Use a direct VK profile or community URL.')
 }else if(type==='telegram'){
  const direct=/^\/([A-Za-z][A-Za-z0-9_]{3,63})\/?$/.exec(u.pathname)
  if(!direct||u.search||/^(share|login|proxy|socks|iv|addstickers|addemoji|setlanguage|confirmphone|joinchat|boost)$/i.test(direct[1]))invalid('Use a direct Telegram username URL.')
  account=direct[1]
 }else{
  if(host==='wa.me'&&/^\/\d{7,15}\/?$/.test(u.pathname)&&!u.search)account=u.pathname.replace(/\//g,'')
  else if(host==='api.whatsapp.com'&&u.pathname==='/send'&&[...u.searchParams.keys()].length===1&&/^\d{7,15}$/.test(u.searchParams.get('phone')||''))account=u.searchParams.get('phone')
  else invalid('Use a direct WhatsApp phone link without message text.')
 }
 if(identifier){
  if(type==='whatsapp'&&/^\+?[\d\s()-]+$/.test(identifier)&&phone(identifier)!==account)invalid('The phone number and profile link do not match.')
  if((type==='vk'||type==='telegram')&&/^@[a-z0-9_.-]+$/i.test(identifier)&&accountKey(identifier)!==accountKey(account))invalid('The username and profile link do not match.')
 }
 return u.href
}
export function normalizeContactProfiles(raw){
 if(!Array.isArray(raw)||raw.length>MAX_PROFILES)invalid('Add up to 20 contact channels.')
 const out=[],seen=new Set();let preferred=0
 for(const r of raw){
  if(!record(r)||Object.keys(r).some(k=>!fields.has(k))||!types.has(r.type)||typeof r.primary!=='boolean')invalid()
  const label=text(r.label??'',80),identifier=text(r.identifier??'',160),url=safeUrl(r.type,r.url??'',identifier)
  if(!identifier&&!url||r.type==='other'&&!label||r.type!=='other'&&label)invalid('Specify an identifier or HTTPS link and name any custom channel.')
  if(r.primary&&++preferred>1)invalid('Only one channel can be primary.')
  const duplicateKey=JSON.stringify([r.type,r.type==='other'?label.toLowerCase():'',url||identifier.toLowerCase()])
  if(seen.has(duplicateKey))invalid('Duplicate contact channel.');seen.add(duplicateKey)
  out.push({type:r.type,label,identifier,url,primary:r.primary})
 }
 return out
}
export function contactChannelId(raw){
 const s=String(raw);if(!/^[1-9]\d*$/.test(s)||!Number.isSafeInteger(Number(s)))fail(404,'contact_not_found','Customer not found.')
 return Number(s)
}
export function readContactChannels(id){
 const row=get('SELECT c.revision,c.profiles,c.updated_at FROM contact_channels c JOIN contacts client ON client.id=c.contact_id WHERE c.contact_id=?',id)
 if(!row)fail(404,'contact_not_found','Customer not found.')
 // Validate persisted profiles again before exposing a clickable URL, including after a hand-edited restore.
 const profiles=normalizeContactProfiles(JSON.parse(row.profiles))
 return {revision:row.revision,profiles,updated_at:row.updated_at}
}
export function saveContactChannels(id,body){
 if(!record(body)||Object.keys(body).length!==2||!Object.hasOwn(body,'profiles')||typeof body.revision!=='string'||!/^[0-9a-f]{32}$/.test(body.revision))invalid('Open the current contact channels before editing.')
 const profiles=normalizeContactProfiles(body.profiles)
 return tx(()=>{
  const prev=readContactChannels(id)
  if(prev.revision!==body.revision)fail(409,'contact_channels_stale','These contact channels changed. Reopen them before saving.')
  if(JSON.stringify(prev.profiles)===JSON.stringify(profiles))return prev
  run('UPDATE contact_channels SET revision=?,profiles=?,updated_at=? WHERE contact_id=?',randomBytes(16).toString('hex'),JSON.stringify(profiles),now(),id)
  return readContactChannels(id)
 })
}
