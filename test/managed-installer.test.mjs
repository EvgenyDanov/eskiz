import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const file = new URL('../deploy/install-managed.sh', import.meta.url)
const installer = readFileSync(file, 'utf8')
const unit = readFileSync(new URL('../deploy/eskiz-managed.service', import.meta.url), 'utf8')
const updaterPath = readFileSync(new URL('../deploy/eskiz-update.path', import.meta.url), 'utf8')

test('managed fresh install contract: root-only code, independent accounts and constrained runtime', () => {
  for (const expression of [
    /root=\/opt\/eskiz/, /data=\/var\/lib\/eskiz/, /queue=\/var\/lib\/eskiz-update/,
    /backup=\/var\/backups\/eskiz/, /install -d -o root -g root -m 755 "\$root" "\$root\/releases"/,
    /install -d -o eskiz-app -g eskiz-app -m 700 "\$data" "\$data\/uploads"/,
    /install -d -o root -g root -m 755 "\$queue"/,
    /install -d -o root -g eskiz-app -m 770 "\$queue\/requests"/,
    /install -d -o root -g root -m 700 "\$backup"/,
    /systemd-run --unit=eskiz-install-build.service --wait --pipe --collect --quiet/,
    /--property=Type=exec --property=User=eskiz-build --property=Group=eskiz-build/,
    /--property=KillMode=control-group --property=SendSIGKILL=yes/,
    /--property=TimeoutStopSec=15s --property=RuntimeMaxSec=20min/,
    /--property=NoNewPrivileges=yes --property=ProtectSystem=strict/,
    /--property=ReadWritePaths="\$release" --property=PrivateTmp=yes --property=ProtectHome=yes/,
    /--property=RestrictSUIDSGID=yes/,
    /--setenv=GIT_TERMINAL_PROMPT=0 --setenv=GIT_CONFIG_NOSYSTEM=1 --setenv=GIT_CONFIG_GLOBAL=\/dev\/null/,
    /systemctl stop eskiz-install-build.service/,
    /for locked in "\$release" "\$release\/public" "\$release\/\.build" "\$release\/\.build\/revision"/,
    /stat -c '%u:%g' -- "\$locked"\) == 0:0/,
    /find "\$locked" -maxdepth 0 -perm \/022 -print/,
    /ss -H -4 -ltnp "sport = :\$port" \| awk/,
    /listener_matches "\$pid" &&/,
    /systemctl is-active --quiet "\$service" && \[\[ \$\(systemctl show --property=MainPID --value "\$service"\) == "\$pid" \]\]/,
    /git -c http.followRedirects=false clone/, /symbolic-ref --quiet HEAD\) == "refs\/heads\/\$3"/,
    /git -C "\$HOME\/source" read-tree HEAD/, /git -C "\$HOME\/source" diff --cached --quiet HEAD --/, /git -C "\$HOME\/source" -c core\.hooksPath=\/dev\/null checkout-index --all --prefix="\$1\/"/,
    /npm ci --omit=dev --ignore-scripts/, /node --test --test-concurrency=1 test\/demo.test.mjs/,
    /chmod 600 "\$root\/\.env"/, /ln -s "\$data\/uploads" "\$release\/public\/uploads"/,
    /install -o root -g root -m 755 "\$script_dir\/update.sh"/,
    /PSC_AUTH=1\nPSC_HOST=\$host\nPSC_TRUST_PROXY=\$trust_proxy\nPORT=\$port/,
    /PSC_SOURCE_URL=\nESKIZ_UPDATE_ENABLED=1/,
    /systemd-run --unit=eskiz-bootstrap --wait --pipe --collect/,
    /--property=EnvironmentFile="\$root\/\.env"/,
    /bin\/admin\.mjs create-shop 'ЭСКИЗ' "\$admin"/,
    /health\?strict=1/, /if\(x\.ok!==true\|\|x\.degraded===true\|\|x\.release!==process.argv\[1\]\)process.exit\(1\)/,
    /systemctl start "\$service"/, /systemctl enable "\$service"/
  ]) assert.match(installer,expression)
  assert.match(installer,/for account in eskiz-app eskiz-build; do/)
  assert.match(installer,/useradd --system --user-group --no-create-home --home-dir "\$data" --shell \/usr\/sbin\/nologin eskiz-app\n/)
  assert.match(installer,/--property=Type=exec --property=User=eskiz-app --property=Group=eskiz-app/)
  assert.doesNotMatch(installer,/\b(?:useradd|usermod|userdel|groupadd|groupmod|groupdel)[^\n]*\beskiz(?:\s|$)/m)
  assert.doesNotMatch(installer,/\b(?:-o|-g|-u|User=|Group=)\s*eskiz(?:\s|$)/m)
  assert.doesNotMatch(installer,/runuser -u eskiz-build -- env -i/)
  assert(installer.indexOf('systemd-run --unit=eskiz-install-build.service') < installer.indexOf('chown -Rh root:root'))
  assert(installer.indexOf('chown -Rh root:root') < installer.indexOf('for locked in'))
  assert(installer.indexOf('for locked in') < installer.indexOf('revision=$(cat'))
  assert(installer.indexOf('for locked in') < installer.indexOf('rm -rf -- "$release/.build"'))
  assert(installer.indexOf('\nfresh\n') < installer.indexOf('apt-get update'))
  assert(installer.indexOf('((ok)) || fail') < installer.indexOf('systemctl enable "$service"'))
  assert(installer.indexOf('((ok)) || fail') < installer.indexOf('systemctl enable --now "$pathunit"'))
  assert.match(installer,/systemctl disable --now "\$service"/)
  assert.match(installer,/systemctl disable --now "\$pathunit"/)
  assert.doesNotMatch(installer,/PSC_(?:PLATFORM_)?(?:STRIPE|SMTP|TWILIO)_/)
  assert.match(unit,/^User=eskiz-app$/m)
  assert.match(unit,/^Group=eskiz-app$/m)
  assert.match(unit,/^WorkingDirectory=\/opt\/eskiz\/current$/m)
  assert.match(unit,/^EnvironmentFile=\/opt\/eskiz\/\.env$/m)
  assert.match(unit,/^ExecStart=\/opt\/eskiz\/node\/bin\/node --no-warnings server\.mjs$/m)
  assert.match(unit,/^ProtectSystem=strict$/m)
  assert.match(unit,/^ReadWritePaths=\/var\/lib\/eskiz \/var\/lib\/eskiz-update\/requests$/m)
  assert.match(updaterPath,/^PathExists=\/var\/lib\/eskiz-update\/requests\/pending\.json$/m)
})

