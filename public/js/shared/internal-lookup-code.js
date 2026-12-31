import {unifiedOrderCodePattern,normalizeUnifiedOrderCode} from './order-code-format.js'
// Shared parser: never fetch or navigate a URL supplied by a scanner. Internal
// route syntax is recognized before any entity lookup, and only the reference
// is sent to the server. Public customer bearers are never accepted.
export const lookupUid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)
const validNumber=v=>/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v))
const error=code=>({error:code})
function originOf(raw){try{const u=new URL(raw);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)return null;return u.origin}catch{return null}}
export function parseInternalLookup(input,{origins=[],tenant=null}={}){
 if(typeof input!=='string'||input.length>512||/[\u0000-\u001f\u007f]/.test(input))return error('lookup_invalid')
 const raw=input.trim();if(!raw)return error('lookup_invalid')
 let hash=null
 if(/^https?:\/\//i.test(raw)){
  const publicRoot=/^([Hh][Tt][Tt][Pp][Ss]?:\/\/[^\s/?#\\]+)\/(E(?:[0-9A-HJKMNP-TV-Z]{22}|[0-9A-HJKMNP-TV-Z]{31}[048CGMRW]))$/.exec(raw)
  if(publicRoot){
   if(!originOf(publicRoot[1])||!origins.map(originOf).includes(originOf(publicRoot[1])))return error('lookup_origin')
   return {type:'unified',value:publicRoot[2]}
  }
  // Match exact canonical origin + SPA hash; URL normalisation must not turn
  // dot segments, credentials, encoded paths or extra query parameters into a match.
  const m=/^(https?:\/\/[^\s/?#\\]+)\/(#\/[^\s]+)$/i.exec(raw)
  if(!m||!originOf(m[1]))return error('lookup_link')
  if(!origins.map(originOf).includes(originOf(m[1])))return error('lookup_origin')
  hash=m[2]
 }else if(raw.startsWith('#/')) hash=raw
 else if(raw.startsWith('/#/' )) hash=raw.slice(1)
 if(hash){
  const found=/^#\/(production\/jobs|jobs|work-order\/job|handling-units|handling-groups|storage|quarantine|warehouse-picks|warehouse-transfers)\/([a-z0-9-]+)(?:\?shop=([a-zA-Z0-9_-]{1,81}))?$/.exec(hash)
  if(!found)return error('lookup_link')
  const [,route,id,shop]=found
  if(shop&&tenant!==null&&shop!==tenant)return error('lookup_shop')
  if(['production/jobs','jobs','work-order/job'].includes(route)){
   if(!validNumber(id))return error('lookup_link')
   // A local numeric job ID isn't a business code. Old labels that don't
   // identify their tenant must be looked up by the human order number.
   if(!shop)return error('lookup_unscoped_order')
   return {type:'id',entity:'order',id:Number(id),shop,canonical:'#/production/jobs/'+id+'?shop='+shop}
  }
  if(!lookupUid(id)||route==='handling-groups'&&!shop)return error('lookup_link')
  const entity=({'handling-units':'handling','handling-groups':'handling_group','storage':'cell','quarantine':'defect','warehouse-picks':'picking','warehouse-transfers':'transfer'})[route]
  return {type:'id',entity,id,shop:shop??null,canonical:'#/'+route+'/'+id+(shop?'?shop='+shop:'')}
 }
 if(raw.startsWith('eskiz:hu:')){
  const id=raw.slice(9);return lookupUid(id)?{type:'id',entity:'handling',id,shop:null,canonical:'#/handling-units/'+id}:error('lookup_link')
 }
 // Never interpret slash-first paths, schemes, fragments or URL queries as
 // business codes. Internal path codes such as "WH / Rack / 01" remain valid.
 if(raw.length>160||raw.startsWith('/')||/^[a-z][a-z0-9+.-]*:/i.test(raw)||/[#?\\]/.test(raw))return error('lookup_link')
 const unified=normalizeUnifiedOrderCode(raw);if(unified)return {type:'unified',value:unified}
 return {type:'human',value:raw}
}
