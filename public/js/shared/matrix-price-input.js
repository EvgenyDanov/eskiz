/** A price is a plain decimal with up to two fractional digits, never an expression
 * or a grouped number. A comma or a point is accepted, regardless of browser locale.
 * '' is blank and zero remains a real number. Each matrix API keeps its own
 * semantics (price-book zero clears an override, custom-matrix zero is a price).
 * null means invalid, NOT a price or a request to clear a saved cell. */
export function parseMatrixPrice(value) {
  if(typeof value!=='string')return null
  const text=value.trim()
  if(text==='')return ''
  if(text.length>18||!/^(?:\d+(?:[.,]\d{1,2})?|[.,]\d{1,2})$/.test(text))return null
  const [whole,fraction='']=text.replace(',','.').split('.')
  const cents=BigInt(whole||'0')*100n+BigInt(fraction.padEnd(2,'0'))
  if(cents>BigInt(Number.MAX_SAFE_INTEGER))return null
  const amount=Number(cents)/100
  // The server stores numbers rounded to two decimal places. Reject values that
  // could not survive that exact round-trip, rather than silently changing cents.
  return BigInt(Math.round(amount*100))===cents?amount:null
}
