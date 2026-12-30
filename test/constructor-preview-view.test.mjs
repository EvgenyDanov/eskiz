import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {initLanguage} from '../public/js/i18n.js'
import {setShopFormat} from '../public/js/core.js'
import {canPreviewConstructor,constructorPreviewMarkup,renderConstructorPreview} from '../public/js/views/constructor-preview.js'
import {previewConstructorManifest} from '../lib/constructor-manifest-preview.mjs'
const fetcher=async path=>{try {const body=readFileSync(new URL('../public'+path,import.meta.url),'utf8');return{ok:true,text:async()=>body}}catch{return{ok:false,text:async()=>''}}}
const label='labs-custom-merch-ru'
const raw=readFileSync(new URL('./fixtures/constructor-manifest-v1.synthetic.json',import.meta.url))
const known=readFileSync(new URL('./fixtures/constructor-manifest-v1-known.synthetic.json',import.meta.url))

test('role gate, explicit source, file picker and preview only actions',async()=>{
  await initLanguage({language:'ru',fetcher})
  assert.equal(canPreviewConstructor({can_manage:true}),true);assert.equal(canPreviewConstructor({can_manage:false}),false);assert.equal(canPreviewConstructor({can_manage:true,single_tenant:true}),false)
  const html=constructorPreviewMarkup()
  assert.match(html,/Заявка из конструктора/)
  assert.match(html,/id="cmp-source" list="cmp-source-examples"/)
  assert.doesNotMatch(html,/id="cmp-source"[^>]+value=/)
  assert.match(html,/id="cmp-preview" disabled/)
  assert.match(html,/Заказ, клиент, коммерческое предложение, оплата и складское движение не создаются/)
})
test('partial source pricing, precise size breakdown and body/menu colour distinction do not imply any Eskiz price',async()=>{
  setShopFormat({currency:'USD',locale:'ru-RU',timezone:'Europe/Moscow'})
  const incomplete=renderConstructorPreview(previewConstructorManifest(raw,label),label)
  assert.match(incomplete,/Итог не рассчитан полностью/)
  assert.match(incomplete,/Рассчитано только нанесение/)
  assert.match(incomplete,/В манифесте нет разбивки по размерам/)
  assert.match(incomplete,/2\s990[,.]00\s₽/)
  const complete=renderConstructorPreview(previewConstructorManifest(known,label),label)
  assert.match(complete,/Артикул цвета поставщика/)
  assert.match(complete,/TEST-ART-55/)
  assert.match(complete,/#ffffff/)
  assert.match(complete,/Цвет в меню \(для отображения\)/)
  assert.match(complete,/#00aadd/)
  assert.match(complete,/Нанесение включено в стоимость изделия/)
  assert.match(complete,/5\s000[,.]00\s₽/)
  assert.doesNotMatch(complete,/\$5,000/)
  assert.match(complete,/не цена ЭСКИЗ/)
  assert.doesNotMatch(complete,/<a\b|<img\b|<button\b|<iframe\b/)
})
test('escaped source values and strict read-only response guard',async()=>{
  await initLanguage({language:'en',fetcher})
  const result=previewConstructorManifest(raw,label)
  result.items[0].product_name='<img src=x onerror=alert(1)>'
  result.items[0].source_document.archive_relative_reference='https://outside.test/private" onclick="alert(1)'
  result.items[0].appearance.body_hex='red; background:url(https://outside.test)'
  const html=renderConstructorPreview(result,label)
  assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.match(html,/Source price only/)
  assert.doesNotMatch(html,/<(?:img|a|iframe)\b|<[^>]+\s(?:href|src)=\"|background:url/)
  assert.throws(()=>renderConstructorPreview(result,'other'),/invalid_constructor_preview/)
  assert.throws(()=>renderConstructorPreview({...result,can_import:true},label),/invalid_constructor_preview/)
  assert.throws(()=>renderConstructorPreview({...result,summary:{...result.summary,eskiz_price:0}},label),/invalid_constructor_preview/)
})
