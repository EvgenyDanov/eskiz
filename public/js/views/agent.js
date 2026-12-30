import { enumText, enumHtml } from '../shared/display-labels.js'
import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, $$, esc, relTime, pill, setPage, empty, toast, on, modal, closeModal, copyText, onOnce, go, confirmModal, guardLeave, announce } from '../core.js'

/* The AI Receptionist — configure the bot, preview it live, and work the leads it captures. */

let cfg = null
let embedKey = 'demo'
let previewSession = null

export async function agentView() {
  setPage(settingT("tools-extra.agent.kd1ff4036b331","AI Receptionist"), `<button class="btn ghost sm" id="copy-embed">${settingH("tools-extra.agent.k7cbbeb73cb2a","⟨⟩ Embed code")}</button>`)
  const [data, sessions] = await Promise.all([api.get('/api/agent/config'), api.get('/api/agent/sessions')])
  cfg = data.config
  embedKey = data.embed_key || 'demo'
  const ai = data.ai || {}

  const caps = cfg.capabilities || {}
  const cap = (k, label, hint) => `<label class="capbox">
    <input type="checkbox" name="cap_${k}" ${caps[k] ? 'checked' : ''}>
    <span><strong>${label}</strong><em>${hint}</em></span></label>`

  $('#view').innerHTML = `${renderAiBanner(data)}<div class="agent-grid">
    <div class="stack">
      <div class="card">
        <div class="card-h"><h3>${settingH("tools-extra.agent.kab63c0d06570","Receptionist")}</h3>
          <div class="spacer"></div>
          <label class="switch"><input type="checkbox" id="enabled" aria-label="${settingH("tools-extra.agent.kd1ff4036b331","AI Receptionist")}" aria-describedby="enabled-lbl" ${cfg.enabled ? 'checked' : ''}><span class="track"></span></label>
          <span class="dim" style="font-size:12px" id="enabled-lbl">${cfg.enabled ? settingT("tools-extra.agent.kb64ac05f17e6","Live") : settingT("tools-extra.agent.kca7981b46ecf","Off")}</span>
        </div>
        <div class="card-b">
          <p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:14px">${settingH("display-labels.agent.intro","A configurable AI front desk that greets website visitors, answers your FAQs, qualifies real leads, hands back an instant ballpark, and drops every lead into your pipeline - then hands off to you when it should.")}
            ${ai.available ? `<span class="pill green" style="margin-left:4px">${settingH("display-labels.agent.model","Model on · {name}",{name:ai.model||settingT("display-labels.agent.connected","connected")})}</span>` : `<span class="pill" style="margin-left:4px">${settingH("tools-extra.agent.k4a23283e2916","Runs without a model too")}</span>`}</p>

          <div class="field"><label>${settingH("tools-extra.agent.k5e23ec6a300d","Mode")}</label>
            <div class="modepick" id="modepick" role="group" aria-label="${settingH("tools-extra.agent.ka3d527ed3dc1","Receptionist mode")}">
              <button type="button" class="modeopt ${cfg.mode === 'ai' ? 'on' : ''}" data-mode="ai" aria-pressed="${cfg.mode === 'ai'}">
                <strong>${settingH("tools-extra.agent.kbdf7a67d0eb0","AI mode")}</strong><span>${settingH("tools-extra.agent.k77bd9c3966c4","Replies on its own, 24/7. Captures and quotes automatically.")}</span></button>
              <button type="button" class="modeopt ${cfg.mode === 'assist' ? 'on' : ''}" data-mode="assist" aria-pressed="${cfg.mode === 'assist'}">
                <strong>${settingH("tools-extra.agent.kcd368a1653d8","Assist mode")}</strong><span>${settingH("tools-extra.agent.k06bbeb6fc923","Still qualifies + captures, but frames prices as \"the team will confirm\" and flags every lead for you.")}</span></button>
            </div>
          </div>

          <div class="grid2">
            <div class="field"><label>${settingH("tools-extra.agent.k718ce8b847b8","Bot name")}</label><input class="input" id="name" value="${esc(cfg.name)}"></div>
            <div class="field"><label>${settingH("tools-extra.agent.kbaeefbad50a3","Accent color")}</label><input class="input" id="accent" type="color" value="${esc(cfg.accent)}" style="height:40px;padding:4px"></div>
          </div>
          <div class="field"><label>${settingH("tools-extra.agent.k2f35055d7f7e","Greeting")}</label><textarea class="input" id="greeting" style="min-height:64px">${esc(cfg.greeting)}</textarea></div>
          <div class="field"><label>${settingH("tools-extra.agent.k95a295627e54","Personality")}</label><textarea class="input" id="persona" style="min-height:56px">${esc(cfg.persona)}</textarea>
            <div class="dim" style="font-size:11px;margin-top:4px">${settingH("tools-extra.agent.kd761aa674f47","How it should sound. The model follows this; the built-in flow stays polite regardless.")}</div></div>
        </div>
      </div>

      <div class="card">
        <div class="card-h"><h3>${settingH("tools-extra.agent.k55e8e93ff5d4","What it can do")}</h3></div>
        <div class="card-b">
          <div class="capgrid">
            ${cap('faq', settingT("tools-extra.agent.ke894d8fff2cc","Answer FAQs"), settingT("tools-extra.agent.k128e984b4b00","From the list below"))}
            ${cap('quote', settingT("tools-extra.agent.ke6cf6be978e2","Give ballpark quotes"), settingT("tools-extra.agent.kec237b5fdb2e","Priced from your rules"))}
            ${cap('qualify', settingT("tools-extra.agent.k290cda69671b","Qualify + capture leads"), settingT("tools-extra.agent.k964cfb011cbc","Contact, opp & draft estimate"))}
            ${cap('handoff', settingT("tools-extra.agent.kd6a07d18be56","Hand off to a human"), settingT("tools-extra.agent.kd2bc52eeb7b3","When they ask for a person"))}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-h"><h3>${settingH("tools-extra.agent.k6c8a58e978b4","Knowledge & FAQs")}</h3><div class="spacer"></div><button class="btn ghost sm" id="add-faq">${settingH("tools-extra.agent.kebc59655303b","+ FAQ")}</button></div>
        <div class="card-b">
          <div class="field"><label>${settingH("tools-extra.agent.kf56819a30de2","Knowledge base")} <span class="dim" style="font-weight:400;text-transform:none;letter-spacing:0">${settingH("tools-extra.agent.k1cfee437ab50","the AI answers from this")}</span></label>
            <textarea class="input" id="knowledge" style="min-height:160px;line-height:1.6" placeholder="${settingH("tools-extra.agent.k7fd5a6ee74d1","Turnaround times, order minimums, rush policy, pricing rules, hours, location, brands you carry, what makes you different…")}">${esc(cfg.knowledge || '')}</textarea>
            <div class="dim" style="font-size:11.5px;margin-top:6px;line-height:1.55">${settingH("tools-extra.agent.k60dafd8b47c2","Paste your policies, turnaround times, minimums, FAQs — anything you'd tell a customer. When AI is connected, the receptionist answers freeform questions straight from this instead of dead-ending.")}</div></div>
          <div id="faqs" class="faqlist"></div>
        </div>
      </div>

      <div class="row" style="justify-content:flex-end;gap:8px">
        <span class="dim" id="save-note" role="status" aria-live="polite" aria-atomic="true" style="font-size:12px"></span>
        <button class="btn" id="save">${settingH("tools-extra.agent.k38479bcbc04c","Save receptionist")}</button>
      </div>
    </div>

    <div class="stack">
      <div class="card preview-card">
        <div class="card-h"><h3>${settingH("tools-extra.agent.kf65ddc1ff37b","Live preview")}</h3><div class="spacer"></div><button class="btn ghost sm" id="reset-preview">${settingH("tools-extra.agent.kdaee7606b339","Reset")}</button></div>
        <div class="chatprev" id="chatprev"></div>
        <div class="chatinput"><input class="input" id="prev-in" placeholder="${settingH("tools-extra.agent.k56c100ff24a6","Message the bot as a customer…")}"><button class="btn sm" id="prev-send">${settingH("tools-extra.agent.kf6f4688ff23d","Send")}</button></div>
        <div class="card-b dim" style="font-size:11.5px;padding-top:0">${settingH("tools-extra.agent.k19907995027c","A rehearsal — it runs the real bot, but saves no customer, deal or estimate and sends no email.")}</div>
      </div>

      <div class="card">
        <div class="card-h"><h3>${settingH("tools-extra.agent.kaca6d601b68b","Put it on your site")}</h3></div>
        <div class="card-b">
          <p class="dim" style="font-size:12px;line-height:1.6;margin-bottom:10px">${settingH("tools-extra.agent.kfa8524c7e78e","Paste this one line before")} <code>&lt;/body&gt;</code> ${settingH("tools-extra.agent.kc32c47573ce0","on any page. The bubble matches your accent and works on mobile.")}</p>
          <textarea class="input" id="embed-code" readonly style="min-height:64px;font-family:ui-monospace,Menlo,monospace;font-size:12px" onclick="this.select()"></textarea>
          <div class="row" style="margin-top:8px;gap:8px"><button class="btn ghost sm" id="copy-embed2">${settingH("tools-extra.agent.ke21f935f11d7","Copy")}</button>
            <a class="btn ghost sm" href="/embed/chatdemo?shop=${encodeURIComponent(embedKey)}" target="_blank">${settingH("tools-extra.agent.k3694e197828c","Open demo page ↗")}</a></div>
        </div>
      </div>

      <div class="card">
        <div class="card-h"><h3>${settingH("tools-extra.agent.ka2b96879a288","Chats & leads")}</h3><div class="spacer"></div>${sessions.waiting ? `<span class="pill red">${sessions.waiting} waiting on a person</span>` : ''}<span class="pill ${sessions.sessions.length ? 'green' : ''}">${sessions.sessions.length}</span></div>
        <div id="sessions">${renderSessions(sessions.sessions)}</div>
      </div>
    </div>
  </div>`

  renderFaqs(cfg.faqs || [])
  updateEmbed()
  bindConfig()
  resetPreview()
  bindSessions()
  trackDirty()
}

