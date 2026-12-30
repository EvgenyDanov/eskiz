import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultArtSizeUnit, convertArtSizeValue, displayedArtSize } from '../public/js/shared/art-size-units.js'

test('locale or interface language can choose metric while US English keeps inches',()=>{
  assert.equal(defaultArtSizeUnit({locale:'ru-RU',language:'en'}),'cm')
  assert.equal(defaultArtSizeUnit({locale:'en-US',language:'ru'}),'cm')
  assert.equal(defaultArtSizeUnit({locale:'en-US',language:'en'}),'in')
})
test('explicit sizes keep physical dimensions while switching cm, mm and inches',()=>{
  assert.equal(convertArtSizeValue('10','in','cm'),'25.4')
  assert.equal(convertArtSizeValue('25.4','cm','mm'),'254')
  assert.equal(convertArtSizeValue('254','mm','in'),'10')
  assert.equal(convertArtSizeValue('','cm','mm'),'')
  assert.equal(convertArtSizeValue('12.500','cm','cm'),'12.500')
  assert.equal(convertArtSizeValue('not a size','cm','in'),'not a size')
  assert.equal(convertArtSizeValue('99','unknown','in'),'99')
  const original=3.14159265358979, converted=convertArtSizeValue(String(original),'in','cm')
  assert.ok(Math.abs(Number(convertArtSizeValue(converted,'cm','in'))-original)<1e-12)
})
test('legacy inch records are displayed metrically without altering their stored values or explicit mm/cm records',()=>{
  const saved={width:10,height:12,units:'in'}, metric={locale:'ru-RU',language:'ru'}
  assert.deepEqual(displayedArtSize(saved,metric),{width:'25.4',height:'30.48',units:'cm'})
  assert.deepEqual(saved,{width:10,height:12,units:'in'})
  assert.deepEqual(displayedArtSize({width:200,height:300,units:'mm'},metric),{width:200,height:300,units:'mm'})
  assert.deepEqual(displayedArtSize(saved,{locale:'en-US',language:'en'}),saved)
})

import { readFileSync } from 'node:fs'
import { initLanguage } from '../public/js/i18n.js'
import { setShopFormat } from '../public/js/core.js'
import { artProductionContent } from '../public/js/art-production.js'
const fetchDictionaryFile = async path => {
  try { const content=readFileSync(new URL('../public'+path,import.meta.url),'utf8');return {ok:true,text:async()=>content} }
  catch { return {ok:false,text:async()=>''} }
}
test('actual technical release view converts an old inch size to cm in Russian and keeps stored specs and custom text',async()=>{
  const specs={method:'Screen Print',print_width:10,print_height:12,units:'in',ink_notes:'<safe user notes>'}
  const data={appearance:{approved:true,status:'approved',version:1},technical_ready:true,release:{reviewed_at:'2026-01-02T00:00:00Z',reviewed_by:'Test reviewer',specs},source_files:[],production_files:[]}
  const draft={method:'Screen Print',print_width:'',print_height:'',units:'cm',notes:'',source:[],production:[],files:{}}
  setShopFormat({currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow'})
  await initLanguage({language:'ru',fetcher:fetchDictionaryFile})
  const ru=artProductionContent(data,draft,true,1)
  assert.match(ru,/25,4 × 30,48 см/)
  assert.match(ru,/Проверенная ширина/)
  assert.match(ru,/&lt;safe user notes&gt;/)
  assert.equal(specs.units,'in');assert.equal(specs.print_width,10)
  setShopFormat({currency:'USD',locale:'en-US',timezone:'America/New_York'})
  await initLanguage({language:'en',fetcher:fetchDictionaryFile})
  const en=artProductionContent(data,{...draft,units:'in'},true,1)
  assert.match(en,/10 × 12 in/);assert.match(en,/Reviewed width/)
})
