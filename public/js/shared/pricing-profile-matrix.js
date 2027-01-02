/** A view of the existing profile tariff rows. Blank matrix cells do not create rates. */
import {PROFILE_BOUNDS} from './pricing-profile-form.js'
const integer=value=>{
 const s=String(value??'').trim(),n=Number(s)
 return /^\d+$/.test(s)&&Number.isSafeInteger(n)?n:null
}
export function normalizeBand({qty_min,qty_max,open=false},mode){
 const min=integer(qty_min),max=mode==='nearest'?min:open?null:integer(qty_max)
 if(min===null||min<1||min>PROFILE_BOUNDS.quantity||(!open&&mode!=='nearest'&&(max===null||max<min||max>PROFILE_BOUNDS.quantity)))return null
 return {qty_min:String(min),qty_max:max===null?'':String(max),open:mode==='bands'&&max===null}
}
export const bandKey=(band,mode)=>{
 const b=normalizeBand(band,mode)
 return b?JSON.stringify([b.qty_min,mode==='nearest'?'':b.open?'*':b.qty_max]):null
}
const columnKey=(row,screen)=>screen?String(integer(row.forms)??row.forms):row.format_id
export function matrixModel(draft,{formatId='',extraBands=[],extraForms=[]}={}){
 const screen=draft.kind==='screenprint',mode=draft.quantity_mode
 const source=screen?draft.tariffs.filter(r=>r.format_id===formatId):draft.tariffs
 const bands=new Map(),cells=new Map()
 const addBand=b=>{const key=bandKey(b,mode);if(key&&!bands.has(key))bands.set(key,normalizeBand(b,mode));return key}
 for(const b of extraBands)addBand(b)
 const formCounts=new Set(extraForms.map(integer).filter(n=>n!==null&&n>=1&&n<=PROFILE_BOUNDS.forms))
 for(const r of source){const key=addBand(r);if(!key)continue
  if(screen){const n=integer(r.forms);if(n!==null&&n>=1&&n<=PROFILE_BOUNDS.forms)formCounts.add(n)}
  const col=columnKey(r,screen);cells.set(JSON.stringify([key,col]),r)
 }
 const ordered=[...bands].sort((a,b)=>Number(a[1].qty_min)-Number(b[1].qty_min)||(a[1].open?Infinity:Number(a[1].qty_max))-(b[1].open?Infinity:Number(b[1].qty_max))).map(([key,b])=>({...b,key}))
 const columns=screen?[...formCounts].sort((a,b)=>a-b).map(n=>({key:String(n),forms:String(n)})):draft.formats.map(f=>({key:f.id,format:f}))
 return {screen,bands:ordered,columns,cells}
}
export function tariffAt(draft,formatId,forms,band){
 const key=bandKey(band,draft.quantity_mode),screen=draft.kind==='screenprint'
 return draft.tariffs.findIndex(r=>r.format_id===formatId&&(!screen||integer(r.forms)===integer(forms))&&bandKey(r,draft.quantity_mode)===key)
}
export function setMatrixRate(draft,formatId,forms,band,value){
 const normalized=normalizeBand(band,draft.quantity_mode),formCount=integer(forms),screen=draft.kind==='screenprint'
 if(!normalized||!draft.formats.some(f=>f.id===formatId)||screen&&(formCount===null||formCount<1||formCount>PROFILE_BOUNDS.forms))return false
 const i=tariffAt(draft,formatId,forms,normalized),amount=String(value??'').trim()
 if(!amount){if(i>=0)draft.tariffs.splice(i,1);return true}
 if(i>=0){draft.tariffs[i].unit_minor=amount;return true}
 if(draft.tariffs.length>=PROFILE_BOUNDS.tariffs)return false
 draft.tariffs.push({format_id:formatId,...normalized,forms:screen?String(formCount):'',unit_minor:amount});return true
}
