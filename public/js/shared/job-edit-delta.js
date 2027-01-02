// Keep the form's opening values as the editing baseline. Another teammate may change a job
// while this dialog is open; sending every prefilled field would write those newer values back.
const TEXT_FIELDS = ['title', 'decoration', 'quantities', 'garment', 'due_date', 'assigned_to', 'shipping_address', 'notes']

export function changedJobFields(original, form) {
  const changed = {}
  for (const key of TEXT_FIELDS) {
    const before = String(original?.[key] ?? (key === 'decoration' ? 'Screen Print' : ''))
    const after = String(form[key] ?? '')
    if (after !== before) changed[key] = form[key]
  }
  if (Boolean(form.rush) !== Boolean(original?.rush)) changed.rush = Boolean(form.rush)
  return changed
}

export const JOB_HEADER_FIELDS=Object.freeze([...TEXT_FIELDS,'rush'])
export const headerValue=(row,key)=>key==='rush'?Boolean(row?.rush):row?.[key]??null
export function jobHeaderBase(original,payload){
 return Object.fromEntries(JOB_HEADER_FIELDS.filter(k=>Object.hasOwn(payload,k)).map(k=>[k,headerValue(original,k)]))
}
export function jobHeaderPayload(original,form){
 const payload=changedJobFields(original,form)
 return Object.keys(payload).length?{...payload,header_base:jobHeaderBase(original,payload)}:payload
}
export function withoutJobHeaderFields(payload,removed){
 const result={...payload}
 for(const field of removed)delete result[field]
 if(result.header_base){result.header_base={...result.header_base};for(const field of removed)delete result.header_base[field]}
 return result
}