/* -------------------------------------------------------------------------------------------------
 * This screen holds the shop's unsaved receptionist configuration — the bot name, the greeting,
 * the personality, the four capability switches, the knowledge base (a 160px textarea the owner
 * types paragraphs into) and every FAQ row they have added. None of it exists on the server until
 * Save receptionist is pressed. agentView() rebuilds the whole screen from the server, and two
 * paths called it with no dirty check at all: answering a lead from this same page, and a realtime
 * 'chat' event — which server.mjs broadcasts to the WHOLE shop on every takeover reply, so a
 * second person answering a website chat from their own desk wiped the first person's work.
 * ---------------------------------------------------------------------------------------------- */
let cfgDirty = false
const markCfgDirty = () => { cfgDirty = true }
/*
 * Delegated, not a one-shot sweep of the controls that happened to exist at render time. The
 * sweep missed every FAQ row added AFTER the page was drawn — addFaqRow() binds nothing — so a
 * shop that clicked "+ FAQ", typed the question and the answer, and touched nothing else was
 * reported CLEAN. app.js asks __pscAgentDirty() before repainting on a realtime 'chat' event, and
 * server.mjs broadcasts that to the whole shop on every takeover reply: answering one website
 * chat, from this tab or a colleague's, silently deleted the row that had just been typed.
 *
 * onOnce because #view is repainted and never replaced.
 */
