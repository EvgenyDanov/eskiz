/** Личный профиль: изменяется только имя текущего подтверждённого сотрудника. */
export function ownProfileAllowed({ authEnabled, req, sessionSource }) {
  const { member, tenant } = req || {}
  // Сеансы поддержки разрешаются в того же владельца, но это не его личный вход.
  return authEnabled === true && sessionSource === 'member' &&
    !req?.headers?.authorization && !req?.agentKey &&
    !!member && !!tenant && member.status === 'active' && tenant.status === 'active' &&
    Number.isSafeInteger(member.id) && member.id > 0 && member.tenant_id === tenant.id &&
    ['owner','manager','staff','worker','custom'].includes(member.role) && req.role === member.role
}

export function profileWriteAllowed(req) {
  // /api/auth/ исключён из общей проверки CSRF, поэтому личные записи проверяются отдельно.
  const site = String(req?.headers?.['sec-fetch-site'] || '').toLowerCase()
  if (site && site !== 'same-origin' && site !== 'none') return false
  return Boolean(req?.is?.('application/json'))
}

export function validateProfileName(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== 1 || !Object.hasOwn(body,'name') ||
      typeof body.name !== 'string' || /[\u0000-\u001f\u007f\u2028\u2029]/.test(body.name)) return null
  const name = body.name.replace(/\s+/g,' ').trim()
  return name.length >= 1 && name.length <= 80 ? name : null
}

export function validateProfileFields(body, admin=false) {
  if (!body || typeof body!=='object' || Array.isArray(body) || !Object.keys(body).length) return null
  const allowed=admin?['position','department']:['name','phone','contact_email','about','language','theme']
  let fields={}
  for(const [key,value] of Object.entries(body)){
    if(!allowed.includes(key)||typeof value!=='string') return null
    if(key==='name'){const name=validateProfileName({name:value});if(!name)return null;fields.name=name;continue}
    const text=value.trim()
    if(key==='about'){if(text.length>1000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))return null}
    else if(/[\u0000-\u001f\u007f\u2028\u2029]/.test(value))return null
    if(key==='phone' && (text.length>40 || (text && !/^[+\d\s().xX#-]+$/.test(text))))return null
    if(key==='contact_email' && (text.length>254 || (text&&!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(text))))return null
    if(['position','department'].includes(key)&&text.length>100)return null
    if(key==='language'&&!['ru','en',''].includes(text))return null
    if(key==='theme'&&!['light','dark','air','storm','glass','system',''].includes(text))return null
    fields[key]=text
  }
  return fields
}
export function profilePreferences(details={}) {
  return {language:details.language||'',theme:details.theme||'',has_avatar:!!details.has_avatar}
}
export function profilePublic(member, tenant, details={}) {
  const result={ name: member.name || '', email: member.email, role: member.role, organization: tenant.shop_name }
  for(const k of ['phone','contact_email','about','position','department']) result[k]=details[k]||''
  return {...result,...profilePreferences(details)}
}
