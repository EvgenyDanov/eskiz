// EasyPost uses ounces/inches; conversions belong exclusively at the UI boundary.
import { unitsFor, weightFromDisplay } from './units.js'
import { t, localizeErrorMessage } from '../i18n.js'
export const dimensions = ['length','width','height']
const canonicalKeys = ['weight_lb','weight_oz',...dimensions]
export function parcelEditor(locale, language) {
  const u=unitsFor({locale,language})
  const keys=u.metric?['weight_kg',...dimensions]:canonicalKeys
  const num=v=>Number(v)||0
  const compact=(v,kind)=>v?u.number(v,kind,kind==='weight'?3:3):''
  const fields=(p={})=>u.metric ? {weight_kg:compact(num(p.weight_lb)*16+num(p.weight_oz),'weight'),...Object.fromEntries(dimensions.map(k=>[k,compact(num(p[k]),'length')]))} : Object.fromEntries(keys.map(k=>[k,p[k]||'']))
  function read(values, original={}) {
    if(!u.metric)return Object.fromEntries(keys.map(k=>[k,values[k]??'']))
    const baseline=fields(original), result={}
    function numeric(value) {
      const raw=String(value??'').trim()
      if(!raw)return 0
      if(!/^\d+(?:[.,]\d+)?$/.test(raw)&&!/^([.,]\d+)$/.test(raw))throw Error(t('shared-extra.shipping-labels.metric-invalid','Enter a non-negative number using a decimal point or comma.'))
      const x=Number(raw.replace(',','.'))
      if(!Number.isFinite(x))throw Error(t('shared-extra.shipping-labels.metric-invalid','Enter a non-negative number using a decimal point or comma.'))
      return x
    }
    if(String(values.weight_kg??'')===String(baseline.weight_kg)) {result.weight_lb=original.weight_lb||'';result.weight_oz=original.weight_oz||''}
    else {
      const oz=Math.round(weightFromDisplay(numeric(values.weight_kg),u.mode)*10)/10
      if(!Number.isFinite(oz))throw Error(t('shared-extra.shipping-labels.metric-invalid','Enter a non-negative number using a decimal point or comma.'))
      // Split before serializing: the setup API stores whole and fractional pounds/ounces separately, with at most 15.9 oz.
      result.weight_lb=Math.floor(oz/16);result.weight_oz=Math.round((oz-result.weight_lb*16)*10)/10
    }
    for(const k of dimensions)result[k]=String(values[k]??'')===String(baseline[k])?(original[k]||''):Math.round(u.read(numeric(values[k]),'length')*10)/10
    return result
  }
  return Object.freeze({...u,keys,fields,read})
}

// The server still enforces carrier maxima in canonical units. Translate only known
// application-generated validation messages; never rewrite arbitrary provider text.
export function parcelError(message,units) {
  const text=String(message??'')
  if(!units.metric)return localizeErrorMessage(text)
  const patterns=[[/^Box (\d+) needs a weight\.$/,'needs-weight','Box {box} needs a weight.'],[/^Box (\d+) needs all three dimensions, or none\.$/,'all-dims','Box {box} needs all three dimensions, or none.'],[/^Box (\d+) is over 150 lb, which parcel carriers do not take\.$/,'over-weight','Box {box} exceeds the carrier weight limit ({limit}).',units.show(150*16,'weight',3)],[/^Box (\d+) has a side over 108 inches\.$/,'over-size','Box {box} has a side over {limit}.',units.show(108,'length',2)]]
  for(const [pattern,key,fallback,limit] of patterns) {const match=pattern.exec(text);if(match)return t('shared-extra.shipping-labels.metric-error-'+key,fallback,{box:match[1],limit})}
  return localizeErrorMessage(text)
}
