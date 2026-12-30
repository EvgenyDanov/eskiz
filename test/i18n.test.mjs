import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {LANGUAGE_MODULES, parseLanguageIni, interpolate, createTranslator, preferredLanguage, fetchDictionary, initLanguage, getLanguage, requestLanguageChange} from '../public/js/i18n.js'

const en = parseLanguageIni(readFileSync(new URL('../public/lang/en.ini',import.meta.url),'utf8'))
const ru = parseLanguageIni(readFileSync(new URL('../public/lang/ru.ini',import.meta.url),'utf8'))

test('оболочка: согласованные RU/EN ключи и параметры; русский по умолчанию', () => {
  assert.deepEqual(Object.keys(ru).sort(),Object.keys(en).sort())
  const params = value => [...value.matchAll(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g)].map(m=>m[1]).sort()
  for (const key of Object.keys(en)) assert.deepEqual(params(ru[key]),params(en[key]),key)
  assert.equal(preferredLanguage(()=>null),'ru')
  assert.equal(preferredLanguage(()=>'en'),'en')
  assert.equal(preferredLanguage(()=>'../../secret'),'ru')
  assert.equal(preferredLanguage(()=>{throw Error('Storage disabled')}),'ru')
  const tr = createTranslator({language:'ru',messages:ru,english:en})
  assert.equal(tr.t('nav.home','Home'),'Главная')
  assert.equal(tr.t('nav.estimates','Estimates'),'Предложения')
  assert.equal(tr.t('nav.jobs','Jobs'),'Заказы')
  assert.equal(tr.t('shell.new','New'),'Создать')
})

test('INI: UTF-8 BOM, CRLF, равенства, специальные символы, дубликаты и секции', () => {
  const values = parseLanguageIni('\uFEFF; note\r\n[IGNORED]\r\nignored=skip\r\n[LANG]\r\n# test\r\nkey.text=Привет = мир\\nНовая строка\\t\\\\\\=\r\n')
  assert.equal(values['key.text'],'Привет = мир\nНовая строка\t\\=')
  assert.equal(values.ignored,undefined)
  assert.equal(Object.getPrototypeOf(values),null)
  assert.throws(()=>parseLanguageIni('[LANG]\nkey=abc\nkey=def'),/duplicate/i)
  assert.throws(()=>parseLanguageIni('[LANG]\n=abc'),/invalid/i)
  assert.throws(()=>parseLanguageIni('[LANG]\nkey= '),/empty/i)
  assert.throws(()=>parseLanguageIni('[LANG]\na=b\n[LANG]\nc=d'),/duplicate/i)
  assert.throws(()=>parseLanguageIni('[OTHER]\nkey=value'),/missing/i)
})

test('пропуск/ошибка русской подписи, подстановки plain/HTML и отсутствие повторной подстановки', () => {
  const tr=createTranslator({language:'ru',messages:{'example.one':'Привет, {name}! {absent}'},english:{'example.two':'Hello {name}', 'example.html':'<b>{name}</b>'}})
  const name='<img src=x onerror=alert(1)> & " {absent}'
  assert.equal(tr.t('example.two','Other',{name:'Sam'}),'Hello Sam')
  assert.equal(tr.t('not.present','Fallback',{name}),'Fallback')
  assert.equal(tr.t('missing.key'),'missing.key')
  assert.equal(tr.t('example.one','Hi',{name}),'Привет, '+name+'! {absent}')
  assert.equal(tr.th('example.html','Fallback',{name}), '&lt;b&gt;&lt;img src=x onerror=alert(1)&gt; &amp; &quot; {absent}&lt;/b&gt;')
  assert.equal(interpolate('{name}',Object.create({name:'not own'})),'{name}')
  assert.equal(interpolate('{count}',{count:0}),'0')
})

test('формы русского числа и резервная английская форма считаются в правильной локали', () => {
  const tr = createTranslator({language:'ru',messages:ru,english:en})
  const fallback={one:'{count} day',other:'{count} days'}
  for(const [count,ending] of [[1,'день'],[2,'дня'],[5,'дней'],[11,'дней'],[21,'день'],[22,'дня']])
    assert.match(tr.tp('shell.trial_remaining',count,fallback),new RegExp(count+' '+ending+'$'))
  const missing = createTranslator({language:'ru',messages:{},english:{'x.one':'{count} item','x.other':'{count} items'}})
  assert.equal(missing.tp('x',21,{one:'1',other:'many'}),'21 items')
  const msg = createTranslator({language:'ru',messages:{'z.other':'{count} {name}'},english:en})
  assert.equal(msg.tph('z',5,'fallback',{name:'<x>'}),'5 &lt;x&gt;')
})

