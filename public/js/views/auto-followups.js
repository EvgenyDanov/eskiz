import { enumText, enumHtml } from '../shared/display-labels.js'
import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, esc, relTime, setPage, toast, on } from '../core.js'

/**
 * Automatic follow-ups — switches, not a rule builder.
 *
 * Everything here already existed as automation rules: the starter pack ships a quote chase, a
 * proof nudge, a late-invoice chase and a thank-you. But turning one on meant finding Automations
 * (folded away under "More tools"), reading a WHEN / IF / THEN builder and knowing which trigger
 * key meant "they never answered my quote". This screen is the same rules, said the way a shop
 * owner says them: one card per situation, one switch, the number of days, and the email itself.
 *
 * A card edits the first "Email the customer" step of its rule and nothing else, so a rule a shop
 * has extended in the full builder (an extra text, a tag) keeps those steps. A rule that was
 * deleted is re-created from its starter template the moment its switch is turned on.
 */

export const RECIPES = [
  { trigger: 'estimate.stale', starter: 'Chase a quote after 3 quiet days', starterRu: "Напоминание о предложении через 3 дня", title: 'Quote not answered',
    when: 'If a customer hasn’t answered an estimate after', after: 'days, email them.',
    tokens: [['First name', 'first_name'], ['Estimate #', 'estimate_number'], ['Total', 'total'], ['Shop name', 'shop_name']] },
  { trigger: 'art.waiting', starter: 'Nudge a proof sitting 2+ days', starterRu: "Напоминание о согласовании макета через 2 дня", title: 'Proof not approved',
    when: 'If a proof sits unapproved for', after: 'days, email the customer.',
    tokens: [['First name', 'first_name'], ['Order name', 'job_title'], ['Proof version', 'version'], ['Days waiting', 'days'], ['Shop name', 'shop_name']] },
  { trigger: 'invoice.overdue', starter: 'Chase money the day it goes late', starterRu: "Напоминание о просроченной оплате", title: 'Invoice past due',
    when: 'When an invoice is', after: 'days past due, email a reminder.',
    tokens: [['First name', 'first_name'], ['Invoice #', 'invoice_number'], ['Total', 'total'], ['Due date', 'due_date'], ['Shop name', 'shop_name']] },
  { trigger: 'invoice.paid', starter: 'Thank the customer when they pay', starterRu: "Благодарность после оплаты", title: 'Thank-you after payment',
    when: 'When an invoice is paid in full, send a thank-you.',
    tokens: [['First name', 'first_name'], ['Invoice #', 'invoice_number'], ['Shop name', 'shop_name']] },
  { trigger: 'contact.created', starter: 'New lead nurture (3-step)', starterRu: "Сопровождение нового обращения (3 шага)", title: 'Welcome new customers',
    when: 'When a new customer is added, send a welcome email.',
    tokens: [['First name', 'first_name'], ['Shop name', 'shop_name']] },
  { trigger: 'opportunity.lost', starter: 'Win-back after a lost deal', starterRu: "Повторное обращение после несостоявшейся сделки", title: 'Win back lost deals',
    when: 'When a deal is marked lost, reach back out later.',
    tokens: [['First name', 'first_name'], ['Shop name', 'shop_name']] },
]

const STEP_WORDS = {
"sms.customer": ()=>settingT("display-labels.followup.text","text them"),
"notify.staff": ()=>settingT("display-labels.followup.notify","tell the shop"),
"contact.tag": c=>settingT("display-labels.followup.tag","tag them \"{tag}\"",{tag:c?.tag||""}),
"note.log": ()=>settingT("display-labels.followup.note","note it on the timeline"),
"job.move": c=>settingT("display-labels.followup.move","move the job to {stage}",{stage:enumText("job-stage",c?.stage||"")}),
"job.flag_rush": ()=>settingT("display-labels.followup.rush","flag the job rush"),
"webhook.post": ()=>settingT("display-labels.followup.webhook","send a webhook"),
"email.customer": ()=>settingT("display-labels.followup.email","email them again"),
"wait": c=>settingT("display-labels.followup.wait","wait {count} d",{count:c?.days||1})
}

