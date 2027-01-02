import { t as settingT, th as settingH } from '../i18n.js'
/* Hallmark · pre-emit critique: P4 H4 E4 S5 R5 V4 */
import { api, $, $$, esc, setPage, toast, guardLeave, confirmModal, go } from '../core.js'
import { brandTokens, validBrandColor } from '../shared/branding.js'
import { applyShopBranding } from '../shop-branding.js'
let dirty = false
window.addEventListener('beforeunload', (e) => {
  if (dirty && location.hash === '#/branding') {
    e.preventDefault()
    e.returnValue = ''
  }
})
export async function brandingView() {
  setPage(settingT("settings-extra.branding.k34ca8a4540f5","Make it yours"), ("<a class=\"btn ghost\" href=\"#/setup\">"+settingH("settings-extra.branding.kf91058b1dfbd","Setup guide")+"</a>"))
  if (window.__me?.can_manage === false) {
    $('#view').innerHTML =
      ("<p>"+settingH("settings-extra.branding.k97dba8adf78e","An owner or manager changes the shop’s branding. You can switch light and dark mode from the header.")+"</p>")
    return
  }
  const { settings: s } = await api.get('/api/settings')
  dirty = false
  const colorField = (key, label, fallback) =>
    `<div class="field"><label for="${key}">${label}</label><div class="brand-color"><input type="color" aria-label="${settingH("settings-extra.branding.colorPicker","{label} picker",{label})}" data-picker="${key}" value="${esc(s[key] || fallback)}"><input class="input" id="${key}" name="${key}" value="${esc(s[key] || '')}" placeholder="${settingH("settings-extra.branding.k21b111cbfe6e","Default")}" maxlength="7" pattern="#[0-9a-fA-F]{6}|" autocomplete="off"></div></div>`
  $('#view').innerHTML =
    `<div class="branding-workspace"><p>${settingH("settings-extra.branding.kd4c775bdeeb2","Your logo, workspace name and colors belong to this shop. Everyone on your team sees the same branding; each person can switch appearance on their device.")}</p><div class="branding-layout"><section class="card card-b"><h2>${settingH("settings-extra.branding.k479e935d6c38","Your shop identity")}</h2><div class="logo-row"><div class="logo-prev" id="brand-logo-preview"></div><div><input id="brand-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" hidden><button class="btn ghost" id="brand-upload">${settingH("settings-extra.branding.kc33300828178","Upload logo")}</button><button class="btn ghost" id="brand-remove" ${s.shop_logo ? '' : 'hidden'}>${settingH("settings-extra.branding.kf1c1afa45087","Remove logo")}</button><p class="dim">${settingH("settings-extra.branding.k78bc59dc2353","PNG, JPG, WebP, GIF or SVG, up to 5 MB. Logo changes save immediately and appear on customer documents.")}</p></div></div><form id="branding-form"><label class="field" for="workspace-name">${settingH("settings-extra.branding.k9619649d8dc1","Workspace name")}<input class="input" id="workspace-name" name="brand_name" maxlength="120" required value="${esc(s.brand_name)}"></label><label class="field" for="workspace-tag">${settingH("settings-extra.branding.k32b48e8a3719","Workspace tagline")}<input class="input" id="workspace-tag" name="brand_tagline" maxlength="180" value="${esc(s.brand_tagline)}"></label><h3>${settingH("settings-extra.branding.kd3fb618fb72d","Colors & appearance")}</h3><div class="brand-color-grid">${colorField('brand_primary', settingT("settings-extra.branding.k2b03958ca78e","Primary color"), '#10d39a')}${colorField('brand_secondary', settingT("settings-extra.branding.k413d195297df","Secondary color"), '#8b7cff')}</div><label class="field" for="brand-appearance">${settingH("settings-extra.branding.k9bf047bcc1bf","Default appearance")}<select class="input" id="brand-appearance" name="brand_theme">${[
      ['', settingT("settings-extra.branding.k21b111cbfe6e","Default")],
      ['system', settingT("settings-extra.branding.k3f8636b6b4a7","Follow device")],
      ['light', settingT("settings-extra.branding.kdbcd5e7bb7a0","Light")],
      ['dark', settingT("settings-extra.branding.k60acc53f13a5","Dark")],
      ['air', settingT('profile.air','Airy')],
      ['storm', settingT('profile.storm','Downpour')],
      ['glass', settingT('profile.glass','Glass')]
    ]
      .map(([v, label]) => `<option value="${v}" ${s.brand_theme === v ? 'selected' : ''}>${label}</option>`)
      .join(
        ''
      )}</select></label><p class="dim">${settingH("settings-extra.branding.kfc34014c99c7","Preview before saving. We adjust shades to keep links and buttons readable; alerts keep their meaning. Leave colors blank for the defaults.")}</p><div class="brand-actions"><button class="btn primary">${settingH("settings-extra.branding.kaf8afa1c245e","Save branding")}</button><button class="btn ghost" type="button" id="brand-reset">${settingH("settings-extra.branding.k89ace3b2b0c4","Reset colors")}</button></div><p id="branding-status" role="status"></p></form></section><section aria-label="${settingH("settings-extra.branding.k84b2fdd0f65a","Branding preview")}"><h2>${settingH("settings-extra.branding.k324b134f57c7","Preview")}</h2><div id="brand-previews"></div><p class="dim">${settingH("settings-extra.branding.k90645644520c","Example interface only. No order or payment is created.")}</p></section></div><p class="dim">${settingH("settings-extra.branding.ke32b38257b83","Your workspace stays open source. Source and license links remain available.")}</p></div>`
  const form = $('#branding-form')
  const values = () => Object.fromEntries(new FormData(form))
  const showLogo = () => {
    const f = s.shop_logo
    $('#brand-logo-preview').innerHTML = f
      ? `<img src="/uploads/${encodeURIComponent(f)}" alt="${settingH("settings-extra.branding.kf6304aab1206","Shop logo")}">`
      : ("<span class=\"dim\">"+settingH("settings-extra.branding.k0b4dc57e8157","No logo")+"</span>")
    $('#brand-remove').hidden = !f
  }
  const preview = () => {
    const v = values()
    $('#brand-previews').innerHTML = ['light', 'dark', 'air', 'storm', 'glass']
      .map(
        (mode) =>
          `<div class="branding-preview ${mode}" data-preview="${mode}"><div class="brand-preview-head">${s.shop_logo ? `<img src="/uploads/${encodeURIComponent(s.shop_logo)}" alt="${settingH("settings-extra.branding.kf6304aab1206","Shop logo")}">` : ''}<div><strong>${esc(v.brand_name || settingT("settings-extra.branding.k4d0260e6c3e7","Your workspace"))}</strong><p>${esc(v.brand_tagline)}</p></div></div><small>${mode === 'glass' ? settingH('profile.glass','Glass') : mode === 'storm' ? settingH('profile.storm','Downpour') : mode === 'air' ? settingH('profile.air','Airy') : mode === 'light' ? settingH("settings-extra.branding.lightPreview","Light appearance") : settingH("settings-extra.branding.darkPreview","Dark appearance")}</small><h3>${settingH("settings-extra.branding.k3c15b472334e","Ready for production")}</h3><p class="preview-muted">${settingH("settings-extra.branding.k4574d939a774","The next task, in your shop’s colors.")}</p><div class="brand-actions"><span class="preview-button">${settingH("settings-extra.branding.kad578dbf57ef","Open job")}</span><span class="preview-link">${settingH("settings-extra.branding.kb54b6496a55a","View workflow")}</span></div></div>`
      )
      .join('')
    for (const mode of ['dark', 'light', 'air', 'storm', 'glass'])
      for (const [k, value] of Object.entries(brandTokens(v, mode)))
        $(`[data-preview="${mode}"]`).style.setProperty(k, value)
  }
  showLogo()
  preview()
  form.addEventListener('input', (e) => {
    dirty = true
    $('#branding-status').textContent = settingT("settings-extra.branding.kc2d4244e0e62","Preview updated · not saved")
    const key = e.target.dataset.picker
    if (key) form.elements[key].value = e.target.value
    else if (
      ['brand_primary', 'brand_secondary'].includes(e.target.name) &&
      e.target.value &&
      validBrandColor(e.target.value)
    )
      $(`[data-picker="${e.target.name}"]`).value = e.target.value
    preview()
  })
  $('#brand-reset').onclick = () => {
    for (const key of ['brand_primary', 'brand_secondary']) form.elements[key].value = ''
    $('[data-picker="brand_primary"]').value = '#10d39a'
    $('[data-picker="brand_secondary"]').value = '#8b7cff'
    form.elements.brand_theme.value = ''
    dirty = true
    $('#branding-status').textContent = settingT("settings-extra.branding.k153277ec12d3","Default colors previewed · save to apply")
    preview()
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    const v = values()
    if (!validBrandColor(v.brand_primary) || !validBrandColor(v.brand_secondary))
      return toast(settingT("settings-extra.branding.k60d5d51622ab","Use a six-digit hex color or leave it blank."), true)
    try {
      const saved = await api.put('/api/settings', v)
      Object.assign(s, saved)
      dirty = false
      applyShopBranding(s, { resetTheme: true })
      window.dispatchEvent(new Event('psc:settings'))
      $('#branding-status').textContent = settingT("settings-extra.branding.kdf1930acddd4","Branding saved for your shop")
      toast(settingT("settings-extra.branding.kd9e468678544","Branding saved"))
    } catch (err) {
      toast(err.message, true)
    }
  }
  $('#brand-upload').onclick = () => $('#brand-file').click()
  $('#brand-file').onchange = async () => {
    const file = $('#brand-file').files[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) return toast(settingT("settings-extra.branding.k580c100bf605","Use a logo smaller than 5 MB."), true)
    const b = $('#brand-upload')
    b.disabled = true
    try {
      const body = new FormData()
      body.append('file', file)
      const r = await fetch('/api/settings/logo', { method: 'POST', body })
      const d = await r.json()
      if (!r.ok) throw Error(d.error || settingT("settings-extra.branding.k6efc5d27f30b","Upload failed"))
      s.shop_logo = d.shop_logo
      showLogo()
      preview()
      applyShopBranding(s)
      toast(settingT("settings-extra.branding.k10b9a3251d6d","Logo saved"))
    } catch (err) {
      toast(err.message, true)
    } finally {
      b.disabled = false
      $('#brand-file').value = ''
    }
  }
  $('#brand-remove').onclick = async () => {
    try {
      await api.del('/api/settings/logo')
      s.shop_logo = ''
      showLogo()
      preview()
      applyShopBranding(s)
      toast(settingT("settings-extra.branding.k78fb407257dc","Logo removed"))
    } catch (err) {
      toast(err.message, true)
    }
  }
  guardLeave((to) => {
    if (!dirty) return true
    confirmModal(
      settingT("settings-extra.branding.kddf9bf77ccb7","Leave without saving colors?"),
      settingT("settings-extra.branding.k4575946d3bda","Your logo is saved, but these color and name changes are only a preview."),
      () => {
        dirty = false
        go(to)
      },
      settingT("settings-extra.branding.kf9bfa3dc7c8f","Discard changes")
    )
    return false
  })
}