function trackDirty() {
  cfgDirty = false
  onOnce($('#view'), 'input, textarea, select', markCfgDirty, 'input')
  onOnce($('#view'), 'input, textarea, select', markCfgDirty, 'change')

  /* The paths the app DOES control: the sidebar, the tabbar, the `g` keyboard shortcuts and the
   * browser's Back button. Every one of them is a hash change, and a hash change fires no
   * beforeunload — so the listener below never saw any of them. This is the choke point that does.
   * Refusing owns re-issuing the navigation once the shop has answered. */
  guardLeave((to) => {
    if (!cfgDirty) return true
    confirmModal(settingT("tools-extra.agent.k2190d03af90a","Leave without saving?"),
      settingT("tools-extra.agent.k120658289465","The receptionist settings you changed are only in this browser. Leaving now discards them."),
      () => { cfgDirty = false; go(to) }, settingT("tools-extra.agent.kf9bfa3dc7c8f","Discard changes"))
    return false
  })
}
// app.js asks before it repaints this screen out from under someone.
if (typeof window !== 'undefined') window.__pscAgentDirty = () => cfgDirty


/* Supercharged status. Reads the `ai` status object off the /api/agent/config
   payload ({ available, provider, model }); falls back to a boolean `supercharged`
   field; hides itself gracefully when neither is present. */
