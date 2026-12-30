/** Encode a CSV cell for general/report/accounting exports. Do not normalize the
 * actual text: NFKC is used solely to recognize dangerous spreadsheet prefixes.
 * Match the warehouse CSV guard (including invisible characters) but retain a
 * plain ASCII negative numeric shape, as credits/discounts must remain numeric. */
const PLAIN_NEGATIVE_NUMBER = /^-\d+(\.\d+)?([eE][-+]?\d+)?$/
export function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v)
  const normalized = s.normalize('NFKC')
  const dangerous = /^[\p{White_Space}\p{Cc}\p{Cf}]*[=+\-@]/u.test(normalized) || /^[\p{Cc}\p{Cf}]/u.test(s)
  if (dangerous && !PLAIN_NEGATIVE_NUMBER.test(s)) s = `'${s}`
  // Both LF and lone CR are record delimiters and must remain inside a quoted field.
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
