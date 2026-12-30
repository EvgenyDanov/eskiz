#!/usr/bin/env bash
# Явное обновление закреплённого root-helper; приложение само его не заменяет.
set +x
set -euo pipefail
umask 077
fail() { printf 'Ошибка обновления root-helper: %s\n' "$*" >&2; exit 1; }
[[ $# -eq 2 && $1 =~ ^[a-f0-9]{40}$ && $2 =~ ^[a-f0-9]{64}$ ]] ||
  fail 'Укажите проверенные SHA коммита и SHA256 deploy/update.sh.'
[[ $EUID -eq 0 ]] || fail 'Требуется sudo.'
revision=$1
checksum=$2
root=/opt/eskiz
helper=/usr/local/lib/eskiz
queue=/var/lib/eskiz-update
service=eskiz.service
pathunit=eskiz-update.path
worker=eskiz-update.service
runtime=$root/node/bin/node
safe_root() {
  [[ -e $1 && ! -L $1 && $(stat -c '%u:%g' -- "$1") == 0:0 &&
     -z $(find "$1" -maxdepth 0 -perm /022 -print) ]]
}
for p in "$root" "$root/releases" "$root/node" "$root/node/bin" "$runtime" "$root/.env" "$helper" "$helper/update.sh" "$queue"; do
  safe_root "$p" || fail "Небезопасный или отсутствующий путь: $p"
done
[[ -d $root/releases && -d $helper && -d $queue && -f $helper/update.sh && -x $runtime && -L $root/current ]] ||
  fail 'Нужна действующая управляемая установка.'
[[ $(systemctl show --property=User --value "$service") == eskiz-app ]] ||
  fail 'Миграция предназначена для установки с отдельной служебной учётной записью eskiz-app.'
[[ $(systemctl show --property=ExecStart --value "$worker") == *' /usr/local/lib/eskiz/update.sh'* ]] ||
  fail 'Неожиданная конфигурация root-helper.'
release=$(readlink -f "$root/current")
[[ $release == "$root/releases/"* && -d $release && ! -L $release && -f $release/revision ]] ||
  fail 'Не удалось определить действующий релиз.'
mapfile -t settings < <("$runtime" --input-type=module -e '
import fs from "node:fs"; import {parseEnv} from "node:util";
const v=parseEnv(fs.readFileSync(process.argv[1],"utf8"));
const p=v.PORT||"3333", h=v.PSC_HOST;
if(!/^[1-9][0-9]{3,4}$/.test(p)||+p<1024||+p>65535||
   !["127.0.0.1","0.0.0.0"].includes(h)||v.PSC_AUTH!=="1"||v.ESKIZ_UPDATE_ENABLED!=="1")process.exit(1);
console.log(p);console.log(h);
' "$root/.env")
[[ ${#settings[@]} -eq 2 ]] || fail 'Проверьте PORT, PSC_HOST, PSC_AUTH и ESKIZ_UPDATE_ENABLED в .env.'
port=${settings[0]}
host=${settings[1]}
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
  local pid i
  for ((i=0;i<36;i++)); do
    pid=$(systemctl show --property=MainPID --value "$service" 2>/dev/null || true)
    if [[ $pid =~ ^[1-9][0-9]*$ ]] && systemctl is-active --quiet "$service" &&
       listener_matches "$pid" &&
       curl --noproxy '*' -fsS --max-time 5 "http://127.0.0.1:$port/health?strict=1" |
         "$runtime" --input-type=module -e 'import fs from "node:fs";const h=JSON.parse(fs.readFileSync(0,"utf8"));if(h.ok!==true||h.degraded===true||h.release!==process.argv[1])process.exit(1)' "$(basename "$release")" 2>/dev/null &&
       systemctl is-active --quiet "$service" && [[ $(systemctl show --property=MainPID --value "$service") == "$pid" ]]; then return 0; fi
    sleep 2
  done
  return 1
}
idle() {
  [[ $(systemctl show --property=ActiveState --value "$worker") == inactive &&
     ! -e $queue/requests/pending.json && ! -L $queue/requests/pending.json &&
     ! -e $queue/maintenance && ! -L $queue/maintenance ]]
}
idle || fail 'Есть активное, ожидающее обновление или maintenance. Не удаляйте эти файлы.'
systemctl is-active --quiet "$service" || fail 'Рабочая служба не активна.'
health || fail 'Текущая служба не прошла проверку здоровья; сначала устраните ошибку.'
# Скачиваем только объект из проверенного коммита официального репозитория в root-owned tmp.
# Не читаем пользовательский .git, не запускаем скачанный код, не используем npm/хуки.
tmp=$(mktemp -d /tmp/eskiz-helper.XXXXXXXX)
candidate=''
backup=''
path_stopped=0
app_stopped=0
replaced=0
finished=0
path_was_active=0
finish() {
  local rc=$?
  trap - EXIT
  set +e
  if ((rc && !finished)); then
    if ((replaced)); then
      systemctl stop "$pathunit" || true
      printf 'Возвращаем предыдущий root-helper.\n' >&2
      candidate=$(mktemp "$helper/.update-rollback.XXXXXXXX")
      if install -o root -g root -m 755 "$backup" "$candidate" && mv -Tf "$candidate" "$helper/update.sh"; then
        replaced=0
      else
        echo 'Не удалось вернуть helper; наблюдатель оставлен выключенным.' >&2
      fi
    fi
    if ((app_stopped)); then systemctl start "$service" || echo 'Проверьте eskiz.service.' >&2; fi
    if ((path_stopped && path_was_active && !replaced)); then
      if idle && health; then systemctl start "$pathunit" || true
      else echo 'Наблюдатель оставлен выключенным из-за очереди/maintenance.' >&2; fi
    fi
  fi
  [[ -z $candidate || $candidate != "$helper/.update-"* ]] || rm -f -- "$candidate"
  [[ $tmp == /tmp/eskiz-helper.* && -d $tmp && ! -L $tmp ]] && rm -rf -- "$tmp"
  exit "$rc"
}
trap finish EXIT
trap 'exit 1' INT TERM
git_clean() {
  timeout 90 env -i PATH=/usr/bin:/bin HOME="$tmp" GIT_CONFIG_NOSYSTEM=1 \
    GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/bin/false \
    /usr/bin/git -C "$tmp" -c credential.helper= -c http.followRedirects=false "$@"
}
git_clean init --quiet
git_clean fetch --quiet --depth=1 --no-tags https://github.com/EvgenyDanov/eskiz.git "$revision"
[[ $(git_clean rev-parse --verify FETCH_HEAD) == "$revision" ]] || fail 'Получен другой коммит.'
git_clean cat-file blob "$revision:deploy/update.sh" > "$tmp/update.sh"
printf '%s  %s\n' "$checksum" "$tmp/update.sh" | sha256sum --check --strict -
bash -n "$tmp/update.sh"
# Перед заменой выключаем наблюдатель, блокируем worker и исключаем новые запросы.
if systemctl is-active --quiet "$pathunit"; then path_was_active=1; fi
path_stopped=1
systemctl stop "$pathunit"
idle || fail 'Обновление уже началось. Helper не заменён.'
[[ ! -L $queue/worker.lock ]] || fail 'Небезопасный worker.lock.'
if [[ -e $queue/worker.lock ]]; then safe_root "$queue/worker.lock" && [[ -f $queue/worker.lock ]] || fail 'Небезопасный worker.lock.'; fi
exec 9>>"$queue/worker.lock"
flock -n 9 || fail 'Worker уже выполняется.'
idle || fail 'Обновление уже началось.'
[[ $(readlink -f "$root/current") == "$release" ]] || fail 'Релиз изменился, повторите проверку.'
app_stopped=1
systemctl stop "$service"
! systemctl is-active --quiet "$service" || fail 'Не удалось остановить приложение.'
idle || fail 'После остановки появилась очередь или maintenance. Helper не заменён.'
safe_root "$helper/update.sh" || fail 'Helper изменился до замены.'
backup=$(mktemp "$helper/update.sh.previous.XXXXXXXX")
install -o root -g root -m 600 "$helper/update.sh" "$backup"
candidate=$(mktemp "$helper/.update-new.XXXXXXXX")
install -o root -g root -m 755 "$tmp/update.sh" "$candidate"
printf '%s  %s\n' "$checksum" "$candidate" | sha256sum --check --strict -
mv -Tf "$candidate" "$helper/update.sh"
replaced=1
systemctl start "$service"
health || fail 'Приложение не прошло строгую проверку после замены helper.'
idle || fail 'Появилась очередь; необходима ручная проверка.'
systemctl start "$pathunit"
systemctl is-active --quiet "$pathunit" || fail 'Наблюдатель не запущен.'
finished=1
printf 'Root-helper обновлён. Резервная копия: %s\n' "$backup"
