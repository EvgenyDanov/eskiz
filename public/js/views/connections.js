import { t as i18nText, th as i18nHtml } from '../i18n.js'
import { api, $, $$, esc } from '../core.js'

/**
 * The setup list: every service a shop can connect, what it is for, and whether it truly works.
 *
 * "Saved" and "works" are different claims. A row only turns green after a real check against the
 * provider in this visit; typed-in credentials show amber until then. Each failure says what to do
 * next in plain words.
 */
const HELP = [
  [/535|username and password not accepted|invalid login|authentication/i, 'The email password was refused. Gmail and Microsoft 365 usually need an app password, not your normal one.'],
  [/ENOTFOUND|getaddrinfo/i, 'That mail server name does not exist. Check it for a typo.'],
  [/ETIMEDOUT|timeout|ECONNREFUSED/i, 'The server did not answer. Check the port number, or try again in a minute.'],
  [/401|invalid api key|invalid x-api-key|unauthor/i, 'The key was refused. Copy it again from your account and save it once more.'],
]
export const plainError = (m) => {
  const index = HELP.findIndex(([re]) => re.test(String(m || '')))
  if (index >= 0) return i18nText('settings-extra.connections.error'+index,HELP[index][1])
  return String(m || i18nText('settings-extra.connections.error4','The check did not pass. Open the settings and try again.'))
}

export async function connectionRows() {
  const [ob, set, pay, drive] = await Promise.all([api.get('/api/onboarding'), api.get('/api/settings'), api.get('/api/payments/setup').catch(() => null), api.get('/api/gdrive/status').catch(() => null)])
  const s = set.settings || {}, step = Object.fromEntries(ob.onboarding.steps.map((x) => [x.key, x]))
  return [
    { key: 'basics', name: i18nText("release210.connections.basics","Shop details and costs"), why: i18nText("release210.connections.basics-why","Your name on every document, your tax rate, and the numbers that show real profit."), href: '#/welcome?step=basics', must: true, ok: step.basics?.done, act: i18nText("release210.connections.fill","Fill in") },
    { key: 'import', name: i18nText("release210.connections.history","Your customers and past orders"), why: i18nText("release210.connections.history-why","Drop in your Printavo files and start with your whole history."), href: '#/move-in', ok: step.import?.done, act: i18nText("release210.connections.import","Bring it in"), again: i18nText("release210.connections.add-more","Add more") },
    { key: 'email', name: i18nText("release210.connections.email","Email"), why: i18nText("release210.connections.email-why","Sends quotes, proofs and invoices from your own address. Until then they wait in Sent mail."), href: '#/welcome?step=email', must: true, saved: !!s.smtp_host,
      test: async () => { const r = await api.post('/api/notify/verify-email', {}); if (!r.ok) throw new Error(r.error || r.reason || ''); return i18nText("release210.connections.email-ok","Your mail server accepted the sign-in.") } },
    { key: 'payments', name: i18nText("release210.connections.card","Card payments"), why: i18nText("release210.connections.card-why","Stripe or Authorize.net. Customers pay deposits and balances from the invoice, straight to your account."), href: '#/payments', must: true, saved: !!pay?.ready,
      ...(pay?.provider === 'authorize_net' ? { test: async () => { await api.post('/api/payments/test-authorize', {}); return i18nText("release210.connections.authorize-ok","Authorize.net answered.") } } : { note: i18nText("release210.connections.test-card","Make one small test payment to be sure.") }) },
    { key: 'sms', name: i18nText("release210.connections.sms","Texting"), why: i18nText("release210.connections.sms-why","Two-way texts from your own Twilio number."), href: '#/welcome?step=sms', saved: !!s.twilio_sid, note: i18nText("release210.connections.sms-test","Send yourself a test text from its settings.") },
    { key: 'distributors', name: i18nText("release210.connections.supplier","Blank suppliers"), why: i18nText("release210.connections.supplier-why","Real S&S and SanMar garments in your mockups, live prices in your quotes, and purchase orders sent for you."), href: '#/welcome?step=distributors', saved: !!(s.ss_api_key_set || s.sanmar_user),
      test: async () => { const r = await api.post('/api/suppliers/test', {}); if (!r.ok) throw new Error(r.reason || ''); return i18nText("release210.connections.supplier-ok","Live prices are coming through.") } },
    { key: 'drive', name: 'Google Drive', why: i18nText("release210.connections.drive-why","Keeps artwork in a Drive you own."), href: '#/welcome?step=drive', ok: !!(drive?.connected || s.gdrive_connected) },
    { key: 'ai', name: i18nText("release210.connections.ai","AI helper"), why: i18nText("release210.connections.ai-why","Drafts estimates from messages and answers website chat. Everything works without it."), href: '#/welcome?step=ai', saved: !!s.ai_api_key_set,
      test: async () => { const r = await api.post('/api/ai/test', { provider: s.ai_provider, model: s.ai_model, use_saved: true }); if (!r.ok) throw new Error(r.error || r.reason || ''); return i18nText("release210.connections.ai-ok","Your AI account answered.") } },
  ]
}

