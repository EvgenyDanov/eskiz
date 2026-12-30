#!/usr/bin/env bash
# ESKIZ_UPDATE_REQUEST_VERSION=3
# ESKIZ_UPDATE_REQUEST_VERSION=2
# Управляемое обновление ЭСКИЗ. Устанавливается root из доверенной версии.
# HTTP-сервер передаёт SHA и имя ветки; доверенный URL и ограничения - только из корневой конфигурации.
set -euo pipefail
umask 022
[[ $EUID -eq 0 ]] || { echo "Требуется root." >&2; exit 1; }
root=/opt/eskiz
data=/var/lib/eskiz
queue=/var/lib/eskiz-update
config=$root/.env
request=$queue/requests/pending.json
maintenance=$queue/maintenance
service=eskiz.service
runtime=$root/node/bin/node
[[ -x $runtime && -f $config && ! -L $config && -d $root/releases && ! -L $root/releases && -d $data && ! -L $data && -d $queue && ! -L $queue ]]
exec 9>"$queue/worker.lock"
flock -n 9 || exit 0
if [[ -L $request ]]; then rm -f -- "$request"; exit 1; fi
[[ -f $request ]] || exit 0
if [[ -e $maintenance || -L $maintenance ]]; then rm -f -- "$request"; echo "Предыдущая операция требует восстановления; maintenance не снят." >&2; exit 1; fi

