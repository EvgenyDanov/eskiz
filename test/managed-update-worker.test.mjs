import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8')
const script = read('deploy/update.sh')

test('managed updater consumes only the fixed queue and exact trusted revision', () => {
  assert.match(script, /queue=\/var\/lib\/eskiz-update/)
  assert.match(script, /request=\$queue\/requests\/pending\.json/)
  assert.match(script, /maintenance=\$queue\/maintenance/)
  assert.match(script, /flock -n 9/)
  assert.match(script, /runuser -u eskiz-app -- head -c 8193/)
  assert.doesNotMatch(script, /runuser -u eskiz --/)
  assert.match(script, /target_sha/)
  assert.match(script, /GIT_CONFIG_NOSYSTEM=1/)
  assert.match(script, /http\.followRedirects=false clone --quiet --no-checkout/)
  assert.match(script, /git -C "\$HOME\/source" read-tree HEAD/)
  assert.match(script, /git -C "\$HOME\/source" diff --cached --quiet HEAD --/)
  assert.match(script, /git -C "\$HOME\/source" -c core\.hooksPath=\/dev\/null checkout-index --all --prefix="\$1\/"/)
  assert.doesNotMatch(script, /archive HEAD \| tar/)
  assert.match(script, /symbolic-ref HEAD/)
  assert.match(script, /merge-base --is-ancestor/)
  assert.doesNotMatch(script, /git pull|git reset --hard|eval "\$/)
})

test('managed updater builds unprivileged, backs up before switch and verifies actual release', () => {
  const build = script.indexOf('systemd-run --unit=eskiz-update-build.service')
  const check = script.indexOf('node --test --test-concurrency=1 test/demo.test.mjs')
  const maintenance = script.indexOf('install -m 644 /dev/null "$maintenance"')
  const backup = script.indexOf('tar -C "$data" -czf "$backup/data.tar.gz"')
  const verified = script.indexOf('sha256sum -c SHA256SUMS', backup)
  const switchAt = script.indexOf('activate "$release"', verified)
  const health = script.indexOf('health "$release"', switchAt)
  const done = script.indexOf('status succeeded done', health)
  assert.ok(build >= 0 && build < check && check < maintenance && maintenance < backup && backup < verified && verified < switchAt && switchAt < health && health < done)
  assert.match(script, /h\.ok!==true\|\|h\.degraded===true\|\|h\.release!==process\.argv\[1\]/)
  assert.match(script, /--property=User=eskiz-build/)
  assert.match(script, /--property=KillMode=control-group/)
  assert.match(script, /--property=SendSIGKILL=yes/)
  assert.match(script, /--property=ProtectSystem=strict/)
  assert.match(script, /MainPID/)
  assert.match(script, /ss -H -4 -ltnp/)
  assert.match(script, /stat -c %u "\$release\/public"/)
  assert.match(script, /rollback_stop_failed/)
  assert.match(script, /rollback_backup_invalid/)
  assert.match(script, /mv -- "\$p" "\$backup\/failed-data\//)
  assert.match(script, /tar -xzf "\$backup\/data\.tar\.gz" -C "\$data"/)
  assert.match(script, /health "\$old"/)
})

test('systemd separates writable app queue and root updater state', () => {
  const app = read('deploy/eskiz-managed.service')
  const path = read('deploy/eskiz-update.path')
  const worker = read('deploy/eskiz-update.service')
  assert.match(app, /User=eskiz-app\nGroup=eskiz-app/)
  assert.match(app, /ProtectSystem=strict/)
  assert.match(app, /^ReadWritePaths=\/var\/lib\/eskiz \/var\/lib\/eskiz-update\/requests$/m)
  assert.match(path, /^PathExists=\/var\/lib\/eskiz-update\/requests\/pending\.json$/m)
  assert.match(worker, /^ExecStart=\/bin\/bash \/usr\/local\/lib\/eskiz\/update\.sh$/m)
  assert.match(worker, /ProtectSystem=strict/)
})

const installer = read('deploy/install-managed.sh')
const extract = source => {
  const start = source.indexOf('listener_matches() {')
  assert(start >= 0)
  return source.slice(start, source.indexOf('\n}\n', start)+2)
}
const bash = process.platform === 'win32' && existsSync('C:/Program Files/Git/bin/bash.exe')
  ? 'C:/Program Files/Git/bin/bash.exe' : 'bash'
const hasBash = spawnSync(bash,['--version'],{encoding:'utf8'}).status === 0

test('managed health requires exact IPv4 local endpoint and actual MainPID in both worker and installer', {skip:!hasBash}, () => {
  const fn=extract(script); assert.equal(fn,extract(installer))
  const source=['set -euo pipefail','host=$1; port=3333']
  // Fixture text passed as a positional value, never evaluated as shell.
  source.push('fixture=$2; ss(){ [[ "$*" == "-H -4 -ltnp sport = :3333" ]] || return 9; printf "%s\n" "$fixture"; }',fn,'listener_matches 123')
  const row=(address,pid=123,peer='0.0.0.0:*')=>'LISTEN 0 511 '+address+' '+peer+' users:(("node",pid='+pid+',fd=19))'
  const run=(host,fixture)=>spawnSync(bash,['-c',source.join('\n'),'fixture',host,fixture],{encoding:'utf8',timeout:10000}).status
  assert.equal(run('127.0.0.1',row('127.0.0.1:3333')),0)
  assert.equal(run('0.0.0.0',row('0.0.0.0:3333')),0)
  assert.equal(run('0.0.0.0',row('*:3333')),0)
  for(const [host,fixture] of [
    ['127.0.0.1',row('0.0.0.0:3333')], ['127.0.0.1',row('*:3333')],
    ['0.0.0.0',row('127.0.0.1:3333')], ['0.0.0.0',row('192.168.1.9:3333')],
    ['127.0.0.1',row('127.0.0.1:3333',1234)], ['127.0.0.1',row('127.0.0.1:33330')],
    ['127.0.0.1',row('192.168.1.9:3333',123,'127.0.0.1:3333')],
    ['127.0.0.1',row('127.0.0.1:3333')+'\n'+row('127.0.0.2:3333',456)],
    ['0.0.0.0',row('[::]:3333')],['0.0.0.0','']
  ]) assert.equal(run(host,fixture),1,host+' '+fixture)
})

test('managed worker parses only supported explicit host as dotenv data', () => {
  const js=script.match(/mapfile -t settings < <\("\$runtime" --input-type=module -e '([\s\S]*?)' "\$config"\)/)?.[1]
  assert(js)
  const dir=mkdtempSync(join(tmpdir(),'eskiz-host-test-'))
  try {
    const file=join(dir,'config.env')
    const get=host=>{
      writeFileSync(file,'PSC_AUTH=1\nESKIZ_UPDATE_ENABLED=1\nPORT=3333\n'+host+'\n')
      // Managed worker is Linux-only; emulate Linux path semantics on Windows.
      return spawnSync(process.execPath,['--input-type=module','-e',js.replace('import path from "node:path"','import {posix as path} from "node:path"'),file],{encoding:'utf8'})
    }
    for (const host of ['127.0.0.1','0.0.0.0']) {
      const r=get('PSC_HOST='+host); assert.equal(r.status,0,r.stderr); assert.equal(r.stdout.trim().split(/\r?\n/).at(-2),host)
    }
    for(const host of ['','PSC_HOST=','PSC_HOST=::','PSC_HOST=192.168.1.2','PSC_HOST="$(id)"','PSC_HOST="0.0.0.0\nextra"']) assert.notEqual(get(host).status,0,host)
  } finally { rmSync(dir,{recursive:true,force:true}) }
})

const realSs = process.platform==='linux' && hasBash && spawnSync('ss',['-V']).status===0
test('actual Linux ss identifies the real IPv4 listener in both binding modes', {skip:!realSs}, async () => {
  for(const host of ['127.0.0.1','0.0.0.0']){
    const server=createServer()
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,host,resolve))
    try {
      const source='set -euo pipefail\nhost=$1; port=$2\n'+extract(script)+'\nlistener_matches "$3"'
      const run=spawnSync(bash,['-c',source,'fixture',host,String(server.address().port),String(process.pid)],{encoding:'utf8'})
      assert.equal(run.status,0,run.stderr)
      const wrong=spawnSync(bash,['-c',source,'fixture',host==='127.0.0.1'?'0.0.0.0':'127.0.0.1',String(server.address().port),String(process.pid)],{encoding:'utf8'})
      assert.equal(wrong.status,1,wrong.stderr)
    } finally { await new Promise(resolve=>server.close(resolve)) }
  }
})

