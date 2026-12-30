import { t as settingT, th as settingH } from '../i18n.js'
import { t, th } from '../i18n.js'
import { unitsFor } from '../shared/units.js'
import { api, $, $$, esc, icon, money, setPage, on, go, toast, announce, empty, confirmModal, promptModal, guardLeave, onOnce, shopLocale, shopSymbol } from '../core.js'
import { importContacts, importOrders } from './contacts.js'

/**
 * Guided setup wizard. Walks a new shop through everything that makes the app theirs — costing
 * numbers, pricing rules and blank markup, their own Stripe, their own AI key, distributor
 * accounts for accurate POs, and importing their customers. Every step is optional and saves as
 * you go, so it can be done in five minutes now or finished later from the dashboard. Opinionated
 * setup, unlimited overrides: nothing here is a one-way door.
 */

/* The in-hand date is always three weeks out. A fixed date went stale the day after it was
 * written, and a sample that asks for hoodies "by" a date already in the past prices as a rush
 * (or a miss) on the one screen meant to show the product at its best. */
function sampleInHand(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 21)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
const sampleRequest = () => `Hi - we're the Riverside High booster club. We need 48 navy Gildan 18500 hoodies for the season, 2 color front with our logo.

Sizes roughly 8 S, 14 M, 14 L, 8 XL, 4 2XL. We need them by ${sampleInHand()} for our next home game.

Can you send a quote? Thanks - Jamie (jamie@example.edu)`

const FLOW = ['welcome', 'basics', 'import', 'quote', 'pricing', 'email', 'sms', 'payments', 'drive', 'distributors', 'ai', 'done']
const state = { i: 0, data: null, ai: null }

export async function onboardingView() {
  setPage(t("onboarding.welcome","Welcome"))
  // The lite edition sells "sign in and invoice" — no distributor/AI/Stripe steps to wade through.
  // One screen, two numbers (already sensible), then straight into the app. Pricing is pre-built.
  if (window.__EDITION === 'lite') return liteOnboarding()
  /* app.js sends every shop whose onboarding is unfinished here on boot, so this is the first
   * screen a brand-new shop ever sees — and `.catch(() => null)` swallowed the Error, so
   * httpMessage()'s "The server is restarting — try that again in a moment" never reached it and
   * the router's own catch never ran either. What was left was the grey words "Could not load
   * setup." with an empty header, no reason, no retry and no link. Two escapes, because the two
   * failures are different: a 502 during a deploy wants Try again, and a persistent 500 wants a
   * way into the product regardless — the app works fine without the wizard. */
  let bootErr = null
  state.data = await api.get('/api/onboarding').catch((e) => { bootErr = e; return null })
  if (!state.data) {
    setPage(t("onboarding.welcome","Welcome"), `<button class="btn" id="ob-retry" type="button">${th("onboarding.retry","Try again")}</button>`)
    $('#view').innerHTML = empty('alert', t("onboarding.setup-failed","Setup could not load"), bootErr?.message || t("onboarding.server-no-answer","The server did not answer."),
      `<a class="btn ghost" href="#/">${th("onboarding.skip-dashboard","Skip setup and go to the dashboard")}</a>`)
    const again = $('#ob-retry')
    if (again) again.onclick = () => { again.disabled = true; again.textContent = t("onboarding.trying","Trying…"); onboardingView() }
    return
  }
  state.ai = await api.get('/api/ai/providers').catch(() => null)
  // A brand-new shop starts at the welcome/describe hero. A shop that's already made some progress
  // resumes at its first unfinished step, so "finish later" drops them exactly where they left off.
  const steps = [...state.data.onboarding.steps].sort((a,b) => FLOW.indexOf(a.key) - FLOW.indexOf(b.key))
  if (state.i === 0) {
    const anyDone = steps.some((s) => s.done)
    const firstUndone = steps.findIndex((s) => !s.done)
    if (anyDone) state.i = firstUndone === -1 ? FLOW.indexOf('done') : FLOW.indexOf(steps[firstUndone].key)
    // else: leave at 0 (welcome)
  }
  const requested = new URLSearchParams(location.hash.split('?')[1] || '').get('step')
  if (FLOW.includes(requested)) state.i = FLOW.indexOf(requested)
  render()
}

/** The lite edition's whole onboarding: a friendly, pre-filled one-screen setup. */
async function liteOnboarding() {
  const s = (await api.get('/api/settings').catch(() => ({ settings: {} }))).settings || {}
  const brand = document.getElementById('brand-name')?.textContent || 'ЭСКИЗ'
  $('#view').innerHTML = `<div class="card" style="max-width:520px;margin:40px auto">
    <div class="card-b">
      <h2 style="margin:0 0 6px">${th("onboarding.welcome-brand","Welcome to {brand}",{brand})}</h2>
      <p class="dim" style="margin:0 0 20px;line-height:1.5">${settingH("settings-extra.onboarding.k5436682d8be5","Let's put your shop on your invoices. Add your logo and a couple of numbers so your quotes price themselves — or skip and do it anytime under Settings. Your pricing is already built in.")}</p>
      <div class="field">
        <label>${settingH("settings-extra.onboarding.k4258df88ded1","Your logo")} <span class="dim" style="font-weight:400">${settingH("settings-extra.onboarding.k77a907c1632b","— appears on everything you send")}</span></label>
        <div class="logo-row">
          <div class="logo-prev" id="lo-prev">${s.shop_logo ? `<img src="/uploads/${esc(s.shop_logo)}" alt="">` : `<span class="dim" style="font-size:11.5px">${th("onboarding.optional","optional")}</span>`}</div>
          <div>
            <input type="file" id="lo-file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" hidden>
            <button class="btn ghost sm" id="lo-pick" type="button">${s.shop_logo ? t("onboarding.replace-logo","Replace logo") : t("onboarding.upload-logo","Upload logo")}</button>
            <div class="dim" style="font-size:11px;margin-top:6px">${th("onboarding.logo-type","PNG, JPG, WEBP, GIF or SVG.")}</div>
          </div>
        </div>
      </div>
      <div class="field" style="margin-top:14px"><label>${th("onboarding.shop-name","Shop name")}</label><input class="input" id="lo-shop" value="${esc(s.shop_name || '')}" placeholder="${settingH("settings-extra.onboarding.kce948332e6f9","Your Print Shop")}"></div>
      <div class="grid2" style="margin-top:12px">
        <div class="field"><label>${th("onboarding.hour-rate","Your hourly rate ($/hr)")}</label><input class="input" id="lo-rate" type="number" min="0" value="${esc(s.shop_hourly_rate ?? 75)}"></div>
        <div class="field"><label>${th("onboarding.tax","Sales tax (%)")}</label><input class="input" id="lo-tax" type="number" step="0.001" min="0" value="${esc(s.tax_rate ?? 0)}"></div>
      </div>
      <div class="wrap-row" style="margin-top:22px;justify-content:flex-end;gap:10px">
        <button class="btn ghost" id="lo-skip">${th("onboarding.skip","Skip for now")}</button>
        <button class="btn" id="lo-go">${th("onboarding.start","Start invoicing →")}</button>
      </div>
    </div></div>`
  const finish = async () => { try { await api.post('/api/auth/onboarding', { done: true }) } catch { /* land them in anyway */ } go('/') }
  $('#lo-skip').onclick = finish

  // Logo upload right here in setup — the first thing a shop wants on an invoice is its own mark.
  $('#lo-pick').onclick = () => $('#lo-file').click()
  $('#lo-file').onchange = async () => {
    const file = $('#lo-file').files[0]
    if (!file) return
    const btn = $('#lo-pick'); btn.disabled = true; btn.textContent = t("onboarding.uploading","Uploading…")
    try {
      const fd = new FormData(); fd.append('file', file)
      const r = await fetch('/api/settings/logo', { method: 'POST', body: fd })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Upload failed')
      $('#lo-prev').innerHTML = `<img src="/uploads/${esc(d.shop_logo)}" alt="">`
      btn.textContent = t("onboarding.replace-logo","Replace logo"); btn.disabled = false
      toast(t("onboarding.logo-saved","Logo saved"))
    } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = t("onboarding.upload-logo","Upload logo") }
  }
  $('#lo-go').onclick = async () => {
    const btn = $('#lo-go'); btn.disabled = true; btn.textContent = t("onboarding.saving","Saving…")
    try {
      await api.put('/api/settings', {
        shop_name: $('#lo-shop').value.trim() || s.shop_name || 'My Shop',
        shop_hourly_rate: Number($('#lo-rate').value) || 75,
        tax_rate: Number($('#lo-tax').value) || 0,
      })
      toast(settingT("settings-extra.onboarding.k22baf7e46d01","You're all set — let's make an invoice"))
    } catch (e) { toast(e.message, true) }
    await finish()
  }
}

