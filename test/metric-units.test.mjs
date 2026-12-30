import test from 'node:test'
import assert from 'node:assert/strict'
import { parseExplicitMetricArea, measurementMode, unitsFor, lengthToDisplay, lengthFromDisplay, areaToDisplay, areaFromDisplay, rateToDisplay, rateFromDisplay, weightToDisplay, weightFromDisplay } from '../public/js/shared/units.js'
import { gangSheetLayout, gangSheetPrice } from '../public/js/shared/dtftrim.js'
import { dtfMatrix } from '../public/js/shared/pricing.js'
import { parseLanguageIni } from '../public/js/i18n.js'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('RU language or locale selects metric and imperial English remains canonical',()=>{
  assert.equal(measurementMode({locale:'ru-RU',language:'en'}),'metric')
  assert.equal(measurementMode({locale:'en-US',language:'ru'}),'metric')
  assert.equal(measurementMode({locale:'en-US',language:'en'}),'imperial')
  const U=unitsFor({locale:'ru-RU',language:'ru'})
  assert.equal(U.input(22),'55.88');assert.equal(U.unit(),'см');assert.equal(U.input(16,'area'),'103.2256')
  assert.equal(U.read('55.88','length',22),22);assert.equal(U.read('25,4'),10)
  assert.equal(U.read('','length',10),'');assert.equal(U.input(null),'')
  assert.equal(U.read(U.input('0.035','areaRate'),'areaRate','0.035'),'0.035')
  assert.equal(U.read(U.input('0.95','linearRate'),'linearRate','0.95'),'0.95')
  for(const x of [0,.0254,.25,.5,1,4,10,12.25,22,64,100,240]){
    assert.equal(lengthFromDisplay(lengthToDisplay(x,'metric'),'metric'),x)
    assert.equal(areaFromDisplay(areaToDisplay(x,'metric'),'metric'),x)
    assert.equal(weightFromDisplay(weightToDisplay(x,'metric'),'metric'),x)
  }
  for(const kind of ['linearRate','areaRate'])for(const x of [0,.005,.035,.95,10,250]){
    assert.equal(rateFromDisplay(rateToDisplay(x,'metric',kind),'metric',kind),x)
  }
  assert.equal(unitsFor({locale:'ru-RU',language:'en'}).number(10),'25,4');assert.equal(unitsFor({locale:'en-US',language:'ru'}).number(10),'25.4');
  const en=unitsFor({locale:'en-US',language:'en'});assert.equal(en.input(22),'22');assert.equal(en.unit(),'in');assert.equal(en.read('22'),22)
})
test('same canonical gang-sheet and DTF price matrix after metric form round-trip',()=>{
  const U=unitsFor({locale:'ru-RU',language:'ru'})
  const dimensions={pieceW:10,pieceH:12,qty:48,sheetWidth:22,gap:.25}
  const converted=Object.fromEntries(Object.entries(dimensions).map(([k,v])=>[k,k==='qty'?v:U.read(U.input(v))]))
  const orig=gangSheetLayout(dimensions), actual=gangSheetLayout(converted)
  assert.deepEqual(actual,orig)
  const rate=.95, minimum=10
  assert.equal(gangSheetPrice(actual.lengthIn,U.read(U.input(rate,'linearRate'),'linearRate'),minimum),gangSheetPrice(orig.lengthIn,rate,minimum))
  const areaRate=.035
  assert.deepEqual(dtfMatrix({pricePerSqIn:U.read(U.input(areaRate,'areaRate'),'areaRate')}),dtfMatrix({pricePerSqIn:areaRate}))
})
test('new metric translation keys are complete EN/RU with identical placeholders',()=>{
  const dict=lang=>parseLanguageIni(readFileSync(new URL('../public/lang/'+lang+'/units.ini',import.meta.url),'utf8'))
  const en=dict('en'),ru=dict('ru')
  assert.deepEqual(Object.keys(en).sort(),Object.keys(ru).sort())
  for(const key of Object.keys(en)){assert.match(ru[key],/[А-Яа-яЁё]/);assert.deepEqual([...en[key].matchAll(/{(w+)}/g)].map(m=>m[1]).sort(),[...ru[key].matchAll(/{(w+)}/g)].map(m=>m[1]).sort(),key)}
})

test('explicit cm or mm area conversion preserves unstated legacy inputs',()=>{
 const expected=areaFromDisplay(1200,'metric')
 for(const t of ['30×40 cm','30x40 см','300 мм × 400 мм','30 см x 400 мм','30,0 х 40,0 см','Print 30 cm × 40 cm'])assert.equal(parseExplicitMetricArea(t),expected,t)
 for(const t of ['12x16','12x16 in','30 см x 40','arbitrary text'])assert.equal(parseExplicitMetricArea(t),null,t)
})

test('actual quote intake and onboarding read explicit metric text into canonical fields without changing unqualified quote input',()=>{
  const temp=mkdtempSync(join(tmpdir(),'eskiz-metric-parser-'))
  try{
    const code=[
      "import assert from 'node:assert/strict'",
      "import {parseIntakeHeuristic} from './lib/ai.mjs'",
      "import {parseShopProfile} from './lib/onboarding.mjs'",
      "import {setSetting} from './lib/db.mjs'",
      "import {areaFromDisplay,rateFromDisplay} from './public/js/shared/units.js'",
      "setSetting('locale','ru-RU');setSetting('currency','RUB')",
      "const expected=areaFromDisplay(1200,'metric')",
      "for(const t of ['30×40 см','300 мм × 400 мм','30 cm × 40 cm','30 см x 400 мм'])assert.equal(parseIntakeHeuristic('48 DTF shirts '+t).print_area,expected,t)",
      "assert.equal(parseIntakeHeuristic('48 DTF shirts 12x16').print_area,192)",
      "const profile=parseShopProfile('DTF рулон шириной 55,88 см, 1000 ₽/пог. м')",
      "assert.equal(Number(profile.settings.dtf_sheet_width),22);assert.equal(Number(profile.settings.dtf_price_per_inch),rateFromDisplay(1000,'metric','linearRate'));assert(profile.applied.some(x=>x.includes('см')))",
      "setSetting('locale','en-US');setSetting('currency','USD')",
      "const old=parseShopProfile('DTF on a 22 inch roll at a dollar an inch');assert.equal(Number(old.settings.dtf_sheet_width),22);assert.equal(Number(old.settings.dtf_price_per_inch),1)"
    ].join('\n')
    const run=spawnSync(process.execPath,['--no-warnings','--input-type=module','-e',code],{cwd:new URL('..',import.meta.url),encoding:'utf8',env:{...process.env,PSC_DB:join(temp,'eskiz.db'),PSC_CONTROL_DB:join(temp,'control.db'),PSC_AUTH:'0',PSC_DEMO:'1'},timeout:20000})
    assert.equal(run.status,0,run.stderr)
  }finally{rmSync(temp,{recursive:true,force:true})}
})
