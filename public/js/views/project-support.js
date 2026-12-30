import { t as settingT, th as settingH } from '../i18n.js'
/* Hallmark · pre-emit critique: P5 H4 E4 S5 R5 V4. Existing workbench tokens only. */
import { api, $, esc, setPage } from '../core.js'

const REPOSITORY = 'https://github.com/EvgenyDanov/eskiz'

function supportStyles() {
  if (document.querySelector('link[data-project-support]')) return
  const link = document.createElement('link')
  link.rel = 'stylesheet'; link.href = '/css/project-support.css'; link.dataset.projectSupport = ''
  document.head.append(link)
}

// Defense in depth for links supplied by configuration. Nothing starts a payment in this app.
// Match the server's small allowlist; do not turn an arbitrary URL into a checkout button.
export function projectSupportLinks(data) {
  const safe = (value, pattern) => typeof value === 'string' && value.length <= 2048 && !/[\s\u0000-\u001f\u007f]/.test(value) && pattern.test(value) ? value : null
  if (data?.version !== 1) return { oneTime: null, monthly: null, manage: null, github: null }
  const manage = safe(data.manage_url, /^https:\/\/billing\.stripe\.com\/p\/login\/[A-Za-z0-9_]{1,200}$/)
  // Existing supporters still need cancellation access if new contributions are switched off.
  if (data.enabled !== true) return { oneTime: null, monthly: null, manage, github: null }
  const oneTime = safe(data.one_time_url, /^https:\/\/buy\.stripe\.com\/[A-Za-z0-9_]{1,200}$/)
  const monthly = manage ? safe(data.monthly_url, /^https:\/\/buy\.stripe\.com\/[A-Za-z0-9_]{1,200}$/) : null
  const github = safe(data.github_url, /^https:\/\/github\.com\/sponsors\/[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/)
  return { oneTime, monthly, manage, github }
}

const external = (url, label, className = '') => `<a${className ? ` class="${className}"` : ''} href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${settingH("display-labels.support.new-tab","{label} (opens in a new tab)",{label})}">${esc(label)}</a>`

export function projectSupportOptions(data) {
  const links = projectSupportLinks(data)
  const separateManage = links.manage && !links.monthly ? `<p class="ps-existing-support">${external(links.manage, settingT("tools-extra.project-support.k9fe29ab20d5a","Manage monthly support"), 'ps-manage-link')}</p>` : ''
  if (!links.oneTime && !links.monthly && !links.github) return `<p class="ps-unconfigured">${settingH("tools-extra.project-support.k99742d4f487a","Contribution checkout is not configured. You can still help through the community below.")}</p>${separateManage}`
  const row = (title, description, link, label, extra = '') => `<div class="ps-support-row"><div><h3>${title}</h3><p>${description}</p></div><div class="ps-row-actions">${external(link, label, 'btn ghost')}${extra}</div></div>`
  return `<div class="ps-support-options">
    ${links.oneTime ? row(settingT("tools-extra.project-support.k83eff6bec7f1","One-time contribution"), settingT("tools-extra.project-support.kadb97d047f9c","Help cover ongoing maintenance and improvements."), links.oneTime, settingT("tools-extra.project-support.kd44a1a6ed1a4","Contribute once")) : ''}
    ${links.monthly ? row(settingT("tools-extra.project-support.k2e91cb8b6152","Monthly contribution"), settingT("tools-extra.project-support.k149652b3da36","Provide recurring support for continued project upkeep."), links.monthly, settingT("tools-extra.project-support.kd15508189b21","Contribute monthly"), external(links.manage, settingT("tools-extra.project-support.k9fe29ab20d5a","Manage monthly support"), 'ps-manage-link')) : ''}
    ${links.github ? row('GitHub Sponsors', settingT("tools-extra.project-support.k552f5137ebe2","Contribute through the project’s configured GitHub sponsor page."), links.github, settingT("tools-extra.project-support.k12e778b94541","Support on GitHub")) : ''}
  </div>${separateManage}<p class="ps-checkout-note">${settingH("tools-extra.project-support.k7174e2f027ef","Review the amount and billing frequency at checkout before paying. Payment links open in a new tab.")}</p>`
}

export async function projectSupportView() {
  supportStyles()
  setPage(settingT("tools-extra.project-support.kd67c05cd35c4","Support the project"))
  $('#view').innerHTML = `<article class="project-support" aria-labelledby="ps-title">
    <header class="ps-intro"><h2 id="ps-title">${settingH("tools-extra.project-support.ke13dea83e251","Free software, maintained together")}</h2><p>${settingH("tools-extra.project-support.introBefore","ЭСКИЗ is free and open source under")} ${external(`${REPOSITORY}/blob/main/LICENSE`, 'AGPL-3.0')}${settingH("tools-extra.project-support.introAfter",". Every feature is available without a software subscription. You can run your shop manually; AI is optional.")}</p></header>
    <section class="ps-funding" aria-labelledby="ps-funding-title"><h2 id="ps-funding-title" tabindex="-1">${settingH("tools-extra.project-support.kccb692a98a09","Help maintain the project")}</h2><p class="ps-funding-description">${settingH("tools-extra.project-support.k141bbde1e51d","Voluntary contributions help fund maintenance, documentation, change review and work from outside contributors. All features stay available to every shop.")}</p><div id="ps-payment-options" aria-busy="true"><p class="ps-loading" role="status">${settingH("tools-extra.project-support.k820f240b3c25","Loading contribution options…")}</p></div></section>
    <section class="ps-community" aria-labelledby="ps-community-title"><h2 id="ps-community-title">${settingH("tools-extra.project-support.k5a4e7477eddf","Help in other ways")}</h2><p>${settingH("tools-extra.project-support.kbe52d89723a2","You know what a print shop needs. Share that experience, whether or not you write code.")}</p>
      <ul class="ps-community-list">
        <li><div>${external(`${REPOSITORY}/blob/main/CONTRIBUTING.md`, settingT("tools-extra.project-support.k59c56465fb7b","Contribute code"))}<p>${settingH("tools-extra.project-support.k5599a224288a","Fix a bug or improve a workflow. Start with the contribution guide and required checks.")}</p></div></li>
        <li><div>${external(`${REPOSITORY}/tree/main/docs`, settingT("tools-extra.project-support.k2825e259c699","Improve documentation"))}<p>${settingH("tools-extra.project-support.ka394ff994813","Help another shop get set up with clearer instructions and examples.")}</p></div></li>
        <li><div>${external(`${REPOSITORY}/issues/new/choose`, settingT("tools-extra.project-support.kf75e0bd8ff23","Report a bug"))}<p>${settingH("tools-extra.project-support.k1299d46341a1","Describe what happened, what you expected and how to reproduce it. Use sample data.")}</p></div></li>
        <li><div>${external(`${REPOSITORY}/discussions`, settingT("tools-extra.project-support.k543a07869fe5","Test with the community"))}<p>${settingH("tools-extra.project-support.kc15759993390","Try changes with sample jobs and share feedback from your department or decoration method.")}</p></div></li>
      </ul>
    </section>
    <footer class="ps-footer">${external(REPOSITORY, settingT("tools-extra.project-support.k404e8e0da718","View the source code"))}<span>${settingH("tools-extra.project-support.kac3d9b95231c","Community links open on GitHub in a new tab.")}</span></footer>
  </article>`
  const root = $('.project-support'), options = $('#ps-payment-options', root)
  let loading = false
  async function loadOptions(focusAfter = false) {
    if (loading || !root.isConnected) return
    loading = true; options.setAttribute('aria-busy', 'true')
    options.innerHTML = ("<p class=\"ps-loading\" role=\"status\">"+settingH("tools-extra.project-support.k820f240b3c25","Loading contribution options…")+"</p>")
    try {
      const data = await api.get('/api/project-support')
      if (!root.isConnected) return
      if (data?.version !== 1) throw new Error('Unsupported support configuration')
      options.innerHTML = projectSupportOptions(data)
    } catch {
      if (!root.isConnected) return
      options.innerHTML = ("<div class=\"ps-load-error\"><p role=\"alert\">"+settingH("tools-extra.project-support.k2574b6579bb9","Contribution options could not be loaded. The community links below are still available.")+"</p><button type=\"button\" class=\"btn ghost\" id=\"ps-retry\">"+settingH("tools-extra.project-support.kd8b8392e2c54","Try again")+"</button></div>")
      $('#ps-retry', root).addEventListener('click', () => loadOptions(true))
    } finally {
      loading = false
      if (root.isConnected) {
        options.setAttribute('aria-busy', 'false')
        if (focusAfter) ($('#ps-retry', root) || $('#ps-funding-title', root)).focus({ preventScroll: true })
      }
    }
  }
  await loadOptions()
}
