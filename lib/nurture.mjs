/**
 * Необязательная рассылка после запроса демонстрации. Новая установка не отправляет
 * маркетинговые письма без явного включения, публичного адреса и данных отправителя.
 * Очередь прежних подписчиков сохраняется, а отписка по токену остаётся доступной.
 */
import { sendPlatformEmail } from './notify.mjs'
import { dueNurture, advanceNurture, stopNurture, emailHasAccount } from './tenants.mjs'

export function nurtureConfig(env = process.env) {
  if (env.PSC_NURTURE_ENABLED !== '1') return null
  let origin
  try {
    const url = new URL(env.PSC_PUBLIC_URL || '')
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
    origin = url.origin
  } catch { return null }
  const sender = String(env.PSC_NURTURE_SENDER_ADDRESS || '').trim()
  if (!sender || sender.length > 300 || /[\u0000-\u001f]/.test(sender)) return null
  return { origin, sender }
}

// Элемент 0 сохраняет исходную шкалу сроков; последующие письма идут на 2, 5, 10 и 20 день.
export const DRIP = [
  { day: 0, subject: 'Знакомство с ЭСКИЗ', paras: ['Спасибо за интерес к ЭСКИЗ — системе управления заказным производством.'] },
  { day: 2, subject: 'Коммерческие предложения и производственные задания', paras: ['ЭСКИЗ позволяет связать предложение, согласование макета и производственное задание.'] },
  { day: 5, subject: 'Работа с индивидуальными заказами', paras: ['Сметы, производственные этапы, счета и история клиента доступны в одном рабочем пространстве.'] },
  { day: 10, subject: 'Импорт клиентской базы', paras: ['Проверьте импорт CSV на вымышленных данных перед переносом собственной базы.'] },
  { day: 20, subject: 'Последнее письмо о знакомстве с ЭСКИЗ', paras: ['На этом серия завершается. Если хотите продолжить знакомство с системой, перейдите по ссылке.'] },
]
const DAY_OFFSETS = DRIP.map(d => d.day)
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))

export function renderNurtureEmail(entry, lead, config) {
  const hi = lead.name ? `Здравствуйте, ${esc(lead.name.split(/\s+/)[0])}!` : 'Здравствуйте!'
  const paras = entry.paras.map(p=>`<p style="margin:0 0 14px">${esc(p)}</p>`).join('')
  const signup = esc(new URL('/signup', config.origin).href)
  const unsub = new URL('/unsub',config.origin); unsub.searchParams.set('t',lead.unsub_token)
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.6;color:#1a1a1a;max-width:560px">
<p style="margin:0 0 14px">${hi}</p>${paras}
<p style="margin:22px 0"><a href="${signup}" style="background:#0b7;color:#fff;text-decoration:none;padding:12px 22px;border-radius:6px;display:inline-block">Открыть ЭСКИЗ</a></p>
<p style="font-size:12px;color:#666">ЭСКИЗ · ${esc(config.sender)}<br>Это письмо отправляется по запросу знакомства с системой. <a href="${esc(unsub.href)}">Отписаться</a>.</p></div>`
}
let running = false
export async function runNurtureDrip(nowMs = Date.now(), { allowed = () => true } = {}) {
  if (!allowed()) return { sent:0, skipped:'maintenance' }
  const config = nurtureConfig()
  if (!config) return { sent: 0, skipped: 'not-configured' }
  if (running) return { sent: 0, skipped: 'in-flight' }
  running = true
  let sent = 0
  try {
    for (const lead of dueNurture(nowMs, DAY_OFFSETS)) {
      if (!allowed()) break
      if (emailHasAccount(lead.email)) { stopNurture(lead.email, 'done'); continue }
      const entry = DRIP[lead.step]
      if (!entry) { advanceNurture(lead.id, DRIP.length, nowMs); continue }
      if (!allowed()) break
      const r = await sendPlatformEmail({ to: lead.email, toName: lead.name, subject: entry.subject, html: renderNurtureEmail(entry, lead, config) })
      if (r.delivered) { advanceNurture(lead.id, DRIP.length, nowMs); sent++ }
      else console.log('nurture send deferred:', lead.email, 'step', lead.step, r.error || '')
    }
  } finally { running = false }
  return { sent }
}