// Stable matching of the two known seed names; never translate a stored custom rule name.
export const isStarter = (recipe,rule) => rule?.trigger === recipe.trigger && (rule.name === recipe.starter || rule.name === recipe.starterRu)

/** The rule a card stands for: the starter by name first, else the first rule on that trigger that emails the customer. */
export function ruleFor(recipe, rules) {
  const fits = rules.filter((a) => a.trigger === recipe.trigger && (a.actions || []).some((x) => x.key === 'email.customer'))
  return fits.find(a=>isStarter(recipe,a)) || fits[0] || null
}

/** The rule's actions with the first customer email replaced by the card's subject and body. */
export function withEmail(actions, subject, body) {
  let done = false
  return actions.map((x) => {
    if (done || x.key !== 'email.customer') return x
    done = true
    return { ...x, config: { ...(x.config || {}), subject, body } }
  })
}

// What a customer would read, for the preview under each email. Invented, plainly sample values.
const SAMPLE = { first_name: 'Dana', contact_name: 'Dana Wu', estimate_number: 'EST-1042', invoice_number: 'INV-1031', total: '$1,240.00',
  due_date: 'Oct 12', job_title: 'Team hoodies', job_number: 'JOB-1007', version: '2', days: '3' }

/** Fill {{tokens}} with the sample values (and the shop's own name) so the email reads as sent. */
export function previewText(text, shopName = 'Your shop') {
  return String(text || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k) => (k === 'shop_name' ? shopName : SAMPLE[k] ?? m))
}

let data = null
let shopName = 'Your shop'