# Читаем запрос с правами приложения, не root: даже подмена файла не раскрывает чужие файлы.
raw=$(timeout 5 runuser -u eskiz-app -- head -c 8193 "$request") || { rm -f -- "$request"; exit 1; }
[[ ${#raw} -lt 8193 ]] || { rm -f -- "$request"; exit 1; }
mapfile -t req < <(printf '%s' "$raw" | "$runtime" --input-type=module -e '
import fs from "node:fs";
const x=JSON.parse(fs.readFileSync(0,"utf8"));
const validBranch=b=>typeof b==="string"&&b.length<=100&&/^[a-zA-Z0-9][a-zA-Z0-9._\/-]*$/.test(b)&&!b.includes("..")&&!b.endsWith(".")&&b.split("/").every(s=>s&&!s.startsWith(".")&&!s.endsWith(".lock"));
if(!x||typeof x!=="object"||Array.isArray(x)||!((x.version===1&&Object.keys(x).length===4)||(x.version===2&&Object.keys(x).length===5&&validBranch(x.branch)))||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x.request_id)||typeof x.target_sha!=="string"||!(/^[a-f0-9]{40}$/).test(x.target_sha)||typeof x.request_id!=="string"||typeof x.requested_at!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x.requested_at)||!Number.isFinite(Date.parse(x.requested_at))||!Object.keys(x).every(k=>["version","request_id","target_sha","requested_at",...(x.version===2?["branch"]:[])].includes(k)))process.exit(1);
console.log(x.request_id);console.log(x.target_sha);console.log(x.version===2?x.branch:"");
')
if [[ ${#req[@]} -ne 3 ]]; then rm -f -- "$request"; exit 1; fi
request_id=${req[0]}
target=${req[1]}
requested_branch=${req[2]}
# parseEnv читает dotenv как данные, не выполняя shell и не загружая NODE_OPTIONS из него.
mapfile -t settings < <("$runtime" --input-type=module -e '
import fs from "node:fs";import {parseEnv} from "node:util";import path from "node:path";
const v=parseEnv(fs.readFileSync(process.argv[1],"utf8"));
const db=v.PSC_DB||"/var/lib/eskiz/eskiz.db";
const control=v.PSC_CONTROL_DB||"/var/lib/eskiz/control.db";
const host=v.PSC_HOST;
const validBranch=b=>typeof b==="string"&&b.length<=100&&/^[a-zA-Z0-9][a-zA-Z0-9._\/-]*$/.test(b)&&!b.includes("..")&&!b.endsWith(".")&&b.split("/").every(s=>s&&!s.startsWith(".")&&!s.endsWith(".lock"));
const pinned=v.ESKIZ_UPDATE_BRANCH||"main";
const restriction=v.ESKIZ_UPDATE_ALLOWED_BRANCHES?.trim()||"";
const extras=restriction?restriction.split(",").map(s=>s.trim()):[];
if(!validBranch(pinned)||extras.length>=12||extras.some(b=>!validBranch(b)))process.exit(1);
const allowed=[...new Set([pinned,...extras])];
if(host!=="127.0.0.1"&&host!=="0.0.0.0")process.exit(1);
const safeDb=p=>path.isAbsolute(p)&&path.resolve(p).startsWith("/var/lib/eskiz/");
if(v.ESKIZ_UPDATE_ENABLED!=="1"||v.PSC_AUTH!=="1"||!safeDb(db)||!safeDb(control))process.exit(1);
console.log(v.ESKIZ_UPDATE_REPOSITORY||"https://github.com/EvgenyDanov/eskiz.git");
console.log(pinned);
console.log(v.PORT||"3333");
console.log(path.resolve(db));
console.log(path.resolve(control));
console.log(host);
console.log(restriction?allowed.join(","):"*");
' "$config")
repo=${settings[0]:-}
branch=${settings[1]:-}
port=${settings[2]:-}
configured_db=${settings[3]:-}
configured_control=${settings[4]:-}
host=${settings[5]:-}
allowed_branches=${settings[6]:-}
failure_code=update_failed
old=$(readlink -f "$root/current" || true)
stopped=0
activated=0
maintenance_set=0
backup=''
release=''
status() {
  local state=$1 stage=$2 code=${3:-}
  local tmp
  tmp=$(mktemp "$root/.update-status.XXXXXXXX")
  "$runtime" --input-type=module -e '
import fs from "node:fs";
const [file,state,stage,request_id,target_sha,code]=process.argv.slice(1);
fs.writeFileSync(file,JSON.stringify({version:1,state,stage,request_id,target_sha,updated_at:new Date().toISOString(),...(code?{code}:{})})+"\n");
' "$tmp" "$state" "$stage" "$request_id" "$target" "$code"
  chmod 644 "$tmp"
  mv -Tf "$tmp" "$root/update-status.json"
}
activate() {
  local link="$root/.current-$request_id"
  ln -s "$1" "$link"
  mv -Tf "$link" "$root/current"
}
listener_matches() {
  local pid=$1
  # Только IPv4, точный локальный адрес/порт и PID главного процесса.
  # ss может показывать wildcard как 0.0.0.0 или *, поэтому * разрешён лишь для LAN.
  ss -H -4 -ltnp "sport = :$port" | awk -v endpoint="$host:$port" -v wildcard="*:$port" -v host="$host" -v pid="$pid" '
    NF { count++; if ($4 == endpoint || (host == "0.0.0.0" && $4 == wildcard)) {
      if ($0 ~ (",pid=" pid "([,)]|$)")) matches++
    }}
    END { exit !(count == 1 && matches == 1) }'
}
health() {
  local i expected
  expected=$(basename "$1")
  for i in $(seq 1 36); do
    local pid
    pid=$(systemctl show --property=MainPID --value "$service" 2>/dev/null || true)
    if [[ $pid =~ ^[1-9][0-9]*$ ]] && systemctl is-active --quiet "$service" &&
      listener_matches "$pid" &&
      curl --noproxy '*' -fsS --max-time 5 "http://127.0.0.1:$port/health?strict=1" |
      "$runtime" --input-type=module -e 'import fs from "node:fs"; try { const h=JSON.parse(fs.readFileSync(0,"utf8")); if(h.ok!==true||h.degraded===true||h.release!==process.argv[1])process.exit(1); } catch { process.exit(1) }' "$expected" &&
      systemctl is-active --quiet "$service" && [[ $(systemctl show --property=MainPID --value "$service") == "$pid" ]]; then return 0; fi
    sleep 2
  done
  return 1
}
finish() {
  local code=$?
  trap - EXIT
  set +e
  if ((code)); then
    systemctl stop eskiz-update-build.service >/dev/null 2>&1 || true
    status failed failed "$failure_code"
    if ((stopped)); then
      status running rollback
      if ! systemctl stop "$service" || systemctl is-active --quiet "$service"; then
        status failed failed rollback_stop_failed
        rm -f -- "$request"
        exit 1
      fi
      if ((activated)); then
        if ! (cd "$backup" && sha256sum -c SHA256SUMS); then status failed failed rollback_backup_invalid; rm -f -- "$request"; exit 1; fi
        # До запуска новой версии marker блокировал пользовательские запросы.
        # Не удаляем мигрированные файлы при откате: сохраняем в отдельной папке.
        local rollbackOk=1
        mkdir -m 700 "$backup/failed-data" || rollbackOk=0
        if ((rollbackOk)); then
          while IFS= read -r -d '' p; do
            mv -- "$p" "$backup/failed-data/" || { rollbackOk=0; break; }
          done < <(find "$data" -mindepth 1 -maxdepth 1 -print0)
        fi
        if ((rollbackOk)); then
          tar -xzf "$backup/data.tar.gz" -C "$data" || rollbackOk=0
        fi
        if ((!rollbackOk)); then
          status failed failed rollback_data_failed
          rm -f -- "$request"
          exit 1
        fi
      fi
      if activate "$old" && systemctl start "$service" && health "$old"; then
        status reverted reverted
        if ((maintenance_set)); then rm -f -- "$maintenance"; fi
      else
        status failed failed rollback_health_failed
        # Не открываем рабочие запросы к непроверенному состоянию.
      fi
    else
      if ((maintenance_set)); then rm -f -- "$maintenance"; fi
    fi
  fi
  rm -f -- "$request"
  exit "$code"
}
trap finish EXIT
trap 'exit 1' TERM INT
status running checking
[[ ${#settings[@]} -eq 7 && ( $host == 127.0.0.1 || $host == 0.0.0.0 ) ]]
if [[ -n $requested_branch ]]; then
  [[ $allowed_branches == "*" || ",$allowed_branches," == *",$requested_branch,"* ]] || { failure_code=branch_not_allowed; exit 1; }
  branch=$requested_branch
fi
[[ $repo =~ ^https://github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]+(\.git)?$ && $repo != *..* ]]
[[ $branch =~ ^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$ && $branch != *..* ]]
git check-ref-format "refs/heads/$branch" >/dev/null
[[ $port =~ ^[0-9]{4,5}$ && $port -ge 1024 && $port -le 65535 ]]
[[ "$old" == "$root/releases/"* && -f "$old/revision" && ! -L "$old/revision" ]]
oldrev=$(cat "$old/revision")
[[ $oldrev =~ ^[a-f0-9]{40}$ ]]
if [[ $target == "$oldrev" ]]; then
  if [[ -n $requested_branch ]]; then failure_code=already_current; exit 1; fi
  status succeeded done; exit 0
fi
release=$(mktemp -d "$root/releases/build-XXXXXXXX")
chown eskiz-build:eskiz-build "$release"
status running building
# Код GitHub и npm никогда не выполняются с root-правами.
build_rc=0
systemd-run --unit=eskiz-update-build.service --wait --pipe --collect --quiet \
  --property=Type=exec --property=User=eskiz-build --property=Group=eskiz-build \
  --property=KillMode=control-group --property=SendSIGKILL=yes --property=TimeoutStopSec=15s \
  --property=RuntimeMaxSec=20min --property=NoNewPrivileges=yes --property=ProtectSystem=strict \
  --property=ReadWritePaths="$release" --property=PrivateTmp=yes --property=ProtectHome=yes \
  --property=RestrictSUIDSGID=yes --setenv=HOME="$release/.build" --setenv=PATH="$root/node/bin:/usr/bin:/bin" \
  --setenv=GIT_TERMINAL_PROMPT=0 --setenv=GIT_CONFIG_NOSYSTEM=1 --setenv=GIT_CONFIG_GLOBAL=/dev/null \
  /bin/bash -eu -o pipefail -s -- "$release" "$repo" "$branch" "$target" "$oldrev" <<'BUILD' || build_rc=$?
cd "$1"
mkdir -m 700 "$HOME"
git -c http.followRedirects=false clone --quiet --no-checkout --single-branch --branch "$3" -- "$2" "$HOME/source" || exit 43
[[ $(git -C "$HOME/source" symbolic-ref HEAD) == "refs/heads/$3" ]] || exit 44
[[ $(git -C "$HOME/source" rev-parse HEAD) == "$4" ]] || exit 44
# Не допускаем откат или смену истории без отдельной операции оператора.
git -C "$HOME/source" merge-base --is-ancestor "$5" "$4" || exit 42
# Не используем GNU tar внутри RestrictSUIDSGID: Ubuntu 26.04 блокирует openat2.
# Индекс получаем только из проверенного HEAD; .git и незарегистрированные файлы не копируются.
git -C "$HOME/source" read-tree HEAD
git -C "$HOME/source" diff --cached --quiet HEAD --
git -C "$HOME/source" -c core.hooksPath=/dev/null checkout-index --all --prefix="$1/"
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
node --test --test-concurrency=1 test/demo.test.mjs
BUILD
if ((build_rc != 0)); then
  if ((build_rc == 42)); then failure_code=not_fast_forward;
  elif ((build_rc == 43)); then failure_code=remote_unavailable;
  elif ((build_rc == 44)); then failure_code=target_changed; fi
  exit 1
fi
[[ -d $release && ! -L $release && -d $release/public && ! -L $release/public && -d $release/.build && ! -L $release/.build ]]
# После завершения build cgroup запрещаем hardlinks и нестандартные элементы перед root handoff.
[[ -z $(find "$release" -type f -links +1 -print -quit) ]]
[[ -z $(find "$release" -mindepth 1 ! -type d ! -type f ! -type l -print -quit) ]]
chown -Rh root:root "$release"
find "$release" -type d -exec chmod go-w {} +
find "$release" -type f -exec chmod go-w {} +
[[ ! -L "$release" && ! -L "$release/public" && ! -L "$release/.build" && $(stat -c %u "$release") == 0 && $(stat -c %u "$release/public") == 0 && $(stat -c %u "$release/.build") == 0 ]]
chmod 755 "$release"
rm -rf -- "$release/.build"
rm -f -- "$release/revision" "$release/branch"
printf '%s\n' "$target" > "$release/revision"
printf '%s\n' "$branch" > "$release/branch"
# Цель архива — только новый релиз, а постоянные загрузки не переносятся между релизами.
[[ "$release" == "$root/releases/build-"* ]]
rm -rf -- "$release/public/uploads"
ln -s "$data/uploads" "$release/public/uploads"
status running backup
# Изолируем клиентские запросы до остановки, пока код старой версии ещё обслуживает сервер.
assert_data() {
  [[ -d "$data" && ! -L "$data" && -d "$data/uploads" && ! -L "$data/uploads" ]] || return 1
  [[ "$configured_db" == "$data/"* && "$configured_control" == "$data/"* &&
     -f "$configured_control" && -s "$configured_control" && ! -L "$configured_control" ]] || return 1
  local db="$configured_db" legacy="$(dirname "$configured_db")/printshop.db"
  if [[ $(basename "$configured_db") == eskiz.db && -e "$legacy" ]]; then
    [[ ! -e "$configured_db" ]] || return 1
    db="$legacy"
  fi
  [[ -f "$db" && -s "$db" && ! -L "$db" ]]
}
assert_data || { echo "База отсутствует или выбран неоднозначный/небезопасный путь." >&2; exit 1; }
need=$(du -sk "$data" | awk 'NR==1 {print $1}')
available=$(df -Pk /var/backups/eskiz | awk 'NR==2 {print $4}')
[[ $need =~ ^[0-9]+$ && $available =~ ^[0-9]+$ && $available -gt $((need * 2)) ]] || { echo "Недостаточно места для резервной копии и сохранения неудачного состояния." >&2; exit 1; }
[[ -z $(find "$data" -type l -print -quit) ]] || { echo "Обнаружена символическая ссылка в данных; требуется ручная резервная копия." >&2; exit 1; }
install -m 644 /dev/null "$maintenance"
maintenance_set=1
stopped=1
systemctl stop "$service"
! systemctl is-active --quiet "$service"
assert_data || { echo "Путь к базе изменился после остановки." >&2; exit 1; }
[[ -z $(find "$data" -mindepth 1 ! -type d ! -type f -print -quit) ]] || { echo "Обнаружена ссылка или специальный файл в данных." >&2; exit 1; }
backup=$(mktemp -d "/var/backups/eskiz/update-$(date +%Y%m%d-%H%M%S)-XXXXXXXX")
chmod 700 "$backup"
tar -C "$data" -czf "$backup/data.tar.gz" .
tar -tzf "$backup/data.tar.gz" >/dev/null
cp -p "$config" "$backup/eskiz.env"
( cd "$backup" && sha256sum data.tar.gz eskiz.env > SHA256SUMS && sha256sum -c SHA256SUMS )
status running restarting
activate "$release"
activated=1
systemctl start "$service"
health "$release"
stopped=0
rm -f -- "$maintenance"
status succeeded done