function render() {
  const key = FLOW[state.i]
  const d = state.data
  const steps = [...d.onboarding.steps].sort((a, b) => FLOW.indexOf(a.key) - FLOW.indexOf(b.key))
  const rail = steps.map((s) => {
    const active = s.key === key
    // aria-current="step", NOT aria-pressed: these navigate to a step in a linear flow, they are
    // not a set of toggles. The ✓ was the only signal that a step is done and it is a bare glyph a
    // screen reader reads as "check mark", so it is hidden and given words instead.
    return `<button type="button" class="ob-rail-item ${s.done ? 'done' : ''} ${active ? 'on' : ''}" data-goto="${s.key}"${active ? ' aria-current="step"' : ''}>
      <span class="ob-rail-ic" aria-hidden="true">${s.done ? `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><use href="#i-check"></use></svg>` : `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><use href="#i-${s.icon}"></use></svg>`}</span>
      <span class="ob-rail-t">${th("onboarding.step."+s.key,s.title)}${s.required ? '' : ` <span class="ob-opt">${th("onboarding.optional","optional")}</span>`}${s.done ? ` <span class="sr-only">${th("onboarding.done","— done")}</span>` : ''}</span></button>`
  }).join('')

  $('#view').innerHTML = `<div class="obx">
    <aside class="ob-rail">
      <div class="ob-rail-h">
        <div class="ob-rail-kicker">${th("onboarding.setting-up","Setting up")}</div>
        <div class="ob-rail-shop">${esc(d.shop_name || t("onboarding.your-shop","your shop"))}</div>
        <div class="ob-progress"><div class="ob-progress-fill" style="width:${d.onboarding.pct}%"></div></div>
        <div class="ob-progress-t">${th("onboarding.progress","{done} of {total} done",{done:d.onboarding.done,total:d.onboarding.total})}</div>
      </div>
      <div class="ob-rail-list" aria-label="${th("onboarding.setup-steps","Setup steps")}">${rail}</div>
      ${window.__me?.can_manage===true&&key!=='welcome'?`<a class="btn ghost" href="#/setup">${settingH("settings-extra.readiness.title","Prepare for production")}</a>`: ''}
      <button class="ob-skip-all" id="ob-later">${th("onboarding.later","Finish later — take me in →")}</button>
    </aside>
    <section class="ob-panel" id="ob-panel">${panel(key)}</section>
  </div>`

  wire(key)
  // A fresh panel is clean. Delegated on #view through onOnce because #view is repainted and
  // never replaced, so one binding covers every step the wizard will ever draw.
  stepDirty = false
  onOnce($('#view'), '#ob-form input, #ob-form select, #ob-form textarea', markStepDirty, 'input')
  onOnce($('#view'), '#ob-form input, #ob-form select, #ob-form textarea', markStepDirty, 'change')
  // Bound to the rail this render just wrote, not to the persistent #view — a #view binding would
  // double the live listeners on every rail click and freeze the wizard after a dozen of them.
  on($('.ob-rail-list'), '[data-goto]', (_e, t) => { const idx = FLOW.indexOf(t.dataset.goto); if (idx >= 0) leaveStep(() => { state.i = idx; render() }) })
  $('#ob-later').onclick = () => leaveStep(finishLater)
  // And the paths this screen does not own: the sidebar, the tabbar, the `g` shortcuts, Back.
  guardLeave((to) => { if (!stepDirty) return true; leaveStep(() => go(to)); return false })
}

/* -------------------------------------------------------------------------------------------------
 * A step's form exists only in the browser until "Save & continue" — saveSettings() is wired to
 * that button and to nothing else. The nine-item rail beside the form, "Back", and
 * "Finish later — take me in →" all repainted straight over it. A shop copying a Twilio SID, auth
 * token and number across from another tab, who then clicks a rail item — which is what a rail is
 * for — lost all three, and Twilio only shows an auth token once, so that is a real second trip.
 * The newest possible user, on the first screen of the product, being taught that this app loses
 * work.
 *
 * The offer is to SAVE rather than to discard, because that is this wizard's own promise: every
 * step is optional and saves as you go. saveSettings() here is the exact write the Next button
 * performs.
 * ---------------------------------------------------------------------------------------------- */
let stepDirty = false
const markStepDirty = () => { stepDirty = true }

/** Run `then` — but not over a step the shop has typed into and not saved. */
async function leaveStep(then) {
  const form = $('#ob-form')
  if (!stepDirty || !form || !$$('[name]', form).length) { stepDirty = false; return then() }
  confirmModal(t("onboarding.save-step","Save this step first?"),
    t("onboarding.unsaved","What you typed on this screen has not been saved yet."),
    async () => {
      try { await saveSettings(form); await markStep(FLOW[state.i], 'done') } catch (e) { toast(e.message, true) }
      stepDirty = false
      then()
    }, t("onboarding.save-and-continue","Save and continue"))
}

/* ---------- field helpers ---------- */
const f = (name, label, val, { type = 'text', hint = '', ph = '' } = {}) => `<div class="field"><label for="ob-${name}">${label}</label>
  <input class="input" id="ob-${name}" name="${name}" type="${type}" value="${esc(val ?? '')}" placeholder="${esc(ph)}">${hint ? `<div class="ob-hint">${esc(hint)}</div>` : ''}</div>`
const sf = (name, label, isSet, { hint = '', ph = '' } = {}) => `<div class="field"><label for="ob-${name}">${label}${isSet ? (" <span class=\"pill green\" style=\"font-size:9px;padding:1px 6px\">"+settingH("settings-extra.onboarding.kd81c55f49c5b","saved")+"</span>") : ''}</label>
  <input class="input" id="ob-${name}" name="${name}" type="password" autocomplete="off" value="" placeholder="${isSet ? '•••••••• saved — leave blank to keep' : esc(ph)}">${hint ? `<div class="ob-hint">${esc(hint)}</div>` : ''}</div>`

