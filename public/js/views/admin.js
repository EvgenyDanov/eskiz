import {coreOnlyUI} from '../shared/core-mode.js'
import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, esc, money, fmtDate, setPage, on, modal, closeModal, confirmModal, toast, go, empty, routeToken, routeIsCurrent } from '../core.js'
import { t, th } from '../i18n.js'
import { isUpdateOperator } from './updates.js'

/**
 * Platform Control Room — the admin's cockpit over every shop on this deployment. Only reachable by
 * the deployment's admin (PSC_ADMIN_EMAIL); the API gates every call the same way. Lets the admin
 * spin up a client's shop, sign in to set it up for them, suspend/reactivate, and remove accounts.
 */
export async function adminView() {
  const token=routeToken()
  const actions=`<button class="btn primary" id="ad-new">${th('updates.admin_new_shop','+ New client shop')}</button>`
  setPage(t('nav.control_room','Control Room'),actions)
  let data
  try { data = await api.get('/api/admin/shops') } catch (e) {
    if(!routeIsCurrent(token))return
    // A shop owner who types #/admin, or a deployment with no PSC_ADMIN_EMAIL, lands here. Say what
    // the screen is and why it is closed, with a way out, instead of a bare line of grey text.
    setPage(t('nav.control_room','Control Room'))
    const denied = e.status === 401 || e.status === 403 || /admin/i.test(e.message || '')
    $('#view').innerHTML = `<div class="card">${denied
      ? empty('admin', settingT("settings-extra.admin.kf9f39f102b63","Control Room is for the deployment admin"), settingT("settings-extra.admin.k85d7c643cc90","This screen manages every shop on this server. It opens for the account set as PSC_ADMIN_EMAIL when the server starts."), ("<a class=\"btn ghost\" href=\"#/\">"+settingH("settings-extra.admin.k83173007758c","Back to Today")+"</a>"))
      : empty('alert', settingT("settings-extra.admin.k4c7e7afcdb7d","Control Room did not load"), e.message || 'The server did not answer.', ("<button class=\"btn\" type=\"button\" id=\"ad-retry\">"+settingH("settings-extra.admin.kd8b8392e2c54","Try again")+"</button>"))}</div>`
    $('#ad-retry')?.addEventListener('click', () => adminView())
    return
  }
  if(!routeIsCurrent(token))return
  if(isUpdateOperator(window.__me)) setPage(t('nav.control_room','Control Room'),`<a class="btn ghost" href="#/admin/updates">${th('updates.title','System updates')}</a>${actions}`)
  let usage
  try { usage = await api.get('/api/admin/usage') } catch { usage = {available:false} }
  if(!routeIsCurrent(token))return
  const shops = (data.shops || []).map(s => ({...s, usage:usage.shops?.find(u=>u.id===s.id)}))
  const active = shops.filter((s) => s.status !== 'suspended').length
  const suspended = shops.length - active
  const revenue = shops.reduce((a, s) => a + (Number(s.revenue) || 0), 0)

  $('#view').innerHTML = `
    <div class="kpis" style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px">
      ${kpi(shops.length, 'Shop accounts')}
      ${kpi(active, 'Enabled accounts')}
      ${kpi(suspended, 'Suspended')}
      ${kpi(money(revenue), 'Collected across all shops')}
    </div>
    <section class="card" style="margin-bottom:16px"><div class="card-b">
      <h2>${settingH("settings-extra.admin.k19b38d6b8efe","Customer usage")}</h2>
      ${usage.available ? `<p><strong>${usage.customers_active7}</strong> ${settingH("settings-extra.admin.kf27af3f11f15","confirmed customer shops worked in the last 7 UTC dates;")} <strong>${usage.customers_active30}</strong> in the last 30. ${usage.customer_shops} confirmed customer accounts; ${usage.unreviewed} unreviewed.</p>
      <p class="dim">Measurement started ${esc(usage.started_at)}. Counts successful browser changes to customers, estimates, invoices, jobs and opportunities after a fresh member sign-in. Excludes support sign-ins, API integrations, reads and marked synthetic checks. Older sessions show uncertain activity until the next sign-in. Browser signals are not proof of a human. Review account classifications before interpreting adoption; zero does not mean no use before measurement began. Windows include today and the previous 6 or 29 UTC dates.</p>` : ("<p role=\"alert\">"+settingH("settings-extra.admin.k5eed86b748ab","Usage measurement unavailable. No adoption count can be reported.")+"</p>")}
    </div></section>
    <div class="card"><div class="card-b" style="padding:0;overflow-x:auto">
      <table class="tbl" style="width:100%;min-width:1200px;border-collapse:collapse">
        <thead><tr style="text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:var(--dim)">
          <th style="padding:12px 14px">${settingH("settings-extra.admin.kd00aae6b7fbf","Shop")}</th><th>${settingH("settings-extra.admin.k4b1b8aa3608a","Owner")}</th><th>${settingH("settings-extra.admin.k920e413c7d41","Status")}</th><th>${settingH("settings-extra.admin.kb80355750958","Invoices")}</th><th>${settingH("settings-extra.admin.kaabe76f1f4ec","Customers")}</th><th>${settingH("settings-extra.admin.k1533d367e933","Collected")}</th><th>${settingH("settings-extra.admin.k0d39602dc3a2","Last login")}</th><th>${settingH("settings-extra.admin.k43e3376aa192","Usage / classification")}</th><th></th>
        </tr></thead>
        <tbody id="ad-rows">
          ${shops.length ? shops.map(row).join('') : ("<tr><td colspan=\"8\" style=\"padding:26px;text-align:center;color:var(--dim)\">"+settingH("settings-extra.admin.k79028331f18b","No client shops yet — add your first one.")+"</td></tr>")}
        </tbody>
      </table>
    </div></div>`

  $('#ad-new').onclick = () => newShopModal()

  on($('#ad-rows'), '[data-act]', async (e, t) => {
    const id = +t.dataset.id; const act = t.dataset.act; const name = t.dataset.name || 'this shop'
    if (act === 'classification') {
      const kind = t.closest('td').querySelector('select').value
      try { await api.post(`/api/admin/shops/${id}/classification`,{kind}); await adminView() } catch(ex) { toast(ex.message,true) }
    } else if (act === 'hosting') {
      await hostingReviewModal(id,name)
    } else if (act === 'signin') {
      confirmModal(`Sign in as ${name}?`, settingT("settings-extra.admin.k267a81c04ed2","Your admin session will switch to their shop. Sign back in to your own account afterward."), async () => {
        try { await api.post(`/api/admin/shops/${id}/signin`, {}); location.href = '/' } catch (ex) { toast(ex.message, true) }
      }, settingT("settings-extra.admin.k4e48cf503df9","Sign in as shop"))
    } else if (act === 'suspend' || act === 'activate') {
      try { await api.post(`/api/admin/shops/${id}/status`, { status: act === 'suspend' ? 'suspended' : 'active' }); adminView() }
      catch (ex) { toast(ex.message, true) }
    } else if (act === 'delete') {
      deleteShopModal(id, name)
    }
  })
}

