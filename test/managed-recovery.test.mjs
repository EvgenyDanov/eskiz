import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const script = readFileSync(new URL('../deploy/recover-failed-managed.sh', import.meta.url), 'utf8')
const bash = process.platform === 'win32' && existsSync('C:/Program Files/Git/bin/bash.exe') ? 'C:/Program Files/Git/bin/bash.exe' : 'bash'
const hasBash = spawnSync(bash, ['--version'], {encoding:'utf8'}).status === 0
const shell=(source,args=[])=>spawnSync(bash,['-s','--',...args],{input:source,encoding:'utf8',timeout:15000})
const start=script.indexOf('account() {'),end=script.indexOf('\nverify\n',start)
const guards=script.slice(start,end)
test('explicit recovery is fail-closed and quarantines before deleting only dedicated identities',()=>{
  assert(start>=0&&end>start)
  assert.match(script,/flock -n 9/)
  assert.match(script,/systemctl show --property=Version --value/)
  assert.match(script,/findmnt -rn -o TARGET/)
  assert.match(script,/ps -eo uid=,ruid=/)
  assert.match(script,/for name in eskiz-app eskiz-build; do/)
  assert.match(script,/userdel "\$name"/)
  assert.doesNotMatch(script,/userdel\s+(?:-r|eskiz(?:\s|$))|rm\s+-rf/)
  const preview=script.indexOf('((apply)) ||')
  const move=script.indexOf('mv -T -- "$p" "$target"')
  const deleteAccount=script.indexOf('userdel "$name"')
  assert(preview>=0&&preview<move&&move<deleteAccount)
  assert.match(script,/chown root:root -- "\$target" && chmod 700/)
  assert.match(script,/verify\nfor p in/)
})
test('actual recovery preview guards refuse data, config, units, mounts and wrong ownership', {skip:!hasBash},()=>{
 const setup=[
 'set -eu',
 'scenario=$1',
 'temp=$(mktemp -d "${TMPDIR:-/tmp}/eskiz-recovery-fixture.XXXXXXXX")',
 'trap \'case "$temp" in */eskiz-recovery-fixture.*) rm -rf -- "$temp";; esac\' EXIT',
 'temp=$(realpath -e "$temp")',
 'root="$temp/root"; data="$temp/data"; queue="$temp/queue"; backup="$temp/backup"; helper="$temp/helper"; unitdir="$temp/units"',
 'mkdir -p "$root/node" "$root/releases/build-abcdefgh/.build/source/.git" "$data/uploads" "$queue/requests" "$backup" "$helper" "$unitdir"',
 'fail(){ printf "%s" "$*" >&2; exit 97; }',
 'systemctl(){ if [[ $scenario == service && $1 == cat && $2 == eskiz.service ]]; then return 0; fi; if [[ $scenario == running && $1 == is-active && $3 == eskiz-install-build.service ]]; then return 0; fi; return 1; }',
 'findmnt(){ if [[ $scenario == mount ]]; then printf "%s\\n" "$root/node"; fi; }',
 'stat(){ if [[ $2 == %u:%g ]]; then case "$4" in "$data"|"$data/uploads") echo 999:983;; "$queue/requests") echo 0:983;; "$root/releases/build-abcdefgh"|"$root/releases/build-abcdefgh/.build") echo 995:982;; *) [[ $scenario == wrong_owner && $4 == "$root" ]] && echo 123:123 || echo 0:0;; esac; else case "$4" in "$data"|"$data/uploads"|"$backup"|"$root/releases/build-abcdefgh"|"$root/releases/build-abcdefgh/.build") echo 700;; "$queue/requests") echo 770;; *) [[ $scenario == wrong_mode && $4 == "$root" ]] && echo 777 || echo 755;; esac; fi; }',
 'case "$scenario" in db) touch "$data/eskiz.db";; upload) touch "$data/uploads/.real-art";; queue) touch "$queue/requests/pending.json";; backup) touch "$backup/db.tar";; helper) touch "$helper/update.sh";; config) touch "$root/.env";; current) mkdir "$root/current";; esac',
 guards,
 'account(){ case "$1" in eskiz-app) echo 999:983;; eskiz-build) echo 995:982;; *) exit 98;; esac; }',
 'verify; printf verified'
 ].join('\n')+'\n'
 const ok=shell(setup,['clean']); assert.equal(ok.status,0,ok.stderr); assert.equal(ok.stdout,'verified')
 for(const mode of ['db','upload','queue','backup','helper','config','current','service','running','mount','wrong_owner','wrong_mode']){
   const fail=shell(setup,[mode]);assert.equal(fail.status,97,mode+': '+fail.stderr);assert.notEqual(fail.stdout,'verified',mode)
 }
})
test('actual account guard accepts only expected locked private nologin service identities', {skip:!hasBash},()=>{
 const account=guards.slice(0,guards.indexOf('\ndir() {'))
 const setup=[
 'set -eu; mode=$1',
 'fail(){ printf "%s" "$*" >&2; exit 97; }',
 'getent(){ case "$1:$#" in passwd:1) printf "eskiz-app:x:999:983::/var/lib/eskiz:/usr/sbin/nologin\\n";; passwd:2) home=/var/lib/eskiz; login=/usr/sbin/nologin; uid=999; [[ $mode != bad_home ]] || home=/home/eskiz-app; [[ $mode != bad_shell ]] || login=/bin/bash; [[ $mode != human_uid ]] || uid=1000; printf "eskiz-app:x:%s:983::%s:%s\\n" "$uid" "$home" "$login";; group:2) member=""; [[ $mode != group_member ]] || member=somebody; printf "eskiz-app:x:983:%s\\n" "$member";; shadow:2) hash="!"; [[ $mode != unlocked ]] || hash="hash"; printf "eskiz-app:%s:1::::::\\n" "$hash";; *) return 1;; esac; }',
 'id(){ [[ $mode == supplementary ]] && printf "983 1000" || printf 983; }',
 'ps(){ if [[ $mode == no_ps ]]; then return 1; fi; if [[ $mode == process ]]; then echo "999 999"; else echo "0 0"; fi; }',
 account,
 'account eskiz-app /var/lib/eskiz'
 ].join('\n')+'\n'
 const ok=shell(setup,['clean']);assert.equal(ok.status,0,ok.stderr);assert.equal(ok.stdout,'999:983\n')
 for(const mode of ['bad_home','bad_shell','human_uid','group_member','unlocked','supplementary','process','no_ps']){
   const fail=shell(setup,[mode]);assert.equal(fail.status,97,mode+': '+fail.stderr)
 }
})
