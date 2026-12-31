import {coreOnly,requireOptionalModule} from './optional-modules.mjs'
/**
 * Слой ИИ: собственный API-ключ, независимость от поставщика.
 *
 * Каждая мастерская выбирает своего поставщика (Anthropic или OpenAI) и вставляет собственный ключ API
 * в Настройках, поэтому расходы модели оплачивает ЭТА мастерская, а не платформа. Поставщик и ключ берутся
 * из настроек мастерской, изолированных БД через getSettings. Глобальных данных здесь нет: ни одна
 * мастерская не может тратить средства другой или платформы.
 *
 * В этом файле действуют три правила:
 *  1. Собственный ключ: ИИ мастерской работает на её учётной записи. Нет ключа — нет модели;
 *     это нормально, всё работает через детерминированный парсер ниже.
 *  2. Работа БЕЗ модели обязательна. Узкое место при приёме заказов — ручной ввод, а не
 *     интеллект: регулярное выражение для «24 S, 60 M, 80 L» экономит те же нажатия и офлайн.
 *  3. Локальный CLI `claude` (OAuth) остаётся резервом без настройки ТОЛЬКО для одной мастерской/разработки,
 *     никогда для многопользовательской рабочей среды, чтобы мастерские не расходовали авторизацию платформы.
 *
 * Каждая функция возвращает одинаковую структуру с моделью и без неё, помеченную использованным способом,
 * чтобы интерфейс всегда честно показывал мастерской используемый метод.
 */
import { execFile } from 'node:child_process'
import { parseGarmentText } from './suppliers.mjs'
// Повторный экспорт: lib/agent.mjs и gate обращаются к ним через этот файл.
import { phoneCandidate, countableText } from './text.mjs'
export { phoneCandidate, countableText }
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { SIZES } from '../public/js/shared/pricing.js'
import { parseExplicitMetricArea } from '../public/js/shared/units.js'
import { getSettings, todayIso } from './db.mjs'

const CLAUDE_BIN = process.env.CLAUDE_BIN || join(homedir(), '.local', 'bin', 'claude')
const MULTI_TENANT = process.env.PSC_AUTH === '1'