function deleteShopModal(tenantId, name) {
  const rows = $('#ad-rows')
  modal({
    title: `Delete ${name}?`,
    body: `<p>${settingH("settings-extra.admin.kfd537826c2cc","This permanently removes the shop's accounts, jobs, invoices and customers. This can't be undone.")}</p>
      <p>${settingH("settings-extra.admin.k0d66d44530a8","Recorded hosting subscriptions must have ended in Stripe before deletion can proceed. Hosting payment records are retained for reconciliation.")}</p>
      <p id="shop-delete-status" class="dim" role="status" aria-live="polite"></p>
      <p id="shop-delete-error" role="alert"></p>`,
    footer: ("<button class=\"btn ghost\" data-close>"+settingH("settings-extra.admin.k19766ed6ccb2","Cancel")+"</button><button class=\"btn danger\" id=\"shop-delete-go\">"+settingH("settings-extra.admin.k02ed7780e558","Verify and delete")+"</button>"),
    onMount: bg => {
      const button = $('#shop-delete-go', bg)
      let pending = false
      button.onclick = async () => {
        if (pending) return
        pending = true; button.disabled = true; button.textContent = 'Checking hosting…'
        $('#shop-delete-error', bg).textContent = ''
        $('#shop-delete-status', bg).textContent = 'Checking hosting before removing this shop. Closing this dialog does not cancel the request.'
        try {
          const r = await api.del(`/api/admin/shops/${tenantId}`)
          // A delayed deletion must not close another dialog or replace a screen the admin opened.
          if (!bg.isConnected) return
          closeModal()
          if (r && r.dataRemoved === false) toast(r.warning || 'The shop was removed but its data is still on disk.', true)
          else toast(settingT("settings-extra.admin.k40c20fb238e3","Shop deleted"))
          if (rows?.isConnected) await adminView()
        } catch (error) {
          if (bg.isConnected) $('#shop-delete-error', bg).textContent = error.message
        } finally {
          pending = false
          if (bg.isConnected) {
            button.disabled = false; button.textContent = 'Verify and delete'
            $('#shop-delete-status', bg).textContent = ''
          }
        }
      }
    },
  })
}

