// Pure arithmetic for exact commercial amounts printed in ordinary paper UPD.
const currentVAT=new Set([5,7,10,22])
const okei={piece:'796',meter:'006',square_meter:'055',kg:'166',hour:'356',set:'839',service:'—'}
const quant=v=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=100000&&Math.abs(v*1000-Math.round(v*1000))<0.00001
const half=(n,d)=>(2n*n+d)/(2n*d)
const sum=(a,k)=>a.reduce((s,r)=>s+r[k],0)

// Convert verified invoice rows to the official net-price/net/tax/gross columns.
// In an inclusive invoice the printed rounded net unit price is NOT used again
// to multiply quantity: the immutable directly computed gross and net lines win.
export function paperUpdRows(p){
 if(!p||!Array.isArray(p.rows)||!p.rows.length||!['none','included','exclusive'].includes(p.tax_mode)||p.tax_mode==='none'&&p.tax_rate!==0||p.tax_mode!=='none'&&!currentVAT.has(p.tax_rate))return null
 const out=[]
 for(const row of p.rows){
  if(!Object.hasOwn(okei,row.unit)||!quant(row.planned_qty)||!Number.isSafeInteger(row.price_minor)||row.price_minor<=0||!Number.isSafeInteger(row.amount_minor)||row.amount_minor<=0)return null
  const rate=BigInt(p.tax_rate),x=BigInt(row.amount_minor),gross=p.tax_mode==='included'?row.amount_minor:null
  let tax,net,unitPrice,total
  if(p.tax_mode==='included'){
   tax=row.tax_minor;net=row.net_minor;total=gross
   if(!Number.isSafeInteger(tax)||tax<0||!Number.isSafeInteger(net)||net<0||tax+net!==gross||tax!==Number(half(x*rate,100n+rate)))return null
   unitPrice=Number(half(BigInt(row.price_minor)*100n,100n+rate))
  }else{
   net=row.amount_minor;tax=p.tax_mode==='exclusive'?Number(half(x*rate,100n)):0;total=net+tax;unitPrice=row.price_minor
  }
  if(![tax,net,total,unitPrice].every(Number.isSafeInteger))return null
  out.push({position:row.position,description:row.description,unit:row.unit,okei:okei[row.unit],qty:row.planned_qty,price_minor:unitPrice,net_minor:net,tax_minor:tax,total_minor:total})
 }
 if(sum(out,'net_minor')!==p.subtotal_minor||sum(out,'tax_minor')!==p.tax_minor||sum(out,'total_minor')!==p.total_minor)return null
 return out
}
