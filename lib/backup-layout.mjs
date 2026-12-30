// Validation of the standard Eskiz data layout, independent of server startup/migrations.
// Entries use logical paths relative to DATA_ROOT; the source can be flat or mirrored.
import {DatabaseSync} from 'node:sqlite'
import {lstatSync} from 'node:fs'

const tenantFile=/^tenants\/([^/]+)\/(?:eskiz|printshop)\.db$/
const normalized=s=>s.replaceAll('\\','/')
const failure=message=>{throw Error('Backup layout: '+message)}
function read(path,fn){
 const st=lstatSync(path);if(!st.isFile()||st.size<100)failure('database is missing, empty or not a regular file')
 const db=new DatabaseSync(path,{readOnly:true});try{db.exec('PRAGMA busy_timeout=5000');return fn(db)}finally{db.close()}
}
const tables=db=>new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name))
export function backupRegistry(entries){
 const files=entries.map(x=>({...x,rel:normalized(x.rel)}))
 const control=files.find(x=>x.rel==='control.db')
 const registry=control?read(control.path,db=>{
  if(!tables(db).has('tenants'))return null
  const rows=db.prepare('SELECT id,slug FROM tenants ORDER BY id').all()
  if(rows.some(r=>!Number.isSafeInteger(r.id)||r.id<=0||typeof r.slug!=='string'||! /^[a-z0-9][a-z0-9-]{0,127}$/.test(r.slug)))failure('registry has an invalid organization identity')
  if(new Set(rows.map(r=>r.slug)).size!==rows.length)failure('registry organization names are not unique')
  return rows.map(({id,slug})=>({id,slug}))
 }):null
 const tenantFiles=files.filter(x=>tenantFile.test(x.rel))
 // Explicit legacy or generic test/single-database archives without a registry
 // are still supported. A recognizable actual Eskiz tenant without its registry isn't.
 if(registry===null){
  for(const entry of tenantFiles)if(read(entry.path,db=>{const t=tables(db);return ['contacts','jobs','settings'].every(k=>t.has(k))}))failure('organization database exists but the standard control registry is absent')
  return null
 }
 const expected=new Set(registry.map(r=>r.slug))
 for(const slug of expected){
  const found=tenantFiles.filter(x=>tenantFile.exec(x.rel)[1]===slug)
  if(found.length!==1)failure('expected exactly one database for registered organization '+slug)
  if(!read(found[0].path,db=>{const t=tables(db);return ['contacts','jobs','settings'].every(k=>t.has(k))}))failure('registered organization database has no Eskiz business schema: '+slug)
 }
 if(tenantFiles.some(x=>!expected.has(tenantFile.exec(x.rel)[1])))failure('organization database without matching registry entry')
 return registry
}
export function localAssetNames(entries){
 const names=new Set()
 for(const {path} of entries){
  for(const name of read(path,db=>{
    if(!tables(db).has('art_assets'))return []
    return db.prepare('SELECT DISTINCT filename FROM art_assets').all().map(r=>r.filename)
  })){
   if(typeof name!=='string'||! /^[A-Za-z0-9][A-Za-z0-9._-]{0,240}$/.test(name)||name.includes('..'))failure('invalid local artwork filename')
   names.add(name)
  }
 }
 return [...names].sort()
}
