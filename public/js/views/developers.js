import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, esc, setPage, on, toast, modal, closeModal, formData, fmtDate, onOnce, confirmModal } from '../core.js'

/**
 * Developers — API key, webhook subscriptions, delivery log, docs. On every plan: the
 * incumbents all gate this behind their top tier, and it costs them named customers.
 */

export async function developersView() {
  setPage(settingT("settings-extra.developers.kfc799da2088d","Developers"), '', ("<span class=\"dim\">"+settingH("settings-extra.developers.kd47d7cb0e4f8","More")+"</span>"))
  /* Belt to the nav's braces. The sidebar no longer offers this to staff, but a bookmark, a
   * pasted link or a demotion mid-session all still land here, and an uncaught 403 falls to the
   * router boundary — which paints "Something broke" over a Try again button that re-issues the
   * same 403 for ever, reporting a permissions rule as a product fault. books.js one file away
   * already degrades this way instead. */
  let data
  try { data = await api.get('/api/developers') } catch (e) {
    if (e?.status === 403) {
      $('#view').innerHTML = `<div class="card"><div class="card-b">
        <h3 style="margin:0 0 6px">${settingH("settings-extra.developers.kfc799da2088d","Developers")}</h3>
        <p class="dim" style="margin:0">${settingH("settings-extra.developers.ke7ece2a113f1","The API key and webhooks are managed by an owner or a manager. Ask one of them if you need access.")}</p>
      </div></div>`
      return
    }
    throw e
  }
  paint(data)

  // Bind ONCE, and delegate on #view — which is shared by every screen and never replaced. These
  // handlers used to be re-attached on every render, and each webhook toggle/delete re-entered the
  // view, so "Rotate key" fired two, three, seven times and raced itself into showing a dead key.
  // A re-fetch after an action now just repaints; the listeners stay put.
  const refresh = async () => { try { paint(await api.get('/api/developers')) } catch (e) { toast(e.message, true) } }

  onOnce($('#view'), '#dev-rotate', async () => {
    try {
      const r = await api.post('/api/developers/key/rotate')
      $('#dev-key-full').innerHTML = `<div class="dev-secret">${settingH("settings-extra.developers.k6b83f70484e6","Your new key — copy it now, it won't be shown again:")}<br><code>${esc(r.api_key)}</code></div>`
      $('#dev-key').textContent = `${r.api_key.slice(0, 13)}…${r.api_key.slice(-4)}`
      toast(settingT("settings-extra.developers.k4f4dee5245e5","New API key created"))
    } catch (e) { toast(e.message, true) }
  })
  onOnce($('#view'), '#dev-revoke', async () => {
    try { await api.post('/api/developers/key/revoke'); toast(settingT("settings-extra.developers.kbe38cb672f4a","API key revoked")); refresh() }
    catch (e) { toast(e.message, true) }
  })
  onOnce($('#view'), '#dev-add-wh', () => {
    modal({
      title: settingT("settings-extra.developers.k7c8b25ef65cb","Add webhook"),
      body: `<label>URL<input name="url" placeholder="https://hooks.zapier.com/…" required /></label>
             <label>${settingH("settings-extra.developers.k8d14f6e72de8","Events")} <span class="dim">${settingH("settings-extra.developers.k1b1b2ad09435","(comma list, or * for everything)")}</span><input name="events" value="*" /></label>`,
      footer: ("<button class=\"btn primary\" id=\"wh-save\">"+settingH("settings-extra.developers.k9fd728c66c9a","Add")+"</button>"),
      onMount: (bg) => {
        on(bg, '#wh-save', async () => {
          try {
            const r = await api.post('/api/developers/webhooks', formData(bg))
            closeModal()
            toast(settingT("settings-extra.developers.ka26747138e66","Webhook added"))
            modal({
              title: settingT("settings-extra.developers.ke7ee22e117a1","Signing secret"),
              body: `<p class="dim">${settingH("settings-extra.developers.k0e9a51a67bf3","Copy this now — it is shown once. Verify deliveries by recomputing the HMAC in")} <code>X-PSC-Signature</code>.</p><code class="dev-secret">${esc(r.secret)}</code>`,
              footer: ("<button class=\"btn\" data-close>"+settingH("settings-extra.developers.k11a6767d5674","Done")+"</button>"), // data-close → closeModal(): focus returns and the Escape listener is released
            })
            refresh()
          } catch (e) { toast(e.message, true) }
        })
      },
    })
  })
  onOnce($('#view'), '[data-wh-toggle]', async (e) => {
    const b = e.target.closest('[data-wh-toggle]')
    try { await api.patch(`/api/developers/webhooks/${b.dataset.whToggle}`, { active: b.dataset.active !== '1' }); refresh() }
    catch (err) { toast(err.message, true) }
  })
  // Deleting a subscription destroys its signing secret and, by cascade, its whole delivery
  // history — so the integration on the other end stops silently and has to be re-registered with
  // a new secret pasted in by hand. That is not a one-click action.
  onOnce($('#view'), '[data-wh-del]', (e) => {
    const b = e.target.closest('[data-wh-del]')
    const where = b.closest('tr')?.querySelector('td')?.textContent?.trim() || settingT("settings-extra.developers.kd0aea518c0d1","That endpoint")
    confirmModal(settingT("settings-extra.developers.kc7a2529a3aaa","Delete this webhook?"),
      `${where} stops receiving events immediately, its signing secret is destroyed, and its delivery history goes with it. Adding it again issues a NEW secret, which you will have to paste into the other system before it works.`,
      async () => {
        try { await api.del(`/api/developers/webhooks/${b.dataset.whDel}`); refresh() }
        catch (err) { toast(err.message, true) }
      }, settingT("settings-extra.developers.ke2d0a54968ea","Delete"))
  })
  // Three attempts over about ten minutes is the whole retry budget, so an endpoint that was down
  // over lunch drops every event in that window and the row goes to 'failed', which the retry loop
  // never looks at again. The payload is still on it — this hands the delivery back to the durable
  // pipeline with a fresh budget. Without the button the log was red and there was nothing to press.
  onOnce($('#view'), '[data-wh-redeliver]', async (e) => {
    const b = e.target.closest('[data-wh-redeliver]')
    b.disabled = true
    try { await api.post(`/api/developers/deliveries/${b.dataset.whRedeliver}/redeliver`, {}); toast(settingT("settings-extra.developers.kb24fcc9e457d","Sending again…")) }
    catch (err) { toast(err.message, true) }
    refresh()
  })
}