export const DEFAULT_MODELS = { anthropic: 'claude-haiku-4-5', openai: 'gpt-4o-mini' }
/** Поставщики, которых мастерская выбирает в Настройках: id, имя, подсказка формата ключа, варианты моделей. */
export const AI_PROVIDERS = [
  { id: 'anthropic', label: 'Anthropic (Claude)', keyHint: 'sk-ant-…', models: ['claude-haiku-4-5', 'claude-sonnet-5', 'claude-opus-5'] },
  { id: 'openai', label: 'OpenAI (GPT)', keyHint: 'sk-…', models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'] },
  // Установленный локально CLI claude с OAuth. Только одна мастерская, и он должен быть ВЫБРАН:
  // пустое значение поставщика означает отключение. Он включён в список, чтобы его можно было выбрать в интерфейсе:
  // раньше его можно было активировать только НЕ выбирая ничего, поэтому переключатель выключения
  // фактически включал его.
  ...(MULTI_TENANT ? [] : [{ id: 'cli', label: 'Local claude CLI (this machine, OAuth)', keyHint: 'no key — uses your CLI login', models: ['claude-haiku-4-5', 'claude-sonnet-5', 'claude-opus-5'] }]),
]

/**
 * Определить конфигурацию ИИ ЭТОЙ мастерской из её настроек или вернуть null, если модель не подключена
 * (детерминированные пути продолжают работать). Читает через getSettings(), изолированный по мастерским, поэтому в
 * многопользовательском режиме всегда использует собственный ключ вошедшей мастерской.
 */
export function aiConfig() {
  if(coreOnly)return null
  let s = {}
  try { s = getSettings() } catch { s = {} }
  const provider = String(s.ai_provider || '').toLowerCase()
  const key = String(s.ai_api_key || '').trim()
  const model = String(s.ai_model || '').trim()
  if (provider === 'anthropic' && key) return { provider, key, model: model || DEFAULT_MODELS.anthropic }
  if (provider === 'openai' && key) return { provider, key, model: model || DEFAULT_MODELS.openai }
  // ПУСТОЕ значение поставщика соответствует пункту «Off — no AI model» в Настройках, но ранее попадало
  // в эту ветвь. Поэтому на установке с одной мастерской при наличии бинарника claude — обычная
  // самостоятельная установка, так как PSC_AUTH по умолчанию не задан и сервер предупреждает об этом
  // при запуске — переключатель выключения не действовал: aiConfig() возвращал {provider:'cli'}, а все функции ИИ
  // продолжали вызывать модель через OAuth платформы вместо ключа, который должна предоставить
  // мастерская, хотя карточка рядом сообщала «Off — deterministic parser only». Выключено значит выключено;
  // CLI — явный выбор, как любой другой поставщик, и представлен в AI_PROVIDERS выше.
  if (provider === 'cli' && !MULTI_TENANT) {
    // Защита !MULTI_TENANT распространяется и на ЯВНЫЙ выбор, иначе мастерская в общей
    // установке могла сохранить ai_provider='cli' и запускать все функции ИИ через учётную запись платформы.
    if (existsSync(CLAUDE_BIN)) return { provider: 'cli', model: process.env.PSC_AI_MODEL || DEFAULT_MODELS.anthropic }
  }
  return null
}

const providerLabel = (cfg) => cfg.provider === 'cli' ? 'claude CLI (OAuth)' : cfg.provider === 'openai' ? 'OpenAI' : 'Anthropic'
const fingerprint = (cfg) => cfg ? `${cfg.provider}:${cfg.model}:${(cfg.key || 'cli').slice(-6)}` : 'none'
const statusCache = new Map() // fingerprint -> { status, at } — отдельно по конфигурации, чтобы мастерские не разделяли результат проверки
const AVAILABLE_TTL = 10 * 60 * 1000
const UNAVAILABLE_TTL = 90 * 1000
const invalidateStatus = (cfg) => { if (cfg) statusCache.delete(fingerprint(cfg)) }

/** Доступна ли модель ЭТОЙ мастерской сейчас? Кэш по конфигурации с TTL, поскольку проверка требует вызова. */
export async function aiStatus(force = false) {
  const cfg = aiConfig()
  if (!cfg) return { available: false, reason: 'No AI model connected. Add your Anthropic or OpenAI API key in Settings to switch on model features — everything else works without it.' }
  const fp = fingerprint(cfg)
  const hit = statusCache.get(fp)
  if (hit && !force && Date.now() - hit.at < (hit.status.available ? AVAILABLE_TTL : UNAVAILABLE_TTL)) return hit.status
  let status
  try {
    const out = await callModel('Reply with exactly: OK', { timeoutMs: 20000, maxTokens: 16, cfg })
    status = /OK/i.test(out)
      ? { available: true, provider: cfg.provider, model: cfg.model, via: providerLabel(cfg) }
      : { available: false, reason: `Unexpected reply from the model: ${out.slice(0, 80)}`, raw: out.slice(0, 200) }
  } catch (e) {
    status = { available: false, provider: cfg.provider, reason: modelError(cfg, e), raw: String(e.message || e).slice(0, 200) }
  }
  statusCache.set(fp, { status, at: Date.now() })
  return status
}

function modelError(cfg, e) {
  const m = String(e.message || e)
  if (cfg.provider === 'cli') return 'Model features are off — run `claude login` in a terminal. Everything else works without it.'
  if (/401|403|invalid.*key|authentication|permission/i.test(m)) return `Your ${providerLabel(cfg)} API key was rejected — check it in Settings.`
  if (/429|rate|quota|insufficient|credit/i.test(m)) return `${providerLabel(cfg)} is rate-limiting or out of credit. Try again shortly.`
  if (/model/i.test(m) && /not|invalid|exist/i.test(m)) return `Model "${cfg.model}" isn't available on your ${providerLabel(cfg)} plan — pick another in Settings.`
  return `Could not reach ${providerLabel(cfg)}: ${m.slice(0, 90)}`
}

/**
 * Проверить явно указанные поставщика и ключ, не меняя сохранённые настройки. Используется кнопкой «Test
 * connection», чтобы обнаружить неверный ключ до сохранения. Возвращает ту же структуру, что и aiStatus.
 */
export async function testAi({ provider, key, model }) {
  requireOptionalModule()
  provider = String(provider || '').toLowerCase()
  key = String(key || '').trim()
  if (provider === 'cli') {
    if (MULTI_TENANT) return { available: false, reason: 'Choose a provider (Anthropic or OpenAI) and bring your own key.' }
    if (!existsSync(CLAUDE_BIN)) return { available: false, reason: `No claude CLI installed at ${CLAUDE_BIN}` }
  } else if (!['anthropic', 'openai'].includes(provider)) {
    return { available: false, reason: 'Choose a provider (Anthropic or OpenAI).' }
  } else if (!key) {
    return { available: false, reason: 'Paste your API key to test it.' }
  }
  const cfg = provider === 'cli'
    ? { provider: 'cli', model: model || process.env.PSC_AI_MODEL || DEFAULT_MODELS.anthropic }
    : { provider, key, model: model || DEFAULT_MODELS[provider] }
  try {
    const out = await callModel('Reply with exactly: OK', { timeoutMs: 20000, maxTokens: 16, cfg })
    if (/OK/i.test(out)) return { available: true, provider, model: cfg.model, via: providerLabel(cfg) }
    return { available: false, reason: `Connected, but got an unexpected reply: ${out.slice(0, 60)}` }
  } catch (e) {
    return { available: false, reason: modelError(cfg, e), raw: String(e.message || e).slice(0, 160) }
  }
}

/* ---------- отправка запроса поставщику ---------- */

/** Один промпт на входе, текст на выходе. Отправляет выбранному поставщику; при любом сбое выбрасывает исключение. */
export async function callModel(prompt, { timeoutMs = 45000, maxTokens = 1024, cfg = aiConfig() } = {}) {
  if(coreOnly)return null
  if (!cfg) throw new Error('No AI provider configured')
  if (cfg.provider === 'anthropic') return callAnthropic(prompt, cfg, timeoutMs, maxTokens)
  if (cfg.provider === 'openai') return callOpenAI(prompt, cfg, timeoutMs, maxTokens)
  return runClaude(prompt, cfg.model, timeoutMs)
}

async function httpJson(url, opts, timeoutMs) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal })
    const text = await r.text()
    let body; try { body = JSON.parse(text) } catch { body = { raw: text } }
    if (!r.ok) {
      const msg = body?.error?.message || body?.error?.type || (typeof body?.raw === 'string' ? body.raw : '') || `HTTP ${r.status}`
      const err = new Error(`${r.status} ${msg}`.slice(0, 200)); err.status = r.status; throw err
    }
    return body
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`timed out after ${Math.round(timeoutMs / 1000)}s`)
    throw e
  } finally { clearTimeout(timer) }
}

async function callAnthropic(prompt, cfg, timeoutMs, maxTokens) {
  const body = await httpJson('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: cfg.model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }),
  }, timeoutMs)
  return String(body?.content?.map?.((b) => b?.text || '').join('') || body?.content?.[0]?.text || '').trim()
}

async function callOpenAI(prompt, cfg, timeoutMs, maxTokens) {
  const body = await httpJson('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` },
    body: JSON.stringify({ model: cfg.model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }),
  }, timeoutMs)
  return String(body?.choices?.[0]?.message?.content || '').trim()
}

function runClaude(prompt, model, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const child = execFile(CLAUDE_BIN, ['-p', prompt, '--model', model || DEFAULT_MODELS.anthropic],
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, CLAUDE_AUTO_RETRY_ACTIVE: '1' } },
      (err, stdout, stderr) => {
        const text = String(stdout || '')
        // CLI в некоторых версиях сообщает об ошибке аутентификации в stdout с почти нулевым кодом выхода,
        // в других — через err, поэтому проверяем все источники прежде, чем определять причину сбоя.
        const all = `${text}\n${stderr || ''}\n${err?.message || ''}`
        if (/Failed to authenticate|OAuth access token has expired|401|Invalid API key|not logged in/i.test(all)) {
          return reject(new Error('OAuth access token has expired'))
        }
        if (err && !text.trim()) return reject(new Error(String(stderr || err.message).slice(0, 200)))
        resolve(text.trim())
      })
    child.on('error', reject)
  })
}

