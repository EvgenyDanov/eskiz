/** Личный профиль: изменяется только имя текущего подтверждённого сотрудника. */
export function ownProfileAllowed({ authEnabled, req, sessionSource }) {
  const { member, tenant } = req || {}
  // Сеансы поддержки разрешаются в того же владельца, но это не его личный вход.
  return authEnabled === true && sessionSource === 'member' &&
    !req?.headers?.authorization && !req?.agentKey &&
    !!member && !!tenant && member.status === 'active' && tenant.status === 'active' &&
    Number.isSafeInteger(member.id) && member.id > 0 && member.tenant_id === tenant.id &&
    ['owner','manager','staff'].includes(member.role) && req.role === member.role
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

export function profilePublic(member, tenant) {
  return { name: member.name || '', email: member.email, role: member.role, organization: tenant.shop_name }
}
