import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createTranslator, parseLanguageIni, initLanguage } from '../public/js/i18n.js'
import { enumText, enumHtml } from '../public/js/shared/display-labels.js'
import { statusOptions } from '../public/js/shared/job-status.js'
import { gateText } from '../public/js/views/run-next.js'
globalThis.window ??= {addEventListener(){}}
const {taskLabel} = await import('../public/js/views/production.js')

const read = language => parseLanguageIni(readFileSync(new URL('../public/lang/'+language+'/display-labels.ini', import.meta.url), 'utf8'))
const english = read('en'), russian = read('ru')
const translator = language => createTranslator({language, messages: language==='ru'?russian:english, english})
const fetcher=async path=>{try{return {ok:true,text:async()=>readFileSync(new URL('../public'+path,import.meta.url),'utf8')}}catch{return {ok:false}}}

test('canonical presentation labels translate, while unknown and hostile values remain intact and safely escaped',()=>{
 for(const language of ['en','ru']){
  const tr=translator(language)
  assert.equal(enumText('job-stage','qc','qc',tr.t),language==='ru'?'Контроль качества':'QC')
  assert.equal(enumText('job-stage','prepress','prepress',tr.t),language==='ru'?'Допечатная подготовка':'Prepress')
  assert.equal(enumText('decoration','Screen Print','Screen Print',tr.t),language==='ru'?'Шелкография':'Screen Print')
  assert.equal(enumText('opportunity-source','estimate','estimate',tr.t),language==='ru'?'КП':'Estimate')
  assert.equal(enumText('decoration','Acme Custom Art','Acme Custom Art',tr.t),'Acme Custom Art')
  assert.equal(enumHtml('job-stage','__proto__','<custom>',tr.t),'&lt;custom&gt;')
  assert.equal(enumText('toString','constructor','raw',tr.t),'raw')
 }
})

test('real dictionary translated next steps do not change route/action, stored job status IDs or custom task labels',async()=>{
 const stage={key:'qc',label:'QC'},custom={id:17,name:'<Personal QC>',stage:'qc'},job={stage:'qc',shop_status:custom}
 for(const language of ['ru','en']){
  await initLanguage({language,fetcher})
  const text=statusOptions([stage],[custom],job)
  assert.match(text,/value="stage:qc"/);assert.match(text,/value="status:17" selected/);assert.match(text,/&lt;Personal QC&gt;/)
  assert(text.includes(language==='ru'?'Контроль качества':'QC'))
  assert.equal(gateText('On the press. Move it to QC when it is printed'),language==='ru'?'В печати. После завершения переведите заказ на контроль качества.':'On the press. Move it to QC when it is printed')
  assert.equal(gateText('Unknown custom label'),'Unknown custom label')
  const builtin={title:'Print',department:'Screen printing',stage:'production',template_name:'Screen printing'}
  assert.notEqual(taskLabel(builtin),'');assert.equal(taskLabel({...builtin,template_name:'Custom'}),'Print')
  assert.equal(taskLabel({...builtin,title:'Personal task'}),'Personal task')
 }
})