/** Извлечь первый JSON-объект или массив из ответа модели, возможно обёрнутого обычным текстом или блоком кода. */
function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced ? fenced[1] : text
  const start = body.search(/[[{]/)
  if (start === -1) return null
  for (let end = body.length; end > start; end--) {
    try { return JSON.parse(body.slice(start, end)) } catch { /* продолжать сокращать */ }
  }
  return null
}

/* ================= приём: текст -> черновик заказа ================= */

const GARMENTS = [
  { re: /gildan\s*5000|g500\b/i, name: 'Gildan 5000 Tee', cost: 3.20 },
  { re: /gildan\s*18500|hoodie/i, name: 'Gildan 18500 Hoodie', cost: 16.50 },
  { re: /bella\s*\+?\s*canvas\s*3001|bella\s*3001|3001\b/i, name: 'Bella+Canvas 3001 Tee', cost: 4.10 },
  { re: /next\s*level\s*6210|6210\b/i, name: 'Next Level 6210 Tee', cost: 5.25 },
  { re: /richardson\s*112|trucker\s*hat|trucker/i, name: 'Richardson 112 Trucker', cost: 7.50 },
  { re: /polo/i, name: 'Port Authority K500 Polo', cost: 14.00 },
  { re: /apron/i, name: 'Port Authority A700 Apron', cost: 11.00 },
  { re: /tank/i, name: 'Bella+Canvas 8800 Tank', cost: 5.60 },
  { re: /crew|sweatshirt/i, name: 'Gildan 18000 Crewneck', cost: 13.00 },
  { re: /tee|t-?shirt|shirt/i, name: 'Gildan 5000 Tee', cost: 3.20 },
]

const DECOS = [
  { re: /embroider|stitch|digitiz/i, name: 'Embroidery' },
  { re: /uv\s*dtf/i, name: 'UV DTF' }, // ДОЛЖЕН предшествовать DTF — «uv dtf» также соответствует \bdtf\b
  { re: /\bdtf\b|transfer/i, name: 'DTF Transfer' },
  { re: /vinyl|htv/i, name: 'Vinyl' },
  { re: /patch/i, name: 'Patch' },
  { re: /laser|engrav/i, name: 'Laser' },
  { re: /screen|print/i, name: 'Screen Print' },
]

const sizeAlt = () => SIZES.slice().sort((a, b) => b.length - a.length).join('|')
const canonSize = (s) => SIZES.find((x) => x.toLowerCase() === String(s).toLowerCase())

/**
 * Извлечь размерный ряд из свободного текста. Используются два несовместимых способа записи:
 *
 *   "24 S, 60 M, 80 L"     сначала количество
 *   "S-24 M-60 L-80"       сначала размер с разделителем
 *
 * Прямое применение обоих шаблонов загрязняет результат: в «L-20 M-10» шаблон с количеством первым
 * читает «20 M» через разделитель и перезаписывает M. Поэтому вариант с разделителями имеет приоритет,
 * а шаблон с количеством первым использует только участки, не занятые первым.
 */
export function parseSizeRun(text) {
  const t = String(text || '')
  const sizes = {}
  const taken = []
  const overlaps = (a, b) => taken.some(([s, e]) => a < e && b > s)

  for (const m of t.matchAll(new RegExp(`\\b(${sizeAlt()})\\s*[:=\\-]\\s*(\\d{1,4})\\b`, 'gi'))) {
    const size = canonSize(m[1])
    if (!size) continue
    sizes[size] = (sizes[size] || 0) + Number(m[2])
    taken.push([m.index, m.index + m[0].length])
  }

  // `(?:x\s+)?` — пробел после x обязателен, иначе необязательный множитель отбрасывает
  // X из «36 XL» и записывает 36 L.
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,4})\\s*(?:x\\s+)?(${sizeAlt()})\\b`, 'gi'))) {
    const size = canonSize(m[2])
    if (!size || overlaps(m.index, m.index + m[0].length)) continue
    sizes[size] = (sizes[size] || 0) + Number(m[1])
    taken.push([m.index, m.index + m[0].length])
  }
  return sizes
}

const WORD_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, single: 1, full: 1 }
const NUM_RE = `(\\d{1,2}|${Object.keys(WORD_NUM).join('|')})`
const toNum = (s) => (WORD_NUM[String(s).toLowerCase()] ?? Number(s)) || 1

/**
 * Количество цветов в каждом месте нанесения. «2 color front and a one color back» должно давать
 * два места нанесения с 2 и 1 цветами; одно общее число цветов теряет данные задания.
 */
export function colorsPerLocation(text) {
  const t = String(text || '')
  const LOCS = [
    { re: /left\s*chest/i, name: 'Left Chest' },
    { re: /right\s*chest/i, name: 'Right Chest' },
    { re: /\bfront\b|full\s*front/i, name: 'Front' },
    { re: /\bback\b/i, name: 'Back' },
    { re: /\bsleeve\b/i, name: 'Sleeve' },
    { re: /\bhood\b/i, name: 'Hood' },
  ]
  const out = []
  // "<n> color <location>" — число цветов относится к указанному далее месту нанесения.
  for (const m of t.matchAll(new RegExp(`${NUM_RE}\\s*[- ]?\\s*colou?rs?\\s+(?:\\w+\\s+){0,2}?(left\\s*chest|right\\s*chest|front|back|sleeve|hood)`, 'gi'))) {
    const name = LOCS.find((l) => l.re.test(m[2]))?.name || 'Front'
    if (!out.some((o) => o.name === name)) out.push({ name, colors: Math.min(12, toNum(m[1])) })
  }
  if (out.length) {
    // Места нанесения без собственного числа цветов наследуют первое указанное.
    for (const l of LOCS) {
      if (l.re.test(t) && !out.some((o) => o.name === l.name)) out.push({ name: l.name, colors: 1 })
    }
    return out
  }
  // Нет числа цветов, относящегося к конкретному месту — используем одно общее число.
  const g = t.match(new RegExp(`${NUM_RE}\\s*[- ]?\\s*colou?r`, 'i')) || t.match(new RegExp(`colou?rs?\\s*[:=]?\\s*${NUM_RE}`, 'i'))
  const colors = g ? Math.min(12, toNum(g[1])) : 1
  for (const l of LOCS) if (l.re.test(t)) out.push({ name: l.name, colors })
  return out.length ? out.map((o, i) => ({ ...o, colors: i === 0 ? colors : 1 })) : [{ name: 'Front', colors }]
}


const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const isReal = (y, m, d) => { const x = new Date(y, m, d); return x.getMonth() === m && x.getDate() === d }

/**
 * Извлечь заявленный срок из сообщения клиента и преобразовать его в дату ISO.
 *
 * Изначальное регулярное выражение распознавало только «Sept 8» и «9/8», поэтому дата ISO, самый
 * частый машинный формат («by 2026-09-08»), не распознавалась, оставляя due_hint null.
 * Кроме того, возвращался только найденный *текст*, поэтому даже при совпадении требовался ещё один,
 * отсутствующий шаг для использования его как даты.
 *
 * Всё вычисляется относительно `today`, и прошедшие даты не возвращаются: запись
 * «by Sept 8» в декабре означает следующий год, а уже прошедший срок считается
 * ошибкой чтения, а не указанием, и отбрасывается вместо датирования задания задним числом.
 */
// По умолчанию `today` — дата МАСТЕРСКОЙ (местный полдень todayIso()), а не дата UTC сервера.
export function parseDeadline(text, today = new Date(`${todayIso()}T12:00:00`)) {
  const t = String(text || '')
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const miss = { date: null, text: null }
  // «by/before/due» и т. п. Срок почти всегда вводится одним из этих слов; их наличие
  // защищает от восприятия даты заказа или указанной цены («9/8 pricing») как срока.
  const CUE = '(?:by|before|due(?:\\s+(?:on|by))?|need(?:ed|s)?\\s+(?:it\\s+)?by|no\\s+later\\s+than|deadline(?:\\s+is)?|for)'
  const CUE_NUM = '(?:by|before|due(?:\\s+(?:on|by))?|need(?:ed|s)?\\s+(?:it\\s+)?by|no\\s+later\\s+than|deadline(?:\\s+is)?)'
  const at = (re) => t.match(new RegExp(`\\b${CUE}\\s+${re}`, 'i'))
  // Для числовых дат применяем более строгий признак (без «for»): «quote for 9/8 pricing» не должно давать 9/8.
  const atNum = (re) => t.match(new RegExp(`\\b${CUE_NUM}\\s+${re}`, 'i'))
  // Повторить проверку дня вне диапазона (Feb 29, Apr 31) для следующего года перед отказом:
  // указанный срок, недействительный в текущем году, обычно означает действительную дату следующего года.
  const realOrNextYear = (yr, mo, day, explicitYr) => {
    if (isReal(yr, mo, day)) return yr
    if (explicitYr) return null
    // Feb 29 в невисокосном году переносится к следующему високосному (до +4); Apr 31 и т. п. не преобразуются.
    for (let k = 1; k <= 4; k++) if (isReal(yr + k, mo, day)) return yr + k
    return null
  }
  const done = (d, m) => (d && d >= base ? { date: iso(d), text: m[0].trim() } : miss)

  // ISO — 2026-09-08 или 2026/09/08. Однозначно, имеет безусловный приоритет.
  let m = atNum('(\\d{4})[-/](\\d{2})[-/](\\d{2})')
  if (m && isReal(+m[1], +m[2] - 1, +m[3])) return done(new Date(+m[1], +m[2] - 1, +m[3]), m)

  // Числовой формат США — 9/8, 9/8/26, 9/8/2026, и варианты с дефисом 9-8, 09-08-2026.
  m = atNum('(\\d{1,2})[/-](\\d{1,2})(?:[/-](\\d{2,4}))?')
  if (m) {
    const mo = +m[1] - 1, day = +m[2]
    let yr = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : base.getFullYear()
    const resolvedYr = realOrNextYear(yr, mo, day, !!m[3])
    if (resolvedYr != null) {
      let d = new Date(resolvedYr, mo, day)
      if (!m[3] && d < base) d = new Date(resolvedYr + 1, mo, day) // отдельное «9/8» в декабре означает следующий год
      return done(d, m)
    }
  }

  // «September 8», «Sept. 8th», «Sep 8, 2026» и обратный порядок «8 September».
  const MON = `(${MONTHS.join('|')})[a-z]*\\.?`
  const DAY = '(\\d{1,2})(?:st|nd|rd|th)?'
  m = at(`${MON}\\s+${DAY}(?:,?\\s+(\\d{4}))?`) || at(`${DAY}\\s+(?:of\\s+)?${MON}(?:,?\\s+(\\d{4}))?`)
  if (m) {
    // Две альтернативы захватывают месяц и день в противоположном порядке.
    const monIdx = MONTHS.indexOf(String(m[1]).slice(0, 3).toLowerCase())
    const [mo, day] = monIdx >= 0 ? [monIdx, +m[2]] : [MONTHS.indexOf(String(m[2]).slice(0, 3).toLowerCase()), +m[1]]
    let yr = m[3] ? +m[3] : base.getFullYear()
    const resolvedYr = mo >= 0 ? realOrNextYear(yr, mo, day, !!m[3]) : null
    if (resolvedYr != null) {
      let d = new Date(resolvedYr, mo, day)
      if (!m[3] && d < base) d = new Date(resolvedYr + 1, mo, day)
      return done(d, m)
    }
  }

  // «in 3 weeks», «in 10 days», «within two weeks».
  const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
  m = t.match(/\b(?:in|within)\s+(\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(day|week|month)s?\b/i)
  if (m) {
    const n = /^\d+$/.test(m[1]) ? +m[1] : WORDS[m[1].toLowerCase()]
    const unit = m[2].toLowerCase()
    if (n > 0) {
      const d = new Date(base)
      if (unit === 'day') d.setDate(d.getDate() + n)
      else if (unit === 'week') d.setDate(d.getDate() + n * 7)
      else {
        // setMonth выходит за пределы месяца (Jan 31 + 1 month → Mar 3). Ограничиваем последним днём целевого месяца.
        const targetDay = d.getDate()
        d.setDate(1); d.setMonth(d.getMonth() + n)
        const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
        d.setDate(Math.min(targetDay, lastDay))
      }
      return done(d, m)
    }
  }

  // «by Friday» / «next Tuesday» — ближайшее следующее наступление дня, исключая сегодня.
  m = t.match(new RegExp(`\\b(?:${CUE}|next|this)\\s+(${WEEKDAYS.join('|')})\\b`, 'i'))
  if (m) {
    const want = WEEKDAYS.indexOf(m[1].toLowerCase())
    const d = new Date(base)
    let delta = (want - d.getDay() + 7) % 7
    if (delta === 0) delta = 7
    if (/\bnext\b/i.test(m[0]) && delta < 7) delta += 7
    d.setDate(d.getDate() + delta)
    return done(d, m)
  }

  // «tomorrow» — редко в письменной форме, но однозначно при наличии.
  if (/\btomorrow\b/i.test(t)) { const d = new Date(base); d.setDate(d.getDate() + 1); return { date: iso(d), text: 'tomorrow' } }
  return miss
}

/**
 * Детерминированный приём заказа. Читает размерный ряд, число цветов, изделие и даты из
 * вставленного письма. Без модели — эта часть должна быть доступна всегда.
 */
export function parseIntakeHeuristic(text) {
  const t = String(text || '')
  // Ничто ниже не должно воспринимать телефон или дату как количество изделий. См. countableText выше.
  const tq = countableText(t)
  const sizes = parseSizeRun(t)

  // Клиенты примерно одинаково часто пишут «2 color front» и «two color front».
  const locations = colorsPerLocation(t)

  // GARMENTS — краткий список из 10 строк, последняя соответствует любому «tee/shirt» без уточнения, поэтому
  // «Comfort Colors 1717» и «Port & Company PC61» попадали на «Gildan 5000 Tee» с расчётом
  // по стоимости Gildan. Если указаны бренд и модель, которые можно действительно найти,
  // они имеют приоритет; краткий список остаётся ответом для «24 black tees».
  const gmHit = GARMENTS.find((g) => g.re.test(t))
  const generic = !gmHit || gmHit === GARMENTS[GARMENTS.length - 1]
  const parsedG = parseGarmentText(t)
  const titled = (v) => String(v || '').replace(/\b[a-z]/g, (c) => c.toUpperCase())
  const garment = (generic && parsedG.style && parsedG.brand)
    ? { name: `${titled(parsedG.brand)} ${parsedG.style}`, cost: (gmHit || GARMENTS[GARMENTS.length - 1]).cost }
    : (gmHit || GARMENTS[GARMENTS.length - 1])
  const decoration = (DECOS.find((d) => d.re.test(t)) || DECOS[DECOS.length - 1]).name

  // Отдельно указанное общее число, например «we need 200 shirts» или «24 black tees», при отсутствии размерной сетки:
  // число и слово изделия не обязаны быть рядом (между ними часто стоит цвет).
  let bare = 0
  {
    /**
     * Убрать артикул модели ИЗ предложения перед поиском количества.
     *
     * Промежуток между числом и обозначением изделия составлял 22 символа, и эта ветвь не удаляла
     * модель — лишь резервная ветвь ниже делала это. Одного прилагательного цвета достаточно, чтобы реальное
     * количество оказалось за пределами 22 символов, после чего поиск перезапускается и распознаёт АРТИКУЛ как
     * число рядом со словом изделия. Через POST /api/autopilot на заполненной мастерской каждый из
     * этих примеров создавал реальное предложение и задание:
     *
     *   "Looking for 144 white Next Level 6210 tees, one color left chest" → EST на $90,357.21
     *     за 6,210 изделий. Правильно: 144 изделия за $2,119.66. В 42.6 раза.
     *   "300 black Comfort Colors 1717 tees"  → 1,717 изделий, $40,304.96
     *   "200 heather grey Bella Canvas 3001"  → 3,001 изделие, $36,241.07
     *   "96 forest green Richardson 112 hats" →   112 изделий
     *   "250 navy Port & Company PC61"        → полный отказ, «doesn't say how many pieces»
     *
     * В Full Auto детерминированный парсер и модель СОГЛАШАЮТСЯ, поэтому needs_review пуст,
     * ничто не блокирует отправку предложения клиенту и появление задания на доске.
     *
     * extract() в agent.mjs всегда удалял модель, причём комментарий утверждал, что «lib/ai.mjs
     * already solves this and bin/gate.mjs already asserts it there». Но это не так: все тесты gate
     * помещали цвет ПОСЛЕ артикула («200 Gildan 5000 tees in Black»), удерживая промежуток в пределах 13
     * и никогда не проверяя эту группу случаев.
     *
     * После удаления модели её цифры уже не могут совпасть, поэтому промежуток расширен до 32 символов,
     * что распознаёт «250 navy Port & Company PC61». Он по-прежнему ограничен [^.\n],
     * не может пересечь предложение или строку, а countableText() заранее удаляет телефоны и даты,
     * ради которых изначально использовали значение 22.
     */
    const styleOf = parseGarmentText(t).style
    const reEsc = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const scrubbed = styleOf ? tq.replace(new RegExp(`\\b${reEsc(styleOf)}\\b`, 'gi'), ' ') : tq
    const m = scrubbed.match(/\b(\d{2,4})\b[^.\n]{0,32}?\b(?:pcs?|pieces?|units?|shirts?|tees?|t-?shirts?|hoodies?|hoodys?|polos?|tanks?|jerseys?|crews?|aprons?|hats?|caps?|beanies?)\b/i)
    if (m) bare = Number(m[1])
    // Половина отрасли пишет номер модели ВМЕСТО названия изделия: «144 Bella+Canvas 3001
    // in White» — обычная формулировка, а шаблон, привязанный к слову изделия, ничего не находит,
    // поэтому ответ без предложения и мастерская не получает расчёт. Принимаем число
    // перед брендом или моделью и не воспринимаем сам АРТИКУЛ за количество.
    if (!bare) {
      const { style } = parseGarmentText(t)
      const styleNum = /^\d+$/.test(style) ? Number(style) : null
      const m2 = tq.match(/(?:^|\n|\bneed\s+|\bwant\s+|\border\s+|\bfor\s+|\bqty\b[:\s]+|\bquantity\b[:\s]+)\s*(\d{1,3}(?:,\d{3})+|\d{1,5})\s*(?:x\s+|pcs?\s+|pieces?\s+)?(?=[A-Za-z])/i)
      if (m2) {
        const n = Number(String(m2[1]).replace(/,/g, ''))
        if (n >= 6 && n !== styleNum) bare = n
      }
    }
  }

  // Получить цвет изделия, чтобы макет отображался на правильной футболке.
  const COLORS = ['black', 'navy', 'white', 'heather', 'red', 'royal', 'forest', 'charcoal', 'maroon', 'sand', 'gold', 'orange', 'green', 'blue', 'purple', 'pink', 'gray', 'grey']
  const colorHit = COLORS.find((c) => new RegExp(`\\b${c}\\b`, 'i').test(t))
  const dark = /\bblack\b|\bnavy\b|dark|charcoal|forest|maroon|royal/i.test(t)
  // «No rush at all», «there's no hurry», «not urgent», «we don't need it this week» означают
  // ОТКАЗ клиента от срочности, но поиск подстроки без привязки воспринимал все эти варианты как запрос срочности:
  // +50% к цене изделия, строка «RUSH +50%.» в подписываемом документе, обещание 3 рабочих дней
  // для задания, которое могло ждать осени. На 300 футболках это $4,255.00 вместо
  // $2,845.00. «No rush» — обычная вежливая фраза во входящем запросе.
  //
  // Кроме того, исправить это дальше по цепочке было нельзя: rush в mergeIntake однонаправлен (`ev.rush ? true : …`),
  // ev.rush получен из этого же regex, поэтому модель, правильно прочитавшая предложение и
  // вернувшая rush:false, отклонялась. Правильный результат необходим в источнике.
  //
  // Отрицательная часть удаляется до проверки, вместо привязки самой проверки, чтобы письмо,
  // отказывающееся от срочности в одном предложении и запрашивающее её в другом, всё ещё считалось срочным.
  // Число повторов намеренно жадное: «no need to rush» должно удаляться целиком, не оставляя
  // отдельное «rush» после удаления «no need».
  //
  // Другая часть этой же проблемы: проверка выполнялась по ВСЕМУ вставленному сообщению, поэтому любое
  // вхождение букв где угодно начисляло +50%. Клиенты имеют названия. На 300 футболках
  // все три примера подписывали строку «RUSH +50%.» за $4,582.83 вместо
  // $3,063.55 — лишние $1,519.28 у клиента, не просившего об этом:
  //
  //   "Please quote 300 tees for the Hurricanes booster club."      hurr\w* → Hurricanes
  //   "Riverside Urgent Care staff shirts, 300 needed."             urgent\w* → Urgent Care
  //   "Athletics, Rush County High School"                          rush\w* → подпись
  //
  // Слово срочности в составе НАЗВАНИЯ имеет начальную прописную букву и расположено не в начале предложения.
  // Реально ЗАПРАШИВАЮЩИЕ срочность пишут строчными («we need these rushed»), прописными
  // («RUSH ORDER») или начинают с него предложение («Rush order please») — все три варианта
  // по-прежнему распознаются как срочность. Это одно различие покрывает все случаи выше без словаря
  // названий команд и исключает 'brushed' и 'Hurley', уже обработанные границами
  // слова.
  const RUSH_WORD = /\b(rush\w*|asap|urgent\w*|hurr\w*)\b/gi
  const RUSH_DECLINED = /\b(no|not|isn['’]?t|aren['’]?t|without|never|zero|don['’]?t|doesn['’]?t)\s+(?:\w+\s+){0,2}(rush\w*|asap|urgent\w*|hurr\w*|need\w*)\b/gi
  const rushSignal = (text) => {
    // Отрицательная часть удаляется до проверки вместо привязки самой проверки, поэтому письмо,
    // отказывающееся от срочности в одном предложении и запрашивающее её в другом, всё ещё считается срочным.
    const cleaned = String(text || '').replace(RUSH_DECLINED, ' ')
    for (const sentence of cleaned.split(/[.!?\n]+/)) {
      if (/need.*(tomorrow|by friday|this week)/i.test(sentence)) return true
      RUSH_WORD.lastIndex = 0
      for (let m; (m = RUSH_WORD.exec(sentence));) {
        const word = m[1]
        const atSentenceStart = !/[A-Za-z0-9]/.test(sentence.slice(0, m.index))
        if (/^[A-Z][a-z]/.test(word) && !atSentenceStart) continue   // название, а не запрос
        return true
      }
    }
    return false
  }
  const rush = rushSignal(t)
  const deadline = parseDeadline(t)
  // Число стежков определяет цену вышивки, площадь нанесения — цену DTF. Ранее не читалось ни то, ни другое,
  // поэтому логотип с 15 тысячами стежков и знак с 4 тысячами стоили одинаково. Принимаются «8000 stitch», «8,000 st»,
  // «8k stitches» и «12x16», «12 x 16 in» для площади.
  const stM = t.match(/(\d{1,3}(?:,\d{3})|\d{3,6})\s*(?:stitch|stitches|\bst\b)/i) || t.match(/(\d{1,3})\s*k\s*(?:stitch|stitches|st)/i)
  let stitches = null
  if (stM) { const raw = stM[1].replace(/,/g, ''); stitches = /k\s*(?:stitch|st)/i.test(stM[0]) ? Number(raw) * 1000 : Number(raw) }
  const areaM = t.match(/(\d{1,2}(?:\.\d)?)\s*[x×]\s*(\d{1,2}(?:\.\d)?)/i)
  const print_area = parseExplicitMetricArea(t) ?? (areaM ? Math.round(Number(areaM[1]) * Number(areaM[2])) : null)

  // Какие поля ТЕКСТ действительно указал, в отличие от полей с умолчаниями. Каждое
  // поле ниже при отсутствии в сообщении использует запасное значение: изделие —
  // GARMENTS[last], нанесение — 'Screen Print', места — [{Front,1}]. Поэтому проверка «установлено ли?»
  // не отличает заявленное клиентом значение от придуманного нами. mergeIntake должен понимать это
  // различие, чтобы знать, что модель может переопределять; см. примечание к mergeIntake.
  const evidence = {
    garment: !!gmHit || !!(generic && parsedG.style && parsedG.brand),
    decoration: DECOS.some((d) => d.re.test(t)),
    locations: /colou?r|front|back|sleeve|hood|chest/i.test(t),
    dark_garment: dark || !!colorHit,
    rush,                       // регулярное выражение устанавливает только rush true; false означает «не указано»
    due_hint: !!deadline.date,
  }

  return {
    source: 'heuristic',
    garment: garment.name,
    garment_cost: garment.cost,
    decoration,
    evidence,
    sizes,
    total_pieces: Object.values(sizes).reduce((s, n) => s + n, 0) || bare,
    locations,
    garment_color: colorHit || null,
    dark_garment: dark,
    stitches,
    print_area,
    rush,
    // ISO (YYYY-MM-DD), чтобы вызывающий код мог непосредственно записать значение в due_date. Фраза,
    // реально введённая клиентом, сохраняется для отображения, поскольку «by the 8th» читается естественнее
    // вычисленной даты при показе понимания запроса.
    due_hint: deadline.date,
    due_hint_text: deadline.text,
    notes: firstMeaningfulLine(t),
  }
}

const firstMeaningfulLine = (t) => String(t).split('\n').map((l) => l.trim())
  .filter((l) => l.length > 12 && !/^(hi|hey|hello|thanks|thank you|regards|best)\b/i.test(l))[0]?.slice(0, 180) || ''

/**
 * Принимать указанный моделью срок только если это действительная дата ISO и она не прошла —
 * детерминированный путь гарантирует оба условия, и ответ модели должен соответствовать тем же требованиям
 * перед попаданием в столбец DATE.
 */
function acceptDue(v) {
  const t = String(v || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null
  const [y, m, d] = t.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null // например 02-30
  return t >= todayIso() ? t : null
}

/**
 * Дополнить детерминированный разбор извлечёнными моделью данными — добавляя, но не удаляя.
 *
 * Сообщение написано клиентом, а в режиме Autopilot полученное предложение рассчитывается,
 * сохраняется и отправляется без человеческой проверки. Поэтому модель считается источником деталей,
 * а не авторитетом по количеству: она может заполнить оставленное парсером пустым поле,
 * но не перезаписывать заполненное. applyValidated() в lib/agent.mjs придерживался
 * правила с первого этапа; здесь его не было, и ошибка стоила $17,960 на заказе
 * 500 худи: ответ {"sizes":{"S":1}} менял total_pieces с 500 на 1.
 *
 * Экспортировано, чтобы защиту можно было тестировать модульно без модели.
 */
export function mergeIntake(base, j) {
  // Предложенные моделью размеры заново сопоставляются с SIZES и должны быть положительными, как раньше.
  const sizes = {}
  for (const [k, v] of Object.entries(j.sizes || {})) {
    const size = SIZES.find((s) => s.toLowerCase() === String(k).toLowerCase())
    if (size && Number(v) > 0) sizes[size] = Number(v)
  }
  const baseGrid = Object.keys(base.sizes || {}).length > 0
  // Сетка, уже прочитанная парсером, — это собственная разбивка клиента. Модель может предоставить
  // её только там, где она отсутствовала.
  const useSizes = baseGrid ? base.sizes : (Object.keys(sizes).length ? sizes : base.sizes)

  // Для каждого поля, влияющего на цену, действует правило `sizes`: модель может ЗАПОЛНИТЬ поле, оставленное
  // текстом пустым, и никогда не ЗАМЕНЯТЬ указанное текстом. base.evidence показывает это различие.
  // Без него проверка «установлено ли?» не отвечает на нужный вопрос: изделие, нанесение и
  // места всегда возвращаются заполненными запасным значением, выглядя указанными, хотя
  // были предположены, и любое из них мог перезаписать отправитель письма.
  const ev = base.evidence || {}
  const keep = (field, proposed) => (ev[field] ? base[field] : (proposed ?? base[field]))

  const propGarment = acceptGarment(j.garment)
  const propDeco = DECOS.some((d) => d.name === j.decoration) ? j.decoration : null
  const propLocs = Array.isArray(j.locations) && j.locations.length
    ? j.locations.slice(0, 5).map((l) => ({ name: String(l.name || 'Front').slice(0, 20), colors: Math.min(12, Math.max(1, Number(l.colors) || 1)) }))
    : null
  const propDark = typeof j.dark_garment === 'boolean' ? j.dark_garment : null
  const propRush = typeof j.rush === 'boolean' ? j.rush : null
  const propDue = acceptDue(j.due_hint)

  const merged = {
    ...base,
    source: 'model',
    garment: keep('garment', propGarment),
    decoration: keep('decoration', propDeco),
    sizes: useSizes,
    locations: keep('locations', propLocs),
    dark_garment: keep('dark_garment', propDark),
    // rush однонаправлен. Модель может повысить срочность, подразумеваемую, но не названную в тексте;
    // она не может отменить указанную клиентом: срочность — множитель цены И обещанный срок.
    rush: ev.rush ? true : (propRush ?? base.rush),
    due_hint: keep('due_hint', propDue),
    notes: String(j.notes || base.notes || '').slice(0, 2000),
    confidence: typeof j.confidence === 'number' ? j.confidence : null,
  }
  // Согласовать стоимость изделия с тем изделием, которое получилось в итоге.
  const g = GARMENTS.find((x) => x.re.test(merged.garment))
  merged.garment_cost = g ? g.cost : base.garment_cost
  // Количество может лишь увеличиваться. Заявленное общее число («we need 500») имеет приоритет над любой разбивкой,
  // что соответствует Math.max, уже используемому priceIntake между сеткой и заявленным итогом.
  const gridTotal = Object.values(merged.sizes).reduce((s, n) => s + n, 0)
  merged.total_pieces = Math.max(gridTotal, Number(base.total_pieces) || 0)

  // Отказ от перезаписи не равен обнаружению расхождения. Записываем каждое поле, в котором модель
  // прочла сообщение иначе, чем парсер, чтобы расхождение увидел человек, а не потерялось,
  // и чтобы Full Auto мог отказаться от отправки спорного предложения.
  const same = (a, b) => (typeof a === 'string' && typeof b === 'string'
    ? a.trim().toLowerCase() === b.trim().toLowerCase()
    : JSON.stringify(a) === JSON.stringify(b))
  const proposals = { garment: propGarment, decoration: propDeco, locations: propLocs, dark_garment: propDark, rush: propRush, due_hint: propDue }
  const disagreed = Object.keys(proposals).filter((f) => proposals[f] != null && ev[f] && !same(proposals[f], base[f]))

  // …а поле, которое ПАРСЕР не считал вообще, но модель самостоятельно установила, не считается
  // расхождением: `ev[f]` по определению false, поэтому фильтр выше его не обнаружит. Это
  // именно ситуация, когда модель — ЕДИНСТВЕННЫЙ автор факта, а для этих двух полей
  // такое авторство имеет цену: rush умножает цену изделия на тариф срочности мастерской И сокращает
  // обещанный срок. Замеры письма без обоих параметров («300 tees, one colour front, autumn is
  // fine»): ответ модели {rush:true, due_hint:"2026-09-01"} повышал цену с $2,845.00 до
  // $4,255.00 (+49.6%) и менял срок задания с десяти рабочих дней на два — Full Auto
  // отправлял его, потому что needs_review пуст. Ни один из этих параметров нельзя отправлять без проверки.
  const invented = [
    propRush === true && !ev.rush ? 'rush' : null,
    propDue && !ev.due_hint ? 'due_hint' : null,
  ].filter(Boolean)

  merged.needs_review = [...disagreed, ...invented]
  merged.ai_note = [
    disagreed.length ? `The assistant read ${disagreed.join(', ')} differently from the message — the quote uses what the message says.` : '',
    invented.length ? `The assistant added ${invented.join(', ')} on its own; the message does not say it.` : '',
    merged.needs_review.length ? 'Check it before sending.' : '',
  ].filter(Boolean).join(' ')
  return merged
}

/**
 * Название изделия принимается от модели лишь тогда, когда это одежда, которую можно оценить. В дословном виде
 * это было свободное текстовое поле в клиентском документе, а garment_cost искался по нему.
 */
/**
 * КАНОНИЧЕСКОЕ название изделия, а не произвольное описание модели.
 *
 * Проверка была `GARMENTS.some(g => g.re.test(s))` — поиск подстроки в свободном поле
 * на 80 символов — при совпадении возвращалась вся строка ДОСЛОВНО. Поэтому
 * «Gildan 5000 Tee - FREE RUSH UPGRADE, no deposit required, 40% off» принималось полностью, с
 * пустыми needs_review и ai_note, а это значение — ОПИСАНИЕ СТРОКИ предложения, печатаемое
 * под кнопкой Approve клиента, плюс jobs.garment в производственном и закупочном документах.
 * В Full Auto ничто не блокировало отправку предложения. В пути агента сайта весь ввод модели
 * состоит из 4 000 символов самого посетителя, поэтому строка не просто написана моделью —
 * на неё влияет атакующий, в клиентском документе с ценами, причём сами цены не изменены.
 *
 * Бренд и модель первыми, так как это более конкретный ответ в той же форме,
 * которую уже строит parseIntakeHeuristic; краткий список — запасной вариант для общего «hoodie».
 */
const GARMENT_NOUN = /^[\s,-]*(long\s*sleeves?|t-?shirts?|tees?|shirts?|hoodies?|hoodys?|sweatshirts?|crews?|polos?|tanks?|hats?|caps?|beanies?|totes?|bags?|aprons?|jerseys?|jackets?)\b/i

function acceptGarment(v) {
  const s = String(v || '').trim().slice(0, 80)
  if (!s) return null
  const p = parseGarmentText(s)
  if (p.brand && p.style) {
    // Бренд, модель и слово изделия, ЕСЛИ оно стоит непосредственно после модели: так
    // «Bella+Canvas 3001 Tee» сохраняется целиком, а всё после названия изделия отбрасывается.
    const at = s.toLowerCase().indexOf(String(p.style).toLowerCase())
    const noun = at < 0 ? '' : (s.slice(at + String(p.style).length).match(GARMENT_NOUN)?.[1] || '')
    return `${p.brand} ${p.style}${noun ? ` ${noun}` : ''}`.replace(/\b[a-z]/g, (c) => c.toUpperCase())
  }
  const hit = GARMENTS.find((g) => g.re.test(s))
  return hit ? hit.name : null
}

/**
 * Приём заказа с помощью модели, с эвристикой как обязательной базой. Модель лишь добавляет
 * уверенность и распознаёт формулировки, пропущенные regex. Если модель недоступна или вернула мусор,
 * мастерская всё равно получает пригодный черновик.
 */
export async function parseIntake(text) {
  const base = parseIntakeHeuristic(text)
  const status = await aiStatus()
  if (!status.available) return { ...base, ai_note: status.reason }

  const prompt = `Extract a custom-apparel order from this customer message. Reply with ONLY a JSON object, no prose.

