import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {customerTemplate} from '../lib/customer-language.mjs'
import {STARTER_AUTOMATIONS,localizedStarter,localizedStarterEmail} from '../lib/automations.mjs'
const keys=value=>[...String(value||'').matchAll(/\{\{\w+\}\}/g)].map(v=>v[0]).sort()
test('only byte-identical built-in email templates are translated and placeholders are unchanged',()=>{
 const previous=process.env.PSC_CUSTOMER_LANGUAGE
 try{
  const defaults=readFileSync(new URL('../lib/db.mjs',import.meta.url),'utf8')
  const originals=[...defaults.matchAll(/^\s*(email_template_\w+): '((?:\\.|[^'\\])*)',/gm)].map(m=>JSON.parse('"'+m[2].replaceAll('"','\\"')+'"'))
  assert.equal(originals.length,6)
  for(const original of originals){process.env.PSC_CUSTOMER_LANGUAGE='en';assert.equal(customerTemplate(original),original);process.env.PSC_CUSTOMER_LANGUAGE='ru';const russian=customerTemplate(original);assert.notEqual(russian,original);assert.match(russian,/Здравствуйте/);assert.deepEqual(keys(russian),keys(original));assert.equal(customerTemplate(original+' Custom'),original+' Custom')}
 }finally{if(previous===undefined)delete process.env.PSC_CUSTOMER_LANGUAGE;else process.env.PSC_CUSTOMER_LANGUAGE=previous}
})
test('new Russian starter automation text preserves all triggers, conditions, parameters, actions and user placeholders',()=>{
 for(const source of STARTER_AUTOMATIONS){
  assert.equal(localizedStarter(source,'en'),source);const russian=localizedStarter(source,'ru');assert.notEqual(russian.name,source.name);assert.match(russian.name,/\p{Script=Cyrillic}/u)
  assert.equal(russian.trigger,source.trigger);assert.deepEqual(russian.params,source.params);assert.deepEqual(russian.conditions,source.conditions);assert.deepEqual(russian.actions.map(a=>a.key),source.actions.map(a=>a.key))
  for(let i=0;i<source.actions.length;i++)for(const [field,val] of Object.entries(source.actions[i].config||{})){const result=russian.actions[i].config[field];if(['subject','body'].includes(field)){assert.deepEqual(keys(result),keys(val));assert.match(result,/\p{Script=Cyrillic}/u)}else assert.deepEqual(result,val)}
 }
 const custom={name:'Custom rule',trigger:'invoice.paid',actions:[{key:'email.customer',config:{body:'User-supplied English text'}}]};assert.equal(localizedStarter(custom,'ru'),custom)
})

test('unchanged shipped automation emails follow the current customer language after a language change',()=>{
 for(const source of STARTER_AUTOMATIONS){
  const en=source.actions.find(a=>a.key==='email.customer')?.config
  if(!en)continue
  const ru=localizedStarter(source,'ru').actions.find(a=>a.key==='email.customer').config
  assert.deepEqual(localizedStarterEmail(en,'ru'),ru)
  assert.deepEqual(localizedStarterEmail(ru,'en'),en)
  for(const modified of [{...en,subject:'Custom '+en.subject},{...ru,body:ru.body+' Custom'}]){assert.equal(localizedStarterEmail(modified,'ru'),modified);assert.equal(localizedStarterEmail(modified,'en'),modified)}
 }
})
