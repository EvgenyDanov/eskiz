import {modulesTitle} from './modules.js'
import {coreOnlyUI} from '../shared/core-mode.js'
import { teamH } from '../shared/team-access.js'
import { unitsFor } from '../shared/units.js'
import { t as settingT, th as settingH } from '../i18n.js'
import { t as tr, th as trh } from '../i18n.js'
import { api, $, $$, esc, icon, fmtDate, relTime, pill, setPage, empty, toast, go, on, modal, closeModal, confirmModal, formData, onOnce, copyText, guardLeave, promptModal, announce, setShopFormat, shopSymbol, routeToken, routeIsCurrent } from '../core.js'
import { DEFAULT_UPCHARGES, SIZES } from '../shared/pricing.js'
import { CURRENCY_CHOICES, LOCALE_CHOICES, moneyFormatter } from '../shared/format.js'
const savedSecret=()=>tr('misc.locale.savedSecret','•••••••• saved — leave blank to keep')
const savedSecretHtml=()=>esc(savedSecret())

// Lives out here, not inside settingsView(), because the beforeunload listener that reads it is
// bound once per page load and would otherwise capture only the first render's copy. See the note
// at its reset in settingsView().
let settingsDirty = false
let settingsPane = null, settingsPaneAccount = null, settingsPaneRoute = null
const outboxKind = kind => ({"estimate":tr("misc.refine.outbox.estimate","Estimate"),"art":tr("misc.refine.outbox.art","Artwork approval"),"invoice":tr("misc.refine.outbox.invoice","Invoice"),"payment":tr("misc.refine.outbox.payment","Payment"),"nudge":tr("misc.refine.outbox.nudge","Reminder"),"automation":tr("misc.refine.outbox.automation","Automation"),"sms":tr("misc.refine.outbox.sms","SMS"),"reply":tr("misc.refine.outbox.reply","Reply"),"chat":tr("misc.refine.outbox.chat","Chat"),"shipping":tr("misc.refine.outbox.shipping","Shipping"),"reorder":tr("misc.refine.outbox.reorder","Reorder")})[kind] || kind


/**
 * Which sizes get an upcharge box.
 *
 * This was the literal list ['2XL','3XL','4XL','5XL']. The estimate editor's "Add size", the CSV
 * importer and the v1 API can all reach 6XL, LT, XLT, 2XLT, 3XLT and 4XLT — they are in SIZES —
 * and upchargeFor() answers 0 for every one of them, so the shop billed nothing extra on the
 * garments that cost it the most. A rate no screen can show is a rate no owner can fix.
 *
 * Everything above XL, plus anything the shop has already stored, so a key set through the API
 * is never invisible on the screen that saves the map.
 */
export const UPCHARGE_SIZES = (stored = {}) => {
  const extended = SIZES.filter((sz, i) => i > SIZES.indexOf('XL') && sz !== 'OSFA')
  return [...new Set([...extended, ...Object.keys(stored || {})])]
}

/* ---------- art queue ---------- */

export async function artView() {
  setPage(tr("misc.artQueue","Art & Prepress"))
  const rows = await api.get('/api/art')
  const isCurrent = (a) => a.job_status === 'active' && a.job_stage !== 'complete'
  const current = rows.filter(isCurrent)
  const history = rows.filter((a) => !isCurrent(a))
  const groups = [
    [trh("misc.waitingCustomer","Waiting on customer"), current.filter((a) => a.status === 'sent'), 'amber'],
    [trh("misc.changesRequested","Changes requested"), current.filter((a) => a.status === 'rejected'), 'red'],
    [trh("misc.notSent","Not sent yet"), current.filter((a) => a.status === 'draft'), 'gray'],
    [trh("misc.approved","Approved"), current.filter((a) => a.status === 'approved'), 'green'],
    [trh("misc.proofHistory","Completed & inactive"), history, 'gray'],
  ]

  $('#view').innerHTML = rows.length ? groups.filter((g) => g[1].length).map(([title, list, color]) => `
    <div class="card" style="margin-bottom:16px">
      <div class="card-h"><h3>${title}</h3><span class="pill ${color}">${list.length}</span></div>
      <div class="card-b"><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px">
        ${list.map((a) => `<div class="card" style="background:var(--panel-2);cursor:pointer" data-job="${a.job_id}">
          ${(a.mime || '').startsWith('image/') ? `<img class="art-thumb" loading="lazy" decoding="async" alt="" src="${esc(a.url || `/uploads/${a.filename}`)}">`
            : '<div class="art-thumb" style="display:grid;place-items:center;font-size:26px">▤</div>'}
          <div style="padding:11px">
            <div class="row"><strong style="font-size:12.5px">${esc(a.job_title || '')}</strong><div class="sp"></div><span class="tag">v${a.version}</span></div>
            <div class="dim" style="font-size:11.5px;margin-top:3px">${esc(a.contact_name || '')} · ${esc(a.job_number)}</div>
            ${!isCurrent(a) ? `<div style="margin-top:6px">${pill(a.status)}</div>` : ''}
            <div class="dim" style="font-size:11px;margin-top:5px">${relTime(a.created_at)}</div>
            ${a.notes ? `<div class="muted" style="font-size:11.5px;margin-top:6px;font-style:italic">"${esc(a.notes)}"</div>` : ''}
          </div></div>`).join('')}
      </div></div>
    </div>`).join('')
    : empty('art', tr("misc.noArt","No art yet"), tr("misc.uploadArt","Upload art from a job to start the proof workflow."), ("<a class=\"btn\" href=\"#/board\">" + trh("misc.goBoard","Go to the job board") + "</a>"))

  onOnce($('#view'), '[data-job]', (_e, t) => go(`/jobs/${t.dataset.job}`))
}

/* ---------- activity ---------- */

export async function activityView() {
  setPage(tr("misc.activity","Activity"))
  const rows = await api.get('/api/activities')
  // Kept byte-identical to the canonical map in views/dashboard.js — the two render the same
  // activity feed, so a glyph that drifts here shows up as two different icons for one event type.
  const ICON = { estimate: '▤', invoice: '▣', payment: '⊕', job: '▦', stage: '→', art: '◈', contact: '◉', note: '✎' }
  $('#view').innerHTML = `<div class="card" style="max-width:820px"><div class="card-b">
    ${rows.length ? `<div class="tl">${rows.map((a) => `<div class="tl-i ${['stage', 'note'].includes(a.type) ? 'gray' : ''}">
      <div class="tx">${ICON[a.type] || '•'} ${esc(a.description)}</div>
      <div class="dt">${relTime(a.created_at)}${a.contact_name ? ` · ${esc(a.contact_name)}` : ''}${a.job_number ? ` · ${esc(a.job_number)}` : ''}</div>
    </div>`).join('')}</div>` : ("<div class=\"dim\">" + trh("misc.nothingYet","Nothing yet.") + "</div>")}
  </div></div>`
}

/* ---------- outbox ---------- */

export async function outboxView(showNeeds = false) {
  setPage(tr("misc.outbox","Outbox"))
  /* The list is a newest-50 window, and the only Send button in the product is drawn per row on
   * this screen — so every unsent message past the 50th had no Send control anywhere, while the
   * card below promises "nothing vanishes". The ones that fall off the bottom are the OLDEST,
   * which is to say the ones that have been waiting longest. "Needs sending" is the escape. */
  const [box, notif] = await Promise.all([
    api.get(`/api/outbox${showNeeds ? '?needs=1' : ''}`),
    api.get('/api/notify/status').catch(() => ({ email: false, sms: false })),
  ])
  const rows = box.rows || []
  const needs = box.needs_sending || 0
  // shop_email (not `email`) is the honest signal: `email` is also true when only our platform relay
  // is set, which shop→customer mail never uses — so this banner used to promise delivery that
  // wasn't happening.
  const live = notif.shop_email || notif.sms
  const lite = window.__EDITION === 'lite'
  const status = (m) => {
    if (m.delivered) return `<span class="deliv ok"><span class="dot"></span>${esc(m.via || 'sent')}</span>`
    if (m.via === 'error') return `<span class="deliv err" title="${esc(m.delivery_error || '')}"><span class="dot"></span>${trh("misc.failed","failed")}</span>`
    // A draft is not "logged". 'draft' means Follow-ups are on Manual and this message is waiting
    // for a person to press Send; 'logged' means no email is connected at all and nothing is
    // expected of anyone. Rendering both the same told a shop in Manual mode that its whole queue
    // was fine, while nothing had gone out and nothing ever would.
    if (m.via === 'draft') return `<span class="deliv"><span class="dot"></span>${trh("misc.draftNeedsSending","draft — needs sending")}</span>`
    return `<span class="deliv"><span class="dot"></span>${trh("misc.logged","logged")}</span>`
  }
  // 'logged' belongs here as much as 'draft' and 'error' do. It is the state of EVERY message a
  // shop queues before it wires SMTP — all of week one — and the card above promises "nothing
  // vanishes… add SMTP and the same calls go out for real". The same calls go out for NEW
  // messages; the dozen estimates already sitting here never did, because only the button's
  // condition was left behind when the route was added. POST /api/outbox/:id/send delivers a
  // 'logged' row perfectly well, and answers 502 with the reason when mail is still not wired.
  const sendable = (m) => !m.delivered && !m.recipient_stale && (m.via === 'draft' || m.via === 'error' || m.via === 'logged')
  $('#view').innerHTML = `
    <div class="card" style="margin-bottom:14px;border-color:var(--line-2)"><div class="card-b">
      <strong style="font-size:13px">${live ? settingT("settings-extra.misc.k1982684471c1","✉ Delivery is live") : settingT("settings-extra.misc.k2c0b05cd79e5","▤ Logging only")}</strong>
      <p class="muted" style="font-size:12.5px;margin-top:5px;line-height:1.6">${live
        ? (lite
          ? trh("misc.refine.mailLive","Mail is going out from {address} and logged here. Each row shows whether it was delivered.",{address:notif.shop_email_from || tr("misc.refine.yourAddress","your address")})
          : trh("misc.refine.messagesLive","Messages are delivered via {connection} and logged here. Each row shows whether it was delivered.",{connection:[notif.shop_email && 'SMTP', notif.sms && 'Twilio'].filter(Boolean).join(' + ')}))
        : (lite
          ? ("Your email isn't connected yet, so what you send is saved here with a shareable link instead of reaching the customer — nothing vanishes. Connect it under <strong>" + trh("misc.settingsSendingEmail","Settings → Sending Email") + "</strong> and it goes out from your own address.")
          : settingT("settings-extra.misc.k19e8ec04f462","Your shop email and texting are not connected yet, so messages are saved here instead of going to customers. Nothing is lost. Connect email (and texting, if you want it) in Settings → Message delivery and they go out for real."))}</p>
    </div></div>
    <div class="row" style="gap:8px;align-items:center;margin-bottom:10px">
      <button class="btn ${showNeeds ? 'ghost' : ''} sm" type="button" id="ob-all" aria-pressed="${!showNeeds}">${trh("misc.recent","Recent")}</button>
      <button class="btn ${showNeeds ? '' : 'ghost'} sm" type="button" id="ob-needs" aria-pressed="${showNeeds}">${trh("misc.refine.needsSending","Needs sending")}${needs ? ` (${needs})` : ''}</button>
      ${!showNeeds && needs > rows.filter(sendable).length
        ? `<span class="dim" style="font-size:12px">${trh("misc.refine.waitingCount","Messages still waiting: {count}. Not all of them fit in this list.",{count:needs})}</span>`
        : ''}
    </div>
    <div class="card" id="outbox-list">${rows.length ? `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>${trh("misc.to","To")}</th><th>${trh("misc.subject","Subject")}</th><th>${trh("misc.type","Type")}</th><th>${trh("misc.status","Status")}</th><th class="num">${trh("misc.sent","Sent")}</th></tr></thead>
      <tbody>${rows.map((m) => `<tr class="click" data-id="${m.id}">
        <td>${esc(m.to_email || '—')}</td><td style="font-weight:600">${esc(m.subject)}</td>
        <td><span class="tag">${trh("misc.refine.kindUnknown","{kind}",{kind:outboxKind(m.kind)})}</span></td>
        <td>${status(m)}</td>
        <td class="num dim" style="font-size:12px">${relTime(m.created_at)}</td>
      </tr>`).join('')}</tbody></table></div>`
      : empty('outbox', showNeeds ? tr("misc.nothingWaiting","Nothing waiting") : tr("misc.outboxEmpty","Outbox empty"), showNeeds ? tr("misc.everyMessageSent","Every message has gone out or been sent by hand.") : tr("misc.sendEstimateProof","Send an estimate or a proof to see it here."))}</div>`

  $('#ob-all').onclick = () => outboxView(false)
  $('#ob-needs').onclick = () => outboxView(true)

  // Scoped to this table, not #view — [data-id] is not globally unique, so a #view binding would
  // survive navigation and pop an old email over job / invoice / contact rows elsewhere.
  on($('#outbox-list'), '[data-id]', (_e, t) => {
    const m = rows.find((r) => r.id === +t.dataset.id)
    if (!m) return
    modal({ title: m.subject, body: `<div class="dim" style="font-size:12px;margin-bottom:12px">To: ${esc(m.to_email || '—')} · ${fmtDate(m.created_at)}</div>
      ${m.recipient_stale?("<p role=\"status\">" + trh("misc.recipientStale","Delivery contacts changed. Open the document, review its recipients, and create a fresh message. This draft cannot be sent.") + "</p>"):''}
      ${m.via === 'draft' ? ("<div class=\"dim\" style=\"font-size:12px;margin-bottom:12px;color:var(--amber)\">" + trh("misc.askFirstDraft","Follow-ups are on “Ask me first”, so this was drafted and is waiting for you.") + "</div>") : ''}
      ${m.via === 'error' && m.delivery_error ? `<div class="dim" style="font-size:12px;margin-bottom:12px;color:var(--red)">It did not go out: ${esc(m.delivery_error)}</div>` : ''}
      <div style="white-space:pre-wrap;font-size:13.5px;line-height:1.65;background:var(--bg);padding:15px;border-radius:8px;border:1px solid var(--line)">${esc(m.body)}</div>`,
      footer: `<button class="btn ghost" data-close>${trh("misc.close","Close")}</button>${sendable(m) ? ("<button class=\"btn\" id=\"ob-send\">" + trh("misc.sendIt","Send it") + "</button>") : ''}`,
      // onMount, not a delegated #view binding: bin/gate.mjs forbids the latter, and this modal is
      // re-created on every row click.
      onMount: (bg) => {
        const btn = $('#ob-send', bg)
        if (!btn) return
        btn.onclick = async () => {
          btn.disabled = true
          // Repaint the list the person was ON. Dropping back to Recent after clearing one item
          // from the backlog hides both the rest of the backlog and the row they just handled.
          try { const out = await api.post(`/api/outbox/${m.id}/send`, {}); toast(`Sent to ${out.to}`); closeModal(); outboxView(showNeeds) }
          catch (err) { btn.disabled = false; toast(err.message, true) }
        }
      } })
  })
}

