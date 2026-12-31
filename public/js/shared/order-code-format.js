export const unifiedOrderCodePattern=/^E(?:[0-9A-HJKMNP-TV-Z]{22}|[0-9A-HJKMNP-TV-Z]{31}[048CGMRW])$/
export const normalizeUnifiedOrderCode=value=>{
 if(typeof value!=='string'||value.length>60)return null
 const normalized=value.trim().toUpperCase().replace(/[ -]/g,'')
 return unifiedOrderCodePattern.test(normalized)?normalized:null
}
export const groupUnifiedOrderCode=value=>unifiedOrderCodePattern.test(value)?(value.match(/.{1,4}/g)||[]).join(' '):value
