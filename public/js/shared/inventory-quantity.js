/* Exact fixed-point quantities: never treat uncounted stock as zero or round binary decimals. */
export const MAX_MINOR = 1_000_000_000_000
export function parseMinor(value, precision) {
  if (!Number.isInteger(precision) || precision < 0 || precision > 3) return null
  const text = String(value).trim().replace(',', '.')
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null
  const [whole, fraction=''] = text.split('.')
  if (fraction.length > precision || whole.length > 13) return null
  const n = BigInt(whole) * 10n ** BigInt(precision) + BigInt(fraction.padEnd(precision,'0') || '0')
  return n > BigInt(MAX_MINOR) ? null : Number(n)
}
export function minorText(value, precision, separator='.') {
  if (!Number.isSafeInteger(value) || !Number.isInteger(precision) || precision < 0 || precision > 3) return null
  const sign=value<0?'-':'',digits=String(Math.abs(value)).padStart(precision+1,'0')
  if (!precision) return sign+digits
  const fraction=digits.slice(-precision).replace(/0+$/,'')
  return sign+digits.slice(0,-precision)+(fraction?separator+fraction:'')
}