const kpi = (v, label) => `<div class="card"><div class="card-b"><div style="font-size:24px;font-weight:700">${esc(String(v))}</div><div class="dim" style="font-size:12px">${esc(label)}</div></div></div>`

function row(s) {
  const suspended = s.status === 'suspended'
  const statusPill = suspended
    ? ("<span class=\"pill red\">"+settingH("settings-extra.admin.ke392a3891c07","Suspended")+"</span>")
    : ("<span class=\"pill green\">"+settingH("settings-extra.admin.k92c1cdfdf4cb","Enabled")+"</span>")
  return `<tr style="border-top:1px solid var(--line)">
    <td style="padding:12px 14px"><strong>${esc(s.shop_name || '—')}</strong><div class="dim" style="font-size:11px">${esc(s.slug)}</div></td>
    <td><div>${esc(s.owner_name || '—')}</div><div class="dim" style="font-size:11px">${esc(s.owner_email || '')}</div></td>
    <td style="white-space:nowrap">${statusPill}</td>
    <td>${s.invoices}</td>
    <td>${s.customers}</td>
    <td>${money(s.revenue)}</td>
    <td class="dim" style="font-size:12px">${s.last_login ? esc(fmtDate(s.last_login)) : 'never'}</td>
    <td><div>${s.usage ? `${s.usage.days7} / ${s.usage.days30} work days (7 / 30 dates)<br>${s.usage.uncertain_actions30} uncertain actions` : 'Measurement unavailable'}</div>
      <label>${settingH("settings-extra.admin.kdac7998fba76","Account type")} <select aria-label="Account type for ${esc(s.shop_name)}">${['unreviewed','customer','demo','test','internal'].map(k=>`<option value="${k}" ${s.usage?.kind===k?'selected':''}>${k==='customer'?'Confirmed customer':k}</option>`).join('')}</select></label>
      <button class="btn ghost sm" data-act="classification" data-id="${s.id}">${settingH("settings-extra.admin.kc396b64e5d9e","Save classification")}</button></td>
    <td style="text-align:right;white-space:nowrap;padding-right:12px">
      ${coreOnlyUI()?'':`<button class="btn ghost sm" data-act="hosting" data-id="${s.id}" data-name="${esc(s.shop_name)}">${settingH("settings-extra.admin.kb4ec9bba800b","Hosting")}</button>`}
      <button class="btn ghost sm" data-act="signin" data-id="${s.id}" data-name="${esc(s.shop_name)}">${settingH("settings-extra.admin.kbfd402b2f6f3","Sign in")}</button>
      <button class="btn ghost sm" data-act="${suspended ? 'activate' : 'suspend'}" data-id="${s.id}" data-name="${esc(s.shop_name)}">${suspended ? 'Reactivate' : 'Suspend'}</button>
      <button class="btn ghost sm" data-act="delete" data-id="${s.id}" data-name="${esc(s.shop_name)}" style="color:var(--red)">${settingH("settings-extra.admin.ke2d0a54968ea","Delete")}</button>
    </td>
  </tr>`
}