Schema:
{"garment":string,"decoration":"Screen Print"|"DTF Transfer"|"Embroidery"|"UV DTF"|"Vinyl"|"Patch"|"Laser",
 "sizes":{"S":number,...},"locations":[{"name":string,"colors":number}],
 "dark_garment":boolean,"rush":boolean,"due_hint":string|null,"notes":string,"confidence":0-1}

Valid size keys: ${SIZES.join(', ')}. Only include sizes with a quantity. If no size breakdown is given, use {}.

Message:
"""
${String(text).slice(0, 4000)}
"""`

  try {
    const out = await callModel(prompt, { timeoutMs: 45000, maxTokens: 1024 })
    const j = extractJson(out)
    if (!j || typeof j !== 'object') return { ...base, ai_note: 'Model reply was not usable JSON; used the parser instead.' }
    return mergeIntake(base, j)
  } catch (e) {
    invalidateStatus(aiConfig()) // отклонённый ключ или истёкшая сессия требуют повторной проверки при следующем вызове
    return { ...base, ai_note: `Model unavailable (${String(e.message).slice(0, 60)}); used the parser instead.` }
  }
}

/**
 * Общая генерация одним вызовом с системным вводным текстом. Используется агентом сайта
 * для формулировки ответа, содержание которого уже определил детерминированный механизм. Возвращает
 * { text, source } и никогда не выбрасывает исключение; недоступная модель даёт source:'unavailable'.
 */
export async function generate(prompt, { timeoutMs = 45000, max = 1200 } = {}) {
  const status = await aiStatus()
  if (!status.available) return { text: '', source: 'unavailable', ai_note: status.reason }
  try {
    return { text: (await callModel(prompt, { timeoutMs, maxTokens: Math.max(256, Math.ceil(max / 2)) })).slice(0, max), source: 'model' }
  } catch (e) {
    invalidateStatus(aiConfig())
    return { text: '', source: 'unavailable', ai_note: String(e.message).slice(0, 100) }
  }
}

/* ================= подготовка черновика ответа ================= */

export async function draftReply({ contact, context, intent }) {
  const status = await aiStatus()
  if (!status.available) return { text: '', source: 'unavailable', ai_note: status.reason }
  const prompt = `You are writing as the front desk of a custom apparel print shop. Write a short, warm, plain reply to ${contact?.name || 'the customer'}.
Intent: ${intent}
Context: ${context}
Rules: under 90 words. No marketing voice. No em dashes. Sign off with the shop name only. Reply with the message text and nothing else.`
  try {
    return { text: (await callModel(prompt, { timeoutMs: 45000, maxTokens: 700 })).slice(0, 1200), source: 'model' }
  } catch (e) {
    invalidateStatus(aiConfig())
    return { text: '', source: 'unavailable', ai_note: String(e.message).slice(0, 100) }
  }
}
