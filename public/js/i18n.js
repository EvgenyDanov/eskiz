// Язык интерфейса — отдельная настройка устройства, не валюта и не локаль документов.
export const LANGUAGES = Object.freeze(['ru', 'en'])
export const LANGUAGE_KEY = 'eskiz-interface-language'
export const DEFAULT_LANGUAGE = 'ru'
// Отдельный INI на каждый экран позволяет работать над переводами независимо.
export const LANGUAGE_MODULES = Object.freeze(['auth','board','estimates','production','today','dashboard','onboarding','contacts','invoices','updates','misc','pricing','products','matrices','release210','sales-extra','prod-extra','settings-extra','tools-extra','shared-extra','api-errors','units','art-review','display-labels','profile','order-workspace','inventory','production-demands','production-rules','production-execution','production-stats','handling','catalog','storage','warehouse-picks','quarantine','procurement','internal-lookup','warehouse-transfers','pickup-proof','production-shift-summary'])
const validLanguage = (lang) => LANGUAGES.includes(lang)
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

// Минимальный UTF-8 INI: [LANG], одна запись key=value на строку.
// Значение может содержать '='; \n, \t, \r, \\ и \= — явные escape-последовательности.
// Комментарии только целыми строками; неизвестные escape не теряются.
export function parseLanguageIni(text) {
  const values = Object.create(null)
  let section = false
  let found = false
  for (const [i, raw] of String(text).replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line || /^[;#]/.test(line)) continue
    if (/^\[.*\]$/.test(line)) {
      section = line === '[LANG]'
      if (section) { if (found) throw new Error('Duplicate [LANG]'); found = true }
      continue
    }
    if (!section) continue
    const at = raw.indexOf('=')
    const key = at < 0 ? '' : raw.slice(0, at).trim()
    if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/i.test(key) || own(values, key)) {
      throw new Error('Invalid or duplicate language key at line ' + (i + 1))
    }
    const value = raw.slice(at + 1).trim().replace(/\\([nrt\\=])/g, (_, ch) => ({n:'\n',r:'\r',t:'\t','\\':'\\','=':'='})[ch])
    if (!value) throw new Error('Empty language value at line ' + (i + 1))
    values[key] = value
  }
  if (!found || Object.keys(values).length === 0) throw new Error('Missing or empty [LANG] section')
  return Object.freeze(values)
}

export function interpolate(text, params = {}) {
  // Подстановка не вычисляет код и не обрабатывает рекурсивно данные клиента.
  return String(text).replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (original, name) =>
    params != null && own(params, name) && params[name] != null ? String(params[name]) : original)
}