export async function autoFollowupsView() {
  setPage(settingT("tools-extra.auto-followups.kcfc889e0647f","Automatic follow-ups"), ("<a class=\"btn ghost\" href=\"#/automations\">"+settingH("tools-extra.auto-followups.kc601dc86d88c","Custom rules")+"</a>"), ("<a href=\"#/\">"+settingH("tools-extra.auto-followups.k3a78695388b3","Home")+"</a> /"))
  const [d, notify, cfg] = await Promise.all([api.get('/api/automations'), api.get('/api/notify/status').catch(() => null), api.get('/api/settings').catch(() => null)])
  data = d
  shopName = cfg?.settings?.shop_name || 'Your shop'
  const emailReady = !!(notify && (notify.shop_email || notify.email))
  const starters = d.starters || []

  const cards = RECIPES.map((r, i) => {
    const rule = ruleFor(r, d.automations)
    const starter = starters.find(s=>isStarter(r,s))
    if (!rule && !starter) return ''
    const src = rule || { ...starter, enabled: false }
    const email = (src.actions || []).find((x) => x.key === 'email.customer')?.config || {}
    const timed = d.triggers.find((t) => t.key === r.trigger)?.timed
    const days = src.params?.days ?? starter?.params?.days ?? 3
    const others = (src.actions || []).slice((src.actions || []).findIndex((x) => x.key === 'email.customer') + 1)
      .map((x) => STEP_WORDS[x.key]?.(x.config)).filter(Boolean)
    const on = !!(rule && rule.enabled)
    return `<article class="af-card${on ? ' on' : ''}" data-card="${i}">
      <div class="af-head">
        <label class="tog af-tog"><input type="checkbox" data-on="${i}"${on ? ' checked' : ''} aria-label="${settingH("tools-extra.auto-followups.title."+r.trigger,r.title)}: ${on ? settingH('tools-extra.auto-followups.on','On') : settingH('tools-extra.auto-followups.off','Off')}"><span></span></label>
        <div class="af-main">
          <h3>${settingH("tools-extra.auto-followups.title."+r.trigger,r.title)} <span class="af-state">${on ? settingH('tools-extra.auto-followups.on','On') : settingH('tools-extra.auto-followups.off','Off')}</span></h3>
          <p class="af-when">${timed
            ? `${settingH("tools-extra.auto-followups.when."+r.trigger,r.when)} <label class="sr-only" for="af-days-${i}">${settingH("tools-extra.auto-followups.ke08c0aa8f558","Days")}</label><input class="input af-days" id="af-days-${i}" type="number" min="1" max="90" data-days="${i}" value="${esc(String(days))}"> ${settingH("tools-extra.auto-followups.after."+r.trigger,r.after)}`
            : settingH("tools-extra.auto-followups.when."+r.trigger,r.when)}</p>
          ${others.length ? `<p class="af-then">${settingH("display-labels.followup.then","Then: {actions}.",{actions:others.join(" → ")})}</p>` : ''}
          ${rule?.run_count ? `<p class="af-meta">${settingH("display-labels.followup.runs","Runs: {count} · last {last}",{count:rule.run_count,last:relTime(rule.last_run_at)})}</p>` : ''}
        </div>
      </div>
      <details class="af-email">
        <summary>${settingH("tools-extra.auto-followups.kc38f7198e186","See or change the email")}</summary>
        <div class="field"><label for="af-subj-${i}">${settingH("tools-extra.auto-followups.k68971283841a","Subject")}</label><input class="input" id="af-subj-${i}" data-subj="${i}" value="${esc(email.subject || '')}"></div>
        <div class="field"><label for="af-body-${i}">${settingH("tools-extra.auto-followups.k2f77668a9dfb","Message")}</label><textarea class="input" id="af-body-${i}" data-body="${i}" rows="7">${esc(email.body || '')}</textarea></div>
        <div class="af-tokens"><span class="dim">${settingH("tools-extra.auto-followups.k5104c6e1889a","Fill in automatically:")}</span>${r.tokens.map(([label, key]) => `<button type="button" class="chip" data-token="${i}" data-key="${key}">${settingH("tools-extra.auto-followups.token."+key,label)}</button>`).join('')}</div>
        <div class="af-preview" aria-live="polite"><div class="af-preview-l">${settingH("tools-extra.auto-followups.k43e0160cf756","What the customer sees")}</div>
          <div class="af-preview-s" id="af-pv-s-${i}">${esc(previewText(email.subject, shopName))}</div>
          <div class="af-preview-b" id="af-pv-b-${i}">${esc(previewText(email.body, shopName))}</div></div>
        <button type="button" class="btn primary sm" data-save="${i}">${settingH("tools-extra.auto-followups.k99583e152ccf","Save email")}</button>
      </details>
    </article>`
  }).join('')

  const recent = (d.runs || []).slice(0, 6)
  $('#view').innerHTML = `<div class="af">
    <div class="af-intro">
      <h1>${settingH("tools-extra.auto-followups.ke71fbd137cd6","Let the shop chase people for you")}</h1>
      <p>${settingH("tools-extra.auto-followups.k682daa4ab70d","Flip a switch and we send the follow-up when it’s due. Every email goes out from your shop and is logged below.")}</p>
    </div>
    ${emailReady ? '' : `<div class="af-warn" role="status"><strong>${settingH("tools-extra.auto-followups.k6b48d734a514","Email isn’t connected yet.")}</strong> ${settingH("tools-extra.auto-followups.k64ecf38943f3","You can set these up now, but nothing sends until it is.")} <a class="btn secondary sm" href="#/setup">${settingH("tools-extra.auto-followups.k9a71d45eb5ba","Connect email →")}</a></div>`}
    <div class="af-list">${cards}</div>
    <div class="af-foot">
      <div class="card"><div class="card-h"><h3>${settingH("tools-extra.auto-followups.kaef629e72ada","What went out lately")}</h3><div class="spacer"></div><a class="dim" href="#/outbox" style="font-size:12px">${settingH("tools-extra.auto-followups.k400a38134d01","All sent mail →")}</a></div>
        <div class="card-b">${recent.length ? `<ul class="af-runs">${recent.map((x) => `<li class="${x.status === 'error' ? 'bad' : ''}"><strong>${esc(x.automation_name || '')}</strong> · ${esc(x.entity_label || '')}<span class="dim"> — ${esc(x.detail || x.status || '')} · ${relTime(x.created_at)}</span></li>`).join('')}</ul>`
          : ("<p class=\"dim\" style=\"margin:0\">"+settingH("tools-extra.auto-followups.k8f743e0c370d","Nothing has gone out yet.")+"</p>")}</div></div>
      <p class="guide-hint">${settingH("tools-extra.auto-followups.k434966cee6aa","Need to nudge someone right now?")} <a href="#/followups">${settingH("tools-extra.auto-followups.kdc697b487df5","See who owes you →")}</a> ${settingH("tools-extra.auto-followups.k86be491a24ac","· Something these don’t cover?")} <a href="#/automations">${settingH("tools-extra.auto-followups.k6aa00b8c2472","Build a custom rule →")}</a></p>
    </div>
  </div>`

  // .af is rebuilt on every render, so these listeners die with it (unlike a binding on #view).
  const page = $('.af')
  on(page, '[data-on]', (_e, t) => toggle(+t.dataset.on, t.checked, t), 'change')
  on(page, '[data-days]', (_e, t) => saveDays(+t.dataset.days, t), 'change')
  on(page, '[data-save]', (_e, t) => saveEmail(+t.dataset.save, t))
  const repaint = (i) => {
    $(`#af-pv-s-${i}`).textContent = previewText($(`#af-subj-${i}`).value, shopName)
    $(`#af-pv-b-${i}`).textContent = previewText($(`#af-body-${i}`).value, shopName)
  }
  on(page, '[data-subj]', (_e, t) => repaint(t.dataset.subj), 'input')
  on(page, '[data-body]', (_e, t) => repaint(t.dataset.body), 'input')
  on(page, '[data-token]', (_e, t) => {
    const box = $(`#af-body-${t.dataset.token}`)
    const tok = `{{${t.dataset.key}}}`
    const at = box.selectionStart ?? box.value.length
    box.value = box.value.slice(0, at) + tok + box.value.slice(box.selectionEnd ?? at)
    box.focus(); box.selectionStart = box.selectionEnd = at + tok.length
    repaint(t.dataset.token)
  })
}

