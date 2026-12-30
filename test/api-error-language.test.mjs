import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseLanguageIni, createTranslator } from '../public/js/i18n.js'

const read = lang => parseLanguageIni(readFileSync(new URL('../public/lang/' + lang + '/api-errors.ini', import.meta.url), 'utf8'))
const english = read('en')
const russian = read('ru')

test('fixed API errors have matching Russian and English message keys', () => {
  assert.deepEqual(Object.keys(russian).sort(), Object.keys(english).sort())
  assert.ok(Object.keys(russian).length >= 200)
  assert.ok(Object.values(russian).every(value => /[А-Яа-яЁё]/.test(value)))
})

test('fixed error text is localized for presentation only, unknown text is untouched', () => {
  const ru = createTranslator({language:'ru', messages:russian, english})
  const en = createTranslator({language:'en', messages:english, english})
  const raw = new Error('Customer not found')
  raw.data = {error:raw.message, code:'not_found'}
  assert.equal(ru.localizeErrorMessage(raw.message), 'Клиент не найден.')
  assert.equal(en.localizeErrorMessage(raw.message), raw.message)
  assert.equal(raw.message, 'Customer not found')
  assert.equal(raw.data.error, 'Customer not found')
  assert.equal(ru.localizeErrorMessage('Customer not found in custom customer field'), 'Customer not found in custom customer field')
  assert.equal(ru.localizeErrorMessage('Такое сообщение уже на русском'), 'Такое сообщение уже на русском')
  const dynamic = 'Someone else saved this quote while you had it open. Reload to see their changes, then make yours again — nothing of theirs was overwritten.'
  assert.match(ru.localizeErrorMessage(dynamic), /Другой сотрудник/)
})