/* ---------- panels ---------- */
function panel(key) {
  const s = state.data.settings
  const U=unitsFor({locale:shopLocale()})
  const foot = (next = t("onboarding.save-continue","Save & continue"), skip = true) => `<div class="ob-foot">
    ${state.i > 1 ? `<button class="btn ghost" id="ob-back">${th("onboarding.back","Back")}</button>` : '<span></span>'}
    <div class="row" style="gap:8px">
      ${skip ? `<button class="btn ghost" id="ob-skip">${th("onboarding.skip","Skip for now")}</button>` : ''}
      <button class="btn" id="ob-next">${esc(next)}</button>
    </div></div>`

  if (key === 'welcome') return `<div class="ob-head"><h1>${th("onboarding.wizard-title","Let's set up your shop")}</h1>
      <p>${window.__me?.can_manage===true?settingH("settings-extra.readiness.welcome","Start with your organization, colleagues, catalog, stock and production rules. Integrations are optional. You can return to this guide later."):th("onboarding.wizard-hint","Takes about five minutes — or skip any part and finish it later from your dashboard. Start by telling us about your shop in a sentence and we'll configure your pricing automatically, or step through it yourself.")}</p>${window.__me?.can_manage===true?`<a class="btn" href="#/setup">${settingH("settings-extra.readiness.title","Prepare for production")}</a>`:''}</div>
    <div class="ob-describe">
      <textarea id="ob-desc" placeholder="${th("units.onboarding-example","e.g. A screen print and embroidery shop with an automatic and manual press; we also print DTF.")}"></textarea>
      <div class="row" style="gap:10px;margin-top:10px;align-items:center">
        <button class="btn ghost" id="ob-configure">${th("onboarding.config","Configure from this")}</button>
        <button class="btn ghost" id="ob-step">${th("onboarding.step-by-step","Step through it instead →")}</button>
      </div>
      <div id="ob-desc-out" class="ob-describe-out" hidden></div>
    </div>`

  if (key === 'quote') return `<div class="ob-head"><h2>${th("onboarding.quote-title","Price a real request")}</h2>
      <p>${settingH("settings-extra.onboarding.k7a7d9924784c","This is the whole product in one move: paste what a customer actually sent you — email, text, whatever — and get a priced estimate back. Here's a sample to try. Change it or use your own.")}</p></div>
    <div class="ob-describe">
      <textarea id="ob-req" spellcheck="false">${esc(sampleRequest())}</textarea>
      <div class="row" style="gap:10px;margin-top:10px;align-items:center">
        <button class="btn" id="ob-price">${th("onboarding.price-it","Price it →")}</button>
        <span class="dim" id="ob-price-note" style="font-size:12px">${th("onboarding.no-send","No setup needed. Nothing is sent to anyone.")}</span>
      </div>
      <div id="ob-quote-out" class="ob-describe-out" hidden></div>
    </div>${foot(t("onboarding.continue","Continue"), true)}`

  if (key === 'basics') return `<div class="ob-head"><h2>◱ ${th("onboarding.panel-basics","Shop & costing basics")}</h2>
      <p>${settingH("settings-extra.onboarding.k0280aebad7c2","Just the things you know off the top of your head. Everything else already has a working default.")}</p></div>
    <div id="ob-form" class="ob-form">
      <div class="grid2">${f('shop_name', th("onboarding.field-shop-name","Shop name"), s.shop_name)}${f('shop_email', th("onboarding.field-shop-email","Email"), s.shop_email, { type: 'email' })}</div>
      <div class="grid2">${f('shop_phone', th("onboarding.field-shop-phone","Phone"), s.shop_phone)}${f('tax_rate', th("onboarding.field-tax-rate","Sales tax (%)"), s.tax_rate, { type: 'number' })}</div>
      ${f('shop_address', th("onboarding.field-shop-address","Address"), s.shop_address, { hint: settingT("settings-extra.onboarding.k19b27f4a8d62","Shown on estimate & invoice PDFs.") })}
      ${f('shop_hourly_rate', th("onboarding.field-shop-hourly-rate","Shop rate ($/hr)"), s.shop_hourly_rate, { type: 'number', hint: settingT("settings-extra.onboarding.ke4cf1531d8dd","Wages + rent + equipment ÷ productive hours.") })}
      <details class="disc"><summary>Fine-tune costing — utilization ${esc(String(s.utilization_pct ?? 30))}% · spoilage ${esc(String(s.spoilage_pct ?? 2))}% · target margin ${esc(String(s.target_margin_pct ?? 45))}%</summary>
        <div class="disc-b">
          <p class="ob-hint" style="margin:0 0 4px">${settingH("settings-extra.onboarding.kc1e9a9ed75a7","These already work at the shown defaults. They sharpen what the quote tool calls a job's real margin —")} <strong>${settingH("settings-extra.onboarding.k28c1f7a3f334","utilization")}</strong> ${settingH("settings-extra.onboarding.kbd76c97a49f5","is the one shops get wrong: presses only actually print 24–33% of the clock.")}</p>
          <div class="grid2">${f('utilization_pct', th("onboarding.field-utilization-pct","Press utilization (%)"), s.utilization_pct, { type: 'number', hint: settingT("settings-extra.onboarding.k20199b65f82a","Measured range: 24–33%.") })}${f('spoilage_pct', th("onboarding.field-spoilage-pct","Spoilage (%)"), s.spoilage_pct, { type: 'number', hint: settingT("settings-extra.onboarding.k3ed9f51827c5","1–3% typical.") })}</div>
          ${f('target_margin_pct', th("onboarding.field-target-margin-pct","Target margin (%)"), s.target_margin_pct, { type: 'number', hint: settingT("settings-extra.onboarding.kefdaed0028b5","Below this gets flagged.") })}
        </div></details>
      <div class="field"><label>${th("onboarding.default-press","Default press")}</label><select class="input" name="press_type">
        <option value="auto" ${s.press_type === 'auto' ? 'selected' : ''}>${th("onboarding.automatic","Automatic")}</option>
        <option value="manual" ${s.press_type === 'manual' ? 'selected' : ''}>${th("onboarding.manual","Manual")}</option></select></div>
    </div>${foot(t("onboarding.save-continue","Save & continue"), false)}`

  if (key === 'pricing') {
    const svc = state.data.service_pricing || {}
    const defs = state.data.service_defaults || {}
    const rows = Object.keys(defs).map((name) => `<div class="ob-svc-row">
      <span>${esc(name)}</span>
      <input class="input" data-svc="${esc(name)}" type="number" step="0.05" min="0.5" aria-label="${esc(name)} multiplier" value="${esc(svc[name] ?? defs[name])}" style="width:80px">
      <span class="dim" style="font-size:11px">${settingH("settings-extra.onboarding.kd0432dc54150","× base")}</span></div>`).join('')
    return `<div class="ob-head"><h2>⊞ ${th("onboarding.panel-pricing","Pricing rules & blank markup")}</h2>
        <p>${settingH("settings-extra.onboarding.kf62d16bf62c4","Your rules.")} <strong>${settingH("settings-extra.onboarding.keff657783ce9","Blank markup")}</strong> ${settingH("settings-extra.onboarding.ka8e26cd0ed79","is what you multiply garment cost by; the")} <strong>${settingH("settings-extra.onboarding.k820a9805ab94","per-service multipliers")}</strong> ${settingH("settings-extra.onboarding.k49b08cd88e61","set what embroidery, DTF, vinyl, etc. cost relative to a screen-print base. Everything's tunable later, and the price is always an editable field on a quote.")}</p></div>
      <div id="ob-form" class="ob-form">
        <div class="grid2">${f('default_markup', th("onboarding.field-default-markup","Blank markup (×)"), s.default_markup, { type: 'number', hint: 'e.g. 2.0 doubles garment cost.' })}${f('screen_fee', th("onboarding.field-screen-fee","Screen fee ($)"), s.screen_fee, { type: 'number', hint: settingT("settings-extra.onboarding.ke93c28792c88","Charged per screen/color.") })}</div>
        <div class="ob-svc"><div class="ob-svc-h">${settingH("settings-extra.onboarding.k3fbcee7f9a96","Per-service pricing (multiplier vs. screen print)")}</div>${rows}</div>
        <div class="grid2">${f('dtf_price_per_inch', th("units.linear-rate","DTF price per {unit} ({currency})",{unit:U.unit("linearRate"),currency:shopSymbol()}), U.input(s.dtf_price_per_inch,"linearRate"), { type: 'number' })}${f('dtf_min_charge', th("onboarding.field-dtf-min-charge","DTF minimum ($)"), s.dtf_min_charge, { type: 'number' })}</div>
      </div>${foot()}`
  }

  if (key === 'drive') {
    const connected = !!s.gdrive_connected
    const haveCreds = !!s.gdrive_client_id && !!s.gdrive_client_secret_set
    const redirect = `${location.origin}/api/gdrive/callback`
    return `<div class="ob-head"><h2>◆ ${th("onboarding.panel-drive","Connect Google Drive")}</h2>
        <p>${settingH("settings-extra.onboarding.k3ddbbef4dfb5","Your artwork lives in")} <strong>${settingH("settings-extra.onboarding.kc46e0d05b76b","your own")}</strong> ${settingH("settings-extra.onboarding.k1fc7dad6e69f","Google Drive, on your own Google account, so you keep control and there's no storage cap. You connect it with your own Google app, exactly like you would your own email or Stripe.")}</p></div>
      <div id="ob-form" class="ob-form" style="align-items:flex-start">
        <details class="disc" ${haveCreds ? '' : 'open'}><summary>${settingH("settings-extra.onboarding.k1928436c331f","How to get your Google Client ID & Secret (one time, ~5 min)")}</summary>
          <div class="disc-b">
            <ol style="font-size:12.5px;line-height:1.7;padding-left:18px;margin:6px 0">
              <li>${settingH("settings-extra.onboarding.ka8aa078b7ea6","Go to")} <strong>console.cloud.google.com</strong> ${settingH("settings-extra.onboarding.kb3f6caef3458","and create a project (or pick one).")}</li>
              <li>APIs &amp; Services → <strong>Enable APIs</strong> ${settingH("settings-extra.onboarding.k27bada1f9ad4","→ enable the")} <strong>Google Drive API</strong>.</li>
              <li>APIs &amp; Services → <strong>Credentials</strong> → Create Credentials → <strong>OAuth client ID</strong> → type <strong>Web application</strong>.</li>
              <li>Under <strong>${settingH("settings-extra.onboarding.kb95338371a34","Authorized redirect URIs")}</strong>${settingH("settings-extra.onboarding.kedaa4a955f85",", add exactly:")}<br><code style="user-select:all;font-size:11.5px">${esc(redirect)}</code></li>
              <li>Create it, then copy the <strong>${settingH("settings-extra.onboarding.k8726db013948","Client ID")}</strong> and <strong>${settingH("settings-extra.onboarding.k4aded5faf156","Client secret")}</strong> ${settingH("settings-extra.onboarding.kf803f35e7c26","into the boxes below.")}</li>
            </ol>
          </div>
        </details>
        ${f('gdrive_client_id', th("onboarding.field-gdrive-client-id","Google Client ID"), s.gdrive_client_id, { ph: '…apps.googleusercontent.com' })}
        ${sf('gdrive_client_secret', th("onboarding.field-gdrive-client-secret","Google Client secret"), s.gdrive_client_secret_set, { hint: settingT("settings-extra.onboarding.k0b4438253ac5","From the same OAuth client. Stored encrypted; never shown to your customers.") })}
        <div class="row" style="gap:10px;align-items:center;margin-top:6px">
          <button class="btn ghost sm" id="ob-drive-save" type="button">${th("onboarding.save-google","Save Google keys")}</button>
          <button class="btn" id="ob-drive-connect" type="button" ${haveCreds ? '' : 'disabled title="Save your Client ID and secret first"'}>${connected ? 'Reconnect Google Drive' : 'Connect Google Drive'}</button>
          <span class="ob-hint" id="ob-drive-note" role="status" aria-live="polite" aria-atomic="true">${connected ? `<span style="color:var(--accent)">${icon('check', 'ico ico-inline')} Connected — art saves to your Drive</span>` : ''}</span>
        </div>
        ${connected ? '' : ("<div class=\"ob-note\">"+settingH("settings-extra.onboarding.k4ac67894461e","Until you connect, art uploads fall back to limited local storage on our server. Add your Google keys above and connect so nothing gets capped.")+"</div>")}
      </div>${foot()}`
  }

  if (key === 'email') {
    const connected = !!s.smtp_host
    return `<div class="ob-head"><h2>✉ ${th("onboarding.panel-email","Connect email so you can send")}</h2>
        <p>${settingH("settings-extra.onboarding.k6be772eac4f4","Estimates, proofs, and replies are emailed from")} <strong>${settingH("settings-extra.onboarding.k0b721ea306ff","your own address")}</strong>${settingH("settings-extra.onboarding.kdb2472c4ffc8",". Connect it, or your messages only save to the Outbox and")} <strong>${settingH("settings-extra.onboarding.k0834bf445fe7","never reach the customer")}</strong>. If a platform relay is enabled you can skip this, but connecting your own is best.</p></div>
      <div id="ob-form" class="ob-form">
        <div class="field"><label for="ob-mail-provider">${th("onboarding.mail-provider","Who hosts your email?")}</label><select class="input" id="ob-mail-provider"><option value="">${th("onboarding.choose-provider","Choose a provider or enter details below")}</option><option value="google">${settingH("settings-extra.onboarding.k4edc34b36dda","Google Workspace / Gmail")}</option><option value="custom">${th("onboarding.custom-smtp","Other mailbox / custom SMTP")}</option></select><p class="ob-hint">${settingH("settings-extra.onboarding.k2f394e70a05d","Use your provider’s app password or supported SMTP credentials. Your ordinary account password may not work.")}</p></div>
        ${f('smtp_user', th("onboarding.field-smtp-user","Mailbox address / username"), s.smtp_user, { ph: 'quotes@yourshop.com' })}
        ${sf('smtp_pass', th("onboarding.field-smtp-pass","App password / SMTP password"), s.smtp_pass_set, { hint: settingT("settings-extra.onboarding.k353129a45a52","Google: enable 2-step verification, then create an app password if your administrator permits it.") })}
        ${f('smtp_from', th("onboarding.field-smtp-from","Send from"), s.smtp_from || s.shop_email, { ph: 'quotes@yourshop.com', hint: settingT("settings-extra.onboarding.kd3465c0bb4c2","Use an address your provider has authorized.") })}
        <details class="disc" id="ob-mail-advanced" ${s.smtp_host && s.smtp_host !== 'smtp.gmail.com' ? 'open' : ''}><summary>Mail server &amp; encryption</summary>
          ${f('smtp_host', th("onboarding.field-smtp-host","SMTP host"), s.smtp_host, { ph: 'mail.yourprovider.com', hint: settingT("settings-extra.onboarding.k8500ec209946","Selecting Google fills this automatically.") })}
          ${f('smtp_port', th("onboarding.field-smtp-port","Port"), s.smtp_port ?? 587, { type: 'number', ph: '587' })}
          <div class="field"><label for="ob-smtp-secure">${th("onboarding.encryption","Encryption")}</label><select class="input" name="smtp_secure" id="ob-smtp-secure"><option value="true" ${String(s.smtp_secure) === 'true' ? 'selected' : ''}>SSL/TLS (port 465)</option><option value="false" ${String(s.smtp_secure) !== 'true' ? 'selected' : ''}>${settingH("settings-extra.onboarding.k8767c83f24d1","STARTTLS (port 587)")}</option></select></div>
        </details>
        <p class="ob-hint">${settingH("settings-extra.onboarding.k273ecd494d0d","SMTP sends mail from your domain. Replies go to your existing mailbox. Follow your email provider’s SPF, DKIM and DMARC setup; no universal DNS record works for every provider.")}</p>
        <div class="row" style="gap:10px;align-items:center"><button class="btn ghost sm" id="email-test" type="button">${th("onboarding.email-test","Send test email")}</button><span class="ob-hint" id="email-note" role="status" aria-live="polite" aria-atomic="true">${connected ? ("<span style=\"color:var(--accent)\">"+settingH("settings-extra.onboarding.kb44786f92939","Email server saved — send a test to verify delivery")+"</span>") : ''}</span></div>
      </div>${foot()}`
  }

  if (key === 'sms') {
    const connected = !!s.twilio_sid
    return `<div class="ob-head"><h2>◌ ${th("onboarding.panel-sms","Connect SMS for text conversations")}</h2>
        <p>${settingH("settings-extra.onboarding.k426f2194fa44","Connect your")} <strong>${settingH("settings-extra.onboarding.kc646d50121d8","own Twilio number")}</strong> ${settingH("settings-extra.onboarding.k8ada380848a9","for outgoing texts. After saving,")} <a href="#/setup">${settingH("settings-extra.onboarding.k54c08cb51954","open Setup & connections")}</a> ${settingH("settings-extra.onboarding.kd1fdc1c5e7b9","to copy the incoming SMS webhook. No AI is required.")}</p></div>
      <div id="ob-form" class="ob-form">
        ${f('twilio_sid', th("onboarding.field-twilio-sid","Twilio Account SID"), s.twilio_sid, { ph: 'AC…' })}
        ${sf('twilio_token', th("onboarding.field-twilio-token","Auth token"), s.twilio_token_set, { hint: settingT("settings-extra.onboarding.kdc6a6670c7c0","From your Twilio console.") })}
        ${f('twilio_from', th("onboarding.field-twilio-from","Your Twilio number"), s.twilio_from, { ph: '+15551234567', hint: settingT("settings-extra.onboarding.ke89ac3b3f266","The number texts are sent from.") })}
        <div class="row" style="gap:10px;align-items:center"><button class="btn ghost sm" id="sms-test" type="button">${th("onboarding.sms-test","Send test text")}</button><span class="ob-hint" id="sms-note" role="status" aria-live="polite" aria-atomic="true">${connected ? ("<span style=\"color:var(--accent)\">"+settingH("settings-extra.onboarding.kcb67ce532fdf","Credentials saved — send a test, then connect incoming messages")+"</span>") : ''}</span></div>
      </div>${foot()}`
  }

  if (key === 'payments') return `<div class="ob-head"><h2>${th("onboarding.pay-title","Collect payments")}</h2><p>${settingH("settings-extra.onboarding.k6f5c4cc5ac29","Choose Stripe or Authorize.net for deposits and balances into your own account. You can also record payments manually without connecting a provider.")}</p></div><div id="ob-form" class="ob-form"><a class="btn" href="#/payments">${th("onboarding.pay-config","Set up payment connections")}</a><p class="ob-note">${th("onboarding.pay-hint","The guided setup covers account credentials, payment callbacks and test mode.")}</p></div>${foot()}`

  if (key === 'ai') {
    const providers = state.ai?.providers || []
    const cur = state.ai?.current || {}
    const modelOpts = (pid, sel) => { const p = providers.find((x) => x.id === pid); const list = p?.models || []; return (list.length ? list : ['']).map((m) => `<option value="${esc(m)}" ${m === sel ? 'selected' : ''}>${esc(m || '— pick a provider —')}</option>`).join('') }
    const superOn = !!s.ai_api_key_set || !!cur.key_set
    return `<div class="ob-head"><h2>◍ ${th("onboarding.panel-ai","Turn on AI (your own key)")} ${superOn ? `<span class="pill green" style="font-size:10px;padding:2px 8px;vertical-align:middle">Supercharged ${icon('check', 'ico ico-inline')}</span>` : ''}</h2>
        <p>${settingH("settings-extra.onboarding.kae1ac65b1674","Add your Anthropic or OpenAI key to supercharge the receptionist and quoting. Without it everything still works; with it, the front-desk bot answers freeform questions and drafts replies. It runs on")} <strong>${settingH("settings-extra.onboarding.k4d040d3f6466","your")}</strong> ${settingH("settings-extra.onboarding.k50bb3c3d39af","account and bills to you.")}</p></div>
      <div id="ob-form" class="ob-form">
        <div class="grid2">
          <div class="field"><label>${th("onboarding.provider","Provider")}</label><select class="input" name="ai_provider" id="ai-prov">
            <option value="">${settingH("settings-extra.onboarding.k36b68b6a19bc","Off — no AI model")}</option>
            ${providers.map((p) => `<option value="${p.id}" ${cur.provider === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></div>
          <div class="field"><label>${th("onboarding.model","Model")}</label><select class="input" name="ai_model" id="ai-model">${modelOpts(cur.provider, cur.model)}</select></div>
        </div>
        ${sf('ai_api_key', th("onboarding.field-ai-api-key","API key"), cur.key_set, { hint: 'console.anthropic.com or platform.openai.com' })}
        <div class="row" style="gap:10px;align-items:center"><button class="btn ghost sm" id="ai-test" type="button">${th("onboarding.ai-test","Test connection")}</button><span class="ob-hint" id="ai-note" role="status" aria-live="polite" aria-atomic="true"></span></div>
      </div>${foot()}`
  }

  if (key === 'distributors') return `<div class="ob-head"><h2>◫ ${th("onboarding.panel-distributors","Distributor accounts")}</h2>
      <p>${settingH("settings-extra.onboarding.k6073705460b9","Connect S&S Activewear, SanMar, or AlphaBroder and the app pulls")} <strong>${settingH("settings-extra.onboarding.ke9f993945469","live blank costs")}</strong> ${settingH("settings-extra.onboarding.kbb8553efd747","into your quotes and margins, and can submit")} <strong>${settingH("settings-extra.onboarding.k5ceac50a3b78","purchase orders")}</strong> straight to the distributor — consolidated so they never split-ship. Optional; the built-in catalog answers without it.</p></div>
    <div id="ob-form" class="ob-form">
      <div class="ob-svc-h">${settingH("settings-extra.onboarding.kffa55867c2fa","S&S Activewear")} <span class="dim" style="font-weight:400">(one key also covers AlphaBroder)</span></div>
      <div class="grid2">${f('ss_account', th("onboarding.field-ss-account","Account #"), s.ss_account)}${sf('ss_api_key', th("onboarding.field-ss-api-key","API key"), s.ss_api_key_set)}</div>
      <div class="ob-svc-h" style="margin-top:14px">${settingH("settings-extra.onboarding.kc649e685155d","SanMar")}</div>
      <div class="grid2">${f('sanmar_user', th("onboarding.field-sanmar-user","Username"), s.sanmar_user)}${sf('sanmar_pass', th("onboarding.field-sanmar-pass","Password"), s.sanmar_pass_set)}</div>
      ${f('sanmar_cust', th("onboarding.field-sanmar-cust","Customer #"), s.sanmar_cust, { hint: settingT("settings-extra.onboarding.k5dff76fe19d5","For customer-specific pricing.") })}
      <div class="row" style="gap:10px;align-items:center"><button class="btn ghost sm" id="dist-check" type="button">${th("onboarding.dist-check","Check connection")}</button><span class="ob-hint" id="dist-note" role="status" aria-live="polite" aria-atomic="true"></span></div>
    </div>${foot()}`

  if (key === 'import') return `<div class="ob-head"><h2>◉ ${th("onboarding.panel-import","Bring your customers over")}</h2>
      <p>${settingH("settings-extra.onboarding.k32b4ab7f87e2","Don't start from scratch. Export your customer list from Printavo, shopVOX, DecoNetwork, QuickBooks, or a spreadsheet, and import it here — we match the columns and skip anyone already in. Review a small sample before importing your full customer list.")}</p></div>
    <div id="ob-form" class="ob-form" style="align-items:flex-start">
<p style="margin:0 0 var(--sp-5)"><a class="btn primary big" href="#/move-in">${th("onboarding.move-in","Drop in my Printavo files")}</a></p><p class="ob-hint" style="margin:0 0 var(--sp-6)">${th("onboarding.move-in-hint","Customers and invoices together. We work out which file is which. Or import one kind at a time:")}</p><div class="wrap-row"><button class="btn ghost" id="ob-import">${th("onboarding.import","Import customers")}</button><button class="btn ghost" id="ob-import-orders">${th("onboarding.import-orders","Import order history")}</button></div><p class="ob-hint">${th("onboarding.import-csv","CSV exports only. Review the preview before importing. PDFs, artwork, and mailbox archives need a separate migration.")}</p>
      <div class="ob-hint" style="margin-top:10px">${settingH("settings-extra.onboarding.k0568bd03b8eb","Or")} <a href="#/contacts?new=1">${settingH("settings-extra.onboarding.kb203cd139a45","add your first customer by hand")}</a>${settingH("settings-extra.onboarding.ka32fdee8aa80",". You can always import later.")}</div>
    </div>${foot(t("onboarding.continue","Continue"))}`

  // done
  const p = state.data.onboarding
  const ess = [
    ['Google Drive', !!s.gdrive_connected, 'Artwork stored in your own Drive'],
    ['AI', !!s.ai_api_key_set, 'Receptionist and quoting supercharged'],
    ['Email', !!s.smtp_host, 'Messages actually send to customers'],
    ['SMS', !!s.twilio_sid, 'Two-way texting with customers'],
    ['Payments', s.payment_provider==='authorize_net' ? !!(s.anet_transaction_key_set && s.anet_signature_key_set) : s.payment_provider!=='off' && !!s.stripe_secret_set, 'Deposits and balances into your account'],
  ]
  const essRows = ess.map(([name, ok, why]) => `<div class="ob-ess-row" style="display:flex;align-items:center;gap:10px;padding:7px 0">
    <span style="font-weight:600;color:${ok ? 'var(--accent)' : 'var(--txt-3)'}">${ok ? icon('check', 'ico ico-inline') : '○'}</span>
    <span style="min-width:110px;font-weight:600">${esc(name)}</span>
    <span class="dim" style="font-size:12px">${ok ? esc(why) : t("onboarding.not-connected","Not connected yet")}</span></div>`).join('')
  return `<div class="ob-done">
    <div class="ob-done-ic">${p.pct === 100 ? icon('check', 'ico') : '◔'}</div>
    <h1>${p.pct === 100 ? t("onboarding.all-setup","You're fully set up") : t("onboarding.ready","You're ready to go")}</h1>
    <p>${p.done} of ${p.total} setup steps done. Here's what's connected:</p>
    <div class="ob-ess" style="text-align:left;max-width:420px;margin:12px auto 20px">${essRows}</div>
    <p class="dim" style="font-size:12.5px">${settingH("settings-extra.onboarding.k585bba77c321","Finish the rest anytime from the")} <a href="#/settings">${settingH("settings-extra.onboarding.kd4d5e86be510","setup checklist in Settings")}</a> ${settingH("settings-extra.onboarding.k5831fb3d44f8","— nothing is locked in.")}</p>
    <button class="btn" id="ob-finish">${th("onboarding.dashboard","Go to my dashboard →")}</button>
  </div>`
}

/* ---------- wiring ---------- */
// A checklist tick that did not stick is not worth blocking setup over, but it is worth saying:
// silently swallowed, a step marked done on screen and not on the server is indistinguishable
// from one that saved, and the shop finds out when the checklist reappears.
function markStep(key, status) {
  return api.post('/api/onboarding/step', { key, status })
    .catch((e) => { console.warn('setup step not recorded', e); toast(settingT("settings-extra.onboarding.k3b1a2edee512","Saved — but the setup checklist could not be updated"), true) })
}
function saveSettings(root) {
  const out = {}
  for (const el of $$('[name]', root)) out[el.name] = el.type === 'number' && el.value === '' ? '' : el.value
  if('dtf_price_per_inch' in out)out.dtf_price_per_inch=unitsFor({locale:shopLocale()}).read(out.dtf_price_per_inch,'linearRate',state.data.settings.dtf_price_per_inch)
  return api.put('/api/settings', out)
}
async function advance() { state.i = Math.min(state.i + 1, FLOW.length - 1); state.data = await api.get('/api/onboarding').catch(() => state.data); render() }

function wire(key) {
  $('#ob-back') && ($('#ob-back').onclick = () => leaveStep(() => { state.i = Math.max(0, state.i - 1); render() }))
  $('#ob-skip') && ($('#ob-skip').onclick = async () => { await markStep(key, 'skipped'); advance() })

  if (key === 'welcome') {
    $('#ob-step').onclick = () => { state.i = FLOW.indexOf('quote'); render() }
    $('#ob-configure').onclick = async () => {
      const description = $('#ob-desc').value.trim()
      if (!description) return toast(t("onboarding.describe-first","Tell us a little about your shop first"))
      const btn = $('#ob-configure'); btn.disabled = true; btn.textContent = t("onboarding.read","Reading…")
      try {
        const r = await api.post('/api/onboarding/configure', { description })
        const out = $('#ob-desc-out'); out.hidden = false
        out.innerHTML = r.changed
          ? `<strong style="color:var(--accent)">${icon('check', 'ico ico-inline')} Configured ${r.changed} setting${r.changed === 1 ? '' : 's'}${r.methods.length ? ` · ${esc(r.methods.join(', '))}` : ''}</strong><ul>${r.applied.map((a) => `<li>${esc(a)}</li>`).join('')}</ul><div class="ob-hint">${settingH("settings-extra.onboarding.k4b104cc734af","Check these over. Anything wrong? Fix it in Settings any time — nothing's locked.")}</div><button type="button" class="btn" id="ob-desc-next" style="margin-top:10px">${th("onboarding.looks-right","Looks right, continue →")}</button>`
          : `<span class="dim">${settingH("settings-extra.onboarding.kd16fb36eba41","Didn't catch specific numbers — no problem, set them in the next step.")}</span><div><button type="button" class="btn ghost" id="ob-desc-next" style="margin-top:10px">${th("onboarding.continue-arrow","Continue →")}</button></div>`
        // The summary used to flash for 1.4 seconds and the page moved on, so nobody could read what
        // had just been set on their shop. It stays until they press Continue; the step counts as
        // done (the counter above is the server's own tally, re-read here).
        if (r.changed) await markStep('welcome', 'done').catch(() => {})
        state.data = await api.get('/api/onboarding').catch(() => state.data)
        const tally = $('.ob-progress-t'); if (tally && state.data?.onboarding) tally.textContent = t("onboarding.progress","{done} of {total} done",{done:state.data.onboarding.done,total:state.data.onboarding.total})
        $('#ob-desc-next').onclick = () => { state.i = FLOW.indexOf('quote'); render() }
        $('#ob-desc-next').focus()
      } catch (e) { toast(e.message, true) }
      btn.disabled = false; btn.textContent = t("onboarding.config","Configure from this")
    }
    return
  }

  if (key === 'quote') {
    $('#ob-price').onclick = async () => {
      const text = $('#ob-req').value.trim()
      if (!text) return toast(t("onboarding.paste-first","Paste a customer request first"))
      const btn = $('#ob-price'), out = $('#ob-quote-out'), note = $('#ob-price-note')
      btn.disabled = true; btn.textContent = t("onboarding.read-request","Reading it…"); note.textContent = ''
      const t0 = performance.now()
      try {
        // Review mode by default: this drafts an estimate and queues a job. Nothing reaches the customer.
        const r = await api.post('/api/autopilot', { text })
        const el = performance.now() - t0
        const secs = el < 950 ? `${Math.max(1, Math.round(el))}ms` : `${(el / 1000).toFixed(1)}s`
        const e = r.estimate || {}, o = r.order || {}
        out.hidden = false
        out.innerHTML = `<strong style="color:var(--accent)">${icon('check', 'ico ico-inline')} Quoted in ${secs}</strong>
          <ul>
            <li><strong>${esc(e.estimate_number || '')}</strong> — ${money(e.total)} for ${r.pieces || o.total_pieces || ''} × ${esc(o.garment || 'garments')}</li>
            <li>Read by ${o.source === 'model' ? 'your AI model' : 'the built-in reader'}: ${esc(o.decoration || '')}${o.garment_color ? ` · ${esc(o.garment_color)}` : ''}${o.due_hint ? ` · due <strong>${esc(o.due_hint)}</strong>` : ''}</li>
            <li>Customer ${r.isNew ? 'created' : 'matched'}: ${esc((r.contact || {}).name || '')}</li>
            <li>${settingH("settings-extra.onboarding.k3c4512d0def9","A production job was queued, and your automation rules are live on it.")}</li>
          </ul>
          <div class="row" style="gap:10px;margin-top:8px">
            <a class="btn sm" href="#/estimates/${e.id}">${th("onboarding.open-estimate","Open the estimate")}</a>
            <button class="btn ghost sm" id="ob-quote-next" type="button">${th("onboarding.finish-setup","Finish setting up →")}</button>
          </div>`
        $('#ob-quote-next').onclick = async () => { await markStep(key, 'done'); advance() }
        await markStep(key, 'done')
      } catch (err) {
        out.hidden = false
        out.innerHTML = `<span style="color:var(--red)">Couldn't price that: ${esc(err.message)}</span>
          <div class="ob-hint">${settingH("settings-extra.onboarding.kc281068d968a","Make sure the request says how many pieces — that's the one thing a price can't be guessed from.")}</div>`
      }
      btn.disabled = false; btn.textContent = t("onboarding.price-it","Price it →")
    }
    return
  }

  if (key === 'drive') {
    const btn = $('#ob-drive-connect'), note = $('#ob-drive-note')
    const saveBtn = $('#ob-drive-save')
    saveBtn && (saveBtn.onclick = async () => {
      const cid = $('#ob-gdrive_client_id')?.value.trim() || ''
      const csec = $('#ob-gdrive_client_secret')?.value.trim() || ''
      const patch = { gdrive_client_id: cid }
      if (csec) patch.gdrive_client_secret = csec   // blank = keep the stored secret
      saveBtn.disabled = true; saveBtn.textContent = t("onboarding.saving","Saving…")
      try { await api.put('/api/settings', patch); toast(t("onboarding.google-saved","Google keys saved")); state.data = await api.get('/api/onboarding').catch(() => state.data); render() }
      catch (e) { toast(e.message, true); saveBtn.disabled = false; saveBtn.textContent = t("onboarding.save-google","Save Google keys") }
    })
    btn && (btn.onclick = async () => {
      btn.disabled = true; const old = btn.textContent; btn.textContent = t("onboarding.opening-google","Opening Google…")
      try {
        const r = await api.get('/api/gdrive/connect')
        if (r && r.url) { window.open(r.url, '_blank', 'noopener'); note.innerHTML = 'Finish signing in on the Google tab, then come back — we\'ll mark it connected.' }
        else throw new Error('No connect URL returned')
      } catch (e) {
        toast(settingT("settings-extra.onboarding.k2d2057cbcb23","Google Drive isn't available yet — you can connect it later from Settings"), true)
        note.innerHTML = ("<span style=\"color:var(--amber)\">"+settingH("settings-extra.onboarding.k003fcfa75c49","Couldn't start Google sign-in. Art uses local storage until you connect.")+"</span>")
      }
      btn.disabled = false; btn.textContent = old
    })
    // Falls through to the shared Save & continue handler below, which marks drive done and advances.
  }

  if (key === 'email') $('#ob-mail-provider').onchange = () => {
    if ($('#ob-mail-provider').value === 'google') {
      $('[name=smtp_host]').value='smtp.gmail.com'; $('[name=smtp_port]').value='587'; $('[name=smtp_secure]').value='false'; $('#ob-mail-advanced').open=false; stepDirty=true
    } else { $('#ob-mail-advanced').open=true }
  }
  if (key === 'email' || key === 'sms') {
    const channel = key
    const testBtn = $(`#${channel}-test`), note = $(`#${channel}-note`)
    testBtn && (testBtn.onclick = async () => {
      // Save the freshly-typed creds first so the test uses them. The server only sends a test to the
      // shop's own address/number, so ask where it should land (prefilled with a sensible guess).
      try {
        const form = $('#ob-form')
        if (form && $$('[name]', form).length) await saveSettings(form)
      } catch (e) { note.textContent = `Could not save: ${e.message}`; return }
      const guess = channel === 'email'
        ? (($('[name=smtp_from]') || {}).value || ($('[name=smtp_user]') || {}).value || '').trim()
        : (($('[name=twilio_from]') || {}).value || '').trim()
      const to = await promptModal(channel === 'email'
        ? { title: settingT("settings-extra.onboarding.k4ef531b361ce","Send a test email"), label: settingT("settings-extra.onboarding.k7071fd5b2b6f","Send it to"), type: 'email', value: guess, hint: settingT("settings-extra.onboarding.k31ce9a150a0f","Must be your shop address or your sign-in email."), okLabel: 'Send test' }
        : { title: settingT("settings-extra.onboarding.kd29e7cb2ffb4","Send a test text"), label: settingT("settings-extra.onboarding.kcecc5a32790b","Your shop phone number"), type: 'tel', value: guess, okLabel: 'Send test' })
      if (to === null || !to.trim()) { note.textContent = ''; return }
      note.textContent = t("onboarding.sending","Sending…")
      try {
        const r = await api.post('/api/notify/test', { channel, to: to.trim() })
        const failed = !r || r.error || r.delivered === false
        note.innerHTML = !r || r.error
          ? `<span style="color:var(--red)">${icon('x', 'ico ico-inline')} ${esc((r && r.error) || 'Send failed')}</span>`
          : r.delivered === false
            ? `<span style="color:var(--amber)">Saved, but not delivered yet (${esc(r.via || 'no mail transport')}). Finish your ${channel === 'email' ? 'SMTP' : 'Twilio'} details to actually send.</span>`
            : `<span style="color:var(--accent)">${icon('check', 'ico ico-inline')} Test ${channel === 'email' ? 'email' : 'text'} sent — check it arrived</span>`
        // This is the first screen a new shop ever sees, and this span is the only answer it gives
        // to "will my customers actually receive anything". Say it, and interrupt on a refusal.
        announce(failed
          ? `Test ${channel === 'email' ? 'email' : 'text'} not sent. ${(r && r.error) || `finish your ${channel === 'email' ? 'SMTP' : 'Twilio'} details`}`
          : `Test ${channel === 'email' ? 'email' : 'text'} sent — check it arrived.`, failed)
      } catch (e) {
        note.innerHTML = `<span style="color:var(--amber)">Couldn't send a test (${esc(e.message)}). Your settings saved — try again once ${channel === 'email' ? 'SMTP' : 'Twilio'} is set.</span>`
        announce(`Could not send a test. ${e.message}`, true)
      }
    })
    // The main Save & continue button still persists the form and advances (handled below).
  }

  if (key === 'ai') {
    const providers = state.ai?.providers || []
    $('#ai-prov').onchange = () => {
      const p = providers.find((x) => x.id === $('#ai-prov').value)
      $('#ai-model').innerHTML = (p?.models || ['']).map((m) => `<option value="${esc(m)}">${esc(m || '— pick a provider —')}</option>`).join('')
    }
    $('#ai-test').onclick = async () => {
      const provider = $('#ai-prov').value; const note = $('#ai-note')
      if (!provider) return note.textContent = t("onboarding.choose-provider-test","Pick a provider to test.")
      note.textContent = t("onboarding.testing","Testing…")
      try {
        const r = await api.post('/api/ai/test', { provider, model: $('#ai-model').value, api_key: $('#ai-key,[name=ai_api_key]', $('#ob-form')).value?.trim?.() || $('[name=ai_api_key]').value.trim(), use_saved: !$('[name=ai_api_key]').value.trim() })
        note.innerHTML = r.available ? `<span style="color:var(--accent)">${icon('check', 'ico ico-inline')} Connected — ${esc(r.model || '')}</span>` : `<span style="color:var(--red)">${icon('x', 'ico ico-inline')} ${esc(r.reason || 'Failed')}</span>`
        announce(r.available ? `AI connected — ${r.model || ''}` : `AI test failed. ${r.reason || 'Failed'}`, !r.available)
      } catch (e) { note.innerHTML = `<span style="color:var(--red)">${icon('x', 'ico ico-inline')} ${esc(e.message)}</span>`; announce(e.message, true) }
    }
  }

  if (key === 'distributors') {
    $('#dist-check').onclick = async () => {
      const note = $('#dist-note'); note.textContent = t("onboarding.saving-checking","Saving & checking…")
      try { await saveSettings($('#ob-form')); const st = await api.get('/api/suppliers/status')
        note.innerHTML = st.connected ? `<span style="color:var(--accent)">${icon('check', 'ico ico-inline')} Connected: ${[st.ss && 'S&S', st.sanmar && 'SanMar', st.alpha && 'AlphaBroder'].filter(Boolean).join(', ')}</span>` : '<span style="color:var(--amber)">No distributor connected yet — check the credentials.</span>'
        announce(st.connected
          ? `Distributor connected: ${[st.ss && 'S&S', st.sanmar && 'SanMar', st.alpha && 'AlphaBroder'].filter(Boolean).join(', ')}`
          : 'No distributor connected yet — check the credentials.', !st.connected)
      } catch (e) { note.innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>`; announce(e.message, true) }
    }
  }

  if (key === 'import') $('#ob-import-orders').onclick = () => importOrders(() => toast(t("onboarding.order-imported","Order history imported")))
  if (key === 'import') $('#ob-import').onclick = () => importContacts(async () => { await markStep('import', 'done'); state.data = await api.get('/api/onboarding').catch(() => state.data); toast(t("onboarding.customers-imported","Customers imported")) })

  if (key === 'done') $('#ob-finish').onclick = finishLater

  // The main Save & continue button — persists this step's form, marks it done, advances.
  const next = $('#ob-next')
  if (next) next.onclick = async () => {
    next.disabled = true; next.textContent = t("onboarding.saving","Saving…")
    try {
      const form = $('#ob-form')
      if (form && $$('[name]', form).length) await saveSettings(form)
      if (key === 'pricing') {
        const svc = {}; $$('[data-svc]').forEach((el) => { svc[el.dataset.svc] = el.value })
        // No .catch here. This is the shop's per-service pricing — the numbers every quote it
        // ever writes is built from — and swallowing the failure meant a 400, a 403 from
        // requireRole, a 500 or the 502/503 restart window all ended with markStep('done'),
        // advance(), and a wizard that slid to the next screen as if the prices had saved. The
        // outer catch already toasts the message and re-enables the button.
        await api.put('/api/onboarding/service-pricing', svc)
      }
      await markStep(key, 'done')
      await advance()
    } catch (e) { toast(e.message, true); next.disabled = false; next.textContent = t("onboarding.save-continue","Save & continue") }
  }
}

async function finishLater() {
  try { await api.post('/api/auth/onboarding', { done: true }) } catch {}
  toast(t("onboarding.welcome-done","You're all set — welcome aboard"))
  state.i = 0
  go('/')
}