test('explicit helper refresh verifies the reviewed remote object and quiesces before atomic replacement', {skip:!hasBash},()=>{
  const refresh=read('deploy/refresh-managed-helper.sh')
  assert.equal(spawnSync(bash,['-n'],{input:refresh,encoding:'utf8'}).status,0)
  assert.equal(extract(refresh),extract(script))
  assert.match(refresh,/git_clean fetch --quiet --depth=1 --no-tags https:\/\/github\.com\/EvgenyDanov\/eskiz\.git "\$revision"/)
  assert.match(refresh,/git_clean rev-parse --verify FETCH_HEAD\) == "\$revision"/)
  assert.match(refresh,/git_clean cat-file blob "\$revision:deploy\/update\.sh"/)
  assert.match(refresh,/sha256sum --check --strict -/)
  assert.match(refresh,/bash -n "\$tmp\/update\.sh"/)
  assert.match(refresh,/install -o root -g root -m 600 "\$helper\/update\.sh" "\$backup"/)
  const sequence=['git_clean fetch','bash -n "$tmp/update.sh"','systemctl stop "$pathunit"','flock -n 9','systemctl stop "$service"',"idle || fail 'После остановки",'install -o root -g root -m 600','mv -Tf "$candidate" "$helper/update.sh"','systemctl start "$service"','health || fail','systemctl start "$pathunit"']
  let pos=refresh.indexOf('git_clean init')
  for (const token of sequence) { const i=refresh.indexOf(token,pos); assert(i>=pos,token); pos=i+token.length }
  assert.match(refresh,/install -o root -g root -m 755 "\$backup" "\$candidate" && mv -Tf/)
  assert.doesNotMatch(refresh,/rm -[^\n]* (?:[^\n]*pending\.json|[^\n]*maintenance)/)
  const start=refresh.indexOf('idle() {'),end=refresh.indexOf('\n}\n',start)+2
  const fixture=['set -eu','queue=$1; worker=eskiz-update.service']
  fixture.push('state=$2; systemctl(){ echo "$state"; }',refresh.slice(start,end),'idle')
  const dir=mkdtempSync(join(tmpdir(),'eskiz-helper-idle-'))
  try{
    // Use POSIX temp path conversion for Git Bash on Windows; no real queue touched.
    const normalized=dir.replace(/\\/g,'/')
    const run=state=>spawnSync(bash,['-c',fixture.join('\n'),'fixture',normalized,state],{encoding:'utf8'}).status
    assert.equal(run('inactive'),0)
    for(const state of ['active','activating','deactivating','failed']) assert.notEqual(run(state),0)
    writeFileSync(join(dir,'maintenance'),'fixture')
    assert.notEqual(run('inactive'),0)
  }finally{rmSync(dir,{recursive:true,force:true})}
})