let hostingReviewRequest=0
async function hostingReviewModal(tenantId,name) {
  const request=++hostingReviewRequest, rows=$('#ad-rows')
  let data
  try { data=await api.get(`/api/admin/shops/${tenantId}/hosting`) }
  catch(error) { if(request===hostingReviewRequest && rows?.isConnected && !$('#modal-root')?.children.length) toast(error.message,true);return }
  // Another dialog or navigation may have happened during the request. Never replace its draft.
  if(request!==hostingReviewRequest || !rows?.isConnected || $('#modal-root')?.children.length) return
  const issues=data.anomalies || []
  const verifications=data.pending_verifications || []
  modal({
    title:`Hosting — ${name}`,
    body:`<p>${settingH("settings-extra.admin.kea320b358837","Subscription:")} <strong>${esc(data.state?.status || 'None')}</strong></p>
      ${data.intent ? `<p>${settingH("settings-extra.admin.ke1214d1bd1f7","Latest checkout:")} <strong>${esc(data.intent.state)}</strong>${data.intent.session_id ? `<br><code class="hosting-session-id">${esc(data.intent.session_id)}</code>` : ''}</p>` : ("<p>"+settingH("settings-extra.admin.k30c716978b34","No current checkout.")+"</p>")}
      ${verifications.length ? `<p>${settingH("settings-extra.admin.k13f93328626f","A received hosting payment still needs verification. Check its current state in Stripe before starting another checkout or deleting the shop.")}</p>
        ${verifications.map(item=>`<section class="card hosting-recovery"><div class="card-b">
          <p><strong>${settingH("settings-extra.admin.k09af463c4fc5","Payment awaiting verification")}</strong></p>
          <p>${settingH("settings-extra.admin.k99e71f48c48f","Checkout")}<br><code>${esc(item.session_id)}</code></p>
          ${item.subscription_id ? `<p>${settingH("settings-extra.admin.k4999c6c6c7ba","Subscription")}<br><code>${esc(item.subscription_id)}</code></p>` : ''}
          <button type="button" class="btn ghost" data-hosting-check="${esc(item.id)}">${settingH("settings-extra.admin.k1b4c88a8bf59","Check payment")}</button>
        </div></section>`).join('')}` : ''}
      ${issues.length ? `<p>${settingH("settings-extra.admin.k4bf1ef387dff","Review each payment in the connected Stripe account. This action verifies its current state and records your review. Refunds and subscription changes must be handled in Stripe first.")}</p>
        ${issues.map(issue=>`<section class="card hosting-recovery"><div class="card-b">
          <p><strong>${settingH("settings-extra.admin.kbf30331cfa89","Payment needs review")}</strong><br>${esc(String(issue.code || '').replaceAll('_',' '))}</p>
          ${issue.session_id ? `<p>${settingH("settings-extra.admin.k99e71f48c48f","Checkout")}<br><code>${esc(issue.session_id)}</code></p>` : ''}
          ${issue.subscription_id ? `<p>${settingH("settings-extra.admin.k4999c6c6c7ba","Subscription")}<br><code>${esc(issue.subscription_id)}</code></p>` : ''}
          <div class="field"><label for="hosting-note-${issue.id}">${settingH("settings-extra.admin.k8d448815f6de","What did you check?")}</label><textarea class="input" id="hosting-note-${issue.id}" maxlength="1000" rows="3"></textarea></div>
          <button type="button" class="btn ghost" data-hosting-resolve="${esc(issue.id)}">${settingH("settings-extra.admin.k1a95fe857346","Verify and close review")}</button>
        </div></section>`).join('')}` : verifications.length ? '' : ("<p>"+settingH("settings-extra.admin.k45824c236b19","No unresolved payment reviews.")+"</p>")}
      ${data.resolved_anomalies?.length ? `<details class="hosting-recovery-details"><summary>${settingH("settings-extra.admin.k6fbb4059499c","Recent completed reviews")}</summary>
        ${data.resolved_anomalies.map(review=>`<div class="hosting-recovery"><strong>${esc(Number.isSafeInteger(review.resolved_at) && review.resolved_at > 0 && review.resolved_at <= 8640000000000000 ? fmtDate(new Date(review.resolved_at).toISOString()) : 'Date unavailable')}</strong><p>${esc(review.resolution_note || '')}</p></div>`).join('')}
      </details>` : ''}
      <p class="dim" id="hosting-review-error" role="alert"></p>`,
    footer:("<button class=\"btn ghost\" data-close>"+settingH("settings-extra.admin.k7d9eb7acb13e","Close")+"</button>"),
    onMount:bg=>{
      let pending=false
      on(bg,'[data-hosting-resolve],[data-hosting-check]',async(_event,button)=>{
        if(pending) return
        const verificationId=button.dataset.hostingCheck,anomalyId=button.dataset.hostingResolve
        const note=verificationId ? '' : $(`#hosting-note-${anomalyId}`,bg).value.trim()
        if(!verificationId && !note) { $('#hosting-review-error',bg).textContent='Enter what you checked in Stripe.';return }
        pending=true;button.disabled=true
        $('#hosting-review-error',bg).textContent=''
        try {
          if(verificationId) await api.post('/api/admin/hosting-verification/reconcile',{tenant_id:tenantId,verification_id:verificationId})
          else await api.post('/api/admin/hosting-checkout/resolve',{tenant_id:tenantId,anomaly_id:anomalyId,note})
          if(!bg.isConnected) return
          closeModal();toast(verificationId ? 'Payment checked. Review the current hosting details.' : 'Payment review verified and recorded.');await hostingReviewModal(tenantId,name)
        } catch(error) { if(bg.isConnected) $('#hosting-review-error',bg).textContent=error.message }
        finally { pending=false;button.disabled=false }
      })
    },
  })
}