export const escapeLanguageHtml = (text) => String(text).replace(/[&<>"']/g, ch =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch])

export function createTranslator({ language = DEFAULT_LANGUAGE, messages = {}, english = {} } = {}) {
  const lang = validLanguage(language) ? language : DEFAULT_LANGUAGE
  const get = (dictionary, key) => own(dictionary, key) ? dictionary[key] : undefined
  function t(key, fallback = key, params = {}) {
    return interpolate(get(messages,key) ?? get(english,key) ?? fallback, params)
  }
  function tp(key, count, fallback, params = {}) {
    const category = new Intl.PluralRules(lang).select(Number(count))
    const englishCategory = new Intl.PluralRules('en').select(Number(count))
    const template = get(messages, key + '.' + category) ?? get(messages, key + '.other')
      ?? get(english, key + '.' + englishCategory) ?? get(english, key + '.other')
      ?? (typeof fallback === 'object' && fallback !== null ? fallback[englishCategory] ?? fallback.other : fallback)
      ?? key
    return interpolate(template, {...params, count})
  }
  // Only translate complete, known fixed API error messages for display. Keep the original error
  // object and unknown strings (including user-entered content or provider diagnostics) intact.
  const normalizeError = s => String(s).trim().replace(/[‘’]/g, "'").replace(/[—–]/g, '-').replace(/\s+/g,' ')
  const errorKeys = new Map(Object.entries(english).filter(([key]) => key.startsWith('api-errors.'))
    .map(([key, value]) => [normalizeError(value), key]))
  function localizeErrorMessage(text) {
    if (lang !== 'ru' || typeof text !== 'string') return text
    const key = errorKeys.get(normalizeError(text))
    return key ? t(key, text) : text
  }
  return Object.freeze({language:lang, t, tp, localizeErrorMessage,
    th:(key, fallback, params) => escapeLanguageHtml(t(key, fallback, params)),
    tph:(key,count,fallback,params) => escapeLanguageHtml(tp(key,count,fallback,params))})
}

export function preferredLanguage(read = () => globalThis.localStorage?.getItem(LANGUAGE_KEY)) {
  try { const lang = read(); return validLanguage(lang) ? lang : DEFAULT_LANGUAGE } catch { return DEFAULT_LANGUAGE }
}

export async function fetchDictionary(language, fetcher = globalThis.fetch) {
  if (!validLanguage(language)) throw new Error('Unsupported interface language')
  const load = async path => {
    const response = await fetcher(path, {cache:'no-cache'})
    if (!response.ok) throw new Error('Could not load interface language')
    return parseLanguageIni(await response.text())
  }
  const shell = load('/lang/' + language + '.ini')
  const modules = Promise.all(LANGUAGE_MODULES.map(async name => {
    try {
      const entries = await load('/lang/' + language + '/' + name + '.ini')
      // Модуль не должен подменять общие ключи или ключи соседних экранов.
      if (Object.keys(entries).some(key => !key.startsWith(name + '.'))) throw new Error('Invalid language module namespace')
      return entries
    } catch { return null }
  }))
  const [base, extra] = await Promise.all([shell, modules])
  const dictionary = Object.assign(Object.create(null), base)
  for (const entries of extra) {
    if (!entries || Object.keys(entries).some(key => own(dictionary,key))) continue
    Object.assign(dictionary, entries)
  }
  return Object.freeze(dictionary)
}

let current = createTranslator({language:preferredLanguage()})
let initializing
export const getLanguage = () => current.language
export const t = (...args) => current.t(...args)
export const th = (...args) => current.th(...args)
export const tp = (...args) => current.tp(...args)
export const tph = (...args) => current.tph(...args)
export const localizeErrorMessage = (text) => current.localizeErrorMessage(text)

// Подходит также standalone-страницам. Не изменяет DOM, локаль документов или серверные данные.
export async function initLanguage({ language = preferredLanguage(), fetcher = globalThis.fetch } = {}) {
  if (initializing) return initializing
  const lang = validLanguage(language) ? language : DEFAULT_LANGUAGE
  initializing = (async () => {
    const load = code => fetchDictionary(code, fetcher).catch(() => null)
    const [english, selected] = await Promise.all([load('en'), lang === 'en' ? Promise.resolve(null) : load(lang)])
    const messages = lang === 'en' ? english : selected
    // Отказ файла ru.ini не ломает приложение: показываем английские подписи.
    const active = messages ? lang : 'en'
    current = createTranslator({language:active,messages:messages || english || {}, english:english || {}})
    return {language:current.language, requested:lang, loaded:!!messages}
  })()
  try { return await initializing } finally { initializing = undefined }
}

// Выбор не меняет текущий документ до явного согласия и сохранения настройки.
// location.reload() сохраняет hash и запускает штатную защиту beforeunload.
export async function requestLanguageChange(next, {
  language = getLanguage(),
  confirm = () => false,
  prepare = code => fetchDictionary(code),
  persist = code => {
    globalThis.localStorage.setItem(LANGUAGE_KEY, code)
    return globalThis.localStorage.getItem(LANGUAGE_KEY) === code
  },
  reload = () => globalThis.location.reload(),
} = {}) {
  if (!validLanguage(next) || next === language) return 'unchanged'
  if (!confirm()) return 'cancelled'
  try { await prepare(next) } catch { return 'unavailable' }
  try { if (await persist(next) !== true) return 'storage-denied' } catch { return 'storage-denied' }
  reload()
  return 'reloading'
}
