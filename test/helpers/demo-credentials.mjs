import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Адрес демо-пользователя берётся из созданного CLI файла, а не дублируется в тестах. */
export function readDemoEmail(destination) {
  const email = readFileSync(join(destination, 'LOGIN.txt'), 'utf8').match(/^Email: (.+)$/m)?.[1]?.trim()
  assert.ok(email && email.endsWith('.test'), 'Expected a fictional demo account address')
  return email
}