const bash = process.platform === 'win32' && existsSync('C:/Program Files/Git/bin/bash.exe')
  ? 'C:/Program Files/Git/bin/bash.exe' : 'bash'
const probe = spawnSync(bash,['--version'],{encoding:'utf8'})
const hasBash = probe.status === 0
const shell = (source,args=[])=>spawnSync(bash,['-s','--',...args],{input:source,encoding:'utf8',timeout:10000})

test('managed installer bash syntax and help (never performs installation)', {skip:!hasBash}, () => {
  const syntax = spawnSync(bash,['-n'],{input:installer,encoding:'utf8'})
  assert.equal(syntax.status,0,syntax.stderr)
  const help = shell(installer,['--help'])
  assert.equal(help.status,0,help.stderr)
  assert.match(help.stdout,/--admin-email/)
  assert.match(help.stdout,/--repo/)
  assert.match(help.stdout,/--listen localhost\|lan/)
})

// Use the installer's actual fresh guard with mock NSS/systemd and temporary paths.
// No user is created or modified, and no package or service action runs.
test('managed fresh preflight permits an existing SSH eskiz user but refuses occupied service identities', {skip:!hasBash}, () => {
  const begin = installer.indexOf('fresh() {')
  const end = installer.indexOf('\n}\n', begin)+2
  assert(begin >= 0 && end > begin, 'fresh guard stays executable in isolation')
  const guard = installer.slice(begin, end)
  const source = [
    'set -eu',
    'existingType=$1; existingName=$2; occupiedPath=$3',
    'tmp=$(mktemp -d); trap \'rmdir "$tmp/data" 2>/dev/null || true; rmdir "$tmp"\' EXIT',
    'root="$tmp/root"; data="$tmp/data"; queue="$tmp/queue"; backup="$tmp/backup"; helper="$tmp/helper"; unitdir="$tmp/units"',
    'service=eskiz.service; pathunit=eskiz-update.path',
    'fail(){ printf "%s" "$*" >&2; exit 97; }',
    'getent(){ [[ "$1" == "$existingType" && "$2" == "$existingName" ]]; }',
    'systemctl(){ return 1; }',
    'if [[ "$occupiedPath" == yes ]]; then mkdir "$data"; fi',
    guard, 'fresh', 'printf "%s" allowed'
  ].join('\n')+'\n'
  for (const kind of ['passwd','group']) {
    const ssh = shell(source,[kind,'eskiz','no'])
    assert.equal(ssh.status,0,ssh.stderr); assert.equal(ssh.stdout,'allowed')
    for (const serviceAccount of ['eskiz-app','eskiz-build']) {
      const occupied = shell(source,[kind,serviceAccount,'no'])
      assert.equal(occupied.status,97,occupied.stderr); assert.match(occupied.stderr,new RegExp(serviceAccount))
    }
  }
  const existing = shell(source,['passwd','eskiz','yes'])
  assert.equal(existing.status,97,existing.stderr)
})