/* ---------- settings ---------- */

// Personnel administration has its own screen. Settings shows only a direct entry point.
function staffCard(d, me) {
  const personal=me.can_edit_profile===true?`<a class="btn ghost" href="#/profile">${teamH('personal')}</a>`:''
  if(d.single_tenant)return `<div class="card"><div class="card-h"><h3>${teamH('title')}</h3></div><div class="card-b"><p class="dim">${teamH('single')}</p></div></div>`
  return `<div class="card"><div class="card-h"><h3>${teamH('title')}</h3></div><div class="card-b"><p class="dim">${me.can_manage===true?teamH('intro'):teamH('ownIntro')}</p><div class="row" style="gap:8px;flex-wrap:wrap">${personal}${me.can_manage===true?`<a class="btn" href="#/team">${teamH('manage')}</a>`:''}</div></div></div>`
}

/**
 * "Disconnect" — the exit every integration except Google Drive was missing.
 *
 * A secret field renders blank (the browser never sees a stored value), so blanking it means
 * "unchanged" and there was no value that meant "remove it". A shop that pasted the wrong key, or
 * whose Slack admin or bookkeeper just left with the credentials in their head, had no way to
 * take that connection out of the product. Rendered unconditionally: clearing a group that holds
 * nothing is a harmless no-op, and a button that appears only once you are connected is a button
 * nobody finds when they need it.
 *
 * `note` overrides the confirm body. The default says "connect it again by pasting the keys back
 * in", which is true of every group a shop types by hand and false of the lite edition's Stripe
 * payout account — that one is re-established by walking Stripe's onboarding again, not by
 * pasting a key. Telling a shop to paste back a key it never had is how a reversible action
 * reads as an irreversible one, and an exit nobody dares take is not an exit.
 */
const disconnectBtn = (group, label, note) =>
  `<button class="btn ghost sm" type="button" data-disconnect="${group}" data-label="${label}"${
    note ? ` data-note="${note}"` : ''}>${trh("misc.disconnect","Disconnect")}</button>`