function renderAiBanner(data) {
  data = data || {}
  const ai = data.ai || (('supercharged' in data) ? { available: !!data.supercharged } : null)
  if (!ai) return '' // engine didn't report AI status — show nothing rather than guess
  const wrap = (inner) => `<div class="card" style="margin-bottom:14px">${inner}</div>`
  if (ai.available) {
    const prov = esc(ai.provider || 'your AI')
    const model = ai.model ? ` · <span style="font-weight:500;color:var(--txt-2)">${esc(ai.model)}</span>` : ''
    return wrap(`<div class="card-b" style="display:flex;align-items:center;gap:14px">
      <div style="width:34px;height:34px;flex:0 0 auto;border-radius:var(--r-md);display:grid;place-items:center;font-size:18px;background:linear-gradient(135deg,var(--accent),var(--violet));color:var(--accent-ink)">✦</div>
      <div style="flex:1;min-width:0">
        <div style="font-weight:650;font-size:13.5px">Supercharged — powered by ${prov}${model} <span class="pill green" style="margin-left:4px;vertical-align:middle">${settingH("tools-extra.agent.k92340695899b","Active")}</span></div>
        <div class="dim" style="font-size:12px;line-height:1.5;margin-top:2px">${settingH("tools-extra.agent.k3359e75b105b","The receptionist now answers freeform questions grounded in your knowledge base and FAQs instead of dead-ending, and can draft replies for you in the inbox.")}</div>
      </div></div>`)
  }
  return wrap(`<div class="card-b" style="display:flex;align-items:center;gap:14px">
    <div style="width:34px;height:34px;flex:0 0 auto;border-radius:var(--r-md);display:grid;place-items:center;font-size:18px;background:var(--panel-2);border:1px solid var(--line-2);color:var(--txt-2)">✦</div>
    <div style="flex:1;min-width:0">
      <div style="font-weight:650;font-size:13.5px">${settingH("tools-extra.agent.kf79cae269dd2","Add your AI key in Settings to supercharge the receptionist")}</div>
      <div class="dim" style="font-size:12px;line-height:1.5;margin-top:2px">${settingH("tools-extra.agent.k889700e38eb5","With a key connected, the bot answers freeform questions from your knowledge base instead of dead-ending, and can draft inbox replies for you.")}</div>
    </div>
    <a class="btn sm" href="#/settings" style="flex:0 0 auto">${settingH("tools-extra.agent.kf9e1ab2cab8b","Add AI key")}</a></div>`)
}

function renderSessions(list) {
  if (!list.length) return `<div class="card-b dim" style="font-size:12.5px">${settingH("tools-extra.agent.k041f3ec69642","No chats yet. Try the live preview, or drop the widget on your site.")}</div>`
  const stColor = { active: 'blue', captured: 'green', handoff: 'amber', closed: 'gray' }
  return `<div class="tbl-wrap"><table class="tbl"><tbody>${list.map((s) => `<tr class="click" data-sid="${esc(s.public_id)}">
    <td><div style="font-weight:600;font-size:13px">${esc(s.contact_name || s.visitor_name || s.visitor_email || 'Website visitor')}</div>
      <div class="dim" style="font-size:11.5px;max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.last_body || '')}</div></td>
    <td style="text-align:right"><span class="pill ${stColor[s.status] || 'gray'}">${esc(s.status)}</span>
      <div class="dim" style="font-size:11px;margin-top:3px">${relTime(s.updated_at)}</div></td>
  </tr>`).join('')}</tbody></table></div>`
}

/* ---------- config editing ---------- */

function currentConfig() {
  return {
    enabled: $('#enabled').checked,
    mode: $('.modeopt.on')?.dataset.mode || 'ai',
    name: $('#name').value.trim() || 'Ari',
    accent: $('#accent').value,
    greeting: $('#greeting').value.trim(),
    persona: $('#persona').value.trim(),
    knowledge: $('#knowledge').value.trim(),
    capabilities: { faq: $('[name=cap_faq]').checked, quote: $('[name=cap_quote]').checked, qualify: $('[name=cap_qualify]').checked, handoff: $('[name=cap_handoff]').checked, book: true },
    faqs: $$('.faqrow').map((r) => ({ q: $('.faq-q', r).value.trim(), a: $('.faq-a', r).value.trim() })).filter((f) => f.q && f.a),
  }
}

