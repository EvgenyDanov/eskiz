import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8')
const script = read('deploy/update.sh')

test('managed updater consumes only the fixed queue and exact trusted revision', () => {
  assert.match(script, /queue=\/var\/lib\/eskiz-update/)
  assert.match(script, /request=\$queue\/requests\/pending\.json/)
  assert.match(script, /maintenance=\$queue\/maintenance/)
  assert.match(script, /flock -n 9/)
  assert.match(script, /runuser -u eskiz -- head -c 8193/)
  assert.match(script, /target_sha/)
  assert.match(script, /GIT_CONFIG_NOSYSTEM=1/)
  assert.match(script, /http\.followRedirects=false clone/)
  assert.match(script, /symbolic-ref HEAD/)
  assert.match(script, /merge-base --is-ancestor/)
  assert.doesNotMatch(script, /git pull|git reset --hard|eval "\$/)
})

test('managed updater builds unprivileged, backs up before switch and verifies actual release', () => {
  const build = script.indexOf('runuser -u eskiz-build -- env -i')
  const check = script.indexOf('node --test --test-concurrency=1 test/demo.test.mjs')
  const maintenance = script.indexOf('install -m 644 /dev/null "$maintenance"')
  const backup = script.indexOf('tar -C "$data" -czf "$backup/data.tar.gz"')
  const verified = script.indexOf('sha256sum -c SHA256SUMS', backup)
  const switchAt = script.indexOf('activate "$release"', verified)
  const health = script.indexOf('health "$release"', switchAt)
  const done = script.indexOf('status succeeded done', health)
  assert.ok(build >= 0 && build < check && check < maintenance && maintenance < backup && backup < verified && verified < switchAt && switchAt < health && health < done)
  assert.match(script, /h\.ok!==true\|\|h\.degraded===true\|\|h\.release!==process\.argv\[1\]/)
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
  assert.match(app, /User=eskiz\nGroup=eskiz/)
  assert.match(app, /ProtectSystem=strict/)
  assert.match(app, /^ReadWritePaths=\/var\/lib\/eskiz \/var\/lib\/eskiz-update\/requests$/m)
  assert.match(path, /^PathExists=\/var\/lib\/eskiz-update\/requests\/pending\.json$/m)
  assert.match(worker, /^ExecStart=\/bin\/bash \/usr\/local\/lib\/eskiz\/update\.sh$/m)
  assert.match(worker, /ProtectSystem=strict/)
})
