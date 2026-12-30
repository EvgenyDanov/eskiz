import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, existsSync, rmSync, readdirSync, statSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('a backup with a non-ok quick_check result fails without pruning older archives', {
  skip: process.platform === 'win32' ? 'deploy/backup.sh is the POSIX server backup script' : false,
}, () => {
  const root = mkdtempSync(join(tmpdir(), 'psc-backup-integrity-'))
  try {
    const data = join(root, 'data')
    const backups = join(root, 'backups')
    const bin = join(root, 'bin')
    const app = join(root, 'app')
    const uploadMarker = join(root, 'offsite-was-called')
    mkdirSync(data)
    mkdirSync(backups)
    mkdirSync(bin)
    mkdirSync(join(app, 'bin'), { recursive: true })
    writeFileSync(join(app, 'bin', 'backup-drive.mjs'),
      "import { writeFileSync } from 'node:fs'; writeFileSync(process.env.PSC_TEST_MARKER, 'called')")

    const sqlite = spawnSync('sh', ['-c', 'command -v sqlite3'], { encoding: 'utf8' }).stdout.trim()
    assert.ok(sqlite, 'sqlite3 CLI is required for this POSIX backup test')
    const created = spawnSync(sqlite, [join(data, 'control.db'), 'CREATE TABLE staff(id INTEGER PRIMARY KEY);'], { encoding: 'utf8' })
    assert.equal(created.status, 0, created.stderr)

    // Model a SQLite integrity report that prints an error row but exits 0.
    writeFileSync(join(bin, 'sqlite3'), `#!/bin/sh
if [ "$2" = 'PRAGMA quick_check;' ]; then
  printf 'row 1 missing from index\n'
  exit 0
fi
exec '${sqlite.replaceAll("'", "'\\''")}' "$@"
`, { mode: 0o755 })

    const old = join(backups, '20260101-030000.tar.gz')
    writeFileSync(old, 'last known good archive')
    const aged = new Date(Date.now() - 60 * 864e5)
    utimesSync(old, aged, aged)

    const run = spawnSync('bash', [fileURLToPath(new URL('../deploy/backup.sh', import.meta.url))], {
      encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`,
        DATA_ROOT: data, BACKUP_ROOT: backups, KEEP_DAYS: '30', APP_DIR: app,
        PSC_BACKUP_GDRIVE_REFRESH_TOKEN: 'fixture-only', PSC_TEST_MARKER: uploadMarker },
    })
    assert.equal(run.status, 1, run.stderr + run.stdout)
    assert.match(run.stderr, /VERIFY FAILED.*quick_check/i)
    assert.match(run.stderr, /not pruning old backups/i)
    assert.ok(existsSync(old), 'a failed verification must retain older backups')
    assert.equal(existsSync(uploadMarker), false, 'a failed verification must not upload the bad archive')
    assert.deepEqual(readdirSync(backups),['20260101-030000.tar.gz'],'failed verification must publish no ordinary dated backup or staging directory')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

const script=fileURLToPath(new URL('../deploy/backup.sh',import.meta.url))
const runCommand=(command,args,options={})=>{
 const r=spawnSync(command,args,{encoding:'utf8',...options})
 assert.equal(r.status,0,r.stderr+r.stdout);return r.stdout
}
const age=path=>{const time=new Date(Date.now()-60*864e5);utimesSync(path,time,time)}
const skipPOSIX=process.platform==='win32'?'deploy/backup.sh is POSIX server backup script':false
function fixture(fn){
 const root=mkdtempSync(join(tmpdir(),'eskiz-backup-publish-'))
 try{
  const data=join(root,'production'),backups=join(root,'backups'),bin=join(root,'bin'),app=join(root,'app')
  mkdirSync(data);mkdirSync(backups);mkdirSync(bin);mkdirSync(join(app,'bin'),{recursive:true})
  const sqlite=runCommand('sh',['-c','command -v sqlite3']).trim()
  const tar=runCommand('sh',['-c','command -v tar']).trim()
  const realFind=runCommand('sh',['-c','command -v find']).trim()
  const realLn=runCommand('sh',['-c','command -v ln']).trim()
  runCommand(sqlite,[join(data,'control.db'),'CREATE TABLE fixture(id INTEGER PRIMARY KEY);INSERT INTO fixture VALUES(42);'])
  const tenant=join(data,'tenants','tenant "test"')
  mkdirSync(tenant,{recursive:true})
  runCommand(sqlite,[join(tenant,'eskiz.db'),'CREATE TABLE orders(id INTEGER PRIMARY KEY);INSERT INTO orders VALUES(99);'])
  // No real uploads. The artwork lives in the same private temporary fixture.
  const artwork=join(root,'artwork');mkdirSync(artwork);writeFileSync(join(artwork,'proof.png'),'synthetic artwork')
  symlinkSync(artwork,join(data,'uploads'),'dir')
  const old=join(backups,'20260101-030000.tar.gz');writeFileSync(old,'older generated backup');age(old)
  const update=join(backups,'update-20260101-030000-ABCDEFGH');mkdirSync(update);writeFileSync(join(update,'data.tar.gz'),'updater rollback fixture');age(update)
  const rehearsal=join(backups,'rehearsal');mkdirSync(rehearsal);writeFileSync(join(rehearsal,'do-not-delete'),'manual folder');age(rehearsal)
  const manual=join(backups,'custom.tar.gz');writeFileSync(manual,'manual protected backup');age(manual)
  const config=join(backups,'config-20260101-000000.env');writeFileSync(config,'synthetic configuration');age(config)
  const link=join(backups,'20260102-000000.tar.gz');symlinkSync(manual,link)
  writeFileSync(join(app,'bin','backup-drive.mjs'),"throw Error('Network calls forbidden in backup test')")
  const env={...process.env,PATH:bin+':'+process.env.PATH,DATA_ROOT:data,BACKUP_ROOT:backups,KEEP_DAYS:'30',APP_DIR:app,
    PSC_BACKUP_GDRIVE_REFRESH_TOKEN:'',PSC_BACKUP_GDRIVE_CLIENT_ID:'',PSC_BACKUP_GDRIVE_CLIENT_SECRET:''}
  const run=()=>spawnSync('bash',[script],{encoding:'utf8',env})
  const names=()=>readdirSync(backups).sort()
  const protectedPaths=[join(update,'data.tar.gz'),join(rehearsal,'do-not-delete'),manual,config,link]
  const requireProtected=()=>protectedPaths.forEach(p=>assert.ok(existsSync(p),'retention must protect '+p))
  fn({root,data,backups,bin,app,sqlite,tar,realFind,realLn,old,run,names,requireProtected})
 }finally{rmSync(root,{recursive:true,force:true})}
}

test('nightly backup publishes a verified private archive, rotates only own dated regular files and preserves updater/manual backups',{skip:skipPOSIX},()=>fixture(f=>{
 const result=f.run();assert.equal(result.status,0,result.stderr+result.stdout)
 assert.match(result.stdout,/backup ok — 2 database/)
 assert.ok(!existsSync(f.old),'old own nightly archive rotated')
 f.requireProtected()
 const actual=f.names().filter(n=>/^\d{8}-\d{6}\.tar\.gz$/.test(n)&&!n.startsWith('20260102-'))
 assert.equal(actual.length,1);const archive=join(f.backups,actual[0]);assert.equal(statSync(archive).mode&0o777,0o600)
 assert.ok(!f.names().some(n=>n.startsWith('.backup-')),'private staging removed on success')
 const stamp=actual[0].replace(/\.tar\.gz$/,'')
 const rehearsal=join(f.root,'verify');mkdirSync(rehearsal)
 runCommand(f.tar,['-xzf',archive,'-C',rehearsal])
 assert.equal(runCommand(f.sqlite,['-readonly',join(rehearsal,stamp,'control.db'),'PRAGMA quick_check;SELECT id FROM fixture;']).trim(),'ok\n42')
 assert.equal(runCommand(f.sqlite,['-readonly',join(rehearsal,stamp,'tenants','tenant "test"','eskiz.db'),'PRAGMA quick_check;SELECT id FROM orders;']).trim(),'ok\n99')
 runCommand(f.tar,['-xzf',join(rehearsal,stamp,'uploads.tar.gz'),'-C',rehearsal])
 assert.equal(readFileSync(join(rehearsal,'uploads','proof.png'),'utf8'),'synthetic artwork')
}))

test('an archive tool that reports success for corrupted output cannot publish or rotate any archive',{skip:skipPOSIX},()=>fixture(f=>{
 writeFileSync(join(f.bin,'tar'),`#!/bin/bash
if [[ $1 == czf ]]; then printf 'not a gzip archive' > "$2"; exit 0; fi
exec "${f.tar}" "$@"\n`,{mode:0o755})
 const result=f.run();assert.equal(result.status,1,result.stderr+result.stdout)
 assert.match(result.stdout,/no new verified archive published/)
 assert.match(result.stderr,/not pruning old backups/)
 assert.ok(existsSync(f.old));f.requireProtected()
 assert.ok(!f.names().some(n=>n.startsWith('.backup-')))
 assert.equal(f.names().filter(n=>/^\d{8}-\d{6}\.tar\.gz$/.test(n)).length,2)
}))

test('partially failed database enumeration is not a successful backup even with an otherwise valid snapshot',{skip:skipPOSIX},()=>fixture(f=>{
 writeFileSync(join(f.bin,'find'),`#!/bin/bash
if [[ $1 == "$DATA_ROOT" ]]; then printf '%s\\0' "$DATA_ROOT/control.db"; exit 1; fi
exec "${f.realFind}" "$@"\n`,{mode:0o755})
 const result=f.run();assert.equal(result.status,1,result.stderr+result.stdout)
 assert.match(result.stderr,/could not enumerate all databases/)
 assert.match(result.stdout,/no new verified archive published/)
 assert.ok(existsSync(f.old));f.requireProtected()
 assert.ok(!f.names().some(n=>n.startsWith('.backup-')))
}))

test('concurrent publication cannot overwrite a file created at the selected final path',{skip:skipPOSIX},()=>fixture(f=>{
 writeFileSync(join(f.bin,'ln'),`#!/bin/bash
# simulate another writer claiming the final path immediately before atomic publication
printf 'claimed by another run' > "${'${!#}'}"
exec "${f.realLn}" "$@"\n`,{mode:0o755})
 const result=f.run();assert.equal(result.status,1,result.stderr+result.stdout)
 assert.match(result.stdout,/no new verified archive published/)
 assert.ok(existsSync(f.old));f.requireProtected()
 const actual=f.names().filter(n=>/^\d{8}-\d{6}\.tar\.gz$/.test(n)&&!n.startsWith('2026010'))
 assert.equal(actual.length,1);assert.equal(readFileSync(join(f.backups,actual[0]),'utf8'),'claimed by another run')
 assert.ok(!f.names().some(n=>n.startsWith('.backup-')))
}))

test('valid gzip containing no database snapshots or artwork is not published',{skip:skipPOSIX},()=>fixture(f=>{
 writeFileSync(join(f.bin,'tar'),`#!/bin/bash
if [[ $1 == czf ]]; then exec "${f.tar}" czf "$2" --files-from /dev/null; fi
exec "${f.tar}" "$@"\n`,{mode:0o755})
 const result=f.run();assert.equal(result.status,1,result.stderr+result.stdout)
 assert.match(result.stdout,/no new verified archive published/);assert.ok(existsSync(f.old));f.requireProtected()
}))
test('a broken artwork link never becomes a successful empty-artwork backup',{skip:skipPOSIX},()=>fixture(f=>{
 rmSync(join(f.root,'artwork'),{recursive:true})
 const result=f.run();assert.equal(result.status,1,result.stderr+result.stdout)
 assert.match(result.stderr,/artwork directory is a broken link/);assert.match(result.stdout,/no new verified archive published/)
 assert.ok(existsSync(f.old));f.requireProtected()
}))