/** What the card currently says, merged onto the rule (or its starter template if it has none). */
function draftOf(i) {
  const r = RECIPES[i]
  const rule = ruleFor(r, data.automations)
  const starter = (data.starters || []).find(s=>isStarter(r,s))
  const base = rule || starter
  const subject = $(`#af-subj-${i}`)?.value ?? ''
  const body = $(`#af-body-${i}`)?.value ?? ''
  const daysBox = $(`#af-days-${i}`)
  const params = { ...(base.params || {}) }
  if (daysBox) params.days = Math.max(1, Math.min(90, Math.floor(+daysBox.value || params.days || 1)))
  return { rule, starter, payload: { params, actions: withEmail(base.actions || [], subject, body) } }
}

async function persist(i, extra) {
  const { rule, starter, payload } = draftOf(i)
  if (rule) return api.put(`/api/automations/${rule.id}`, { ...payload, ...extra })
  return api.post('/api/automations', { name: starter.name, trigger: starter.trigger, conditions: starter.conditions || [], enabled: false, ...payload, ...extra })
}

async function toggle(i, on, box) {
  box.disabled = true
  try {
    await persist(i, { enabled: on })
    toast(on ? `${RECIPES[i].title}: on` : `${RECIPES[i].title}: off`)
  } catch (err) { toast(err.message, true) }
  autoFollowupsView()
}

async function saveDays(i, box) {
  if (!ruleFor(RECIPES[i], data.automations)) return   // saved with the rest when it is switched on
  box.disabled = true
  try { await persist(i, {}); toast(settingT("tools-extra.auto-followups.kb5c120b316c2","Saved")) } catch (err) { toast(err.message, true) }
  autoFollowupsView()
}

async function saveEmail(i, btn) {
  btn.disabled = true
  try {
    const had = !!ruleFor(RECIPES[i], data.automations)
    await persist(i, {})
    toast(had ? 'Email saved' : 'Email saved. Flip the switch to start sending.')
  } catch (err) { toast(err.message, true) }
  autoFollowupsView()
}

