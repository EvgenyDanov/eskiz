import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {tablerDeskSprite} from '../lib/tabler-desk-sprites.mjs'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const basedir='third-party/tabler-icons/'
const manifest=JSON.parse(read(basedir+'manifest.json'))
const sha=s=>createHash('sha256').update(s).digest('hex')
const compact=s=>s.trim().replace(/\s+/g,' ')
const symbols=s=>new Map([...s.matchAll(/<symbol id="i-([a-z0-9-]+)"([^>]*)>([\s\S]*?)<\/symbol>/g)].map(([,id,attributes,body])=>[id,{attributes,body:compact(body)}]))
const main=symbols(read('public/index.html'))
test('Локальные SVG Tabler совпадают с закреплёнными исходниками и MIT лицензией',()=>{
 assert.equal(manifest.tag,'v3.64.0')
 assert.equal(manifest.commit,'e5a9efbccc476fb83f452c45afd5e40da2a77fdc')
 assert.equal(sha(read(basedir+'LICENSE')),manifest.licenseSha256)
 assert.equal(main.size,Object.keys(manifest.aliases).length)
 assert.deepEqual(new Set(Object.values(manifest.aliases)),new Set(Object.keys(manifest.sources)))
 assert.equal(readdirSync(new URL('../'+basedir+'icons/outline/',import.meta.url)).length,Object.keys(manifest.sources).length)
 for(const [alias,name] of Object.entries(manifest.aliases)){
  const source=manifest.sources[name],raw=read(basedir+source.path)
  assert.equal(sha(raw),source.sha256,name)
  assert.match(raw,/viewBox="0 0 24 24"/);assert.match(raw,/stroke="currentColor"/);assert.match(raw,/stroke-width="2"/)
  const inner=compact(raw.match(/<svg\b[^>]*>([\s\S]*?)<\/svg>/)[1])
  assert.equal(main.get(alias).body,inner,alias)
  assert.match(main.get(alias).attributes,/viewBox="0 0 24 24"/)
  assert.match(main.get(alias).attributes,/stroke="currentColor"/)
  assert.doesNotMatch(inner,/<(?:script|style|foreignObject|use|image)\b|\bon\w+\s*=|url\(/i)
 }
})
test('Изолированные рабочие места используют только локальные подмножества тех же символов',()=>{
 for(const kind of ['worker','custom']){
  const sprite=tablerDeskSprite(kind), subset=symbols(sprite)
  assert.ok(subset.size>0);assert.match(sprite,/hidden aria-hidden="true" focusable="false"/)
  const script=read('public/'+(kind==='worker'?'worker-assets':'custom-workspace')+'/desk.js')
  const literal=[...script.matchAll(/deskIcon\('([a-z0-9-]+)'\)/g)].map(m=>m[1])
  for(const name of [...literal,...(kind==='worker'?['tasks','profile','logout']:['invoices','cart','quarantine','handoff','tasks','new-contact','customers','new-order','orders','bin','warehouse','profile'])])assert.ok(subset.has(name),kind+': '+name)

  for(const [id,symbol] of subset)assert.deepEqual(symbol,main.get(id))
 }
 assert.equal(tablerDeskSprite('unknown'),'')
})