/** The Bring-Your-Own-Model card. Provider + key live in the shop's own settings; usage bills to them. */
function aiCard(aiInfo, esc) {
  const providers = aiInfo?.providers || []
  const cur = aiInfo?.current || {}
  const keySet = !!cur.key_set
  const modelOpts = (provId, selected) => {
    const p = providers.find((x) => x.id === provId)
    const list = p?.models || []
    const opts = list.map((m) => `<option value="${esc(m)}" ${m === selected ? 'selected' : ''}>${esc(m)}</option>`)
    if (selected && !list.includes(selected)) opts.unshift(`<option value="${esc(selected)}" selected>${esc(selected)} (${trh('misc.locale.customModel','custom')})</option>`)
    if (!list.length) opts.unshift(("<option value=\"\">" + trh("misc.chooseProviderFirst","— pick a provider first —") + "</option>"))
    return opts.join('')
  }
  const configured = cur.provider && (keySet || cur.provider === 'cli')
  const statusNote = configured
    ? `<span class="dim">${trh('misc.locale.testConfigured','{provider} · {model} — click Test to verify.',{provider:cur.provider,model:cur.model||''})}</span>`
    : cur.provider ? ("<span style=\"color:var(--amber)\">" + trh("misc.addKeyTest","Add your API key, then Test.") + "</span>") : ("<span class=\"dim\">" + trh("misc.aiOffDeterministic","Off — deterministic parser only.") + "</span>")
  return `<div class="card">
    <div class="card-h"><h3>${trh("misc.aiModelTitle","AI Model")}</h3><span class="pill ${configured ? 'green' : cur.provider ? 'amber' : ''}">${configured?trh('misc.locale.configured','configured'):cur.provider?trh('misc.locale.needsKey','needs key'):trh('misc.off','Off')}</span>
      <div class="spacer"></div><span class="dim" style="font-size:11px">${trh("misc.ownKey","bring your own key")}</span></div>
    <div class="card-b" id="ai">
      <p class="dim" style="font-size:12.5px;margin-bottom:12px;line-height:1.6">${trh("misc.aiFeatures","AI features run on")} <strong style="color:var(--txt-2)">${trh("misc.your","your")}</strong> ${trh("misc.aiBilling","account and bill to you, never to us. Leave it")} <strong style="color:var(--txt-2)">${trh("misc.off","Off")}</strong> ${trh("misc.aiOffHint","and the shop still works: the built-in parser reads size runs and colors without a model.")}</p>
      <div class="row" style="gap:10px;align-items:center">
        <button class="btn ghost sm" id="ai-test" type="button">${trh("misc.testConnection","Test connection")}</button>
        ${disconnectBtn('ai', settingT("settings-extra.misc.k4d2e74abb828","AI model"))}
        <span class="dim" id="ai-note" role="status" aria-live="polite" aria-atomic="true" style="font-size:11.5px">${statusNote}</span>
      </div>
      <details class="disc"><summary>${configured ? trh("misc.changeProvider","Change provider, model or API key") : settingT("settings-extra.misc.k80d017fe8eab","Set up AI — pick a provider and paste your key")}</summary>
        <div class="disc-b">
          <p class="dim" style="font-size:11.5px;line-height:1.6">${trh("misc.aiFeaturesHint","Reading pasted customer emails into draft orders, drafting replies, and the website receptionist are the features this turns on.")}</p>
          <div class="grid2">
            <div class="field"><label>${trh("misc.provider","Provider")}</label>
              <select class="input" name="ai_provider" id="ai-prov">
                <option value="">${trh("misc.offModel","Off — no AI model")}</option>
                ${providers.map((p) => `<option value="${p.id}" ${cur.provider === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
              </select></div>
            <div class="field"><label>${trh("misc.model","Model")}</label>
              <select class="input" name="ai_model" id="ai-model">${modelOpts(cur.provider, cur.model)}</select></div>
          </div>
          <div class="field"><label>${trh('misc.locale.apiKey','API key')}${keySet ? (" <span class=\"pill green\" style=\"font-size:9.5px;padding:1px 6px\">" + trh("misc.saved","saved") + "</span>") : ''}</label>
            <input class="input" name="ai_api_key" id="ai-key" type="password" autocomplete="off" placeholder="${keySet ? savedSecretHtml() : trh('misc.locale.aiKeyExample','sk-ant-… or sk-…')}" value="">
            <div class="dim" style="font-size:11px;margin-top:4px">${trh("misc.apiKeyHint","Stored on your server, never shown again. Get one at console.anthropic.com (Anthropic) or platform.openai.com (OpenAI).")}</div>
          </div>
        </div></details>
    </div></div>`
}


/**
 * Slack — built to be set up by the shop owner, alone, in a few minutes.
 *
 * The manifest is what makes that possible: Slack can build an app from a pasted manifest, so the
 * owner never has to find the right scopes or paste two request URLs into the right boxes. We
 * generate it with their URLs already in it. Copy → paste → install → copy two values back.
 */
function slackCard(esc) {
  return `<div class="card">
    <div class="card-h"><h3>Slack</h3><span class="pill" id="slack-pill">${trh("misc.checking","checking…")}</span>
      <div class="spacer"></div><span class="dim" style="font-size:11px">${trh("misc.yourSlack","your workspace, your bot")}</span></div>
    <div class="card-b" id="slack"><p><a class="btn ghost" href="#/slack-assistant">${trh("misc.assistantModes","Shop assistant · modes & employees")}</a></p>
      <p class="dim" style="font-size:12.5px;margin-bottom:16px;line-height:1.6">${trh("misc.refine.slackExplanation","Paste a customer message in Slack and get a priced draft estimate in the thread. Use {command} or mention the bot in any channel. It runs in your Slack workspace; nothing is sent to customers.",{command:'/quote'})}</p>

      <ol class="steps">
        <li>
          <div class="step-t">${trh("misc.createSlackApp","Create the app in Slack")}</div>
          <div class="step-d">${settingH("settings-extra.misc.k3034652c6209","Copy the setup file, then in Slack click")} <em>Create New App → From a manifest</em>${settingH("settings-extra.misc.k2cc2d2188323",". Choose the")} <strong style="color:var(--txt-2)">JSON</strong> ${settingH("settings-extra.misc.k18a88de1b90e","tab, paste, pick your workspace, then")} <em>Next → Create</em>${settingH("settings-extra.misc.kaf71590e0c13",". Everything else is already filled in.")}</div>
          <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">
            <button class="btn sm" id="slack-copy" type="button">${trh("misc.copySetupFile","Copy setup file")}</button>
            <a class="btn ghost sm" href="https://api.slack.com/apps" target="_blank" rel="noopener noreferrer">${trh("misc.openSlack","Open Slack →")}</a>
          </div>
        </li>
        <li>
          <div class="step-t">${trh("misc.installSlack","Install it, then paste two values back")}</div>
          <div class="step-d">${settingH("settings-extra.misc.kf2da697d0ec4","In your new app, open")} <strong style="color:var(--txt-2)">OAuth &amp; Permissions</strong> → <em>Install to Workspace</em> → <em>Allow</em>${settingH("settings-extra.misc.k109236dc4821",". Copy the")} <strong style="color:var(--txt-2)">Bot User OAuth Token</strong> ${settingH("settings-extra.misc.kf7f5f21d71de","(starts")} <code>xoxb-</code>${settingH("settings-extra.misc.kf36e152e12a8",") from that same page. Then open")} <strong style="color:var(--txt-2)">Basic Information → App Credentials</strong> ${settingH("settings-extra.misc.kb46e42f54e45","and click")} <em>Show</em> ${settingH("settings-extra.misc.kb032a8abd93a","next to")} <strong style="color:var(--txt-2)">Signing Secret</strong>${settingH("settings-extra.misc.k1f41bbf0f812",". Paste both below and save.")}</div>
          <div class="grid2" style="margin-top:10px">
            <div class="field"><label>Bot User OAuth Token</label>
              <input class="input" name="slack_bot_token" id="slack-token" type="password" autocomplete="off" placeholder="xoxb-…" value=""></div>
            <div class="field"><label>Signing Secret</label>
              <input class="input" name="slack_signing_secret" id="slack-secret" type="password" autocomplete="off" placeholder="" value="">
              <div class="dim" style="font-size:11px;margin-top:4px">${settingH("settings-extra.misc.k0798c392b8c8","Find it under")} <strong style="color:var(--txt-2)">Basic Information → App Credentials → Signing Secret</strong>${settingH("settings-extra.misc.k273a57f32cac",", then click")} <em>Show</em>${settingH("settings-extra.misc.k5d2e0ca5786b",". It is not the Client Secret.")}</div></div>
          </div>
          <div class="row" style="gap:10px;align-items:center">
            <button class="btn ghost sm" id="slack-test" type="button">${trh("misc.testConnection","Test connection")}</button>
            ${disconnectBtn('slack', 'Slack')}
            <span class="dim" id="slack-note" role="status" aria-live="polite" aria-atomic="true" style="font-size:11.5px">${trh("misc.slackTest","Checks both values and sends a test ping to your Slack app.")}</span>
          </div>
        </li>
      </ol>

      <details class="disc">
        <summary>${trh("misc.itPerson","For your IT person — URLs, scopes and the raw manifest")}</summary>
        <div class="disc-b">
          <p class="dim" style="font-size:11.5px;line-height:1.6">${trh("misc.manualSlack","If you'd rather configure the app yourself, these are the two URLs Slack needs and the permissions the bot uses. The setup file above sets exactly this and nothing more.")}</p>
          <div class="kv"><label style="font-size:11px">Event Subscriptions → Request URL</label><code id="slack-url-events">…</code></div>
          <div class="kv"><label style="font-size:11px">Slash Commands → /quote → Request URL</label><code id="slack-url-cmd">…</code></div>
          <div class="kv"><label style="font-size:11px">${trh("misc.botScopes","Bot token scopes")}</label><code>app_mentions:read · chat:write · commands · im:history · im:read · im:write</code></div>
          <div class="kv"><label style="font-size:11px">${trh("misc.subscribeEvents","Subscribe to bot events")}</label><code>app_mention · message.im</code></div>
          <div class="kv"><label style="font-size:11px">${trh("misc.appManifest","App manifest (JSON)")}</label>
            <textarea class="input" id="slack-manifest" rows="8" readonly style="font-family:var(--mono);font-size:11px;line-height:1.45">${trh("misc.loading","loading…")}</textarea></div>
        </div>
      </details>
    </div></div>`
}

/**
 * Redraw Settings without throwing away what the shop has typed. Every team action (add, remove,
 * a failed role change) used to call settingsView() directly, which rebuilt the whole 60-field
 * page and reset the dirty flag — unsaved shop details gone, silently, because a login was added.
 */
function repaintSettings() {
  if (!settingsDirty) return settingsView()
  confirmModal(tr("misc.reloadSettings","Reload settings?"),
    tr("misc.unsavedReload","You have changes on this page that have not been saved. Reloading discards them."),
    () => { settingsDirty = false; settingsView() }, tr("misc.discardReload","Discard and reload"))
}

export async function settingsView() {
  const route=routeToken()
  if(location.hash.split("?")[0]!=="#/settings")return
  setPage(tr("misc.settings","Settings"))
  if(!document.getElementById("settings-workflow-css")){const link=document.createElement("link");link.id="settings-workflow-css";link.rel="stylesheet";link.href="/css/settings-workflow.css";document.head.append(link)}
  const d = await api.get('/api/settings')
  const s = d.settings
  const me = await api.get('/api/auth/me').catch(() => ({}))
  const notif = await api.get('/api/notify/status').catch(() => ({ email: false, sms: false }))
  const core=coreOnlyUI()
  const aiInfo = core?null:await api.get('/api/ai/providers').catch(() => null)
  if(!routeIsCurrent(route)||location.hash.split('?')[0]!=='#/settings')return

  // The shop's money settings, for the currency picker and for every "($/hr)" style label below —
  // a shop that invoices in pounds should not be told its screen fee is in dollars.
  const cur = String(s.currency || 'USD'), loc = String(s.locale || 'en-US')
  const U=unitsFor({locale:loc})
  const measureKinds={dtf_price_per_inch:"linearRate",dtf_sheet_width:"length"}
  // "Today" on the server is the shop's date in this zone. Blank (never chosen) prefills from this
  // browser, which is almost always sitting in the shop; the current value is kept even if this
  // browser's list lacks it, so saving an unrelated field never silently changes the zone.
  const browserZone = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || '' } catch { return '' } })()
  const zone = String(s.timezone || browserZone || 'UTC')
  const zoneChoices = (() => { let list = []; try { list = Intl.supportedValuesOf('timeZone') } catch { /* older browser */ } return [...new Set([zone, ...list])].sort() })()
  const sym = shopSymbol()
  const regionalExample=(currency,locale)=>{
    const fmt=moneyFormatter({currency,locale}),sample=new Date(2026,7,28,17,30)
    return [fmt.number(1234.5),fmt.money(1234.5),sample.toLocaleDateString(fmt.locale,{day:'numeric',month:'short',year:'numeric'}),sample.toLocaleTimeString(fmt.locale,{hour:'2-digit',minute:'2-digit'})].join(' · ')
  }
  const f = (name, label, hint = '', type = 'text') => `<div class="field"><label for="fs-${name}">${label}</label>
    <input class="input" id="fs-${name}" name="${name}" type="${type}"${hint?' aria-describedby="fs-'+name+'-hint"':''}${measureKinds[name]?' step="any"':''} value="${esc(measureKinds[name]?U.input(s[name],measureKinds[name]):s[name]??'')}">${hint ? `<div class="dim" id="fs-${name}-hint" style="font-size:11px;margin-top:4px">${hint}</div>` : ''}</div>`
  // Secret field: never prefills the stored value (it's redacted server-side). Shows a "saved"
  // affordance when one is on file; blank on save means "keep what's stored".
  const sf = (name, label, hint = '') => { const set = !!s[`${name}_set`]; return `<div class="field"><label for="fs-${name}">${label}${set ? (" <span class=\"pill green\" style=\"font-size:9.5px;padding:1px 6px\">" + trh("misc.saved","saved") + "</span>") : ''}</label>
    <input class="input" id="fs-${name}" name="${name}" type="password" autocomplete="off" placeholder="${set ? savedSecretHtml() : ''}" value="">${hint ? `<div class="dim" style="font-size:11px;margin-top:4px">${hint}</div>` : ''}</div>` }
  const ta = (name, label, hint) => `<div class="field"><label for="fs-${name}">${label}</label>
    <textarea class="input" id="fs-${name}" name="${name}" style="min-height:100px">${esc(s[name] || '')}</textarea>
    ${hint ? `<div class="dim" style="font-size:11px;margin-top:4px">${hint}</div>` : ''}</div>`
  const mode = (name, label, hint) => { const v = s[name] || 'ai'; return `<div class="row" style="align-items:center;gap:12px;padding:9px 0;border-bottom:1px solid var(--line)">
    <div style="flex:1;min-width:0"><div style="font-weight:600;font-size:12.5px">${label}</div><div class="dim" style="font-size:11px">${hint}</div></div>
    <select class="input" name="${name}" aria-label="${esc(label)}" style="width:118px;flex:none">
      <option value="ai" ${v === 'ai' ? 'selected' : ''}>${trh("misc.automatic","Automatic")}</option>
      <option value="manual" ${v === 'manual' ? 'selected' : ''}>${trh("misc.askFirst","Ask me first")}</option>
    </select></div>` }

  // Current value of a costing input, for the collapsed summary line. A shop should be able to read
  // what the advanced numbers are set to without opening the drawer — otherwise "folded away" reads
  // as "unknown", and the first thing an owner does is open every drawer to check.
  const cv = (name, dflt) => { const v = s[name]; return v === 0 || (v && String(v).trim() !== '') ? String(v) : dflt }
  // The per-size upcharge table bills real money on every document, and until now no screen in the
  // product could set it — README and docs/API.md both advertise it as configurable. Parsed with
  // the same fallback getUpcharges() uses server-side, so a malformed value shows the shipped table
  // rather than blanking the card.
  const upNow = (() => {
    try { const v = JSON.parse(s.size_upcharges); return v && typeof v === 'object' && !Array.isArray(v) ? v : DEFAULT_UPCHARGES }
    catch { return DEFAULT_UPCHARGES }
  })()

  $('#view').innerHTML = `<div class="settings-workspace stack"><nav class="settings-jumps" aria-label="${trh("misc.sections","Settings sections")}">
      <a href="#/setup">${trh("misc.setupGuide","Setup guide")}</a><a href="#/branding">${trh("misc.branding","Logo & colors")}</a>${d.role==='owner'&&me.can_edit_profile===true?`<a href="#/modules">${esc(modulesTitle())}</a>`:''}${["owner","manager"].includes(d.role)?`<a href="#/document-forms">${trh("invoices.document-forms","Templates & seller details")}</a>`: ""}<button type="button" data-settings-jump="shop">${trh("misc.shop","Shop")}</button><button type="button" data-settings-jump="costing">${trh("misc.costing","Costing")}</button><button type="button" data-settings-jump="delivery">${trh("misc.emailSms","Email & SMS")}</button><button type="button" data-settings-jump="ai">${trh("misc.ai","AI")}</button><button type="button" data-settings-jump="slack">Slack</button><button type="button" data-settings-jump="modes">${trh("misc.advancedControls","Advanced controls")}</button></nav>
    <div class="card"><div class="card-h"><h3>${trh("misc.shop","Shop")}</h3></div><div class="card-b" id="shop">
      <section class="settings-field-group" aria-labelledby="setting-identity"><h4 id="setting-identity">${trh("misc.workflow.identity","Organization identity")}</h4>
      <div class="grid2">${f('shop_name', trh("misc.shopName","Shop name"))}${f('shop_tagline', trh("misc.tagline","Tagline"))}</div>
      <div class="field">
        <label for="logo-file">${trh("misc.yourLogo","Your logo")}</label>
        <div class="logo-row">
          <div class="logo-prev" id="logo-prev">${s.shop_logo ? `<img src="/uploads/${esc(s.shop_logo)}" alt="">` : ("<span class=\"dim\" style=\"font-size:11.5px\">" + trh("misc.noLogo","no logo yet") + "</span>")}</div>
          <div>
            <input type="file" id="logo-file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" hidden>
            <button class="btn ghost sm" id="logo-pick" type="button">${s.shop_logo ? settingT("settings-extra.misc.kb0bf6fb46797","Replace logo") : settingT("settings-extra.misc.kc33300828178","Upload logo")}</button>
            ${s.shop_logo ? ("<button class=\"btn ghost sm\" id=\"logo-clear\" type=\"button\" style=\"margin-left:6px\">" + trh("misc.remove","Remove") + "</button>") : ''}
            <div class="dim" style="font-size:11px;margin-top:6px">${trh("misc.logoHint","PNG, JPG, WEBP, GIF or SVG. Shows on every estimate, invoice and receipt you send.")}</div>
          </div>
        </div>
      </div>

      </section><section class="settings-field-group" aria-labelledby="setting-contact"><h4 id="setting-contact">${trh("misc.workflow.contact","Contacts and address")}</h4><div class="grid2">${f('shop_email', trh("misc.email","Email"), '', 'email')}${f('shop_phone', trh("misc.phone","Phone"), '', 'tel')}</div>
      ${f('shop_address', trh("misc.address","Address"), trh("misc.addressHint","Appears on estimate and invoice PDFs"))}
      </section><section class="settings-field-group" aria-labelledby="setting-region"><h4 id="setting-region">${trh("misc.workflow.region","Currency, regional format and tax")}</h4>
      <div class="grid2">
        <div class="field"><label for="fs-currency">${trh("misc.currency","Currency")}</label>
          <select class="input" id="fs-currency" name="currency" ${d.direct_invoice_currency_locked?'disabled':''}>${[...new Set([cur, ...CURRENCY_CHOICES])].map((c) => `<option value="${esc(c)}" ${c === cur ? 'selected' : ''}>${esc(c)} — ${esc(moneyFormatter({ currency: c, locale: loc }).money(1234.5))}</option>`).join('')}</select>
          <div class="dim" style="font-size:11px;margin-top:4px">${d.direct_invoice_currency_locked?trh("invoices.direct.currency-lock","Currency is frozen by issued direct invoices. Their balances cannot be relabeled."):trh("misc.currencyHint","Changes how currency is displayed; amounts and existing prices are not converted. Review your own prices and catalog before sending a quote.")}</div></div>
        <div class="field"><label for="fs-locale">${trh("misc.numberDate","Number & date format")}</label>
          <select class="input" id="fs-locale" name="locale" aria-describedby="settings-format-preview">${[...(LOCALE_CHOICES.some(([t]) => t === loc) ? [] : [[loc, loc]]), ...LOCALE_CHOICES].map(([t, label]) => `<option value="${esc(t)}" ${t === loc ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>
          <div class="dim" style="font-size:11px;margin-top:4px">${trh("misc.numberDateHint","How thousands, decimals and dates are written. Tax stays the rate above.")}</div><div class="settings-format-sample"><strong>${trh("misc.workflow.preview","Preview:")}</strong> <output id="settings-format-preview" aria-live="polite">${esc(regionalExample(cur,loc))}</output></div></div>
      </div>
      <div class="field"><label for="fs-timezone">${trh("misc.timezone","Time zone")}</label>
        <select class="input" id="fs-timezone" name="timezone">${zoneChoices.map((z) => `<option value="${esc(z)}" ${z === zone ? 'selected' : ''}>${esc(z.replace(/_/g, ' '))}</option>`).join('')}</select>
        <div class="dim" style="font-size:11px;margin-top:4px">${trh("misc.timezoneHint","Decides when \"today\" rolls over — due dates, overdue invoices, ship dates and payment terms.")}</div></div>
      <div class="settings-short-field">${f('tax_rate', trh("misc.taxRate","Default tax rate (%)"), '', 'number')}</div>
      </section>
      ${window.__EDITION === 'lite' ? '' : `<section class="settings-field-group" aria-labelledby="setting-brand"><h4 id="setting-brand">${trh("misc.workflow.appName","Interface title")}</h4>${f('brand_name', trh("misc.productName","Product name"), trh("misc.productNameHint","What the sidebar says"))}</section>`}
    </div></div>

    <div class="card">
      <div class="card-h"><h3>${trh("misc.costing","Costing")}</h3><span class="pill green">${trh("misc.marginWarnings","drives margin warnings")}</span></div>
      <div class="card-b" id="costing">
        <p class="dim" style="font-size:12px;margin-bottom:13px;line-height:1.6">${settingH("settings-extra.misc.k7f001c00f26e","Your shop rate and screen fee are the two numbers you actually revisit — a raise, a rent hike, a new screen price. The three behind")} <strong style="color:var(--txt-2)">${trh("misc.advancedCosting","Advanced costing")}</strong> ${settingH("settings-extra.misc.kec1279137a9e","already hold working defaults; they're what lets the calculator tell you a job loses money.")}</p>
        <div class="grid2">
          ${f('shop_hourly_rate', trh('misc.locale.shopRate','Shop rate ({currency}/hr)',{currency:sym}), settingT("settings-extra.misc.k260d3d351e6f","Wages + rent + equipment ÷ productive hours"), 'number')}
          ${f('screen_fee', trh('misc.locale.screenFee','Screen fee charged ({currency})',{currency:sym}), trh("misc.screenBillHint","What you bill per screen"), 'number')}
        </div>
        <div class="field">
          <div class="lbl" id="up-lbl">${trh('misc.locale.upcharges','Extended-size upcharges ({currency} per piece)',{currency:sym})}</div>
          <div class="dim" style="font-size:11px;margin-bottom:6px">${trh("misc.upchargesHint","Added on top of the base rate for big garments. Every estimate, invoice, PDF and export bills these.")}</div>
          <div class="grid4" role="group" aria-labelledby="up-lbl">
            ${UPCHARGE_SIZES(upNow).map((key) => {
              // The size name is a key of a setting a manager can write, and it is printed here
              // four times. Escaped ONCE, at the source, so no sink below can forget to.
              const sz = esc(key)
              return `<div class="field" style="margin:0">
              <label for="fs-up-${sz}">${sz}</label>
              <input class="input" id="fs-up-${sz}" data-up="${sz}" type="number" step="0.25" min="0" value="${esc(String(upNow[key] ?? 0))}">
            </div>` }).join('')}
          </div>
        </div>
        <div class="field"><label for="fs-press_type">${trh("misc.defaultPress","Default press")}</label><select class="input" id="fs-press_type" name="press_type">
          <option value="auto" ${s.press_type === 'auto' ? 'selected' : ''}>${trh("misc.automatic","Automatic")}</option>
          <option value="manual" ${s.press_type === 'manual' ? 'selected' : ''}>${trh("misc.manual","Manual")}</option>
        </select><div class="dim" style="font-size:11px;margin-top:4px">${trh("misc.manualPressHint","Manual setup runs 12–72 min by color count")}</div></div>
        <div class="field narrow"><label for="fs-default_turnaround_days">${trh("misc.standardTurnaround","Standard turnaround (working days)")}</label>
          <input class="input" id="fs-default_turnaround_days" name="default_turnaround_days" type="number" min="1" max="120" step="1" inputmode="numeric" value="${esc(s.default_turnaround_days || '10')}">
          <div class="dim" style="font-size:11px;margin-top:4px">${trh("misc.turnaroundHint","How long a normal order takes. A new job is due this many working days out unless the quote is a rush or you pick a date.")}</div></div>

        <!-- The only door in the product to settings.service_pricing.
             PUT /api/onboarding/service-pricing is its sole writer, and the only screen that calls
             it is the setup wizard at #/welcome. app.js sends a shop there automatically ONLY while
             onboarding_done is false and only from the root, and the single link to it lived on
             #/dashboard — a registered route with no inbound link anywhere in the product. So the
             moment a shop finished setup, the multipliers that price every embroidery, DTF, vinyl,
             patch and laser quote became uneditable from any screen, for good. -->
        <div class="field">
          <div class="lbl" id="svc-mult-lbl">${trh("misc.serviceMultipliers","Service pricing multipliers")}</div>
          <div class="dim" style="font-size:11px;margin-bottom:6px">${trh("misc.serviceMultipliersHint","What embroidery, DTF, vinyl, patches and laser cost relative to screen printing. The Price Calculator prices every one of those services off these.")}</div>
          <a class="btn ghost sm" href="#/welcome" aria-describedby="svc-mult-lbl">${trh("misc.editServicePrices","Edit service pricing →")}</a>
        </div>

        <section class="settings-field-group" aria-labelledby="setting-dtf"><h4 id="setting-dtf">${trh("misc.workflow.dtf","DTF roll and pricing")}</h4>
          <p class="dim">${trh("misc.workflow.dtfHelp","These local settings control the roll width and price used by the layout tools. No payment or supplier service is needed.")}</p>
        <div class="grid2">
          ${f('dtf_price_per_inch', trh("units.linear-rate","DTF price per {unit} ({currency})",{unit:U.unit("linearRate"),currency:sym}), trh("units.linear-rate-help","What you charge per {unit} of roll used",{unit:U.unit("linearRate")}), 'number')}
          ${f('dtf_min_charge', trh('misc.locale.dtfMinimum','Minimum charge ({currency})',{currency:sym}), trh("misc.dtfMinimumHint","Floor price for any sheet"), 'number')}
        </div>
        ${f('dtf_sheet_width', esc(U.label("units.roll-width-input","Roll width ({unit})")), trh("units.roll-width-help","Your DTF printer roll width, typically {width}",{width:U.show(22)}), 'number')}        </section>

        <details class="disc"><summary>${trh("misc.refine.costSummary","Advanced costing — {utilization}% utilization · {spoilage}% spoilage · {margin}% target margin",{utilization:cv('utilization_pct','30'),spoilage:cv('spoilage_pct','2'),margin:cv('target_margin_pct','45')})}</summary>
          <div class="disc-b">
            <p class="dim" style="font-size:12px;line-height:1.6">${settingH("settings-extra.misc.kc61437a18a1d","These are set to what the industry actually measures, so you can leave them alone.")}
              ${trh("misc.refine.utilizationExplanation","Utilization is often overestimated: presses actually print 24–33% of the time; the rest is setup, breaks, approvals and packing. Costing at the raw hourly rate understates labor by about three times.")}</p>
            <div class="grid2">
              ${f('utilization_pct', trh("misc.utilizationPct","Press utilization (%)"), settingT("settings-extra.misc.ka99ce412290a","Industry measured range: 24–33%"), 'number')}
              ${f('spoilage_pct', trh("misc.spoilagePct","Spoilage (%)"), settingT("settings-extra.misc.k4f81bc40f639","Industry standard is 1–3%"), 'number')}
            </div>
            ${f('target_margin_pct', trh("misc.targetMargin","Target margin (%)"), trh("misc.marginHint","Below 25% gets flagged as too thin"), 'number')}
          </div></details>
      </div>
    </div>

    <div class="card"><div class="card-h"><h3>${trh("misc.wording","Wording")}</h3>
        <div class="spacer"></div><span class="dim" style="font-size:11px">${trh("misc.wordingDefaults","sensible defaults already set")}</span></div>
      <div class="card-b">
        <p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:2px">${trh("misc.wordingHint","The terms printed on your estimates and invoices, and the wording of the emails that send them. Everything here already works — open a section only if you want to change the words.")}</p>
        <details class="disc"><summary>${trh("misc.estimateInvoiceTerms","Estimate & invoice terms")}</summary>
          <div class="disc-b" id="terms">
            ${ta('estimate_terms', trh("misc.estimateTerms","Estimate terms"), trh("misc.estimateTermsHint","Printed at the bottom of every estimate"))}
            ${ta('invoice_terms', trh("misc.invoiceTerms","Invoice terms"))}
            <div class="field narrow"><label for="fs-deposit_percent">${trh("misc.depositPct","Deposit customers are offered on the pay page (%)")}</label>
              <input class="input" id="fs-deposit_percent" name="deposit_percent" type="number" min="1" max="100" step="1" inputmode="numeric" value="${esc(s.deposit_percent || '50')}">
              <div class="dim" style="font-size:11px;margin-top:4px">${trh("misc.depositHint","The pay page offers this share of the invoice as a deposit, next to paying in full. 100 means payment in full only.")}</div></div>
          </div></details>
        <details class="disc"><summary>${trh("misc.emailWording","Email wording — 3 templates")}</summary>
          <div class="disc-b" id="tpl">
            <p class="dim" style="font-size:12px">${trh("misc.variables","Variables:")} <code>{{first_name}} {{contact_name}} {{shop_name}} {{estimate_number}} {{invoice_number}} {{total}} {{due_date}} {{job_title}} {{version}}</code></p>
            ${ta('email_template_estimate', trh("misc.estimateEmail","Estimate email"))}
            ${ta('email_template_art', trh("misc.artProofEmail","Art proof email"))}
            ${ta('email_template_invoice', trh("misc.invoiceEmail","Invoice email"))}
          </div></details>
      </div></div>

    <div class="card">
      <div class="card-h"><h3>${trh("misc.automationModes","Automation Modes")}</h3><span class="pill green">${trh("misc.automationTag","AI-first, manual-always")}</span></div>
      <div class="card-b" id="modes">
        <p class="dim" style="font-size:12.5px;margin-bottom:14px;line-height:1.6">${trh("misc.automationHint","Every workflow runs one of two ways.")} <strong style="color:var(--txt-2)">${trh("misc.aiMode","AI mode")}</strong> ${trh("misc.aiModeAction","acts for you;")} <strong style="color:var(--txt-2)">${trh("misc.manualMode","Manual mode")}</strong> ${trh("misc.manualModeHint","drafts and waits for a person. You can flip any of them anytime — nothing is ever taken out of your hands.")}</p>
        <!-- Only switches that are actually wired belong on this card. "Inbox → order intake" and
             "Art & proofs" were read nowhere in the codebase: intake already hands you a draft to
             confirm, and no proof has ever auto-advanced, so both switches promised a choice the
             app does not have. Their defaults stay in SETTING_DEFAULTS so no saved row breaks. -->
        ${mode('mode_estimates', trh("misc.estimateDrafting","Estimate drafting"), trh("misc.estimateDraftingHint","Let the assistant and receptionist draft estimates"))}
        ${mode('mode_followups', trh("misc.followups","Follow-ups"), trh("misc.followupsHint","Send nudges on quiet quotes / overdue invoices automatically"))}
        ${mode('mode_agent', trh("misc.websiteReception","Website receptionist"), trh("misc.websiteReceptionHint","The chatbot replies on its own vs. assist-only"))}
      </div>
    </div>

    ${window.__EDITION === 'lite' ? emailCard(s, notif, esc) : `
    <div class="card">
      <div class="card-h"><h3>${trh("misc.messageDelivery","Message Delivery")}</h3>
        <span class="deliv ${notif.shop_email ? 'ok' : ''}" title="${trh("misc.emailCustomers","Email to customers")}"><span class="dot"></span>${trh("misc.refine.emailStatus","Email: {status}",{status:notif.shop_email?tr("misc.refine.enabled","on"):tr("misc.refine.disabled","off")})}</span>
        <span class="deliv ${notif.sms ? 'ok' : ''}" title="${trh("misc.textMessages","Text messages")}" style="margin-left:10px"><span class="dot"></span>${trh("misc.refine.smsStatus","SMS: {status}",{status:notif.sms?tr("misc.refine.enabled","on"):tr("misc.refine.disabled","off")})}</span></div>
      <div class="card-b" id="delivery">
        <p class="dim" style="font-size:12.5px;margin-bottom:2px;line-height:1.6">${trh("misc.deliveryHint","Wire your own email + text and estimates, proofs, and reminders actually go out. Left blank, messages still record to the Outbox (nothing vanishes) — they just aren't delivered. Your credentials stay on your server.")}</p>

        <details class="disc"><summary>${trh("misc.refine.emailSettings","Email settings")} — ${notif.shop_email ? trh("misc.refine.sendingAs","sending as {address}",{address:notif.shop_email_from||tr("misc.refine.yourAddress","your address")}) : settingT("settings-extra.misc.kced168b0f4bd","not connected, add your SMTP details")}</summary>
          <div class="disc-b">
            <div class="grid2">${f('smtp_host', trh("misc.smtpHost","SMTP host"), trh('misc.locale.smtpExample','e.g. smtp.postmarkapp.com, email-smtp.us-east-1.amazonaws.com'))}${f('smtp_port', trh("misc.port","Port"), trh('misc.locale.smtpPorts','587 (TLS) or 465 (SSL)'), 'number')}</div>
            <div class="grid2">${f('smtp_user', trh("misc.smtpUsername","SMTP username"))}${sf('smtp_pass', trh("misc.smtpPassword","SMTP password / API token"))}</div>
            ${f('smtp_from', trh("misc.fromAddress","From address"), trh("misc.fromAddressHint","The address customers see. Defaults to your shop email."))}
            <div class="row" style="gap:8px"><button class="btn ghost sm" id="verify-email">${trh("misc.verifySmtp","Verify SMTP")}</button><button class="btn ghost sm" id="test-email">${trh("misc.testEmail","Send test email")}</button>${disconnectBtn('smtp', trh("misc.refine.emailSending","email sending"))}<span class="dim" id="email-test-note" role="status" aria-live="polite" aria-atomic="true" style="font-size:11.5px"></span></div>
          </div></details>

        <details class="disc"><summary>${trh("misc.refine.smsSettings","Text-message settings")} — ${notif.sms ? trh("misc.refine.textingFrom","texting from {number}",{number:notif.sms_from||tr("misc.refine.yourNumber","your number")}) : settingT("settings-extra.misc.k1011136c8a1e","not connected, add your Twilio details")}</summary>
          <div class="disc-b">
            <div class="grid2">${f('twilio_sid', trh("misc.twilioSid","Twilio Account SID"), 'ACxxxxxxxx')}${sf('twilio_token', trh("misc.twilioToken","Twilio Auth Token"))}</div>
            ${f('twilio_from', trh("misc.fromNumber","From number or Messaging Service SID"), trh('misc.locale.twilioExample','+1XXXXXXXXXX or MGxxxxxxxx'))}
            <div class="row" style="gap:8px"><button class="btn ghost sm" id="test-sms">${trh("misc.testSms","Send test SMS")}</button>${disconnectBtn('twilio', trh("misc.refine.smsSending","text messaging"))}<span class="dim" id="sms-test-note" role="status" aria-live="polite" aria-atomic="true" style="font-size:11.5px"></span></div>
          </div></details>
      </div>
    </div>`}

    ${window.__EDITION === 'lite' ? `
    <div class="card">
      <div class="card-h"><h3>${trh("misc.takePayments","Take Payments")}</h3><span class="pill ${s.stripe_charges_enabled ? 'green' : ''}" id="pay-pill">${s.stripe_charges_enabled ? settingT("settings-extra.misc.k14e04b702731","Stripe connected") : (s.stripe_account_id ? trh("misc.refine.finishSetup","finish setup") : trh("misc.refine.notConnected","not connected"))}</span></div>
      <div class="card-b" id="online">
        <p class="dim" style="font-size:12.5px;margin-bottom:14px;line-height:1.6">${settingH("settings-extra.misc.k6dd7e06ea54e","Connect Stripe to accept card payments on your invoices — customers pay online and payouts go straight to your bank. A flat")} <strong style="color:var(--txt-2)">${trh("misc.stripeFee","4% fee")}</strong> ${settingH("settings-extra.misc.k83024e47df24","on collected payments covers card processing and the platform, so there's nothing else to set up or pay.")}</p>
        <div class="row" style="gap:8px">
          <button class="btn" id="connect-stripe">${s.stripe_charges_enabled ? settingT("settings-extra.misc.k6de8c4a95142","Manage Stripe") : (s.stripe_account_id ? settingT("settings-extra.misc.kaa4e305502c8","Finish Stripe setup") : settingT("settings-extra.misc.k7b6ba822b5d4","Connect Stripe"))}</button>
          ${disconnectBtn('stripe', 'Stripe', 'This shop stops being linked to that Stripe account: no new payment can be collected into it, and the Take Payments card goes back to &quot;not connected&quot;. Nothing already collected is touched, no invoice or payment record is deleted, and a card payment a customer is part-way through still lands on the right invoice. To take payments again, press Connect Stripe and go through Stripe&#39;s setup once more.')}
        </div>
      </div>
    </div>` : `
    <div class="card">
      <div class="card-h"><h3>${trh("misc.onlinePayments","Online ordering & payments")}</h3><span class="pill ${s.stripe_secret_set ? 'green' : ''}">${s.payment_provider==='authorize_net' ? settingT("settings-extra.misc.kb2d0b10b1c41","Authorize.net selected") : s.payment_provider==='off' ? settingT("settings-extra.misc.ka0c937297862","Manual payments") : s.stripe_secret_set ? settingT("settings-extra.misc.kd9d5fb791692","Stripe key saved") : settingT("settings-extra.misc.ka2313fd7ba08","Configure payments")}</span></div>
      <div class="card-b" id="online">
        <p class="dim" style="font-size:12.5px;margin-bottom:14px;line-height:1.6">${trh("misc.refine.onlineExplanation","Customers build DTF gang sheets on your website and pay through your payment provider. Funds arrive in your account; we never handle them. Without online payments, orders arrive as quotes for you to follow up.")}</p>


        <p><a class="btn ghost" href="#/payments">${trh("misc.paymentConnections","Payment connections — Stripe or Authorize.net")}</a></p><details class="disc"><summary>${trh("misc.refine.stripeKeys","Stripe keys")} — ${s.stripe_secret_set ? trh("misc.refine.stripeReplace","connected, replace the key") : trh("misc.refine.stripeBuilder","take card payment on the builder")}</summary>
          <div class="disc-b">
            <div class="grid2">
              ${sf('stripe_secret', trh("misc.stripeSecret","Your Stripe secret key"), trh("misc.refine.stripeSecretHelp","In Stripe: Developers → API keys → Secret key → Reveal. Starts with sk_live_ or sk_test_, not pk_. Stays on your server."))}
              ${f('stripe_publishable', trh("misc.stripePublishable","Your Stripe publishable key (optional)"), trh("misc.refine.stripePublicHelp","On the same page, starts with pk_live_ — optional for checkout"))}
            </div>
            <div class="row" style="gap:8px;margin-top:8px">${disconnectBtn('stripe', 'Stripe')}</div>
            <div id="stripe-err" style="font-size:11.5px;line-height:1.6;color:var(--red)"></div>
          </div></details>

        <details class="disc"><summary>${trh("misc.embedBuilder","Put the builder on your website")}</summary>
          <div class="disc-b">
            <div class="field">
              <label>${trh("misc.embedSnippet","Embed snippet — paste into any page")}</label>
              <textarea class="input" id="embed-snippet" readonly style="min-height:74px;font-family:ui-monospace,Menlo,monospace;font-size:12px" onclick="this.select()"></textarea>
              <div class="row" style="margin-top:8px;gap:8px">
                <button class="btn ghost sm" id="copy-embed">${trh("misc.copySnippet","Copy snippet")}</button>
                <a class="btn ghost sm" href="/embed/gangsheet${me.embed_key ? `?shop=${me.embed_key}` : ''}" target="_blank">${trh("misc.previewBuilder","Preview the builder ↗")}</a>
              </div>
            </div>
          </div></details>
      </div>
    </div>`}

    <div class="card">
      <div class="card-h"><h3>${trh("misc.driveStorage","Google Drive (art storage)")}</h3><span class="pill ${s.gdrive_connected ? 'green' : ''}">${s.gdrive_connected ? trh("misc.refine.connected","connected") : trh("misc.refine.optional","optional")}</span></div>
      <div class="card-b" id="gdrive">
        <p class="dim" style="font-size:12.5px;margin-bottom:2px;line-height:1.6">${trh("misc.storeArtwork","Store artwork in")} <strong style="color:var(--txt-2)">${trh("misc.ownDrive","your own Google Drive")}</strong> ${trh("misc.driveHint","on your own Google account, so there's no storage cap and you keep every file. You bring your own Google app, the same way you bring your own email and Stripe.")}</p>
        <details class="disc"><summary>${trh("misc.googleCredentials","Your Google Client ID & Secret + setup steps")}</summary>
          <div class="disc-b">
            <p class="dim" style="font-size:11.5px;line-height:1.7">${settingH("settings-extra.misc.k8bc1d53cc57c","In")} <strong>console.cloud.google.com</strong>${settingH("settings-extra.misc.kfec8d7367a39",": enable the")} <strong>Google Drive API</strong>${settingH("settings-extra.misc.k3ba5af00976f",", create an")} <strong>OAuth client ID</strong> ${settingH("settings-extra.misc.k06e3b9df9b1a","(Web application), and add this Authorized redirect URI:")}<br><code style="user-select:all;font-size:11px">${esc(location.origin)}/api/gdrive/callback</code></p>
            <div class="grid2">
              ${f('gdrive_client_id', trh("misc.googleClientId","Google Client ID"))}
              ${sf('gdrive_client_secret', trh("misc.googleClientSecret","Google Client secret"))}
            </div>
          </div></details>
        <div class="row" style="gap:10px;align-items:center;margin-top:10px">
          <button class="btn sm" type="button" id="gdrive-connect" ${s.gdrive_client_id && s.gdrive_client_secret_set ? '' : 'disabled title="Save your Client ID and secret first"'}>${s.gdrive_connected ? settingT("settings-extra.misc.k29982c53b4ee","Reconnect Drive") : settingT("settings-extra.misc.k6c51d50b7a4b","Connect Drive")}</button>
          ${s.gdrive_connected ? ("<button class=\"btn ghost sm\" type=\"button\" id=\"gdrive-disconnect\">" + trh("misc.disconnect","Disconnect") + "</button>") : ''}
          <span class="dim" id="gdrive-note" role="status" aria-live="polite" aria-atomic="true" style="font-size:11.5px">${s.gdrive_connected ? `<span style="color:var(--accent)">${icon('check', 'ico ico-inline')} ${trh("misc.refine.driveSaved","Art saves to your Drive")}</span>` : ''}</span>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-h"><h3>${trh("misc.wholesaleSuppliers","Wholesale Suppliers")}</h3><span class="pill ${(s.ss_account && s.ss_api_key_set) || (s.sanmar_user && s.sanmar_pass_set) || (s.alpha_account && s.alpha_pass_set) ? 'green' : ''}">${(s.ss_account && s.ss_api_key_set) || (s.sanmar_user && s.sanmar_pass_set) || (s.alpha_account && s.alpha_pass_set) ? trh("misc.refine.connected","connected") : trh("misc.refine.optional","optional")}</span></div>
      <div class="card-b" id="suppliers">
        <p class="dim" style="font-size:12.5px;margin-bottom:2px;line-height:1.6">${trh("misc.distributorConnect","Connect a distributor to pull")} <strong style="color:var(--txt-2)">${trh("misc.liveBlankCosts","live blank costs + inventory")}</strong> ${trh("misc.distributorHint","into job ROI, the Products lookup, and consolidated purchase orders. Left blank, the built-in catalog answers instantly — nothing breaks.")}</p>
        <details class="disc"><summary>${trh("misc.distributorLogins","Distributor logins — S&S Activewear, SanMar")}</summary>
          <div class="disc-b">
            <p class="dim" style="font-size:11.5px;line-height:1.6">${trh("misc.ssAcquisition","Since S&S acquired AlphaBroder, one S&S key now covers both catalogs.")}</p>
            <div class="grid2">
              ${f('ss_account', settingT("settings-extra.misc.k640d7a7f8e9a","S&S Activewear account #"))}
              ${sf('ss_api_key', settingT("settings-extra.misc.kd42c008614af","S&S API key"), trh('misc.locale.ssExample','ssactivewear.com → My Account → API, or api@ssactivewear.com'))}
            </div>
            <div class="grid2">
              ${f('sanmar_user', trh("misc.sanmarUsername","SanMar username"))}
              ${sf('sanmar_pass', trh("misc.sanmarPassword","SanMar password"))}
            </div>
            ${f('sanmar_cust', settingT("settings-extra.misc.kd7cacf6c9112","SanMar customer #"), trh("misc.sanmarHint","Required for SanMar customer-specific pricing"))}
            <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">
              ${disconnectBtn('ss', 'S&amp;S Activewear')}${disconnectBtn('sanmar', 'SanMar')}${disconnectBtn('alpha', 'AlphaBroder')}
            </div>
          </div></details>
        <div class="row" style="gap:10px;align-items:center;margin-top:10px">
          <button class="btn sm ghost" type="button" id="sup-test">${trh("misc.testStyle","Test with a real style")}</button>
          <input class="input" id="sup-style" placeholder="Gildan 5000" style="max-width:180px">
          <span class="dim" id="sup-test-note" role="status" aria-live="polite" aria-atomic="true" style="font-size:11.5px"></span>
        </div>
      </div>
    </div>

    ${aiCard(aiInfo, esc)}
    ${slackCard(esc)}

    <div data-settings-card="team">${staffCard(d, me, esc)}</div>

    <div class="card" data-settings-card="data">
      <div class="card-h"><h3>${trh("misc.yourData","Your Data")}</h3><span class="pill green">${trh("misc.noLockin","no lock-in")}</span></div>
      <div class="card-b">
        <p class="dim" style="font-size:12.5px;margin-bottom:12px;line-height:1.6">${trh("misc.dataComplete","Everything is yours, complete, right now —")} <strong style="color:var(--txt-2)">${trh("misc.lineItemsSizes","including line items and size breakdowns")}</strong>.
          ${trh("misc.refine.dataFreedom","No support ticket, no fee, no waiting. The database is a single file you can copy.")}</p>
        ${me.can_manage === false
          ? `<p class="dim" style="font-size:12.5px;margin:0">${trh("misc.exportsRestricted","Exporting is limited to owners and managers. Ask one of them for a copy — it is the whole database, and it is yours.")}</p>`
          : `<a class="btn ghost sm" href="/api/export/all.json" download>${trh("misc.downloadJson","Download everything (JSON)")}</a>
        <details class="disc"><summary>${trh("misc.downloadCsv","One table at a time (CSV)")}</summary>
          <div class="disc-b"><div class="wrap-row">
            ${['contacts', 'estimates', 'line_items', 'invoices', 'payments', 'jobs', 'shipments', 'shipment_events', 'activities']
              .map((t) => `<a class="btn ghost sm" href="/api/export/${t}.csv" download>${({"contacts":trh("misc.refine.export.contacts","Contacts"),"estimates":trh("misc.refine.export.estimates","Estimates"),"line_items":trh("misc.refine.export.line_items","Line items"),"invoices":trh("misc.refine.export.invoices","Invoices"),"payments":trh("misc.refine.export.payments","Payments"),"jobs":trh("misc.refine.export.jobs","Jobs"),"shipments":trh("misc.refine.export.shipments","Shipments"),"shipment_events":trh("misc.refine.export.shipment_events","Shipment events"),"activities":trh("misc.refine.export.activities","Activities")})[t]} (CSV)</a>`).join('')}
          </div></div></details>`}
      </div>
    </div>

    ${me.can_manage === false
      ? ("<div class=\"card\"><div class=\"card-b dim\" style=\"font-size:12.5px\">"+settingH("settings-extra.misc.kaf3f12e161fd","You have")+" <strong>"+settingH("settings-extra.misc.k1562206543da","staff")+"</strong> "+settingH("settings-extra.misc.ke4910fe02fa4","access — settings are read-only. Ask an owner or manager to change shop settings, keys, or integrations.")+"</div></div>")
      : ("<div class=\"row\" style=\"justify-content:flex-end\"><button class=\"btn\" id=\"save\">" + trh("misc.saveSettings","Save settings") + "</button></div>")}
  </div>`

  if(core){
    // Logo and workspace title have one editor now; do not overwrite branding with general settings.
    const identity=document.getElementById('setting-identity')
    if(identity)identity.textContent=tr('misc.workflow.orgName','Organization name')
    document.getElementById('logo-pick')?.closest('.field')?.remove()
    document.querySelector('[aria-labelledby="setting-brand"]')?.remove()
    if(me.can_manage!==false&&identity){const note=document.createElement('p');note.className='settings-brand-link';note.innerHTML=trh('misc.workflow.brandHelp','Set the logo, interface name and colors together in')+' <a href="#/branding">'+trh('misc.branding','Logo & colors')+'</a>.';identity.parentElement.append(note)}
    for(const id of ['modes','online','gdrive','suppliers','ai','slack'])document.getElementById(id)?.closest('.card')?.remove()
    document.querySelectorAll('.settings-jumps [data-settings-jump="ai"],.settings-jumps [data-settings-jump="slack"],.settings-jumps [data-settings-jump="modes"],.settings-jumps a[href="#/setup"]').forEach(el=>el.remove())
    const delivery=document.getElementById('delivery')
    delivery?.querySelector('[name="twilio_sid"]')?.closest('details')?.remove()
    document.querySelector('[name="deposit_percent"]')?.closest('.field')?.remove()
    delivery?.closest('.card')?.querySelectorAll('.deliv')[1]?.remove()
    const jump=document.querySelector('[data-settings-jump="delivery"]');if(jump)jump.textContent=tr('core.modules.smtp','Email (SMTP)')
    const heading=delivery?.closest('.card')?.querySelector('h3');if(heading)heading.textContent=tr('core.modules.smtp','Email (SMTP)')
    const desc=delivery?.querySelector('p');if(desc)desc.textContent=tr('core.modules.smtpHelp','Configure your own SMTP server for explicit messages. External SMS and relay modules are not installed.')
    if(!me.single_tenant&&me.can_manage!==false){const nav=document.querySelector('.settings-jumps');nav?.insertAdjacentHTML('beforeend',`<a href="#/agent-keys">${trh('core.modules.constructor','Constructor connection')}</a>`)}
  }
  /* Settings is ONE long form — eleven cards and a single Save settings button at the bottom — and
   * five controls on that same page used to throw the whole thing away without asking: a logo
   * upload, a logo removal, returning from Stripe Connect, and both Disconnect buttons, two of
   * which called location.reload(). Each re-rendered from the STORED values, so an owner who
   * pasted their SMTP password, their Stripe keys and their costing numbers and then uploaded
   * their logo got "Logo saved" and an empty form. There was no dirty tracking anywhere; the only
   * beforeunload guard in the app is the price-matrix editor's, which is the pattern copied here.
   *
   * location.reload() was worse than a repaint: it also drops the hash route. */
  // Module-level (declared at the foot of this file), NOT here. The beforeunload listener below is
  // bound once per page load behind window.__pscSettingsGuard, so a flag declared in this function
  // would be captured from the FIRST render only — and every later visit to Settings, after a Save,
  // a logo upload, a disconnect, an invite, or simply coming back, made a new one the listener
  // could not see. The reload/tab-close guard worked once per session and then silently never
  // again, on the screen holding the SMTP password and the Stripe keys. Every other screen with
  // this pattern (matrices, estimates, agent, pricing, onboarding) already keeps it at module
  // level; this was the one copy that did not.
  const workspace=document.querySelector('.settings-workspace'),navigation=workspace.querySelector('.settings-jumps')
  const panel=document.createElement('div');panel.className='settings-panels';panel.id='settings-panels'
  const paneFor=card=>{
    if(card.dataset.settingsCard)return card.dataset.settingsCard
    for(const id of ['shop','costing','delivery','terms','ai','slack','modes','online','gdrive','suppliers'])if(card.querySelector('#'+id))return id==='terms'?'wording':['online','gdrive','suppliers','ai','slack'].includes(id)?'integrations':id
    return null
  }
  workspace.append(panel)
  const panels=new Map()
  for(const card of Array.from(workspace.children)){
    if(card===panel||card===navigation)continue
    const key=paneFor(card);if(!key)continue
    let pane=panels.get(key)
    if(!pane){pane=document.createElement('section');pane.dataset.settingsPane=key;pane.id='settings-pane-'+key;pane.className='settings-pane';panels.set(key,pane);panel.append(pane)}
    pane.append(card)
  }
  // Existing staff card links are useful once in the global settings menu, not repeated below every form.
  const team=panels.get('team')
  const links=team?Array.from(team.querySelectorAll('a[href]')):[]
  for(const link of links)navigation.append(link)
  if(core&&links.length){team.remove();panels.delete('team')}
  const extraPanes={wording:tr("misc.workflow.documents","Document terms and messages"),data:tr("misc.yourData","Your Data"),integrations:tr("misc.workflow.integrations","External services"),team:tr("misc.workflow.access","Employees and access")}
  // Legacy external-service jump aliases share one pane. Core editions have already removed unsupported services above.
  navigation.querySelectorAll('[data-settings-jump="ai"],[data-settings-jump="slack"]').forEach(b=>b.remove())
  const buttons=new Map()
  for(const [key,pane] of panels){
    let button=navigation.querySelector('[data-settings-jump="'+key+'"]')
    if(!button){button=document.createElement('button');button.type='button';button.dataset.settingsJump=key;button.textContent=extraPanes[key]||key;navigation.append(button)}
    button.setAttribute('aria-controls',pane.id);button.setAttribute('aria-pressed','false');buttons.set(key,button)
    pane.setAttribute('aria-label',button.textContent)
  }
  const regionalSection=workspace.querySelector('[aria-labelledby="setting-region"]')
  const shopPane=panels.get('shop'),shopHeading=shopPane?.querySelector('.card-h h3')
  if(regionalSection&&shopPane){
    const button=document.createElement('button');button.type='button';button.dataset.settingsJump='regional';button.textContent=tr('misc.workflow.regionalNav','Currency and regional format');button.setAttribute('aria-controls',shopPane.id);button.setAttribute('aria-pressed','false');navigation.append(button)
    const organized=new Map();for(const [key,value] of buttons){organized.set(key,value);if(key==='shop')organized.set('regional',button)}buttons.clear();for(const [key,value] of organized)buttons.set(key,value)
  }
  const linkNodes=Array.from(navigation.querySelectorAll('a[href]'))
  for(const link of linkNodes)link.classList.remove('btn','ghost','primary','sm')
  const groups=[[tr("misc.workflow.localSettings","Organization settings"),[...buttons.values()]],[tr("misc.workflow.related","Related screens"),linkNodes]]
  for(const [label,nodes] of groups){if(!nodes.length)continue;const related=nodes===linkNodes,group=document.createElement(related?'details':'div');group.className='settings-nav-group'+(related?' settings-related':'');const heading=document.createElement(related?'summary':'h3');heading.textContent=label;group.append(heading);if(related){group.open=window.matchMedia('(min-width:851px)').matches;const inside=document.createElement('div');inside.className='settings-related-links';for(const node of nodes)inside.append(node);group.append(inside)}else for(const node of nodes)group.append(node);navigation.append(group)}
  const backToSections=document.createElement('button');backToSections.type='button';backToSections.className='btn ghost settings-back-sections';backToSections.textContent=tr('misc.workflow.backSections','Back to settings sections');backToSections.onclick=()=>{backToSections.classList.remove('is-needed');navigation.scrollIntoView({block:'start'});buttons.get(settingsPane)?.focus({preventScroll:true})};panel.prepend(backToSections)
  const saveButton=workspace.querySelector('#save')
  if(saveButton){saveButton.textContent=tr('misc.workflow.saveAll','Save all changes');const bar=saveButton.parentElement;bar.classList.add('settings-action-row');panel.append(bar)}
  const readonly=Array.from(workspace.children).find(el=>el!==navigation&&el!==panel&&el.classList.contains('card'));if(readonly)panel.append(readonly)
  const alias=key=>['ai','slack','online','gdrive','suppliers'].includes(key)?'integrations':key==='terms'||key==='tpl'?'wording':key
  function selectSettingsPane(key,{focus=false}={}){
    key=alias(key);if(!panels.has(key)&&key!=='regional')key='shop'
    settingsPane=key
    for(const [name,pane] of panels)pane.hidden=name!==key&&!(key==='regional'&&name==='shop')
    if(regionalSection&&shopPane){
      for(const fieldGroup of shopPane.querySelectorAll('.settings-field-group'))fieldGroup.hidden=key==='regional'?fieldGroup!==regionalSection:fieldGroup===regionalSection
      if(shopHeading){shopHeading.textContent=key==='regional'?tr('misc.workflow.regionalNav','Currency and regional format'):tr('misc.shop','Shop');shopPane.setAttribute('aria-label',shopHeading.textContent)}
    }
    for(const [name,button] of buttons)button.setAttribute('aria-pressed',String(name===key))
    if(focus){backToSections.classList.add('is-needed');const pane=panels.get(key==='regional'?'shop':key);pane.setAttribute('tabindex','-1');pane.focus({preventScroll:true});panel.scrollIntoView({block:'start'})}
  }
  function revealSettingsField(el,message){
    const pane=el?.closest('[data-settings-pane]')
    if(pane)selectSettingsPane(regionalSection?.contains(el)?'regional':pane.dataset.settingsPane)
    for(let d=el?.closest('details');d;d=d.parentElement?.closest('details'))d.open=true
    if(el&&message){const error=document.createElement('small');error.className='settings-inline-error';error.id=el.id+'-error';document.getElementById(error.id)?.remove();error.textContent=message;el.after(error);el.setAttribute('aria-invalid','true');el.dataset.settingsErrorId=error.id;el.setAttribute('aria-describedby',[...new Set((el.getAttribute('aria-describedby')||'').split(' ').filter(Boolean).concat(error.id))].join(' '))}
    el?.focus();el?.select?.()
  }
  const requestedSection=new URLSearchParams(location.hash.split('?')[1]||'').get('section')
  const currentAccount=window.__me
  if(settingsPaneAccount!==currentAccount||settingsPaneRoute!==location.hash){settingsPaneAccount=currentAccount;settingsPaneRoute=location.hash;settingsPane=alias(requestedSection||'shop')}
  for(const [key,button] of buttons)button.onclick=()=>selectSettingsPane(key,{focus:true})
  selectSettingsPane(settingsPane||'shop')
  const formatPreview=document.getElementById('settings-format-preview')
  const syncRegion=()=>{if(formatPreview)formatPreview.textContent=regionalExample(document.getElementById('fs-currency').value,document.getElementById('fs-locale').value)}
  document.getElementById('fs-currency')?.addEventListener('change',syncRegion)
  document.getElementById('fs-locale')?.addEventListener('change',syncRegion)
  settingsDirty = false
  // Element-based, not '#view [name]'. Two sets of real settings carry no name attribute at all:
  // the extended-size upcharge grid (id/data-up only) and the whole lite-edition "Sending Email"
  // card (mail-user, mail-pass, mail-host, mail-port). Both save correctly, and neither was
  // visible to the guard — so typing real 2XL-5XL upcharges or a mail password and then clicking
  // a sidebar link discarded them with no prompt, on the same page that DOES prompt if you touched
  // the shop name. File inputs are excluded: choosing a logo triggers its own upload and repaint,
  // and must not leave the page looking unsaved.
  /* The only Save settings button is at the very bottom of a page of sixty-odd fields. Change the
   * tax rate at the top and nothing in sight says it is not saved yet, or how to save it. This bar
   * appears with the first change and stays at the foot of the screen; it presses the same button,
   * so there is still one save path. */
  let leavingAfterSave = false, savingSettings = false
  const showSaveBar = () => {
    if (!$('#save') || $('#settings-savebar')) return
    const bar = document.createElement('div')
    bar.id = 'settings-savebar'
    bar.setAttribute('role', 'status')
    bar.className = 'settings-savebar'
    bar.innerHTML = '<span class="settings-savebar-msg">'+trh("misc.unsavedChanges","You have unsaved changes")+'</span>'
    const button=$('#save');bar.append(button)
    $('#view').appendChild(bar)
  }
  const markSettingsDirty = event => {
    settingsDirty = true; showSaveBar()
    const field=event?.target
    if(field?.dataset.settingsErrorId){document.getElementById(field.dataset.settingsErrorId)?.remove();const references=(field.getAttribute('aria-describedby')||'').split(' ').filter(x=>x&&x!==field.dataset.settingsErrorId);delete field.dataset.settingsErrorId;field.removeAttribute('aria-invalid');if(references.length)field.setAttribute('aria-describedby',references.join(' '));else field.removeAttribute('aria-describedby')}
    const key=regionalSection?.contains(field)?'regional':field?.closest('[data-settings-pane]')?.dataset.settingsPane,button=buttons.get(key)
    if(button){button.dataset.dirty='true';button.setAttribute('aria-label',button.textContent+' — '+tr('misc.unsavedChanges','You have unsaved changes'))}
  }
  for (const el of $$('#view input:not([type=file]), #view select, #view textarea')) el.addEventListener('input', markSettingsDirty)
  const repaint = () => repaintSettings()
  const repaintChrome = () => { repaint(); window.dispatchEvent(new Event('psc:settings')) }

  /* The paths the app DOES control: the sidebar, the tabbar, the `g` keyboard shortcuts and the
   * browser's Back button. Every one of them is a hash change, and a hash change fires no
   * beforeunload — so the listener below never saw any of them. This is the choke point that does.
   * Refusing owns re-issuing the navigation once the shop has answered. */
  // Save is the answer most people want on the way out, and the dialog only offered to throw the
  // work away. A refused save (a bad key, a server error) has already said why and stays put.
  const saveThenGo = async (to) => {
    leavingAfterSave = true
    try { await $('#save')?.onclick?.() } finally { leavingAfterSave = false }
    if (!settingsDirty) go(to)
  }
  guardLeave((to) => {
    if (!settingsDirty) return true
    if(savingSettings){toast(tr("misc.workflow.saving","Saving settings, please wait…"));return false}
    confirmModal(tr("misc.leaveWithoutSave","Leave without saving?"), tr("misc.browserOnly","The settings you changed are only in this browser so far."),
      () => { settingsDirty = false; go(to) }, tr("misc.discardChanges","Discard changes"), { label: tr("misc.saveContinue","Save and continue"), run: () => saveThenGo(to) })
    return false
  })
  // The paths the app does not control: tab close, reload, navigating off the origin entirely. NOT
  // the browser's Back button — that is a hash change and fires no beforeunload; the guardLeave
  // above catches it. Bound once, and it only speaks while the settings form is on screen.
  if (!window.__pscSettingsGuard) {
    window.__pscSettingsGuard = true
    window.addEventListener('beforeunload', (e) => {
      if (!settingsDirty || !document.getElementById('save')) return
      e.preventDefault(); e.returnValue = ''
    })
  }

  // Embed snippet — an iframe the shop drops onto their own site. Carries the shop's embed key
  // so orders route to this shop's account and Stripe.
  const snippet = `<iframe src="${location.origin}/embed/gangsheet${me.embed_key ? `?shop=${me.embed_key}` : ''}" title="${trh("misc.gangBuilder","Gang Sheet Builder")}"
  style="width:100%;max-width:960px;height:760px;border:0" loading="lazy"></iframe>`
  // The gang-sheet embed card only exists in the pro edition — guard so lite's settings don't crash.
  if ($('#embed-snippet')) {
    $('#embed-snippet').value = snippet
    $('#copy-embed').onclick = () => copyText(snippet, settingT("settings-extra.misc.k41ba7a8b83f8","Embed snippet copied"))
  }

  // Lite (Print Shop Control): Stripe Connect onboarding. The button kicks off (or resumes) Express
  // onboarding; returning from Stripe (?stripe=connected) refreshes and caches the charge state.
  const connectBtn = $('#connect-stripe')
  if (connectBtn) connectBtn.onclick = async () => {
    connectBtn.disabled = true; connectBtn.textContent = settingT("settings-extra.misc.ke11c4c82a65f","Opening Stripe…")
    try { const r = await api.post('/api/stripe/connect', {}); if (r.url) { location.href = r.url; return } }
    catch (e) { toast(e.message, true) }
    connectBtn.disabled = false
  }
  if (connectBtn && new URLSearchParams(location.hash.split('?')[1] || location.search).get('stripe') === 'connected') {
    try {
      const st = await api.get('/api/stripe/connect/status')
      toast(st.charges_enabled ? settingT("settings-extra.misc.k5897d11deb41","Stripe connected — you can take payments") : settingT("settings-extra.misc.k7ad42f74d066","Stripe setup started — finish the remaining steps to go live"))
      if (st.charges_enabled) repaint()
    } catch { /* non-fatal */ }
  }

  // Logo upload. Multipart, so it goes on its own endpoint rather than through the settings patch;
  // re-renders on success so the preview and the Replace/Remove buttons stay truthful.
  const pick = $('#logo-pick')
  if (pick) {
    pick.onclick = () => $('#logo-file').click()
    $('#logo-file').onchange = async () => {
      const file = $('#logo-file').files[0]
      if (!file) return
      pick.disabled = true; pick.textContent = settingT("settings-extra.misc.k5ce44dd77dae","Uploading…")
      try {
        const fd = new FormData(); fd.append('file', file)
        const r = await fetch('/api/settings/logo', { method: 'POST', body: fd })
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error || settingT("settings-extra.misc.k6efc5d27f30b","Upload failed"))
        toast(tr("misc.logoSaved","Logo saved"))
        repaintChrome()
      } catch (e) { toast(e.message, true); pick.disabled = false; pick.textContent = settingT("settings-extra.misc.kc33300828178","Upload logo") }
    }
  }
  const logoClear = $('#logo-clear')
  // The mildest of the three raw deletes — a logo can be uploaded again — but it comes off every
  // document the shop sends from the moment it is clicked, and it was still one click.
  if (logoClear) logoClear.onclick = () => confirmModal(tr("misc.removeLogo","Remove your logo?"),
    tr("misc.removeLogoHint","It comes off every estimate, invoice, proof and receipt you send from now on. You can upload it again at any time."),
    async () => {
      try { await api.del('/api/settings/logo'); toast(tr("misc.logoRemoved","Logo removed")); repaintChrome() }
      catch (e) { toast(e.message, true) }
    }, tr("misc.remove","Remove"))

  // Lite "Sending Email": provider preset fills the technical fields, so the shop only supplies its
  // own address and an app password — and mail then goes out from the shop's own domain.
  const mailProv = $('#mail-prov')
  if (mailProv) {
    const syncProv = () => {
      const p = MAIL_PRESETS[mailProv.value]
      $('#mail-hint').innerHTML = p?.appPw || ''
      $('#mail-manual').style.display = mailProv.value === 'other' ? '' : 'none'
    }
    mailProv.onchange = syncProv

    $('#mail-save').onclick = async () => {
      const prov = mailProv.value
      const preset = MAIL_PRESETS[prov]
      const user = $('#mail-user').value.trim()
      const pass = $('#mail-pass').value
      if (!prov) { toast(tr("misc.selectMailHost","Pick who hosts your email"), true); return }
      if (!user) { toast(tr("misc.addSender","Add the email address you send from"), true); return }
      if (!pass && !s.smtp_pass_set) { toast(tr("misc.addPassword","Add your email password"), true); return }
      const host = prov === 'other' ? $('#mail-host').value.trim() : preset.host
      const port = prov === 'other' ? ($('#mail-port').value || '587') : preset.port
      if (!host) { toast(tr("misc.addMailServer","Add your mail server"), true); return }
      const btn = $('#mail-save'); btn.disabled = true; btn.textContent = settingT("settings-extra.misc.k23e39291d613","Saving…")
      try {
        // An empty smtp_pass means "keep the stored one" (applySettingsPatch preserves secrets),
        // so sending it blank on a details-only edit is safe.
        await api.put('/api/settings', {
          smtp_host: host, smtp_port: String(port), smtp_secure: prov === 'other' ? '' : (preset.secure || ''),
          smtp_user: user, smtp_from: user, smtp_pass: pass,
        })
        toast(settingT("settings-extra.misc.k1e622110d0d8","Email connected — send yourself a test to be sure"))
        repaint()
      } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = settingT("settings-extra.misc.kcecd0c56d299","Connect email") }
    }

    $('#mail-test').onclick = async () => {
      const note = $('#mail-note')
      // The test endpoint only delivers to the shop's own address or the signed-in member's, so
      // this can never be used to mail a stranger.
      const to = s.shop_email || me.member?.email || ''
      if (!to) { note.textContent = settingT("settings-extra.misc.k402d7a1fdec0","Add your shop email first."); return }
      note.textContent = `Sending to ${to}…`
      try {
        const r = await api.post('/api/notify/test', { channel: 'email', to })
        note.innerHTML = r.delivered
          ? `${icon('check', 'ico ico-inline')} Sent to ${esc(to)} — check your inbox.`
          : `Couldn't send: ${esc(r.error || 'check the address and password')}`
        announce(r.delivered ? `Test email sent to ${to}.` : `Could not send. ${r.error || 'check the address and password'}`, !r.delivered)
      } catch (e) { note.textContent = e.message; announce(e.message, true) }
    }
  }

  /**
   * Stripe hands you two keys on the same page and they differ by two characters. Pasting the
   * publishable one into the secret box used to save cleanly and light a green "Stripe connected"
   * pill — the shop then believed it could take money, and every checkout failed. Catch it here,
   * before the save, and say which key and where it lives rather than "invalid key".
   */
  const stripeKeyProblem = (payload) => {
    const sec = String(payload.stripe_secret || '').trim()
    const pub = String(payload.stripe_publishable || '').trim()
    if (sec && !/^(sk|rk)_/.test(sec)) {
      return { name: 'stripe_secret', msg: /^pk_/.test(sec)
        ? settingT("settings-extra.misc.k9f7f1c65638b","That’s your publishable key (pk_…), not your secret key. In Stripe open Developers → API keys → Standard keys, find the row named Secret key, click Reveal, and paste that — it starts with sk_live_ or sk_test_.")
        : settingT("settings-extra.misc.kacbc6def00b1","That doesn’t look like a Stripe secret key. In Stripe open Developers → API keys → Standard keys → Secret key → Reveal. It starts with sk_live_ or sk_test_.") }
    }
    if (pub && !/^pk_/.test(pub)) {
      return { name: 'stripe_publishable', msg: /^(sk|rk)_/.test(pub)
        ? settingT("settings-extra.misc.kbd08eb5ef6f0","That’s your secret key — it belongs in the field above. The publishable key is on the same Stripe page and starts with pk_live_ or pk_test_.")
        : settingT("settings-extra.misc.k5573e410c0e6","A Stripe publishable key starts with pk_live_ or pk_test_ (Developers → API keys). Leave it blank if you don’t have one.") }
    }
    return null
  }

  const saveBtn = $('#save')
  if (saveBtn) saveBtn.onclick = async () => {
    if(savingSettings)return
    // Every settings card that holds a [name] field. #gdrive was missing from this list, and the
    // only other writer of its two keys is the Connect Drive button — which is rendered disabled
    // until they are already saved. A shop pasted its Google Client ID and secret, was told
    // "Settings saved", and came back to two blank fields and a greyed-out button, with no error
    // anywhere and no second path in the product. Some cards only exist in one edition, so a
    // missing container is skipped rather than throwing.
    const CARDS = ['#shop', '#costing', '#ai', '#slack', '#online', '#suppliers', '#gdrive', '#modes', '#delivery', '#terms', '#tpl']
    const payload = Object.assign({}, ...CARDS.map((sel) => ($(sel) ? formData($(sel)) : {})))
    for(const [key,kind] of Object.entries(measureKinds))if(key in payload)payload[key]=U.read(payload[key],kind,s[key])
    // The upcharge inputs deliberately carry no `name`, so formData ignores them: they are one
    // setting, not four. applySettingsPatch serialises a JSON-shaped setting given as an object.
    const upBoxes = $$('[data-up]')
    if (upBoxes.length) {
      // MERGE over what is stored, never replace it. This was a whole-map replace built from
      // whatever boxes happened to be on screen, and it is sent by the single Save button that
      // covers all eleven settings cards — so changing the shop's PHONE NUMBER deleted every rate
      // whose box the card did not render. Measured: a 180-piece order with tall sizes re-quoted
      // from $1,792.00 to $1,732.00, with no screen able to put the rates back.
      const keep = (() => {
        try { const v = JSON.parse(s.size_upcharges); return v && typeof v === 'object' && !Array.isArray(v) ? v : {} }
        catch { return {} }
      })()
      payload.size_upcharges = { ...keep, ...Object.fromEntries(upBoxes.map((el) => [el.dataset.up, Math.max(0, Number(el.value) || 0)])) }
    }
    // Two whole-number settings with a range. Blank means "leave it as it is", never zero.
    for (const [key, lo, hi, what] of [['deposit_percent', 1, 100, settingT("settings-extra.misc.k62d5bc66119e","The deposit is a percentage from 1 to 100.")], ['default_turnaround_days', 1, 120, settingT("settings-extra.misc.k2bcb8cd7e2c3","Standard turnaround is 1 to 120 working days.")]]) {
      if (!(key in payload)) continue
      if (payload[key] === null || payload[key] === '') { delete payload[key]; continue }
      const n = Number(payload[key])
      if (!Number.isFinite(n) || n < lo || n > hi) {
        const el = $(`[name="${key}"]`)
        if(el) revealSettingsField(el,what)
        toast(what, true)
        return
      }
      payload[key] = String(Math.round(n))
    }
    const err = $('#stripe-err')
    if (err) err.textContent = ''
    const bad = stripeKeyProblem(payload)
    if (bad) {
      // The field is inside a closed disclosure, so an inline message alone would be invisible.
      // Open its drawer, put the cursor in the offending box, and say it out loud too.
      const el = $(`[name="${bad.name}"]`)
      if(el) revealSettingsField(el,bad.msg)
      if (err) err.textContent = bad.msg
      toast(bad.msg, true)
      return
    }
    // A currency change changes the currency label, never the existing amounts.
    if (payload.currency && String(payload.currency).toUpperCase() !== cur.toUpperCase()) {
      if (!window.confirm(tr("misc.currencyChangeConfirm","Changing the currency changes its label only. Amounts are not converted. Existing invoices will be shown in the new currency. Make sure the amounts belong to it."))) return
      payload.confirm_currency_change = true
    }
    savingSettings=true
    const locked=Array.from(workspace.querySelectorAll('input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)'))
    if(!locked.includes(saveBtn))locked.push(saveBtn)
    for(const element of locked)element.disabled=true
    saveBtn.textContent=tr('misc.workflow.saving','Saving settings, please wait…')
    try {
      const saved = await api.put('/api/settings', payload)
      // The server answers with what it stored (normalised — 'eur' came back 'EUR'). Apply it here
      // so the re-render below, and every screen after it, already writes money the new way.
      setShopFormat(saved)
      // Saving on the way out (the leave dialog) must not repaint Settings: that repaint is async
      // and landed AFTER the next screen had drawn, leaving Settings on screen under another URL.
      toast(tr("misc.settingsSaved","Settings saved")); settingsDirty = false; if (!leavingAfterSave && routeIsCurrent(route) && location.hash.split('?')[0]==='#/settings') await settingsView(); window.dispatchEvent(new Event('psc:settings'))
    }
    catch (e) { toast(e.message, true) }
    finally{savingSettings=false;for(const element of locked)if(element.isConnected)element.disabled=false;if(saveBtn.isConnected)saveBtn.textContent=tr('misc.workflow.saveAll','Save all changes')}
  }

  // AI card: swap the model list when the provider changes; test the key without saving.
  const aiProviders = aiInfo?.providers || []
  if($('#ai-prov'))$('#ai-prov').onchange = () => {
    const p = aiProviders.find((x) => x.id === $('#ai-prov').value)
    const models = p?.models || []
    $('#ai-model').innerHTML = models.length ? models.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('') : ("<option value=\"\">" + trh("misc.chooseProviderFirst","— pick a provider first —") + "</option>")
    if (p) $('#ai-key').placeholder = p.keyHint || tr('misc.locale.apiKey','API key')
  }
  if($('#ai-test'))$('#ai-test').onclick = async () => {
    const provider = $('#ai-prov').value
    const note = $('#ai-note')
    if (!provider) { note.innerHTML = ("<span class=\"dim\">" + trh("misc.pickProvider","Pick a provider to test.") + "</span>"); return }
    const key = $('#ai-key').value.trim()
    note.innerHTML = ("<span class=\"dim\">" + trh("misc.testing","Testing…") + "</span>")
    try {
      const r = await api.post('/api/ai/test', { provider, model: $('#ai-model').value, api_key: key, use_saved: !key })
      note.innerHTML = r.available
        ? `<span style="color:var(--accent)">${icon('check', 'ico ico-inline')} ${trh('misc.locale.aiConnected','Connected — {via} · {model}',{via:r.via||'',model:r.model||''})}</span>`
        : `<span style="color:var(--red)">${icon('x', 'ico ico-inline')} ${esc(r.reason || settingT("settings-extra.misc.k031a8f0f659d","Failed"))}</span>`
      announce(r.available ? tr('misc.locale.aiConnected','Connected — {via} · {model}',{via:r.via||'',model:r.model||''}) : tr('misc.locale.aiFailed','AI connection test failed: {reason}',{reason:r.reason||tr('misc.locale.checkCredentials','Check credentials')}), !r.available)
    } catch (e) { note.innerHTML = `<span style="color:var(--red)">${icon('x', 'ico ico-inline')} ${esc(e.message)}</span>`; announce(e.message, true) }
  }

  // Slack card: fetch the ready-to-paste manifest, and let the owner verify the token themselves.
  ;(async () => {
    const pill = $('#slack-pill'), note = $('#slack-note'), box = $('#slack-manifest')
    if (!pill) return
    try {
      const d = await api.get('/api/slack-setup')
      if (d.unavailable) { pill.textContent = tr('misc.locale.unavailable','unavailable'); note.textContent = d.reason; return }
      box.value = d.manifest
      const ev = $('#slack-url-events'), cm = $('#slack-url-cmd')
      if (ev) ev.textContent = d.events_url
      if (cm) cm.textContent = d.command_url
      pill.textContent = d.connected ? tr("misc.refine.connected","connected") : (d.has_token || d.has_secret) ? tr("misc.refine.finishSetup","finish setup") : tr("misc.refine.notConnected","not connected")
      pill.className = `pill ${d.connected ? 'green' : (d.has_token || d.has_secret) ? 'amber' : ''}`
      if (d.has_token) $('#slack-token').placeholder = savedSecret()
      if (d.has_secret) $('#slack-secret').placeholder = savedSecret()
    } catch (e) { pill.textContent = tr('misc.locale.unavailable','unavailable'); note.textContent = e.message }
  })()
  if ($('#slack-copy')) $('#slack-copy').onclick = () => copyText($('#slack-manifest').value, settingT("settings-extra.misc.kfbaedd335f52","Manifest copied — paste it into Slack"))
  if ($('#slack-test')) $('#slack-test').onclick = async () => {
    const note = $('#slack-note')
    note.innerHTML = ("<span class=\"dim\">" + trh("misc.testing","Testing…") + "</span>")
    try {
      // Save first so a token typed just now is the one we test, matching the delivery card.
      await api.put('/api/settings', { ...formData($('#slack')) })
      const r = await api.post('/api/slack-test', {})
      note.innerHTML = r.ok
        ? `<span style="color:var(--accent)">${icon('check', 'ico ico-inline')} ${trh('misc.locale.slackConnected','Connected to {team} as {bot}',{team:r.team||tr('misc.locale.yourWorkspace','your workspace'),bot:r.bot||tr('misc.locale.theBot','the bot')})}</span>`
        : `<span style="color:var(--red)">${icon('x', 'ico ico-inline')} ${esc(r.error || settingT("settings-extra.misc.k031a8f0f659d","Failed"))}</span>`
      announce(r.ok ? tr('misc.locale.slackConnected','Connected to {team} as {bot}',{team:r.team||tr('misc.locale.yourWorkspace','your workspace'),bot:r.bot||tr('misc.locale.theBot','the bot')}) : tr('misc.locale.testFailed','Failed: {reason}',{reason:r.error||tr('misc.locale.checkCredentials','Check credentials')}), !r.ok)
    } catch (e) { note.innerHTML = `<span style="color:var(--red)">${icon('x', 'ico ico-inline')} ${esc(e.message)}</span>`; announce(e.message, true) }
  }

  if ($('#gdrive-connect')) $('#gdrive-connect').onclick = async () => {
    const note = $('#gdrive-note')
    try {
      // save any freshly-typed keys first, then start OAuth
      await api.put('/api/settings', { ...formData($('#gdrive')) })
      const r = await api.get('/api/gdrive/connect')
      if (r?.url) { window.open(r.url, '_blank', 'noopener'); note.innerHTML = settingT("settings-extra.misc.k0a488be3f64d","Finish on the Google tab, then reload this page."); announce(tr("misc.finishGoogle","Finish on the Google tab, then reload this page.")) }
    } catch (e) { note.innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>`; announce(e.message, true) }
  }
  if ($('#gdrive-disconnect')) $('#gdrive-disconnect').onclick = async () => {
    try { await api.post('/api/gdrive/disconnect', {}); toast(tr("misc.driveDisconnected","Google Drive disconnected")); repaintChrome() } catch (e) { toast(e.message, true) }
  }
  // Every other integration's way out. Confirmed, because removing a credential is not undoable
  // from here — the shop has to paste it again — but it must be REACHABLE, which it was not.
  for (const btn of document.querySelectorAll('[data-disconnect]')) {
    btn.onclick = () => {
      const { disconnect: group, label, note } = btn.dataset
      confirmModal(tr('misc.locale.disconnectTitle','Disconnect {label}?',{label}),
        note || settingT("settings-extra.misc.kb92386c4be03","Its saved credentials are removed from this shop. Nothing else is deleted, and you can connect it again by pasting the keys back in."),
        async () => {
          try { await api.post(`/api/settings/disconnect/${group}`, {}); toast(tr('misc.locale.disconnected','{label} disconnected',{label})); repaintChrome() }
          catch (e) { toast(e.message, true) }
        }, tr("misc.disconnect","Disconnect"))
    }
  }
  if ($('#sup-test')) $('#sup-test').onclick = async () => {
    const note = $('#sup-test-note')
    note.innerHTML = ("<span class=\"dim\">" + trh("misc.lookingPrice","Looking up a real price…") + "</span>")
    try {
      // Save first, so the key typed a second ago is the one being proved.
      await api.put('/api/settings', { ...formData($('#suppliers')) })
      const r = await api.post('/api/suppliers/test', { style: $('#sup-style').value.trim() || 'Gildan 5000' })
      note.innerHTML = r.ok
        ? `<span style="color:var(--accent)">${icon('check', 'ico ico-inline')} ${esc(r.label)}</span>`
        : `<span style="color:var(--red)">${icon('x', 'ico ico-inline')} ${esc(r.reason || settingT("settings-extra.misc.k999ba1bedf03","No live price came back"))}</span>`
      announce(r.ok ? `Distributor connected. ${r.label}` : `Distributor check failed. ${r.reason || settingT("settings-extra.misc.k999ba1bedf03","No live price came back")}`, !r.ok)
    } catch (e) { note.innerHTML = `<span style="color:var(--red)">${icon('x', 'ico ico-inline')} ${esc(e.message)}</span>`; announce(e.message, true) }
  }

  // Delivery: verify + test buttons. These save first so the just-typed credentials are used.
  // Only present in pro — the lite edition swaps this card for the guided "Sending Email" one above,
  // so every binding here has to be optional or the whole Settings view dies on a null element.
  const saveDelivery = () => api.put('/api/settings', { ...formData($('#delivery')) })
  if ($('#verify-email')) $('#verify-email').onclick = async () => {
    $('#email-test-note').textContent = settingT("settings-extra.misc.kec963ffc911b","Checking…"); await saveDelivery()
    const r = await api.post('/api/notify/verify-email').catch((e) => ({ ok: false, error: e.message }))
    $('#email-test-note').textContent = r.ok ? settingT("settings-extra.misc.kc948350bb782","SMTP connection OK") : tr('misc.locale.testFailed','Failed: {reason}',{reason:r.error||tr('misc.locale.checkCredentials','Check credentials')})
    // Spoken as well as shown. These spans sit beside the button they answer for, deliberately —
    // the fix is to make them audible, not to move them into a toast. A refusal interrupts,
    // because "will my customer actually receive this estimate?" has no other answer in the app.
    announce(r.ok ? tr("misc.smtpOkText","SMTP connection OK.") : tr('misc.locale.testFailed','Failed: {reason}',{reason:r.error||tr('misc.locale.checkCredentials','Check credentials')}), !r.ok)
  }
  if ($('#test-email')) $('#test-email').onclick = async () => {
    const to = await promptModal({ title: tr("misc.sendTestEmail","Send a test email"), label: tr("misc.sendTo","Send it to"), type: 'email', value: s.shop_email || me.owner_email || '', okLabel: settingT("settings-extra.misc.k22d7b11d40c9","Send test") }); if (!to) return
    $('#email-test-note').textContent = settingT("settings-extra.misc.kb8ed5279e897","Sending…"); await saveDelivery()
    const r = await api.post('/api/notify/test', { to, channel: 'email' }).catch((e) => ({ delivered: false, error: e.message }))
    $('#email-test-note').textContent = r.delivered ? settingT("settings-extra.misc.k348bda0eb01e","Sent. Check the inbox") : tr('misc.locale.notSent','Not sent: {reason}',{reason:r.error||settingT('settings-extra.misc.kdaf27b7358e5','add SMTP credentials')})
    announce(r.delivered ? settingT("settings-extra.misc.kf32962719bb7","Test email sent — check the inbox.") : tr('misc.locale.notSent','Not sent: {reason}',{reason:r.error||settingT('settings-extra.misc.kdaf27b7358e5','add SMTP credentials')}), !r.delivered)
  }
  if ($('#test-sms')) $('#test-sms').onclick = async () => {
    const to = await promptModal({ title: tr("misc.sendTestText","Send a test text"), label: tr("misc.sendTo","Send it to"), type: 'tel', value: s.shop_phone || '', placeholder: '+17145551234', hint: settingT("settings-extra.misc.kb9194e00bd75","Use the full international format, e.g. +17145551234."), okLabel: settingT("settings-extra.misc.k22d7b11d40c9","Send test") }); if (!to) return
    $('#sms-test-note').textContent = settingT("settings-extra.misc.kb8ed5279e897","Sending…"); await saveDelivery()
    const r = await api.post('/api/notify/test', { to, channel: 'sms' }).catch((e) => ({ delivered: false, error: e.message }))
    $('#sms-test-note').textContent = r.delivered ? settingT("settings-extra.misc.kc16bc82bf1f0","Sent") : tr('misc.locale.notSent','Not sent: {reason}',{reason:r.error||settingT('settings-extra.misc.kb1aae3d31475','add Twilio credentials')})
    announce(r.delivered ? tr("misc.testTextSent","Test text sent.") : tr('misc.locale.notSent','Not sent: {reason}',{reason:r.error||settingT('settings-extra.misc.kb1aae3d31475','add Twilio credentials')}), !r.delivered)
  }


}

/* ---------- shop email (lite) ---------- */

/**
 * Presets for the mail hosts small print shops actually use, so a shop owner never has to know what
 * an SMTP host is. Picking a provider fills host/port/TLS; all they type is their own address and an
 * app password. The point is that mail then leaves from THEIR domain — a customer sees
 * orders@yourshop.com, not a relay of ours, which is the whole reason to do it this way.
 *
 * `appPw` is the help line: Google and Microsoft both reject a normal account password over SMTP,
 * and that single fact is where most self-setups fail.
 */
export const MAIL_PRESETS = {
  google: {
    label: 'Google Workspace / Gmail', host: 'smtp.gmail.com', port: '587', secure: '',
    appPw: ("Google needs an <strong>" + trh("misc.appPassword","App Password") + "</strong>, not your normal password. Turn on 2-step verification, then create one at myaccount.google.com/apppasswords and paste the 16 characters here."),
  },
  microsoft: {
    label: 'Microsoft 365 / Outlook', host: 'smtp.office365.com', port: '587', secure: '',
    appPw: ("Microsoft needs an <strong>" + trh("misc.appPassword","App Password") + "</strong> if you have 2-step verification on — create one under Security info in your Microsoft account."),
  },
  godaddy: {
    label: 'GoDaddy email', host: 'smtpout.secureserver.net', port: '465', secure: 'true',
    appPw: 'Use your normal GoDaddy mailbox password. If GoDaddy hosts your email on Microsoft 365, pick that option instead.',
  },
  zoho: {
    label: 'Zoho Mail', host: 'smtp.zoho.com', port: '587', secure: '',
    appPw: ("Zoho needs an <strong>" + trh("misc.appPassword","App Password") + "</strong> from Zoho Account → Security → App Passwords."),
  },
  privateemail: {
    label: 'Namecheap Private Email', host: 'mail.privateemail.com', port: '587', secure: '',
    appPw: 'Use your normal mailbox password.',
  },
  other: { label: settingT("settings-extra.misc.k07aad3844e5a","Something else (enter manually)"), host: '', port: '587', secure: '', appPw: '' },
}

/** Guess which preset a shop is already on, so revisiting Settings shows the right provider. */
export function presetFor(host) {
  const h = String(host || '').toLowerCase()
  if (!h) return ''
  for (const [k, v] of Object.entries(MAIL_PRESETS)) if (v.host && v.host.toLowerCase() === h) return k
  return 'other'
}

/**
 * The lite edition's email setup: two fields and a test button, instead of the pro card's raw
 * SMTP/Twilio grid. Sending from the shop's own domain is the good look, and this is what makes it
 * reachable for someone who has never heard the word SMTP.
 */
function emailCard(s, notif, esc) {
  const live = !!notif.shop_email
  const cur = presetFor(s.smtp_host)
  const from = notif.shop_email_from || s.smtp_from || s.shop_email || ''
  return `<div class="card">
    <div class="card-h"><h3>${trh("misc.sendingEmail","Sending Email")}</h3>
      <span class="pill ${live ? 'green' : ''}">${live ? trh("misc.refine.sendingAs","sending as {address}",{address:from}) : trh("misc.refine.notConnected","not connected")}</span></div>
    <div class="card-b" id="delivery">
      <p class="dim" style="font-size:12.5px;margin-bottom:15px;line-height:1.6">${trh("misc.sendingEmailHint","Connect your shop's email and estimates, invoices and reminders go out")} <strong style="color:var(--txt-2)">${trh("misc.ownAddress","from your own address")}</strong> — ${trh('misc.locale.mailAddressHelp','your customers see {address}, reply straight to you, and receive it in their inbox like any other email from you.',{address:from||'you@yourshop.com'})}
        ${live ? '' : ("<br><span style=\"color:var(--txt-3)\">" + trh("misc.emailNotConnectedHint","Until this is connected, what you send is saved to your Outbox with a shareable link, but not emailed.") + "</span>")}</p>

      <div class="field"><label for="mail-prov">${trh("misc.emailHost","Who hosts your email?")}</label>
        <select class="input" id="mail-prov">
          <option value="">${trh("misc.chooseProvider","— choose your provider —")}</option>
          ${Object.entries(MAIL_PRESETS).map(([k, v]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}
        </select>
      </div>

      <div class="grid2" style="margin-top:10px">
        <div class="field"><label for="mail-user">${trh("misc.yourEmail","Your email address")}</label>
          <input class="input" id="mail-user" type="email" value="${esc(s.smtp_user || s.shop_email || '')}" placeholder="orders@yourshop.com"></div>
        <div class="field"><label for="mail-pass">${trh("misc.refine.password","Password")}${s.smtp_pass_set ? (" <span class=\"pill green\" style=\"font-size:9.5px;padding:1px 6px\">" + trh("misc.saved","saved") + "</span>") : ''}</label>
          <input class="input" id="mail-pass" type="password" autocomplete="off" placeholder="${s.smtp_pass_set ? savedSecretHtml() : trh('misc.locale.appPassword','app password')}"></div>
      </div>

      <div class="dim" id="mail-hint" style="font-size:11.5px;line-height:1.6;margin-top:2px">${cur && MAIL_PRESETS[cur]?.appPw ? MAIL_PRESETS[cur].appPw : ''}</div>

      <div id="mail-manual" class="grid2" style="margin-top:10px;${cur === 'other' ? '' : 'display:none'}">
        <div class="field"><label for="mail-host">${trh("misc.mailServer","Mail server (SMTP host)")}</label><input class="input" id="mail-host" value="${esc(s.smtp_host || '')}" placeholder="mail.yourhost.com"></div>
        <div class="field"><label for="mail-port">${trh("misc.port","Port")}</label><input class="input" id="mail-port" type="number" value="${esc(s.smtp_port || '587')}"></div>
      </div>

      <div class="row" style="gap:8px;margin-top:16px;align-items:center">
        <button class="btn" id="mail-save">${live ? trh("misc.saveChanges","Save changes") : trh("misc.connectEmail","Connect email")}</button>
        <button class="btn ghost sm" id="mail-test">${trh("misc.sendMyselfTest","Send myself a test")}</button>
        ${disconnectBtn('smtp', trh("misc.refine.emailSending","email sending"))}
        <span class="dim" id="mail-note" role="status" aria-live="polite" aria-atomic="true" style="font-size:11.5px"></span>
      </div>
    </div>
  </div>`
}
