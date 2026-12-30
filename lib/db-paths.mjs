import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export const NEW_DB_NAME = 'eskiz.db'
export const LEGACY_DB_NAME = 'printshop.db'

// Ничего не создаём и не переименовываем: явно заданное нестандартное имя — это выбор оператора.
export function resolveDatabasePath(requestedPath, { restoring = false } = {}) {
  if (basename(requestedPath) !== NEW_DB_NAME) return requestedPath
  const legacy = join(dirname(requestedPath), LEGACY_DB_NAME)
  const modernExists = existsSync(requestedPath)
  const legacyExists = existsSync(legacy)
  if (modernExists && legacyExists) {
    const error = new Error(`Both ${requestedPath} and ${legacy} exist. Refusing to guess which database is active. Preserve both and select the correct database explicitly or move the unused copy aside.`)
    error.code = 'ambiguous_database_path'
    throw error
  }
  if (modernExists) return requestedPath
  if (legacyExists) return legacy
  // Не создаём пустую БД, если единственное свидетельство прежней БД — её журналы.
  const journals = (p) => ['-wal', '-shm', '-journal'].filter((suffix) => existsSync(p + suffix))
  const modernJournals = journals(requestedPath), legacyJournals = journals(legacy)
  if (restoring && modernJournals.length && legacyJournals.length) {
    const error = new Error(`Both ${requestedPath} and ${legacy} have remaining journals. Refusing to guess which database was active.`)
    error.code = 'ambiguous_database_path'
    throw error
  }
  if (restoring && legacyJournals.length) return legacy
  if (restoring && modernJournals.length) return requestedPath
  const sidecar = modernJournals.length ? requestedPath + modernJournals[0] : legacyJournals.length ? legacy + legacyJournals[0] : null
  if (sidecar) {
    const error = new Error(`Database file is missing but ${sidecar} exists. Restore the database from a snapshot before starting.`)
    error.code = 'database_sidecar_without_main'
    throw error
  }
  return requestedPath
}

// Учитываем журналы при проверке потерянного управляющего реестра и при регистрации новой мастерской.
export function hasShopDatabase(dir) {
  return [NEW_DB_NAME, LEGACY_DB_NAME].some((name) =>
    ['', '-wal', '-shm', '-journal'].some((suffix) => existsSync(join(dir, name + suffix))))
}
