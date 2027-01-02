import { store, api, toast } from './core.js'
import { t } from './i18n.js'
import { brandCss } from './shared/branding.js'
let brandTheme = null
const appearances = ['dark', 'light', 'air', 'storm', 'glass']
const choices = [...appearances,'system']
let themePending = null
const selectedTheme = () => {
  const preferred=window.__me?.profile_preferences?.theme || store.get(preferenceKey())
  return choices.includes(preferred)?preferred:brandTheme==='system'?'system':document.documentElement.dataset.theme
}
export function syncThemeControl() {
  const select = document.getElementById('theme-toggle')
  if (!select?.options) return
  const label = mode => ({
    dark:t('profile.dark','Dark'),light:t('profile.light','Light'),
    air:t('profile.air','Airy'),storm:t('profile.storm','Downpour'),
    glass:t('profile.glass','Glass'),system:t('shell.theme_system','System')
  })[mode]
  for(const option of select.options)option.textContent=label(option.value)||option.value
  select.value=themePending||selectedTheme()||'dark'
  select.disabled=themePending!==null
  const description=t('shell.appearance','Appearance')
  select.setAttribute('aria-label',description)
  select.title=description
}
export function openThemePicker() {
  const select=document.getElementById('theme-toggle')
  if(!select||select.disabled)return
  select.focus()
  try{select.showPicker?.()}catch{/* native picker unavailable; keyboard focus still works */}
}

const preferenceKey = () => `psc-theme:${window.__me?.slug || 'local'}`
const systemTheme = () => (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
/* The browser chrome (mobile address bar, installed-PWA title bar) is painted from
 * <meta name="theme-color">, which the shell ships as the dark background. Keep it on the active
 * theme's --bg, including a shop's brand override, so light mode does not sit under a black bar. */
function setTheme(mode) {
  const root = document.documentElement
  if (root.dataset.theme === mode) { syncThemeColor(); syncThemeControl(); return }
  root.dataset.themeChanging = ''
  root.dataset.theme = mode
  syncThemeColor()
  syncThemeControl()
  // Commit the new palette while ordinary transitions are suppressed. Keep the guard through
  // the next paint, then resume hover/focus transitions; no layout or page reload is needed.
  if (document.body) void document.body.offsetWidth
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => requestAnimationFrame(() => { if (root.dataset.theme === mode) delete root.dataset.themeChanging }))
  } else delete root.dataset.themeChanging
}
export function syncThemeColor() {
  const meta = document.querySelector?.('meta[name="theme-color"]')
  if (!meta || typeof getComputedStyle !== 'function') return
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
  if (bg) meta.setAttribute('content', bg)
}
export function applyShopBranding(settings, { resetTheme = false } = {}) {
  let style = document.getElementById('shop-brand-theme')
  if (!style) {
    style = document.createElement('style')
    style.id = 'shop-brand-theme'
    document.head.append(style)
  }
  style.textContent = brandCss(settings)
  if (resetTheme) {
    try {
      localStorage.removeItem(preferenceKey())
    } catch {}
  }
  const preferred = window.__me?.profile_preferences?.theme || store.get(preferenceKey())
  if (brandTheme === null || resetTheme || brandTheme !== settings.brand_theme) {
    const mode = preferred==='system' ? systemTheme() : appearances.includes(preferred)
      ? preferred
      : appearances.includes(settings.brand_theme)
        ? settings.brand_theme
        : settings.brand_theme === 'system'
          ? systemTheme()
          : store.get('psc-theme') || (window.__EDITION === 'lite' ? 'light' : systemTheme())
    setTheme(appearances.includes(mode) ? mode : systemTheme())
    if (window.__me?.profile_preferences?.theme) rememberPersonalTheme(window.__me.profile_preferences.theme)
  } else syncThemeColor()   // the brand CSS above may have changed --bg without a theme flip
  brandTheme = settings.brand_theme
  syncThemeControl()
  const logo = document.getElementById('brand-logo')
  if (logo) {
    const valid = /^[a-zA-Z0-9._-]+$/.test(settings.shop_logo || '')
    logo.hidden = !valid
    if (valid) {
      logo.src = '/uploads/' + encodeURIComponent(settings.shop_logo)
      logo.alt = settings.shop_name + ' logo'
    } else logo.removeAttribute('src')
  }
}
// Cache only a non-sensitive appearance hint for the pre-paint shell. The authenticated
// profile remains authoritative once it arrives. System preference must stay an OS preference,
// not freeze the result of today's color-scheme query into the next page load.
function rememberPersonalTheme(theme) {
  if (theme === 'system') {
    try { localStorage.removeItem('psc-theme') } catch {}
  } else if (appearances.includes(theme)) {
    store.set('psc-theme', theme)
  }
}
export function applyPersonalTheme(theme) {
  if(choices.includes(theme)){
    setTheme(theme==='system'?systemTheme():theme)
    rememberPersonalTheme(theme)
  }
}
export async function changeShopTheme(next) {
  if(themePending!==null || !choices.includes(next)) {syncThemeControl();return}
  if(window.__me?.can_edit_profile===true){
    themePending=next
    syncThemeControl()
    try{
      const data=await api.patch('/api/auth/profile',{theme:next})
      window.__me.profile_preferences={...window.__me.profile_preferences,theme:data.profile.theme}
      applyPersonalTheme(data.profile.theme)
      const select = document.getElementById('profile-theme')
      if(select)select.value=data.profile.theme
      window.dispatchEvent(new Event('psc:preferences'))
    }catch{toast(t('profile.failed','Could not save your changes. Try again.'),true)}
    finally{themePending=null;syncThemeControl()}
    return
  }
  store.set(preferenceKey(),next)
  applyPersonalTheme(next)
  syncThemeControl()
}
if(typeof matchMedia==='function')matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
  if (window.__me?.profile_preferences?.theme==='system' || (!window.__me?.profile_preferences?.theme && (store.get(preferenceKey())==='system' || (brandTheme === 'system' && !store.get(preferenceKey())))))
    setTheme(systemTheme())
})