export async function mountConnections(root) {
  const rows = await connectionRows()
  if (!root.isConnected) return
  const state = Object.fromEntries(rows.map((r) => [r.key, { as: r.ok ? 'ok' : r.saved ? 'saved' : 'none', say: r.saved && !r.ok ? (r.test ? i18nText("release210.connections.saved","Saved. Not checked yet.") : i18nText("release210.connections.note","Saved. {note}",{note:r.note||""})) : '' }]))
  const word = { ok: i18nText("release210.connections.working","Working"), saved: i18nText("release210.connections.saved-not-checked","Saved, not checked"), none: i18nText("release210.connections.not-connected","Not connected"), bad: i18nText("release210.connections.needs-fix","Needs fixing") }
  const draw = () => {
    const need = rows.filter((r) => r.must && ['none', 'bad'].includes(state[r.key].as)), can = rows.filter((r) => r.test && r.saved)
    root.innerHTML = `<div class="cx-top"><div><h1>${need.length ? i18nHtml("release210.connections.remaining","Settings left: {count}",{count:need.length}) : i18nHtml("release210.connections.all-setup","The important parts are set up")}</h1>
        <p>${need.length ? i18nHtml("release210.connections.start","Start with {name}.",{name:need[0].name}) + ' ' : ''}${i18nHtml("release210.connections.any-order","Do these in any order. You can quote, invoice and run jobs while you finish.")}</p></div>
        ${can.length ? `<button class="btn" id="cx-all" type="button">${i18nHtml("release210.connections.all","Check everything")}</button>` : ''}</div>
      <ul class="cx-list">${rows.map((r) => { const st = state[r.key]; return `<li data-key="${r.key}"><span class="cx-dot ${st.as}" role="img" aria-label="${esc(word[st.as])}">${st.as === 'ok' ? '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-check"></use></svg>' : st.as === 'bad' ? '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-x"></use></svg>' : ''}</span>
        <div><h3>${esc(r.name)}${r.must ? '' : ` <span class="dim" style="font-weight:400;font-size:var(--fs-sm)">${i18nHtml("release210.connections.optional","optional")}</span>`}</h3><p>${esc(r.why)}</p>${st.say ? `<p class="cx-say ${st.as}" role="status">${esc(st.say)}</p>` : ''}</div>
        <div class="cx-act">${r.test && r.saved ? `<button type="button" class="btn ghost sm" data-test="${r.key}"${st.busy ? ' disabled' : ''}>${st.busy ? i18nText("release210.connections.checking","Checking…") : i18nText("release210.connections.check","Check it")}</button>` : ''}<a class="btn ${st.as === 'none' ? '' : 'ghost'} sm" href="${r.href}">${r.act && st.as === 'none' ? r.act : st.as === 'none' ? i18nText("release210.connections.connect","Connect") : r.again || i18nText("release210.connections.change","Change")}</a></div></li>` }).join('')}</ul>`
    for (const b of $$('[data-test]', root)) b.onclick = () => run(rows.find((r) => r.key === b.dataset.test))
    const all = $('#cx-all', root); if (all) all.onclick = () => { for (const r of rows) if (r.test && r.saved) run(r) }
  }
  async function run(r) {
    const st = state[r.key]; if (st.busy) return
    st.busy = true; draw()
    try { st.say = await r.test(); st.as = 'ok' } catch (e) { st.as = 'bad'; st.say = plainError(e.message) }
    st.busy = false; if (root.isConnected) draw()
  }
  draw()
}