function paint(d) {
  $('#view').innerHTML = `
    <div class="card">
      <h2>${settingH("settings-extra.developers.k16f0ee47f993","API key")}</h2>
      <p class="dim">${settingH("settings-extra.developers.kd81765651d2c","Full REST access to customers, estimates, invoices, jobs and payments — every plan, 120 requests/min.")} <a href="${esc(d.docs)}" target="_blank">${settingH("settings-extra.developers.k412b59669150","Read the docs →")}</a></p>
      <div class="dev-key-row">
        <code id="dev-key">${d.api_key_set ? esc(d.api_key_preview) : settingT("settings-extra.developers.k395c854050cd","No key yet")}</code>
        <button class="btn" id="dev-rotate">${d.api_key_set ? settingT("settings-extra.developers.kc66b8b380901","Rotate key") : settingT("settings-extra.developers.kb6cde9030cef","Create key")}</button>
        ${d.api_key_set ? ("<button class=\"btn ghost\" id=\"dev-revoke\">"+settingH("settings-extra.developers.k87e6d00bbf53","Revoke")+"</button>") : ''}
      </div>
      <div id="dev-key-full"></div>
    </div>

    <div class="card">
      <h2>${settingH("settings-extra.developers.k45808d75bf89","Webhooks")}</h2>
      <p class="dim">${settingH("settings-extra.developers.k2b014b8dab03","POSTs to your URL on shop events, signed with a per-endpoint secret (")}<code>X-PSC-Signature</code>${settingH("settings-extra.developers.kf658e4e93c0e","). Point one at Zapier, Make, or your own server.")}</p>
      <div class="dev-events dim" style="font-size:11.5px;margin-bottom:8px">Events: ${d.events.map((e) => `<code>${esc(e)}</code>`).join(' ')}</div>
      ${d.webhooks.length ? `<table class="tbl">
        <tr><th>URL</th><th>${settingH("settings-extra.developers.k8d14f6e72de8","Events")}</th><th>${settingH("settings-extra.developers.k92340695899b","Active")}</th><th></th></tr>
        ${d.webhooks.map((w) => `<tr>
          <td style="max-width:280px;overflow:hidden;text-overflow:ellipsis">${esc(w.url)}</td>
          <td><code style="font-size:11px">${esc(w.events)}</code></td>
          <td><button class="btn ghost sm" data-wh-toggle="${w.id}" data-active="${w.active}">${w.active ? 'On' : 'Off'}</button></td>
          <td class="r"><button class="btn ghost sm" data-wh-del="${w.id}">${settingH("settings-extra.developers.ke2d0a54968ea","Delete")}</button></td>
        </tr>`).join('')}
      </table>` : ''}
      <button class="btn" id="dev-add-wh" style="margin-top:8px">${settingH("settings-extra.developers.k7c8b25ef65cb","Add webhook")}</button>
    </div>

    ${d.deliveries.length ? `<div class="card">
      <h2>Recent deliveries${d.failed_deliveries ? ` <span class="pill red">${d.failed_deliveries} failed</span>` : ''}</h2>
      <table class="tbl">
        <tr><th>${settingH("settings-extra.developers.k4e1f49a9c8ae","Event")}</th><th>URL</th><th>${settingH("settings-extra.developers.k920e413c7d41","Status")}</th><th>${settingH("settings-extra.developers.kfb5f27d5457c","Detail")}</th><th>${settingH("settings-extra.developers.kcf9c7aa24a26","When")}</th><th></th></tr>
        ${d.deliveries.map((r) => `<tr>
          <td><code style="font-size:11px">${esc(r.event)}</code></td>
          <td class="dim" style="max-width:200px;overflow:hidden;text-overflow:ellipsis;font-size:11.5px">${esc(r.url)}</td>
          <td><span class="pill ${r.status === 'delivered' ? 'green' : r.status === 'failed' ? 'red' : 'amber'}">${esc(r.status)}</span></td>
          <td class="dim" style="font-size:11px">${esc(r.last_error || '')}</td>
          <td class="dim" style="font-size:11px">${fmtDate(r.created_at)}</td>
          <td class="r">${r.status === 'failed' ? `<button class="btn ghost sm" data-wh-redeliver="${r.id}">${settingH("settings-extra.developers.kfeead925e260","Send again")}</button>` : ''}</td>
        </tr>`).join('')}
      </table>
    </div>` : ''}`
}