// Run only the pure argument parsing + validation fragments, with no EUID,
// system paths or OS commands at all. Never run the install body on test host.
test('managed installer validation rejects unsafe input before system setup', {skip:!hasBash}, () => {
  const args = installer.slice(installer.indexOf('admin=\'\''),installer.indexOf("step 'Проверка системы'"))
  const start = installer.indexOf('validate_args() {')
  const validation = installer.slice(start, installer.indexOf('\n}\n', start)+2)
  const source='set -eu\nfail(){ echo "rejected" >&2; exit 97; }\n'+args+validation+'\nvalidate_args\nprintf "%s|%s|%s|%s|%s|%s" "$admin" "$port" "$repo" "$branch" "$host" "$trust_proxy"\n'
  const good = shell(source,['--admin-email','Owner@example.com'])
  assert.equal(good.status,0,good.stderr)
  assert.equal(good.stdout,'owner@example.com|3333|https://github.com/EvgenyDanov/eskiz.git|main|127.0.0.1|1')
  const lan = shell(source,['--admin-email','Owner@example.com','--listen','lan'])
  assert.equal(lan.status,0,lan.stderr); assert.equal(lan.stdout,'owner@example.com|3333|https://github.com/EvgenyDanov/eskiz.git|main|0.0.0.0|false')
  for(const bad of [
    ['--admin-email','x@example.com','--listen','::'],['--admin-email','x@example.com','--listen','192.168.1.1'],
    [],['--admin-email','owner@invalid'],['--admin-email','owner@example.com\nPSC_AUTH=0'],
    ['--admin-email','x@example.com','--port','00080'],['--admin-email','x@example.com','--port','65536'],
    ['--admin-email','x@example.com','--repo','https://not-github.com/a/b'],
    ['--admin-email','x@example.com','--repo','https://github.com/x/y?token=secret'],
    ['--admin-email','x@example.com','--branch','--upload-pack=bad'],
    ['--admin-email','x@example.com','--branch','foo;id'],['--admin-email','x@example.com','--branch','../main']
  ]) assert.equal(shell(source,bad).status,97,JSON.stringify(bad))
})

