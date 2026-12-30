// Presentation conversion only. Storage, pricing engines, PNG DPI, carrier APIs stay canonical.
// Lengths in inches, areas in square inches, weights in ounces, and rates per canonical unit.
import { getLanguage, t } from '../i18n.js'
import { isRussianLocale, isLocale } from './format.js'

export const CM_PER_INCH=2.54
export const SQ_CM_PER_SQ_INCH=CM_PER_INCH ** 2
export const KG_PER_OUNCE=0.028349523125
export const INCHES_PER_METRE=100 / CM_PER_INCH

export function measurementMode({locale,language}={}) {
  return isRussianLocale(locale)||language==='ru'?'metric':'imperial'
}
const factors={length:CM_PER_INCH,area:SQ_CM_PER_SQ_INCH,weight:KG_PER_OUNCE,linearRate:INCHES_PER_METRE,areaRate:1/SQ_CM_PER_SQ_INCH}
const factor=(mode,kind)=>mode==='metric'?(factors[kind]??1):1
const convert=(value,scale)=>{
  if(value===null||value===undefined||value==='')return value
  const n=Number(value)
  return Number.isFinite(n)?n*scale:NaN
}
const inverse=(v,scale)=>{
  if(v===null||v===undefined||v==='')return v
  const n=Number(v)/scale
  return Number.isFinite(n)?Number(n.toPrecision(15)):NaN
}
export const lengthToDisplay=(v,mode)=>convert(v,factor(mode,'length'))
export const lengthFromDisplay=(v,mode)=>inverse(v,factor(mode,'length'))
export const areaToDisplay=(v,mode)=>convert(v,factor(mode,'area'))
export const areaFromDisplay=(v,mode)=>inverse(v,factor(mode,'area'))
export const weightToDisplay=(v,mode)=>convert(v,factor(mode,'weight'))
export const weightFromDisplay=(v,mode)=>inverse(v,factor(mode,'weight'))
export const rateToDisplay=(v,mode,kind='linearRate')=>convert(v,factor(mode,kind))
export const rateFromDisplay=(v,mode,kind='linearRate')=>inverse(v,factor(mode,kind))

// Keep blank fields blank. Round only presentation noise from floating-point arithmetic;
// when an unchanged existing field is saved, preserve the original canonical value exactly.
export function unitInput(v,mode,kind='length') {
  if(v===null||v===undefined||v==='')return ''
  const n=convert(v,factor(mode,kind))
  return Number.isFinite(n)?String(Number(n.toPrecision(15))):''
}
export function readUnitInput(raw,mode,kind='length',original=undefined) {
  if(raw===null||raw===undefined||String(raw).trim()==='')return ''
  if(original!==undefined&&String(raw)===unitInput(original,mode,kind))return original
  return inverse(String(raw).trim().replace(',','.'),factor(mode,kind))
}
export function unitsFor({locale,language=getLanguage()}={}) {
  const mode=measurementMode({locale,language}), metric=mode==='metric'
  const numberLocale=isLocale(locale)?locale:language==='ru'?'ru-RU':'en-US'
  const unit=(kind='length')=>{
    if(metric)return {length:language==='ru'?'см':'cm',area:language==='ru'?'см²':'cm²',weight:language==='ru'?'кг':'kg',linearRate:language==='ru'?'пог. м':'m',areaRate:language==='ru'?'см²':'cm²'}[kind]||''
    return {length:language==='ru'?'дюйм':'in',area:language==='ru'?'дюйм²':'in²',weight:language==='ru'?'унц.':'oz',linearRate:language==='ru'?'дюйм':'in',areaRate:language==='ru'?'дюйм²':'in²'}[kind]||''
  }
  const input=(v,kind='length')=>unitInput(v,mode,kind)
  const read=(raw,kind='length',original)=>readUnitInput(raw,mode,kind,original)
  const number=(v,kind='length',digits=2)=>{
    const n=convert(v,factor(mode,kind))
    if(n===null||n===undefined||n===''||!Number.isFinite(n))return ''
    return new Intl.NumberFormat(numberLocale,{maximumFractionDigits:digits,useGrouping:false}).format(n)
  }
  const show=(v,kind='length',digits=2)=>{const a=number(v,kind,digits);return a===''?'':a+' '+unit(kind)}
  const size=(w,h)=>number(w)+' × '+number(h)+' '+unit('length')
  const label=(key,fallback,kind='length')=>t(key,fallback,{unit:unit(kind)})
  return Object.freeze({mode,metric,unit,input,read,number,show,size,label})
}

// An explicit metric suffix applies to the pair (30×40 cm, 300×400 mm).
// If both dimensions carry units, each is converted individually. Do not guess unstated units.
export function parseExplicitMetricArea(text) {
  const match=String(text||'').match(/(?<![\d.,])(\d{1,4}(?:[.,]\d+)?)\s*(cm|mm|см|мм)?\s*[xх×]\s*(\d{1,4}(?:[.,]\d+)?)\s*(cm|mm|см|мм)(?![\p{L}])/iu)
  if(!match)return null
  const cm=(n,unit)=>Number(n.replace(',','.'))*(/^(mm|мм)$/i.test(unit)?0.1:1)
  const w=cm(match[1],match[2]||match[4]),h=cm(match[3],match[4])
  return w>0&&h>0&&Number.isFinite(w*h)?areaFromDisplay(w*h,'metric'):null
}
