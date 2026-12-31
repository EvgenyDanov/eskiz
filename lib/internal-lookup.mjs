import {groupCode} from './handling-groups.mjs'
import {all,get} from './db.mjs'
import {parseInternalLookup,lookupUid} from '../public/js/shared/internal-lookup-code.js'
const MAX=20
const fail=(code,status=400)=>{throw Object.assign(Error('Internal reference could not be resolved.'),{code,status})}
// Deliberately minimal operational identifiers. Never join customer, price,
// artwork, delivery, tracking or public bearer columns.
const orderCard=(r,ctx)=>({kind:'order',code:r.job_number,label:String(r.title??'').slice(0,200),href:ctx.manager?'#/work-order/job/'+r.id:'#/production/jobs/'+r.id+'?shop='+encodeURIComponent(ctx.tenant)})
const cellCard=r=>({kind:'cell',code:r.path,label:r.name,href:'#/storage/'+r.uid})
const groupCard=(r,ctx)=>({kind:'handling_group',code:groupCode(r.id),label:r.job_number,href:'#/handling-groups/'+r.uid+'?shop='+encodeURIComponent(ctx.tenant)})
const huCard=r=>({kind:'handling',code:r.display_code,label:r.sku,href:'#/handling-units/'+r.id})
const defectCard=r=>({kind:'defect',code:'DEF-'+String(r.id).padStart(6,'0'),label:r.sku,href:'#/quarantine/'+r.uid})
const transferCard=r=>({kind:'transfer',code:'TRF-'+String(r.id).padStart(6,'0'),label:r.sku,href:'#/warehouse-transfers/'+r.uid})
const transferSql='SELECT t.id,t.uid,t.sku FROM warehouse_transfer_current t'
const pickCard=r=>({kind:'picking',code:r.job_number,label:r.sku,href:'#/warehouse-picks/'+r.uid})
const pickSql='SELECT t.uid,d.job_number,d.sku FROM picking_current t JOIN production_demands d ON d.id=t.demand_id'
const defectSql='SELECT r.id,r.uid,v.sku FROM quarantine_reports r JOIN inventory_variants v ON v.id=r.variant_id'
const scope=(ctx,col)=>ctx.active?ctx.manager?['',[]]:[' AND '+col+'=?',[ctx.actorId]]:null
const lookupOrderId=(id,ctx)=>{const r=get('SELECT id,job_number,title FROM jobs WHERE id=?',id);return r?orderCard(r,ctx):null}
const lookupCellId=id=>{const r=get("SELECT uid,path,name FROM storage_locations WHERE uid=? AND kind='bin'",id);return r?cellCard(r):null}
const lookupHuId=(id,ctx)=>{if(!ctx.manager)return null;const r=get('SELECT id,display_code,sku FROM handling_units WHERE id=?',id);return r?huCard(r):null}
function lookupDefectId(id,ctx){const s=scope(ctx,'r.reported_by');if(!s)return null;const r=get(defectSql+' WHERE r.uid=?'+s[0],id,...s[1]);return r?defectCard(r):null}
function lookupPickId(id,ctx){const s=scope(ctx,'t.assigned_id');if(!s)return null;const r=get(pickSql+' WHERE t.uid=?'+s[0],id,...s[1]);return r?pickCard(r):null}
function lookupTransferId(id,ctx){const s=scope(ctx,'t.receiver_id');if(!s)return null;const r=get(transferSql+' WHERE t.uid=?'+s[0],id,...s[1]);return r?transferCard(r):null}
const lookupGroupId=(id,ctx)=>{if(!ctx.manager)return null;const r=get('SELECT id,uid,job_number FROM handling_groups WHERE uid=?',id);return r?groupCard(r,ctx):null}
function byId(ref,ctx){switch(ref.entity){case'order':return lookupOrderId(ref.id,ctx);case'cell':return lookupCellId(ref.id);case'handling':return lookupHuId(ref.id,ctx);case'handling_group':return lookupGroupId(ref.id,ctx);case'defect':return lookupDefectId(ref.id,ctx);case'picking':return lookupPickId(ref.id,ctx);case'transfer':return lookupTransferId(ref.id,ctx);default:return null}}
export function internalLookup(raw,ctx){
 const ref=parseInternalLookup(raw,ctx);if(ref.error)fail(ref.error,ref.error==='lookup_shop'?403:400)
 if(ref.type==='unified')fail('lookup_link')
 if(ref.type==='id'){const found=byId(ref,ctx);return {matches:found?[found]:[],truncated:false}}
 const code=ref.value,key=code.normalize('NFKC').toLowerCase(),out=[]
 const add=(rows,project)=>out.push(...rows.map(project))
 add(all('SELECT id,job_number,title FROM jobs WHERE upper(job_number)=upper(?) ORDER BY id LIMIT ?',code,MAX+1),r=>orderCard(r,ctx))
 if(ctx.manager){add(all('SELECT id,display_code,sku FROM handling_units WHERE code_key=? LIMIT ?',key,MAX+1),huCard);const group=/^GRP-([0-9]{6,16})$/i.exec(code);if(group&&Number.isSafeInteger(Number(group[1]))&&Number(group[1])>0&&groupCode(Number(group[1]))===code.toUpperCase())add(all('SELECT id,uid,job_number FROM handling_groups WHERE id=? LIMIT 1',Number(group[1])),r=>groupCard(r,ctx))}
 add(all("SELECT uid,path,name FROM storage_locations WHERE kind='bin' AND (path=? OR code_key=?) ORDER BY path,uid LIMIT ?",code,key,MAX+1),cellCard)
 const df=/^DEF-([0-9]{6,16})$/i.exec(code),s=scope(ctx,'r.reported_by')
 if(df&&s){const n=Number(df[1]);if(Number.isSafeInteger(n)&&n>0&&code.toUpperCase()==='DEF-'+String(n).padStart(6,'0'))add(all(defectSql+' WHERE r.id=?'+s[0]+' LIMIT ?',n,...s[1],1),defectCard)}
 const tr=/^TRF-([0-9]{6,16})$/i.exec(code),ts=scope(ctx,'t.receiver_id')
 if(tr&&ts){const n=Number(tr[1]);if(Number.isSafeInteger(n)&&n>0&&code.toUpperCase()==='TRF-'+String(n).padStart(6,'0'))add(all(transferSql+' WHERE t.id=?'+ts[0]+' LIMIT ?',n,...ts[1],1),transferCard)}
 // A raw UUID may be typed or pasted from an existing internal label. It is
 // looked up in each permitted entity table, never guessed or auto-selected.
 if(lookupUid(code))for(const entity of ['cell','handling','handling_group','defect','picking','transfer']){
  const card=byId({entity,id:code},ctx);if(card)out.push(card)
 }
 const unique=[...new Map(out.map(x=>[x.kind+'|'+x.href,x])).values()]
 return {matches:unique.slice(0,MAX),truncated:unique.length>MAX}
}
// Existing floor mode accepts a numeric alias explicitly. For compatibility
// it may still look up JOB-<digits> but refuses conflicting literal/job-code
// matches and noncanonical links. The new unified screen does not use aliases.
export function legacyFloorJob(raw,ctx){
 const ref=parseInternalLookup(raw,ctx);if(ref.error)fail(ref.error,ref.error==='lookup_shop'?403:400)
 if(ref.type==='unified')fail('lookup_link')
 if(ref.type==='id')return ref.entity==='order'?get('SELECT * FROM jobs WHERE id=?',ref.id):null
 const alias=/^(?:job[-\s_]?)?(\d{1,10})$/i.exec(ref.value)
 const values=[ref.value,...(alias?['JOB-'+alias[1]]:[])]
 const found=new Map()
 for(const value of values)for(const r of all('SELECT * FROM jobs WHERE upper(job_number)=upper(?) ORDER BY id LIMIT 2',value))found.set(r.id,r)
 if(found.size>1)fail('lookup_ambiguous',409)
 return found.values().next().value??null
}