function bindConfig() {
  $('#enabled').onchange = () => { $('#enabled-lbl').textContent = $('#enabled').checked ? settingT("tools-extra.agent.kb64ac05f17e6","Live") : settingT("tools-extra.agent.kca7981b46ecf","Off") }
  // agent.js:194 reads `$('.modeopt.on')?.dataset.mode` as the SAVE PAYLOAD, so the class is
  // authoritative and stays. aria-pressed is added beside it, in the same statement, or the two
  // drift the moment anyone clicks.
  on($('#modepick'), '.modeopt', (_e, t) => { $$('.modeopt').forEach((b) => { const on = b === t; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)) }) })
  $('#accent').oninput = updateEmbed
  $('#add-faq').onclick = () => { addFaqRow('', ''); markCfgDirty() }
  $('#save').onclick = async () => {
    const body = currentConfig()
    $('#save').disabled = true; $('#save-note').textContent = 'Saving…'
    try {
      const r = await api.put('/api/agent/config', body)
      cfg = r.config; cfgDirty = false; $('#save-note').textContent = 'Saved ✓'
      // The failure path below toasts, and a toast announces. Success wrote "Saved ✓" into a silent
      // span — told when it fails, never told when it worked, which is the shape that produces a
      // second save.
      announce(settingT("tools-extra.agent.k1a5f244aae1a","Receptionist settings saved."))
      toast(settingT("tools-extra.agent.k5b6ea6e3d08c","Receptionist updated"))
      updateEmbed(); resetPreview()
      setTimeout(() => { $('#save-note').textContent = '' }, 2500)
    } catch (e) { toast(e.message, true); $('#save-note').textContent = '' }
    $('#save').disabled = false
  }
  const copy = () => copyText($('#embed-code').value, 'Embed code copied')
  $('#copy-embed').onclick = copy
  $('#copy-embed2').onclick = copy
}

function renderFaqs(faqs) { $('#faqs').innerHTML = ''; (faqs.length ? faqs : []).forEach((f) => addFaqRow(f.q, f.a)) }

function addFaqRow(q, a) {
  const row = document.createElement('div')
  row.className = 'faqrow'
  row.innerHTML = `<input class="input faq-q" placeholder="${settingH("tools-extra.agent.ke63c3af908ab","Question a customer asks…")}" value="${esc(q)}">
    <textarea class="input faq-a" placeholder="${settingH("tools-extra.agent.ke1e18071fc38","How the bot answers")}">${esc(a)}</textarea>
    <button class="btn danger sm faq-x" title="${settingH("tools-extra.agent.kc3812fc4acb8","Remove")}" aria-label="${settingH("tools-extra.agent.ke83495ac578c","Remove this question and answer")}">&times;</button>`
  $('.faq-x', row).onclick = () => { row.remove(); markCfgDirty() }
  $('#faqs').appendChild(row)
}

function updateEmbed() {
  const code = `<script src="${location.origin}/embed/chat.js?shop=${encodeURIComponent(embedKey)}" defer></` + `script>`
  const el = $('#embed-code'); if (el) el.value = code
}

/* ---------- live preview ---------- */

function addPrev(text, who) {
  const d = document.createElement('div')
  d.className = `prevmsg ${who}`
  d.textContent = text
  $('#chatprev').appendChild(d)
  $('#chatprev').scrollTop = $('#chatprev').scrollHeight
  return d
}

async function resetPreview() {
  previewSession = null
  const box = $('#chatprev'); if (!box) return
  box.innerHTML = ''
  addPrev(($('#greeting')?.value || cfg.greeting || settingT("display-labels.agent.hi","Hi!")), 'bot')
  const chips = ['Get a quote', 'What is your minimum?', 'Talk to a person']
  const c = document.createElement('div'); c.className = 'prevchips'
  c.innerHTML = chips.map((x) => `<button class="chip" data-command="${esc(x)}">${enumHtml("preview-command",x,x)}</button>`).join('')
  on(c, '.chip', (_e, t) => sendPrev(t.dataset.command,t.textContent))
  box.appendChild(c)
}

function bindSessions() {
  $('#reset-preview').onclick = resetPreview
  $('#prev-send').onclick = () => sendPrev($('#prev-in').value)
  $('#prev-in').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendPrev($('#prev-in').value) } })
  on($('#sessions'), '[data-sid]', (_e, t) => openSession(t.dataset.sid))
}

