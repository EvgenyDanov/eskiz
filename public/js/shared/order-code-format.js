export const unifiedOrderCodePattern=/^E(?:[0-9A-HJKMNP-TV-Z]{22}|[0-9A-HJKMNP-TV-Z]{31}[048CGMRW])$/
export const normalizeUnifiedOrderCode=value=>{
 if(typeof value!=='string'||value.length>60)return null
 const normalized=value.trim().toUpperCase().replace(/[ -]/g,'')
 return unifiedOrderCodePattern.test(normalized)?normalized:null
}
export const unifiedOrderCodeGroups=value=>{
 if(!unifiedOrderCodePattern.test(value))return []
 const chunks=[],first=value.length%4
 if(first)chunks.push(value.slice(0,first))
 for(let i=first;i<value.length;i+=4)chunks.push(value.slice(i,i+4))
 return chunks
}
export const groupUnifiedOrderCode=value=>unifiedOrderCodePattern.test(value)?unifiedOrderCodeGroups(value).join(' '):value
export const normalizeOrderSuffix=value=>{
 if(typeof value!=='string'||value.length>16||!/^[0-9A-Za-z -]+$/.test(value))return null
 const s=value.toUpperCase().replace(/[ -]/g,'').replace(/O/g,'0').replace(/[IL]/g,'1')
 return /^[0-9A-HJKMNP-TV-Z]{4}$/.test(s)?s:null
}