function newShopModal() {
  modal({
    title: settingT("settings-extra.admin.k923f69b03ac0","New client shop"),
    body: `<div class="dim" style="font-size:13px;margin-bottom:14px">${settingH("settings-extra.admin.k0159cc35b5cd","Spin up a shop for a client. You'll get a one-time password to hand them — or sign in as the shop yourself to set it up.")}</div>
      <div class="field"><label>${settingH("settings-extra.admin.kdf56949c683c","Shop name *")}</label><input class="input" id="ns-shop" placeholder="${settingH("settings-extra.admin.kb8aa5e3c8264","Milo's Prints")}"></div>
      <div class="grid2" style="margin-top:10px">
        <div class="field"><label>${settingH("settings-extra.admin.k0c19629c3116","Owner name")}</label><input class="input" id="ns-name" placeholder="${settingH("settings-extra.admin.kee0b7b1854e2","Milo")}"></div>
        <div class="field"><label>${settingH("settings-extra.admin.k4afbdea60669","Owner email *")}</label><input class="input" id="ns-email" type="email" placeholder="milo@example.com"></div>
      </div>
      <div class="field" style="margin-top:10px"><label>${settingH("settings-extra.admin.k44e501f31b6f","Temp password (optional — auto-generated if blank)")}</label><input class="input" id="ns-pw" placeholder="${settingH("settings-extra.admin.k35f2dd8318ce","leave blank to auto-generate")}"></div>
      <div class="dim" id="ns-err" role="alert" style="color:var(--red);font-size:12px;display:none;margin-top:8px"></div>`,
    footer: `<button class="btn ghost" data-close>${settingH("settings-extra.admin.k19766ed6ccb2","Cancel")}</button><button class="btn" id="ns-go">${settingH("settings-extra.admin.k0774ef1780d4","Create shop")}</button>`,
    onMount: (bg) => {
      const err = (m) => { const e = $('#ns-err', bg); e.textContent = m; e.style.display = '' }
      $('#ns-go', bg).onclick = async () => {
        const shop_name = $('#ns-shop', bg).value.trim(), owner_email = $('#ns-email', bg).value.trim()
        if (!shop_name || !owner_email) return err('Shop name and owner email are required.')
        try {
          const r = await api.post('/api/admin/shops', { shop_name, owner_name: $('#ns-name', bg).value.trim(), owner_email, password: $('#ns-pw', bg).value.trim() })
          closeModal()
          modal({
            title: settingT("settings-extra.admin.k9268d9ba48b1","Shop created ✓"),
            body: `<div style="line-height:1.7"><strong>${esc(r.shop.shop_name)}</strong> ${settingH("settings-extra.admin.k6f9f7fa76341","is ready. Hand these to your client:")}<div class="card" style="margin-top:12px"><div class="card-b" style="font-size:13px">
              <div>${settingH("settings-extra.admin.k7aaf5e044b57","Sign-in:")} <strong>${location.origin}/login</strong></div>
              <div>${settingH("settings-extra.admin.k17507dcf8457","Email:")} <strong>${esc(r.shop.owner_email)}</strong></div>
              <div>${settingH("settings-extra.admin.k9fcaabdee8a3","Temp password:")} <strong>${esc(r.password)}</strong></div>
            </div></div><div class="dim" style="font-size:12px;margin-top:8px">${settingH("settings-extra.admin.ke427d0594da9","Save the password now — it isn't shown again.")}</div></div>`,
            footer: `<button class="btn" data-close>${settingH("settings-extra.admin.k11a6767d5674","Done")}</button>`,
            onMount: () => {}, wide: false,
          })
          adminView()
        } catch (e) { err(e.message || 'Could not create the shop.') }
      }
    },
  })
}