let prevBusy = false
async function sendPrev(text,displayText=text) {
  text = (text || '').trim(); if (!text || prevBusy) return
  $('#prev-in').value = ''
  $$('.prevchips').forEach((c) => c.remove())
  addPrev(displayText, 'me')
  prevBusy = true
  const typing = addPrev('…', 'bot typing')
  try {
    const r = await api.post('/api/agent/preview', { session: previewSession, text })
    previewSession = r.session
    typing.remove()
    addPrev(r.reply || '…', 'bot')
    if (r.quick && r.quick.length) {
      const c = document.createElement('div'); c.className = 'prevchips'
      c.innerHTML = r.quick.map((x) => `<button class="chip" data-command="${esc(x)}">${enumHtml("preview-command",x,x)}</button>`).join('')
      on(c, '.chip', (_e, t) => sendPrev(t.dataset.command,t.textContent))
      $('#chatprev').appendChild(c)
      $('#chatprev').scrollTop = $('#chatprev').scrollHeight
    }
  } catch (e) { typing.remove(); addPrev(settingT("display-labels.agent.error","Preview error: {message}",{message:e.message}), 'bot') }
  prevBusy = false
}

/* ---------- session detail + human takeover ---------- */

function openSession(pid) {
  api.get(`/api/agent/sessions/${pid}`).then(({ session, messages }) => {
    const role = { visitor: 'me', bot: 'bot', agent: 'agent', system: 'sys' }
    const body = `<div class="chatlog">${messages.map((m) => `<div class="logmsg ${role[m.role] || 'bot'}"><span class="who">${m.role}</span>${esc(m.body)}</div>`).join('') || ("<div class=\"dim\">"+settingH("tools-extra.agent.k4b2f61536ed6","No messages.")+"</div>")}</div>
      <div class="field" style="margin-top:12px"><label>Reply as the shop ${session.visitor_email ? `— emails ${esc(session.visitor_email)}` : session.visitor_phone ? `— texts ${esc(session.visitor_phone)}` : '(no contact info yet)'}</label>
        <textarea class="input" id="takeover" style="min-height:64px" placeholder="${settingH("tools-extra.agent.k02b3017d3905","Type your reply to this visitor…")}"></textarea></div>`
    modal({
      title: `Chat · ${session.contact_name || session.visitor_email || 'Website visitor'}`,
      wide: true, body,
      footer: `<button class="btn ghost" data-close>${settingH("tools-extra.agent.k7d9eb7acb13e","Close")}</button><button class="btn ghost" id="ai-draft">${settingH("tools-extra.agent.kea327c01ad86","✦ Draft with AI")}</button><button class="btn" id="send-take">${settingH("tools-extra.agent.k625aafc3a9bd","Send reply")}</button>`,
      onMount: (bg) => {
        $('#send-take', bg).onclick = async () => {
          const text = $('#takeover', bg).value.trim(); if (!text) return
          try {
            await api.post(`/api/agent/sessions/${pid}/reply`, { text })
            closeModal(); toast(settingT("tools-extra.agent.k715f6d93bfaf","Reply sent"))
            // Refresh the chats list only. Rebuilding the page would discard the knowledge base,
            // greeting, persona and FAQ rows the owner has typed and not yet saved.
            const fresh = await api.get('/api/agent/sessions')
            $('#sessions').innerHTML = renderSessions(fresh.sessions)
          } catch (e) { toast(e.message, true) }
        }
        // Supercharged assist: ask the AI to draft a reply grounded in the shop's knowledge.
        // Endpoint may be absent in older builds — degrade gracefully on 404 / non-ok.
        const draftBtn = $('#ai-draft', bg)
        if (draftBtn) draftBtn.onclick = async () => {
          const ta = $('#takeover', bg); if (!ta) return
          const label = draftBtn.textContent
          draftBtn.disabled = true; draftBtn.textContent = 'Drafting…'
          try {
            const r = await api.post('/api/agent/draft', { session_pid: pid })
            if (r && r.ok && r.text) { ta.value = r.text; ta.focus(); toast(settingT("tools-extra.agent.k1da10de88373","Draft ready — review before sending")) }
            else { toast(settingT("tools-extra.agent.k16d4150846f4","AI could not draft a reply right now")) }
          } catch (e) { toast(settingT("tools-extra.agent.k970db1390895","AI draft unavailable — add your AI key in Settings")) }
          draftBtn.disabled = false; draftBtn.textContent = label
        }
      },
    })
  })
}