test('interactive installer defaults, explicit port and affirmative confirmation', {skip:!hasBash},()=>{
  const functionText=name=>{const begin=installer.indexOf(name+'() {'); assert(begin>=0); return installer.slice(begin,installer.indexOf('\n}\n',begin)+2)}
  const source=['set -eu','admin=""; port=3333; port_given=$1; interactive=0; listen=localhost; host=127.0.0.1; repo=https://github.com/EvgenyDanov/eskiz.git; branch=main; root=/opt/eskiz; data=/var/lib/eskiz','fail(){ exit 97; }',functionText('prompt_admin'),functionText('confirm_install'),'if ((port_given)); then port=4444; fi','prompt_admin','printf "EMAIL=%s PORT=%s\n" "$admin" "$port"','if confirm_install; then echo INSTALL; else echo CANCEL; fi'].join('\n')
  const run=(given,input)=>spawnSync(bash,['-c',source,'fixture',String(given)],{input,encoding:'utf8',timeout:10000})
  const accepted=run(0,'person@example.test\n\ny\n'); assert.equal(accepted.status,0,accepted.stderr); assert.match(accepted.stdout,/EMAIL=person@example\.test PORT=3333/); assert.match(accepted.stdout,/INSTALL/)
  const explicit=run(1,'person@example.test\nyes\n'); assert.equal(explicit.status,0,explicit.stderr); assert.match(explicit.stdout,/PORT=4444/); assert.match(explicit.stdout,/INSTALL/)
  const rejected=run(0,'person@example.test\n5555\n\n'); assert.equal(rejected.status,0,rejected.stderr); assert.match(rejected.stdout,/PORT=5555/); assert.match(rejected.stdout,/CANCEL/); assert.doesNotMatch(rejected.stdout,/INSTALL/)
})

test('check mode exits before apt, lock, temp or persistent writes and tolerates missing optional tools', {skip:!hasBash},()=>{
  const bodyStart=installer.indexOf('if ((check_only)); then\n  step')
  const bodyEnd=installer.indexOf('\nfi\n',bodyStart)+3
  const block=installer.slice(bodyStart,bodyEnd)
  assert(bodyStart>0&&bodyEnd>bodyStart)
  assert(installer.indexOf('# В режиме проверки не создаём даже файл блокировки.')<installer.indexOf('if ((!check_only)); then',installer.indexOf('# В режиме проверки не создаём даже файл блокировки.')))
  assert(bodyEnd<installer.indexOf('tmp=$(mktemp'))
  assert(bodyEnd<installer.indexOf('apt-get update ||'))
  assert(bodyEnd<installer.indexOf('useradd --system'))
  assert.doesNotMatch(block,/apt-get|useradd|mktemp|chown|install -d|rm -rf/)
  const source=['set -eu','check_only=1; admin=""; listen=localhost; host=127.0.0.1','step(){ :; }; df(){ echo CHECK_DISK; }; check_port(){ echo CHECK_PORT; }; check_repository(){ echo CHECK_REPO; }; download_manifest(){ echo SHA; }; select_archive(){ archive=node-v22.22.0-linux-x64.tar.xz; }',block,'echo MUTATION'].join('\n')+'\n'
  const r=shell(source);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/CHECK_PORT/);assert.match(r.stdout,/CHECK_REPO/);assert.match(r.stdout,/Email/);assert.doesNotMatch(r.stdout,/MUTATION/)
  const args=installer.slice(installer.indexOf('admin=\'\''),installer.indexOf("step 'Проверка системы'"))
  const a=installer.indexOf('validate_args() {');const v=installer.slice(a,installer.indexOf('\n}\n',a)+2)
  const parsed=shell('set -eu\nfail(){ exit 97; }\n'+args+v+'\nvalidate_args\nprintf "%s|%s|%s" "$check_only" "$admin" "$port"\n',['--check'])
  assert.equal(parsed.status,0,parsed.stderr);assert.equal(parsed.stdout,'1||3333')
})

