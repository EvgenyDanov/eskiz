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
    /ss -H -ltnp "sport = :\$port" \| grep -E/,
    /grep -Eq "pid=\$pid\(\[,\)\]\|\$\)"/,
    /systemctl is-active --quiet "\$service" && \[\[ \$\(systemctl show --property=MainPID --value "\$service"\) == "\$pid" \]\]/,
    /git -c http.followRedirects=false clone/, /symbolic-ref --quiet HEAD\) == "refs\/heads\/\$3"/,
    /git -C "\$HOME\/source" read-tree HEAD/, /git -C "\$HOME\/source" diff --cached --quiet HEAD --/, /git -C "\$HOME\/source" -c core\.hooksPath=\/dev\/null checkout-index --all --prefix="\$1\/"/,
    /npm ci --omit=dev --ignore-scripts/, /node --test --test-concurrency=1 test\/demo.test.mjs/,
    /chmod 600 "\$root\/\.env"/, /ln -s "\$data\/uploads" "\$release\/public\/uploads"/,
    /install -o root -g root -m 755 "\$script_dir\/update.sh"/,
    /PSC_AUTH=1\nPSC_HOST=127\.0\.0\.1\nPORT=\$port/,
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
})

// Use the installer's actual fresh guard with mock NSS/systemd and temporary paths.
// No user is created or modified, and no package or service action runs.
test('managed fresh preflight permits an existing SSH eskiz user but refuses occupied service identities', {skip:!hasBash}, () => {
  const begin = installer.indexOf('fresh() {')
  const end = installer.indexOf('\nfresh\n', begin)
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
  const args = installer.slice(installer.indexOf('admin=\'\''),installer.indexOf('[[ $EUID'))
  const validation = installer.slice(installer.indexOf('[[ $admin =~'),installer.indexOf('case "$(dpkg'))
  const source='set -eu\nfail(){ echo "rejected" >&2; exit 97; }\n'+args+validation+'\nprintf "%s|%s|%s|%s" "$admin" "$port" "$repo" "$branch"\n'
  const good = shell(source,['--admin-email','Owner@example.com'])
  assert.equal(good.status,0,good.stderr)
  assert.equal(good.stdout,'owner@example.com|3333|https://github.com/EvgenyDanov/eskiz.git|main')
  for(const bad of [
    [],['--admin-email','owner@invalid'],['--admin-email','owner@example.com\nPSC_AUTH=0'],
    ['--admin-email','x@example.com','--port','00080'],['--admin-email','x@example.com','--port','65536'],
    ['--admin-email','x@example.com','--repo','https://not-github.com/a/b'],
    ['--admin-email','x@example.com','--repo','https://github.com/x/y?token=secret'],
    ['--admin-email','x@example.com','--branch','--upload-pack=bad'],
    ['--admin-email','x@example.com','--branch','foo;id'],['--admin-email','x@example.com','--branch','../main']
  ]) assert.equal(shell(source,bad).status,97,JSON.stringify(bad))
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
  const part=installer.slice(installer.indexOf('mapfile -t matches'),installer.indexOf('(\n  cd "$tmp"'))
    .replace('"$tmp/sums"','/dev/stdin')
  // Only selection and version check; input is artificial SHA256 manifest.
  const source='set -eu\narch=$1\nfail(){ exit 97; }\n'+part+'\nprintf "%s" "$archive"\n'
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
