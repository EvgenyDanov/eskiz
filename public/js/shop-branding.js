import { store, api, toast } from './core.js'
import { t } from './i18n.js'
import { brandCss } from './shared/branding.js'
let brandTheme = null
const appearances = ['dark', 'light', 'air', 'storm']
const nextAppearance = mode => appearances[(appearances.indexOf(mode)+1)%appearances.length]
let themePending = false
export function syncThemeControl() {
  const button = document.getElementById('theme-toggle')
  if (!button) return
  const label = mode => mode==='storm' ? t('profile.storm','Downpour') : mode==='air' ? t('profile.air','Airy') : mode==='light' ? t('profile.light','Light') : t('profile.dark','Dark')
  const current = document.documentElement.dataset.theme
  const description = t('shell.theme_cycle','Appearance: {current}. Next: {next}.',{current:label(current),next:label(nextAppearance(current))})
  button.setAttribute('aria-label',description)
  button.title=description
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
  if([...appearances,'system'].includes(theme)){
    setTheme(theme==='system'?systemTheme():theme)
    rememberPersonalTheme(theme)
  }
}
export async function toggleShopTheme() {
  if(themePending)return
  const next = nextAppearance(document.documentElement.dataset.theme)
  if(window.__me?.can_edit_profile===true){
    themePending=true
    try{
      const data=await api.patch('/api/auth/profile',{theme:next})
      window.__me.profile_preferences={...window.__me.profile_preferences,theme:data.profile.theme}
      applyPersonalTheme(data.profile.theme)
      const select = document.getElementById('profile-theme')
      if(select)select.value=data.profile.theme
      window.dispatchEvent(new Event('psc:preferences'))
    }catch{toast(t('profile.failed','Could not save your changes. Try again.'),true)}finally{themePending=false}
    return
  }
  setTheme(next)
  store.set(preferenceKey(), next)
  store.set('psc-theme', next)
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
  if (window.__me?.profile_preferences?.theme==='system' || (!window.__me?.profile_preferences?.theme && brandTheme === 'system' && !store.get(preferenceKey())))
    setTheme(systemTheme())
})
