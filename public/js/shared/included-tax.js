/** Gross-priced direct invoice arithmetic, shared by browser preview and server issue.
 * Quantity is thousandths, currency is hundredths; tax rate is hundredths of one percent.
 * Gross line amounts round half up, then the included tax rounds once on the invoice total.
 * Largest remainder allocates tax cents to lines without guessing or rounding the invoice twice.
 */
const exact=(x,digits,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=max&&Math.abs(x*10**digits-Math.round(x*10**digits))<0.00001
const minor=(x,d)=>BigInt(Math.round(x*10**d))
const halfUp=(n,d)=>(2n*n+d)/(2n*d)
const grossCents=it=>{
 if(!exact(it?.qty,3,100000)||it.qty<=0||!exact(it?.unit_price,2,1e8))throw Error('Invalid gross-priced quantity or unit price')
 return halfUp(minor(it.qty,3)*minor(it.unit_price,2),1000n)
}
const MAX=100000000000n // 1 billion major currency units; cents remain exact JS integers.
const amount=c=>Number(c)/100
export function includedLineGross(it){const gross=grossCents(it);if(gross>MAX)throw Error('Gross line exceeds invoice limit');return amount(gross)}
export function includedTaxTotals(items,rate){
 if(!Array.isArray(items)||!items.length||items.length>50||!exact(rate,2,100)||rate<=0)throw Error('Invalid included tax inputs')
 const rateMinor=minor(rate,2),denominator=10000n+rateMinor
 const gross=items.map(grossCents),grossTotal=gross.reduce((n,x)=>n+x,0n)
 if(grossTotal<=0n||grossTotal>MAX)throw Error('Gross invoice total must be positive and representable')
 const tax=halfUp(grossTotal*rateMinor,denominator)
 const allocated=gross.map(g=>g*rateMinor/denominator)
 const remainders=gross.map((g,index)=>({index,remainder:g*rateMinor%denominator})).sort((a,b)=>a.remainder===b.remainder?a.index-b.index:a.remainder>b.remainder?-1:1)
 let remaining=tax-allocated.reduce((n,v)=>n+v,0n)
 for(const row of remainders){if(remaining===0n)break;allocated[row.index]++;remaining--}
 if(remaining!==0n)throw Error('Included tax allocation did not reconcile')
 return {subtotal:amount(grossTotal-tax),tax:amount(tax),total:amount(grossTotal),lines:gross.map((g,index)=>({gross_amount:amount(g),net_amount:amount(g-allocated[index]),tax_amount:amount(allocated[index])}))}
}
