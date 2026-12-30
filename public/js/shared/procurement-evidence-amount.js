// Supplier document evidence uses the document currency's actual ISO decimal
// places, independent of the shop's pricing/currency configuration.
const supported=new Set(Intl.supportedValuesOf('currency'))
export function evidenceCurrencyPrecision(currency){
 if(typeof currency!=='string'||!supported.has(currency))return null
 const p=new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits
 return Number.isInteger(p)&&p>=0&&p<=3?p:null
}
export const evidenceCurrencies=()=>[...supported].filter(c=>evidenceCurrencyPrecision(c)!==null)