test('изолированный модуль, namespace, повреждение и токен языка', async () => {
  const calls=[]
  const fetcher=async path=>{
    calls.push(path)
    const files={
      '/lang/ru.ini':'[LANG]\nnav.home=Главная',
      '/lang/ru/auth.ini':'[LANG]\nauth.test=Вход',
      '/lang/ru/board.ini':'[LANG]\nnav.home=подмена',
      '/lang/ru/estimates.ini':'[LANG]\nestimates.invalid=bad\nestimates.invalid=duplicate',
    }
    const value=files[path]
    return {ok:value!=null,text:async()=>value}
  }
  const dict=await fetchDictionary('ru',fetcher)
  assert.equal(dict['nav.home'],'Главная')
  assert.equal(dict['auth.test'],'Вход')
  assert.equal(dict['estimates.invalid'],undefined)
  assert.deepEqual(calls, ['/lang/ru.ini',...LANGUAGE_MODULES.map(name=>'/lang/ru/'+name+'.ini')])
  await assert.rejects(fetchDictionary('../private',fetcher),/Unsupported/)
})

test('при отказе загрузки ru сохраняется рабочий EN fallback', async () => {
  const mock=async path=>({ok:path==='/lang/en.ini',text:async()=> '[LANG]\nnav.home=Home'})
  const result=await initLanguage({language:'ru',fetcher:mock})
  assert.deepEqual(result,{language:'en',requested:'ru',loaded:false})
  assert.equal(getLanguage(),'en')
  const ok=await initLanguage({language:'ru',fetcher:async path=>({ok:path==='/lang/ru.ini',text:async()=> '[LANG]\nnav.home=Главная'})})
  assert.equal(ok.language,'ru')
})

test('смена языка: отмена не трогает ввод, route, storage и reload; ошибки сохранения/загрузки не перезагружают', async () => {
  let draft='не сохранён', hash='#/estimates/new?shop=test', stored='ru'
  const calls=[]
  const controls={language:'ru',confirm:()=>false,prepare:async lang=>calls.push('prepare:'+lang),persist:lang=>{calls.push('save:'+lang);stored=lang;return true},reload:()=>calls.push('reload:'+hash)}
  assert.equal(await requestLanguageChange('en',controls),'cancelled')
  assert.deepEqual(calls,[])
  assert.equal(draft,'не сохранён')
  assert.equal(hash,'#/estimates/new?shop=test')
  assert.equal(stored,'ru')
  assert.equal(await requestLanguageChange('ru',controls),'unchanged')
  assert.equal(await requestLanguageChange('unknown',controls),'unchanged')
  assert.equal(await requestLanguageChange('en',{...controls,confirm:()=>true,prepare:async()=>{throw Error('offline')}}),'unavailable')
  assert.equal(await requestLanguageChange('en',{...controls,confirm:()=>true,persist:()=>false}),'storage-denied')
  assert.equal(stored,'ru')
  assert.equal(await requestLanguageChange('en',{...controls,confirm:()=>true}),'reloading')
  assert.equal(stored,'en')
  assert.equal(hash,'#/estimates/new?shop=test')
  assert.deepEqual(calls,['prepare:en','prepare:en','save:en','reload:#/estimates/new?shop=test'])
})

test('имеющиеся модульные INI-файлы зарегистрированы, имеют парные ключи и параметры', () => {
  const bases = ['en','ru'].map(lang => new URL('../public/lang/'+lang+'/',import.meta.url))
  const names = new Set(bases.flatMap(url=>readdirSync(url).filter(n=>n.endsWith('.ini')).map(n=>n.slice(0,-4))))
  const params = value => [...value.matchAll(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g)].map(m=>m[1]).sort()
  for (const name of names) {
    assert.ok(LANGUAGE_MODULES.includes(name),'Unregistered language module '+name)
    const [e,r] = bases.map(base => parseLanguageIni(readFileSync(new URL(name+'.ini',base),'utf8')))
    assert.deepEqual(Object.keys(r).sort(),Object.keys(e).sort(),name)
    for (const key of Object.keys(e)) {
      assert.ok(key.startsWith(name+'.'),'Wrong namespace: '+key)
      assert.ok(!Object.hasOwn(en,key),'Duplicate shell key: '+key)
      assert.deepEqual(params(r[key]),params(e[key]),key)
    }
  }
})
