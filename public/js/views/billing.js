import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, esc, setPage, on, toast } from '../core.js'

// The software is free. This screen manages optional server hosting and basic setup.
export async function billingView() {
  setPage(settingT("settings-extra.billing.kb4ec9bba800b","Hosting"))
  const [d, me] = await Promise.all([api.get('/api/billing'), api.get('/api/auth/me').catch(() => ({}))])
  const st = d.state || {}
  const plans = d.plans || {}
  const manageExisting = d.has_subscription && !['canceled','incomplete_expired'].includes(st.status)
  const canManage = d.can_manage !== false
  const checkout = d.hosting_checkout || {}
  const intent = checkout.intent
  const pending = intent && !['complete','expired','closed'].includes(intent.state)
  const needsVerification = !!checkout.pending_verifications?.length
  const needsReview = !!checkout.anomalies?.length || needsVerification
  const order = (d.order && d.order.length ? d.order : ['everything']).filter((k) => plans[k])
  let interval = intent?.interval === 'year' ? 'year' : 'month'

  const banner = () => {
    if (!d.live) return ("<div class=\"bill-status ok\"><strong>"+settingH("settings-extra.billing.k39cd261bb14d","Free and open source.")+"</strong> "+settingH("settings-extra.billing.k92badde84bed","Every feature is available, with unlimited users and no software subscription.")+"</div>")
    if (st.subscribed) return `<div class="bill-status ok">${settingH("settings-extra.billing.kae9ccb9e5377","✓ You're on the")} <strong>${esc((plans[st.plan] || {}).name || st.plan || 'active')}</strong> ${settingH("settings-extra.billing.kd5c060c4fe55","plan. Thanks for being a customer.")}</div>`
    if (['canceled','incomplete_expired'].includes(st.status)) return ("<div class=\"bill-status\">"+settingH("settings-extra.billing.ka266c698a6a7","Your previous hosting subscription has ended. You can manage its billing history below or start hosting again.")+"</div>")
    if (st.status === 'trial_expired' || st.locked) return `<div class="bill-status warn">${settingH("settings-extra.billing.k1d92b5f24943","Your hosting trial has ended. Choose managed hosting below to continue on this server. The software remains free to self-host, and your data can be exported.")}</div>`
    return `<div class="bill-status">${settingH("settings-extra.billing.kd045e32fdf2a","You're on a hosting trial —")} <strong>${st.trial_days_left} day${st.trial_days_left === 1 ? '' : 's'} left</strong>${settingH("settings-extra.billing.kb6b578f2c151",". Pick a plan any time; no card needed until you do.")}</div>`
  }

  const planCard = (key) => {
    const p = plans[key]
    if (!p) return ''
    // The Free plan has no monthly price to prorate, so the annual toggle and the "save with annual"
    // line don't apply to it — showing "$0/yr — 2 months free" would read as a bug.
    const isFree = !p.monthly
    const price = isFree ? 0 : (interval === 'year' ? Math.round(p.annual / 12) : p.monthly)
    const isCurrent = st.subscribed && st.plan === key
    return `<div class="plan ${p.popular ? 'pop' : ''} ${isCurrent ? 'cur' : ''}">
      ${p.popular ? ("<div class=\"plan-badge\">"+settingH("settings-extra.billing.kc6041bacd83a","Everything included")+"</div>") : ''}
      <div class="plan-name">${esc(p.name)}</div>
      <div class="plan-tag">${esc(p.tagline)}</div>
      <div class="plan-price"><span class="amt">$${price}</span><span class="per">${settingH("settings-extra.billing.kdcc954337afd","/mo")}</span></div>
      ${isFree ? ("<div class=\"plan-annual\">"+settingH("settings-extra.billing.ka8206c981b7e","no monthly fee — 4% per payment collected")+"</div>")
        : interval === 'year' ? `<div class="plan-annual">billed $${p.annual}/yr — 2 months free</div>` : ("<div class=\"plan-annual\">"+settingH("settings-extra.billing.k451d581783fc","or save with annual")+"</div>")}
      <ul class="plan-feats">${p.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      ${isCurrent ? ("<button class=\"btn ghost\" disabled>"+settingH("settings-extra.billing.k37ca715f53b6","Current plan")+"</button>")
        : !canManage ? ("<p class=\"dim\">"+settingH("settings-extra.billing.k889b376b6513","Your shop owner manages hosting.")+"</p>")
        : pending || needsReview ? `<button class="btn ghost" disabled>${needsReview ? 'Resolve the payment review first' : 'Resolve the saved checkout first'}</button>`
        : manageExisting ? ("<button class=\"btn ghost\" disabled>"+settingH("settings-extra.billing.k4c5a6a37f0fc","Use Manage hosting below")+"</button>")
        : `<button class="btn ${p.popular ? '' : 'ghost'}" data-plan="${key}">${isFree ? 'Start on Free' : (st.subscribed ? 'Switch to ' + esc(p.name) : 'Choose ' + esc(p.name))}</button>`}
    </div>`
  }

  const checkoutCard = () => {
    if (!canManage || (!pending && !needsReview)) return ''
    const messages = {
      reserved: 'Your checkout is saved. Continue to open the same payment page.',
      creating: 'Your checkout is being opened. Check its status in a moment.',
      unknown: 'Stripe has not confirmed the checkout result. Check its status before making another payment.',
      open: 'This payment page is already open. Continue with it, or close it before choosing different billing terms.',
      held: 'This checkout needs review before another payment can begin. Check its status or contact the server operator.',
    }
    return `<section class="card hosting-recovery" aria-labelledby="hosting-recovery-title">
      <div class="card-h"><h3 id="hosting-recovery-title">${needsReview ? 'Hosting payment needs review' : 'Continue your hosting checkout'}</h3></div>
      <div class="card-b">
        <p>${esc(messages[intent?.state] || 'A hosting payment needs to be checked by the server operator before another checkout can begin.')}</p>
        ${intent ? `<p class="dim">${esc(plans[intent.plan]?.name || 'Managed hosting')} · ${intent.interval === 'year' ? 'Annual' : 'Monthly'}</p>` : ''}
        ${needsReview ? `<p>${needsVerification ? 'A received hosting payment is awaiting verification.' : 'A payment could not be matched safely to this shop.'} Contact the server operator before paying again.</p>` : ''}
        <div class="row hosting-recovery-actions">
          ${d.live && intent?.can_retry && !needsReview ? ("<button type=\"button\" class=\"btn\" id=\"hosting-resume\">"+settingH("settings-extra.billing.k2a1c4b111787","Continue checkout")+"</button>") : ''}
          ${d.live ? needsVerification ? ("<button type=\"button\" class=\"btn ghost\" id=\"hosting-refresh\">"+settingH("settings-extra.billing.ke2cd6149fa9d","Refresh hosting status")+"</button>") : ("<button type=\"button\" class=\"btn ghost\" id=\"hosting-check\">"+settingH("settings-extra.billing.kae1b6f51f5f5","Check payment status")+"</button>") : ("<p>"+settingH("settings-extra.billing.kd56ea8402b08","Ask the server operator to reconnect hosting billing to check this payment.")+"</p>")}
          ${d.live && intent?.can_expire && !needsReview ? ("<button type=\"button\" class=\"btn ghost\" id=\"hosting-expire\">"+settingH("settings-extra.billing.ka8920fe58f7c","Close unpaid checkout")+"</button>") : ''}
        </div>
        ${d.live && pending ? `<details class="hosting-recovery-details"><summary>${settingH("settings-extra.billing.k48284f506693","Recover a checkout with its Stripe ID")}</summary>
          <p class="dim">${settingH("settings-extra.billing.kf3119bf0ac25","If the server operator found this checkout in Stripe, enter its Checkout Session ID. The payment and shop details will be verified before it is used.")}</p>
          <div class="field"><label for="hosting-session-id">${settingH("settings-extra.billing.kb7140ae7e766","Checkout Session ID")}</label><input id="hosting-session-id" class="input" type="text" maxlength="203" placeholder="cs_…" autocomplete="off" spellcheck="false"></div>
          <button type="button" class="btn ghost" id="hosting-recover">${settingH("settings-extra.billing.k13c298f8b6f4","Verify checkout")}</button>
        </details>` : ''}
      </div>
    </section>`
  }

  const adminCard = me.is_admin ? `<div class="card" style="margin-top:22px">
      <div class="card-h"><h3>${settingH("settings-extra.billing.kccc00d03a839","Platform billing (owner)")}</h3><span class="pill ${d.live ? 'green' : ''}">${d.live ? 'Stripe connected — collecting' : 'not connected'}</span></div>
      <div class="card-b">
        <p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:12px">${settingH("settings-extra.billing.k1a2303ede074","Connect")} <strong style="color:var(--txt-2)">${settingH("settings-extra.billing.kb2a22472f14c","your company's")}</strong> ${settingH("settings-extra.billing.k6475d47186f9","Stripe so shop subscriptions actually charge. Your secret key is stored server-side and never shown again. Then add the webhook")} <code>${location.origin}/webhooks/stripe</code> ${settingH("settings-extra.billing.k2b36eb2ba0a8","in Stripe and paste its signing secret.")}</p>
        <div class="field"><label>${settingH("settings-extra.billing.kabefab967b06","Platform Stripe secret key")}</label><input class="input" id="pk-secret" type="password" placeholder="${settingH("settings-extra.billing.k9cf8a388226c","sk_live_… (stored, never displayed)")}"></div>
        <div class="field"><label>${settingH("settings-extra.billing.k48c7cde4072b","Webhook signing secret")}</label><input class="input" id="pk-webhook" type="password" placeholder="whsec_…"></div>
        <div class="row" style="justify-content:flex-end;margin-top:6px"><button class="btn" id="pk-save">${settingH("settings-extra.billing.k1229bd2e4f65","Save & go live")}</button></div>
      </div>
    </div>` : ''

  $('#view').innerHTML = `<div class="bill">
    ${banner()}
    ${checkoutCard()}
    ${d.live ? `<div class="bill-toggle">
      <button type="button" class="${interval === 'month' ? 'on' : ''}" data-int="month" aria-pressed="${interval === 'month'}">${settingH("settings-extra.billing.k9b11f6b707d2","Monthly")}</button>
      <button type="button" class="${interval === 'year' ? 'on' : ''}" data-int="year" aria-pressed="${interval === 'year'}">${settingH("settings-extra.billing.k89edbf811ca3","Annual · 2 months free")}</button>
    </div>
    <div class="plans">${order.map(planCard).join('')}</div>` : `<div class="card"><div class="card-b">
      <h3>${settingH("settings-extra.billing.k4400f2349986","Run it yourself, or let us host it")}</h3>
      <p>${settingH("settings-extra.billing.k6cb358319220","The community builds the same software for everyone. Optional paid hosting covers running it on our server and basic shop setup.")}</p>
      <p>${settingH("settings-extra.billing.kb647a04bdef9","You keep your data and can move to your own server. There are no paid feature tiers.")}</p>
      <a class="btn ghost" href="https://github.com/EvgenyDanov/eskiz" target="_blank" rel="noopener noreferrer">${settingH("settings-extra.billing.kc8b47c30e7ad","Source code and community")}</a>
    </div></div>`}
    ${d.live && canManage && st.stripe_customer_id ? ("<div class=\"row\" style=\"justify-content:center;margin-top:18px\"><button class=\"btn ghost\" id=\"manage\">"+settingH("settings-extra.billing.kf858fd9366a9","Manage hosting")+"</button></div>") : ''}
    ${d.live ? ("<p class=\"dim\">"+settingH("settings-extra.billing.ka96ca2f48837","Payment covers managed hosting and basic setup. The same software is free to self-host.")+"</p>") : ''}
    <p class="dim">${settingH("settings-extra.billing.k42276fbd1bd4","Want to help maintain the free software?")} <a href="#/support">${settingH("settings-extra.billing.kd67c05cd35c4","Support the project")}</a>${settingH("settings-extra.billing.k6fa4af967c45",". Contributions are optional and separate from hosting.")}</p>
    ${adminCard}
  </div>`

  const rerender = () => billingView()
  const refreshHosting = $('#hosting-refresh')
  if(refreshHosting) refreshHosting.onclick=async()=>{refreshHosting.disabled=true;try{await rerender()}catch(error){toast(error.message,true);refreshHosting.disabled=false}}

  // Bound to the containers this render just created, never to the persistent #view — a #view
  // binding survives every revisit, so one plan click would open a Checkout Session per visit.
  on($('.bill-toggle', $('#view')), '[data-int]', (_e, t) => { interval = t.dataset.int; paintPlans() })
  function paintPlans() {
    $('.bill-toggle', $('#view')).querySelectorAll('button').forEach((b) => { const on = b.dataset.int === interval; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)) })
    $('.plans', $('#view')).innerHTML = order.map(planCard).join('')
  }

  let starting = false
  on($('.plans', $('#view')), '[data-plan]', async (_e, t) => {
    if (starting) return
    starting = true
    const btn = t; const key = btn.dataset.plan
    btn.disabled = true; btn.textContent = 'Starting…'
    try {
      // Free has nothing to charge, so it activates server-side instead of opening Stripe Checkout.
      if (!plans[key]?.monthly) {
        await api.post('/api/billing/free', {})
        toast(settingT("settings-extra.billing.k0bf9dda5cea2","You're on the Free plan — invoice away."))
        starting = false; rerender(); return
      }
      const r = await api.post('/api/billing/checkout', { plan: key, interval })
      if (r.url) { location.href = r.url; return }
      toast(settingT("settings-extra.billing.k3d99c5c5c517","Checkout saved. Review its payment status below.")); starting = false; await rerender()
    } catch (e) { toast(e.message, true); btn.disabled = false; starting = false; rerender() }
  })

  // Guard must match the render condition, including canceled hosting and owner access.
  if (d.live && canManage && st.stripe_customer_id) $('#manage').onclick = async () => {
    try { const r = await api.post('/api/billing/portal'); if (r.url) location.href = r.url } catch (e) { toast(e.message, true) }
  }

  let recovering = false
  const recoveryAction = (selector,path,body,openCheckout=false) => {
    const button=$(selector)
    if(!button) return
    button.onclick=async () => {
      if(recovering) return
      const payload=body()
      if(payload == null) return
      recovering=true;button.disabled=true
      try {
        const result=await api.post(path,payload)
        if(openCheckout && result.url) { location.href=result.url;return }
        toast(result.intent?.state === 'complete' ? 'Hosting payment confirmed.' : result.intent?.state === 'expired' ? 'Unpaid checkout closed.' : 'Payment status checked. Review the details below.')
      } catch(error) { toast(error.message,true) }
      finally { recovering=false;await rerender() }
    }
  }
  if(canManage && d.live && (pending || needsReview)) {
    recoveryAction('#hosting-resume','/api/billing/checkout',()=>({plan:intent.plan,interval:intent.interval}),true)
    recoveryAction('#hosting-check','/api/billing/checkout/reconcile',()=>({}))
    recoveryAction('#hosting-expire','/api/billing/checkout/expire',()=>({}))
    recoveryAction('#hosting-recover','/api/billing/checkout/reconcile',()=>{
      const id=$('#hosting-session-id').value.trim()
      if(!/^cs_[A-Za-z0-9_]{1,200}$/.test(id)) { toast(settingT("settings-extra.billing.k92872b484431","Enter the Checkout Session ID from Stripe."),true);return null }
      return {session_id:id}
    })
  }

  if (me.is_admin) $('#pk-save').onclick = async () => {
    const secret = $('#pk-secret').value.trim()
    const webhook_secret = $('#pk-webhook').value.trim()
    if (!secret && !webhook_secret) { toast(settingT("settings-extra.billing.k7fad6bcb8d31","Paste your platform secret key")); return }
    try {
      const r = await api.post('/api/admin/billing', { platform_secret: secret, webhook_secret })
      toast(r.live ? 'Stripe connected — billing is live' : 'Saved')
      rerender()
    } catch (e) { toast(e.message, true) }
  }
}
