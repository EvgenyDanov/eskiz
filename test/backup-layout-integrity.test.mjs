import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync,readdirSync,existsSync,utimesSync,copyFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
const repo=resolve(import.meta.dirname,'..')
const node=(args)=>spawnSync(process.execPath,['--no-warnings',...args],{cwd:repo,encoding:'utf8'})
const shell=(command,args,options={})=>spawnSync(command,args,{encoding:'utf8',...options})
const must=r=>{assert.equal(r.status,0,r.stderr+r.stdout);return r.stdout}
const db=(file,sql)=>{const d=new DatabaseSync(file);try{d.exec(sql)}finally{d.close()}}
const schema="CREATE TABLE contacts(id INTEGER PRIMARY KEY,name TEXT);CREATE TABLE jobs(id INTEGER PRIMARY KEY);CREATE TABLE settings(key TEXT,value TEXT);CREATE TABLE art_assets(filename TEXT);"
function fixture(fn){
 const root=mkdtempSync(join(tmpdir(),'eskiz-layout-backup-'))
 try{
  const data=join(root,'data'),backups=join(root,'backups'),bin=join(root,'bin'),app=join(root,'app'),out=join(root,'snapshot'),restore=join(root,'restored')
  for(const p of [data,backups,bin,join(app,'bin'),join(data,'tenants','alpha'),join(data,'tenants','beta'),join(data,'uploads'),restore])mkdirSync(p,{recursive:true})
  const control=join(data,'control.db'),a=join(data,'tenants','alpha','eskiz.db'),b=join(data,'tenants','beta','printshop.db')
  db(control,"CREATE TABLE tenants(id INTEGER PRIMARY KEY,slug TEXT UNIQUE);INSERT INTO tenants VALUES(1,'alpha'),(2,'beta');")
  db(a,schema+"INSERT INTO contacts VALUES(1,'A');INSERT INTO art_assets VALUES('a.svg');")
  db(b,schema+"INSERT INTO contacts VALUES(1,'B');INSERT INTO art_assets VALUES('b.svg');")
  db(join(data,'eskiz.db'),"CREATE TABLE settings(key TEXT,value TEXT)")
  writeFileSync(join(data,'uploads','a.svg'),'A bytes');writeFileSync(join(data,'uploads','b.svg'),'B bytes')
  writeFileSync(join(data,'uploads','unreferenced.png'),'Extra artwork must also be archived')
  const old=join(backups,'20000101-030000.tar.gz');writeFileSync(old,'older verified synthetic archive');const past=new Date(Date.now()-60*864e5);utimesSync(old,past,past)
  const sqlite=must(shell('sh',['-c','command -v sqlite3'])).trim(),tar=must(shell('sh',['-c','command -v tar'])).trim()
  const env={...process.env,PATH:bin+':'+process.env.PATH,DATA_ROOT:data,BACKUP_ROOT:backups,KEEP_DAYS:'30',APP_DIR:app,PSC_BACKUP_GDRIVE_REFRESH_TOKEN:'',PSC_BACKUP_GDRIVE_CLIENT_ID:'',PSC_BACKUP_GDRIVE_CLIENT_SECRET:''}
  const run=()=>shell('bash',[join(repo,'deploy/backup.sh')],{env})
  const snapshot=()=>node(['bin/snapshot.mjs',data,out])
  const apply=(source,extra=[])=>node(['bin/restore.mjs',source,'--data-root',restore,'--yes',...extra])
  const failNightly=()=>{const r=run();assert.equal(r.status,1,r.stderr+r.stdout);assert.match(r.stderr,/not pruning old backups/);assert.deepEqual(readdirSync(backups),['20000101-030000.tar.gz']);assert.equal(readFileSync(old,'utf8'),'older verified synthetic archive');return r}
  const publish=()=>{must(run());const names=readdirSync(backups);assert.equal(names.length,1);const stamp=names[0].replace(/\.tar\.gz$/,'');const unpack=join(root,'unpacked');mkdirSync(unpack);must(shell(tar,['-xzf',join(backups,names[0]),'-C',unpack]));return join(unpack,stamp)}
  fn({root,data,backups,bin,app,out,restore,control,a,b,sqlite,tar,run,snapshot,apply,failNightly,publish})
 }finally{rmSync(root,{recursive:true,force:true})}
}
const posix={skip:process.platform==='win32'?'requires the POSIX server backup tools':false}
test('missing registered tenant and missing standard registry fail closed, retaining last backup and snapshot',posix,()=>fixture(f=>{
 must(f.snapshot());const before=readFileSync(join(f.out,'control.db'))
 rmSync(f.b)
 assert.match(f.failNightly().stderr,/organization registry/)
 const missing=f.snapshot();assert.equal(missing.status,1);assert.match(missing.stderr,/registered organization beta/);assert.deepEqual(readFileSync(join(f.out,'control.db')),before)
 rmSync(f.control)
 assert.match(f.failNightly().stderr,/organization registry/)
 assert.equal(f.snapshot().status,1);assert.deepEqual(readFileSync(join(f.out,'control.db')),before)
}))
test('new tenant provisioned during online backup invalidates the run',posix,()=>fixture(f=>{
 // Intercept the first successful control snapshot and publish a new tenant in
 // the disposable live registry before the later snapshots are finished.
 writeFileSync(join(f.bin,'sqlite3'),`#!/bin/bash
"${f.sqlite}" "$@" || exit $?
if [[ "$*" == *".backup"* && "$*" == *"$DATA_ROOT/control.db"* ]]; then
 mkdir -p "$DATA_ROOT/tenants/gamma"
 "${f.sqlite}" "$DATA_ROOT/control.db" "INSERT INTO tenants VALUES(3,'gamma');"
 "${f.sqlite}" "$DATA_ROOT/tenants/gamma/eskiz.db" "${schema}"
fi
`,{mode:0o755})
 assert.match(f.failNightly().stderr,/registry or database file set changed/)
}))
test('tenant removed between enumeration and SQLite copy cannot be recreated as an empty database',posix,()=>fixture(f=>{
 writeFileSync(join(f.bin,'sqlite3'),`#!/bin/bash
if [[ "$*" == *".backup"* && "$*" == *"$DATA_ROOT/tenants/beta/printshop.db"* ]]; then rm -- "$DATA_ROOT/tenants/beta/printshop.db"; fi
exec "${f.sqlite}" "$@"
`,{mode:0o755})
 assert.match(f.failNightly().stderr,/FAILED to back up/);assert(!existsSync(f.b))
}))
test('a valid but partial artwork tar is not published; missing immutable local file also fails',posix,()=>fixture(f=>{
 writeFileSync(join(f.bin,'tar'),`#!/bin/bash
if [[ $1 == czhf ]]; then exec "${f.tar}" czhf "$2" -C "$DATA_ROOT" uploads/a.svg uploads/b.svg; fi
exec "${f.tar}" "$@"
`,{mode:0o755})
 assert.match(f.failNightly().stderr,/uploads archive is incomplete/)
 rmSync(join(f.bin,'tar'));rmSync(join(f.data,'uploads','b.svg'))
 assert.match(f.failNightly().stderr,/referenced local artwork is missing/)
}))
test('valid whole nightly archive restores both organizations; missing DB and altered archive are refused before writes',posix,()=>fixture(f=>{
 const archive=f.publish()
 assert(existsSync(join(archive,'uploads-manifest.txt')))
 must(f.apply(archive))
 const control=join(f.restore,'control.db'),a=join(f.restore,'tenants','alpha','eskiz.db'),b=join(f.restore,'tenants','beta','eskiz.db')
 assert(existsSync(a)&&existsSync(b))
 assert.equal(readFileSync(join(f.restore,'uploads','b.svg'),'utf8'),'B bytes')
 const before=readFileSync(control),beforeA=readFileSync(a)
 rmSync(join(archive,'tenants','beta','printshop.db'))
 const missing=f.apply(archive);assert.equal(missing.status,1);assert.match(missing.stderr,/registered organization beta/)
 assert.deepEqual(readFileSync(control),before);assert.deepEqual(readFileSync(a),beforeA)
 copyFileSync(f.b,join(archive,'tenants','beta','printshop.db'))
 rmSync(join(archive,'control.db'))
 const noRegistry=f.apply(archive);assert.equal(noRegistry.status,1);assert.match(noRegistry.stderr,/registry is absent/)
 assert.deepEqual(readFileSync(control),before);copyFileSync(f.control,join(archive,'control.db'))
 must(shell(f.tar,['czhf',join(archive,'uploads.tar.gz'),'-C',f.data,'uploads/a.svg','uploads/b.svg']))
 const partial=f.apply(archive);assert.equal(partial.status,1);assert.match(partial.stderr,/checksum differs/)
 assert.deepEqual(readFileSync(control),before);assert.deepEqual(readFileSync(a),beforeA)
 // Legacy archive without a manifest still cannot omit an explicitly recorded local artwork.
 rmSync(join(archive,'uploads-manifest.txt'))
 must(shell(f.tar,['czhf',join(archive,'uploads.tar.gz'),'-C',f.data,'uploads/a.svg']))
 const absent=f.apply(archive);assert.equal(absent.status,1);assert.match(absent.stderr,/omits referenced local artwork/)
 assert.deepEqual(readFileSync(control),before)
 // Corrupt inner archive must fail before replacing databases too.
 writeFileSync(join(archive,'uploads.tar.gz'),'not a tar')
 assert.equal(f.apply(archive).status,1);assert.deepEqual(readFileSync(control),before)
 must(f.apply(archive,['--skip-art']));assert.equal(readFileSync(join(f.restore,'uploads','b.svg'),'utf8'),'B bytes')
}))
test('failed VACUUM of a corrupted database retains previously verified snapshot output',posix,()=>fixture(f=>{
 must(f.snapshot());const before=readFileSync(join(f.out,'control.db'))
 writeFileSync(join(f.data,'broken.db'),Buffer.alloc(1024,65))
 const r=f.snapshot();assert.equal(r.status,1);assert.deepEqual(readFileSync(join(f.out,'control.db')),before);assert(!existsSync(join(f.out,'broken.db')))
 assert(!readdirSync(f.root).some(n=>n.startsWith('.eskiz-snapshot-stage-')))
}))

test('documented restore plan validates the whole archive and leaves an explicit empty rehearsal destination untouched',posix,()=>fixture(f=>{
 const archive=f.publish(),plan=()=>node(['bin/restore.mjs',archive,'--data-root',f.restore])
 assert.match(must(plan()),/Nothing has been changed/)
 assert.deepEqual(readdirSync(f.restore),[])
 must(shell(f.tar,['czhf',join(archive,'uploads.tar.gz'),'-C',f.data,'uploads/a.svg','uploads/b.svg']))
 const bad=plan();assert.equal(bad.status,1);assert.match(bad.stderr,/checksum differs/)
 assert.deepEqual(readdirSync(f.restore),[])
}))