test('root worker validates versioned requested branch from dotenv allowlist and enforces git ancestry before activation',()=>{
  assert.match(script,/^# ESKIZ_UPDATE_REQUEST_VERSION=3$/m)
  assert.match(script,/^# ESKIZ_UPDATE_REQUEST_VERSION=2$/m,'new helper must remain detectable by previous app during migration')
  assert.match(script,/x.version===2&&Object.keys\(x\).length===5/)
  assert.match(script,/ESKIZ_UPDATE_ALLOWED_BRANCHES/)
  assert.ok(script.includes('[[ $allowed_branches == "*" || ",$allowed_branches," == *",$requested_branch,"* ]]'))
  assert.match(script,/git -C "\$HOME\/source" merge-base --is-ancestor "\$5" "\$4" \|\| exit 42/)
  assert.match(script,/failure_code=not_fast_forward/)
  assert.match(script,/printf '%s\\n' "\$branch" > "\$release\/branch"/)
  assert.ok(script.indexOf('failure_code=branch_not_allowed')<script.indexOf('systemd-run --unit=eskiz-update-build.service'))
  assert.ok(script.indexOf('merge-base --is-ancestor')<script.indexOf('npm ci'))
  assert.ok(script.indexOf('npm ci')<script.indexOf('install -m 644 /dev/null "$maintenance"'))
})

test('actual root request parser rejects arbitrary additional fields, unsafe branches and malformed record',()=>{
  const parser=script.match(/mapfile -t req < <\(printf '%s' "\$raw" \| "\$runtime" --input-type=module -e '([\s\S]*?)'\)/)?.[1]
  assert(parser)
  const base={version:1,request_id:'ad1d8f41-7733-4f90-bd7f-4f47ed1e3cc4',target_sha:'a'.repeat(40),requested_at:'2026-12-30T12:00:00.000Z'}
  const run=value=>spawnSync(process.execPath,['--input-type=module','-e',parser],{input:JSON.stringify(value),encoding:'utf8'})
  assert.equal(run(base).status,0)
  assert.deepEqual(run({...base,version:2,branch:'feature/test'}).stdout.trim().split(/\r?\n/),[base.request_id,base.target_sha,'feature/test'])
  for(const payload of [
    {...base,version:2,branch:'feature/test\nextra'}, {...base,version:2,branch:'--option'}, {...base,version:2,branch:'x,y'},{...base,version:2,branch:'feature/../bad'},{...base,version:2,branch:'feature//bad'},
    {...base,version:2,branch:'feature/test',repo:'https://evil.test'}, {...base,version:1,branch:'feature/test'},
    {...base,requested_at:'bad'}, {...base,target_sha:[base.target_sha]}, {...base,version:3}
  ])assert.notEqual(run(payload).status,0,JSON.stringify(payload))
})
test('actual root dotenv parser rejects an invalid branch allowlist, preserves configured default and emits exact approved branch names',()=>{
  const js=script.match(/mapfile -t settings < <\("\$runtime" --input-type=module -e '([\s\S]*?)' "\$config"\)/)?.[1]
  assert(js)
  const dir=mkdtempSync(join(tmpdir(),'eskiz-branch-test-'))
  try{
    const file=join(dir,'config.env')
    const get=allow=>{
      writeFileSync(file,'PSC_AUTH=1\nESKIZ_UPDATE_ENABLED=1\nPORT=3333\nPSC_HOST=127.0.0.1\nESKIZ_UPDATE_BRANCH=main\nESKIZ_UPDATE_ALLOWED_BRANCHES='+allow+'\n')
      return spawnSync(process.execPath,['--input-type=module','-e',js.replace('import path from "node:path"','import {posix as path} from "node:path"'),file],{encoding:'utf8'})
    }
    const auto=get('');assert.equal(auto.status,0,auto.stderr);assert.equal(auto.stdout.trim().split(/\r?\n/).at(-1),'*')
    const good=get('feature/test,main,release/2');assert.equal(good.status,0,good.stderr);assert.equal(good.stdout.trim().split(/\r?\n/).at(-1),'main,feature/test,release/2')
    for(const allow of ['*','feature/../bad','feature//bad','x,','x,'.repeat(12)+'main'])assert.notEqual(get(allow).status,0,allow)
  }finally{rmSync(dir,{recursive:true,force:true})}
})

test('actual worker Git preflight rejects moved/deleted/diverged branch and accepts descendant exact HEAD', {skip:!hasBash},()=>{
  const begin=script.indexOf('cd "$1"\nmkdir -m 700 "$HOME"')
  const end=script.indexOf('\n# ',script.indexOf('merge-base --is-ancestor',begin))
  assert(begin>=0&&end>begin)
  const preflight=process.platform==='win32'?script.slice(begin,end).replace('mkdir -m 700 "$HOME"','mkdir "$HOME"'):script.slice(begin,end)
  const fixture=[
    'set -eu',"temp=$(mktemp -d \"/tmp/eskiz-branch-fixture.XXXXXXXX\"); trap 'case \"$temp\" in /tmp/eskiz-branch-fixture.*) rm -rf -- \"$temp\";; esac' EXIT",
    'repo="$temp/repository"; git init -q -b main "$repo"','git -C "$repo" config user.name Fixture; git -C "$repo" config user.email fixture@example.test',
    'printf first > "$repo/f"; git -C "$repo" add .; git -C "$repo" commit -qm first; first=$(git -C "$repo" rev-parse HEAD)',
    'printf main > "$repo/f"; git -C "$repo" commit -qam main; old=$(git -C "$repo" rev-parse HEAD)',
    'git -C "$repo" checkout -qb feature/test; printf new > "$repo/f"; git -C "$repo" commit -qam feature; exact=$(git -C "$repo" rev-parse HEAD)',
    'git -C "$repo" checkout -qb diverged "$first"; printf diverged > "$repo/f"; git -C "$repo" commit -qam diverged; diverged=$(git -C "$repo" rev-parse HEAD)',
    'probe() ( local release; release=$(mktemp -d "$temp/probe.XXXXXXXX"); export HOME="$release/.build" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null; set -- "$release" "$repo" "$1" "$2" "$old"',
    preflight,')',
    'probe feature/test "$exact"',
    'rc=0; probe feature/test "$old" || rc=$?; test "$rc" = 44',
    'rc=0; probe diverged "$diverged" || rc=$?; test "$rc" = 42',
    'git -C "$repo" branch -D feature/test >/dev/null',
    'rc=0; probe feature/test "$exact" || rc=$?; test "$rc" = 43'
  ].join('\n')+'\n'
  const run=spawnSync(bash,['-s'],{input:fixture,encoding:'utf8',timeout:20000})
  assert.equal(run.status,0,run.stderr)
})