test('network and checksum are required before creating durable installation paths',()=>{
  const network=installer.indexOf("step 'Проверка GitHub, порта и скачивание Node.js'")
  const checksum=installer.indexOf('sha256sum --check --strict -',network)
  const persist=installer.indexOf('persistent_started=1')
  const useradd=installer.indexOf('useradd --system')
  assert(network>0&&network<checksum&&checksum<persist&&persist<useradd)
  assert.match(installer,/timeout 45 env -i PATH=\/usr\/bin:\/bin HOME=\/nonexistent GIT_CONFIG_NOSYSTEM=1/)
  assert.match(installer,/ls-remote --exit-code --heads -- "\$repo" "refs\/heads\/\$branch"/)
  assert.match(installer,/if \(\(!persistent_started\)\); then/)
})

test('restricted builder materializes tracked Git paths without tar or repository metadata', {skip:!hasBash}, () => {
  const updater = readFileSync(new URL('../deploy/update.sh', import.meta.url), 'utf8')
  const start = installer.indexOf('git -C "$HOME/source" read-tree HEAD')
  const end = installer.indexOf('\nnpm ci', start)
  assert(start >= 0 && end > start)
  const materialize = installer.slice(start, end)
  assert(updater.includes(materialize), 'installer and updater use identical Git materialization')
  assert(!materialize.includes('tar '))
  const source = [
    'set -eu',
    'temp=$(mktemp -d "${TMPDIR:-/tmp}/eskiz-git-fixture.XXXXXXXX"); trap \'case "$temp" in */eskiz-git-fixture.*) rm -rf -- "$temp";; esac\' EXIT',
    'mkdir -p "$temp/original/.github" "$temp/original/nested with space" "$temp/release" "$temp/home"',
    'git init -q "$temp/original"',
    'git -C "$temp/original" config user.name Fixture',
    'git -C "$temp/original" config user.email fixture@example.test',
    'printf owners > "$temp/original/.github/CODEOWNERS"; printf bytes > "$temp/original/nested with space/file.txt"',
    'git -C "$temp/original" add .; git -C "$temp/original" commit -qm fixture',
    'printf excluded > "$temp/original/untracked.txt"',
    'export HOME="$temp/home" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null',
    'git clone -q --no-checkout "$temp/original" "$HOME/source"',
    'test "$(git -C "$HOME/source" rev-parse HEAD)" = "$(git -C "$temp/original" rev-parse HEAD)"',
    'set -- "$temp/release"',
    materialize,
    'test "$(cat "$1/.github/CODEOWNERS")" = owners',
    'test "$(cat "$1/nested with space/file.txt")" = bytes',
    'test ! -e "$1/.git"; test ! -e "$1/untracked.txt"; test ! -e "$HOME/source/.github/CODEOWNERS"'
  ].join('\n')+'\n'
  const run = shell(source)
  assert.equal(run.status,0,run.stderr)
})

test('managed installer chooses exactly one modern Node archive for requested architecture', {skip:!hasBash}, () => {
  const start=installer.indexOf('select_archive() {')
  const part=installer.slice(start,installer.indexOf('\n}\n',start)+2)
  // Only selection and version check; input is artificial SHA256 manifest.
  const source='set -eu\narch=$1\nfail(){ exit 97; }\n'+part+'\nselect_archive\nprintf "%s" "$archive"\n'
  const run=(arch,rows)=>spawnSync(bash,['-c',source,'fixture',arch],{input:rows.join('\n')+'\n',encoding:'utf8',timeout:10000})
  const sum='a'.repeat(64)
  const row=filename=>sum+'  '+filename
  const fixtures=[row('node-v22.21.1-linux-x64.tar.xz'),row('node-v22.21.1-linux-arm64.tar.xz'),row('node-v22.21.1-linux-x64.tar.gz')]
  for(const arch of ['x64','arm64']){
    const good=run(arch,fixtures)
    assert.equal(good.status,0,good.stderr)
    assert.equal(good.stdout,'node-v22.21.1-linux-'+arch+'.tar.xz')
  }
  assert.equal(run('x64',[row('node-v22.12.0-linux-x64.tar.xz')]).status,97)
  assert.equal(run('x64',[...fixtures,row('node-v22.22.1-linux-x64.tar.xz')]).status,97)
  assert.equal(run('x64',['bad  node-v22.21.1-linux-x64.tar.xz']).status,97)
})
