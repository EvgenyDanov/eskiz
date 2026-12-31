// Parameterized, literal tag matching. '%' and '_' are tag text, never SQL wildcards.
export function contactTagFilter(query = {}, unicode = false) {
  const values = value => {
    const list = value === undefined ? [] : Array.isArray(value) ? value : [value]
    if (list.length > 20) throw new Error('Choose at most 20 tags per filter.')
    if (list.some(v => typeof v !== 'string' || v.length > 200 || /[\u0000-\u001f,]/.test(v)))
      throw new Error('Choose valid customer tags (up to 200 characters, without commas).')
    return [...new Set(list.map(v => v.trim()).filter(Boolean))]
  }
  const include = values(query.tag), exclude = values(query.exclude_tag)
  const mode = query.tag_mode ?? 'all'
  if (!['all','any'].includes(mode)) throw new Error('Tag matching must be all or any.')
  const clauses = [], params = []
  const lower=unicode?'eskiz_contact_lower':'lower'
  const match = `instr(',' || ${lower}(COALESCE(c.tags,'')) || ',', ',' || ${lower}(?) || ',')`
  if (include.length) { clauses.push('(' + include.map(() => match + ' > 0').join(mode === 'any' ? ' OR ' : ' AND ') + ')'); params.push(...include) }
  for (const tag of exclude) { clauses.push(match + ' = 0'); params.push(tag) }
  return { sql: clauses.length ? ' AND ' + clauses.join(' AND ') : '', params }
}

// SQLite's built-in lower() only case-folds ASCII. Register two deterministic
// functions on the actual connection used by the current tenant, without schema or data changes.
const registered = new WeakSet()
export function registerContactSearch(db) {
  if (registered.has(db)) return
  db.function('eskiz_contact_lower', {deterministic:true}, value => String(value??'').toLowerCase())
  db.function('eskiz_contact_digits', {deterministic:true}, value => String(value??'').replace(/[^0-9]/g,''))
  registered.add(db)
}

// One predicate for the screen and its export. Existing name/company/email LIKE
// semantics and literal tag filters are retained; phone search accepts formatted or digit-only queries.
export function contactSearchFilter(query = {}, db) {
  registerContactSearch(db)
  const raw=String(query.q??''), q=`%${raw.toLowerCase()}%`, tags=contactTagFilter(query,true)
  const columns=['name','company','email','phone'].map(col=>`eskiz_contact_lower(COALESCE(c.${col},'')) LIKE ?`)
  const params=columns.map(()=>q)
  const digits=raw.replace(/[^0-9]/g,'')
  if(digits.length>=3 && /^[+()0-9 .-]+$/.test(raw)){
    columns.push("instr(eskiz_contact_digits(c.phone),?)>0")
    params.push(digits)
  }
  return {sql:'('+columns.join(' OR ')+')'+tags.sql,params:[...params,...tags.params]}
}
