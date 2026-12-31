import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { parcelEditor, parcelError } from '../public/js/shared/shipping-parcel.js'
import { createTranslator, parseLanguageIni } from '../public/js/i18n.js'

const read=(path)=>readFileSync(new URL(path,import.meta.url),'utf8')
const english=parseLanguageIni(read('../public/lang/en/shared-extra.ini'))
const russian=parseLanguageIni(read('../public/lang/ru/shared-extra.ini'))
const source=read('../public/js/shared/shipping-labels.js').replace(/^import[^\n]+\n/gm,'').replace('export async function ','async function ')
const escape=(s)=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')

test('shipping dialog uses the selected dictionary for actual rate and tracking cards, escapes provider text, and does not change endpoints or buy labels',async()=>{
 for(const language of ['ru','en']){
  const translator=createTranslator({language,english,messages:language==='ru'?russian:english})
  const calls=[]
  const element={isConnected:true,dataset:{},innerHTML:'',querySelector:()=>null,querySelectorAll:()=>[]}
  const data={setup:{connected:true,ship_from_ready:true,manager:true,key_mode:'test',parcel_default:{}},ship_to:{},can_buy:true,labels:[{id:7,status:'bought',carrier:'Test <Carrier>',service:'Sample',test:true,box:1,parcel:{weight_oz:16,length:10,width:5,height:2},price_cents:100,currency:'USD',tracking_code:'ABC',tracking:{status:'delivered',events:[{message:'<unsafe>'}]}},{id:8,status:'rated',box:2,rates:[{id:'one',carrier:'Test',service:'Sample',price_cents:100,currency:'USD',days:2,cheapest:true}],messages:[],parcel:{weight_oz:16,length:10,width:5,height:2}}]}
  const context=vm.createContext({coreOnlyUI:()=>false,...translator,parcelEditor,parcelError,getLanguage:()=>language,localizeErrorMessage:x=>x,api:{get:async(path)=>{calls.push(path);return data},post:()=>assert.fail('unexpected external action')},esc:escape,shopLocale:()=>language==='ru'?'ru-RU':'en-US',fmtDate:x=>x,Intl})
  vm.runInContext(source+'\nglobalThis.mount=mountLabels;',context)
  await context.mount(element,{jobId:42})
  assert.deepEqual(calls,['/api/production/jobs/42/labels'])
  for(const key of ['shipping','status-delivered','test-sample','test-tag','cheapest','days.other']) {
   const entry=key.startsWith('days.')?translator.tp('shared-extra.shipping-labels.days',2,{one:'{count} day',other:'{count} days'}):translator.th('shared-extra.shipping-labels.'+key)
   assert.ok(element.innerHTML.includes(entry),key+': '+entry)
  }
  assert.ok(element.innerHTML.includes('&lt;unsafe&gt;'))
  assert.ok(element.innerHTML.includes('data-label="7"'))
  assert.ok(element.innerHTML.includes('data-buy="8"'))
  assert.ok(element.innerHTML.includes(language==='ru'?'25,4 × 12,7 × 5,08 см':'10 × 5 × 2 in'))
  assert.ok(element.innerHTML.includes(language==='ru'?'0,454 кг':'1 lb'))
 }
})
