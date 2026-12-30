#!/usr/bin/env bash
# Первичная управляемая установка на Debian/Ubuntu, не мигратор.
set +x
set -euo pipefail
umask 022
fail() { printf 'Ошибка установки ЭСКИЗ: %s\n' "$*" >&2; exit 1; }
usage() {
  cat <<'HELP'
sudo bash deploy/install-managed.sh --admin-email admin@example.com [--port 3333]
    [--repo https://github.com/EvgenyDanov/eskiz.git] [--branch main]
Только чистая установка на Debian/Ubuntu (systemd), x64/arm64.
ЭСКИЗ слушает 127.0.0.1. Для доступа извне настройте HTTPS-прокси.
HELP
}
admin=''
port=3333
repo=https://github.com/EvgenyDanov/eskiz.git
branch=main
while (($#)); do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --admin-email|--port|--repo|--branch)
      (($# >= 2)) && [[ -n $2 && $2 != --* ]] || fail "Укажите значение $1."
      case "$1" in
        --admin-email) admin=$2 ;;
        --port) port=$2 ;;
        --repo) repo=$2 ;;
        --branch) branch=$2 ;;
      esac
      shift 2 ;;
    *) fail 'Неизвестный параметр. См. --help.' ;;
  esac
done
[[ $EUID -eq 0 && -d /run/systemd/system && -x /usr/bin/apt-get ]] ||
  fail 'Требуются root, Debian/Ubuntu и работающий systemd.'
[[ -r /etc/os-release ]] || fail 'Не удалось определить дистрибутив.'
os=$(sed -nE 's/^ID="?([a-z]+)"?$/\1/p' /etc/os-release)
[[ $os == debian || $os == ubuntu ]] || fail 'Поддерживаются только Debian и Ubuntu.'
[[ $admin =~ ^[A-Za-z0-9][A-Za-z0-9._+-]{0,62}@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,63}$ &&
   ${#admin} -le 254 && $admin != *..* ]] || fail 'Укажите корректный --admin-email.'
admin=${admin,,}
[[ $port =~ ^[1-9][0-9]{3,4}$ && $port -ge 1024 && $port -le 65535 ]] || fail 'Порт должен быть от 1024 до 65535.'
[[ $repo =~ ^https://github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]+(\.git)?$ && $repo != *..* ]] ||
  fail 'Разрешён только публичный репозиторий HTTPS GitHub без параметров.'
[[ $branch =~ ^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$ && $branch != *..* ]] || fail 'Недопустимая ветка Git.'
case "$(dpkg --print-architecture)" in
  amd64) arch=x64 ;;
  arm64) arch=arm64 ;;
  *) fail 'Поддерживаются только x64 и arm64.' ;;
esac
root=/opt/eskiz
data=/var/lib/eskiz
queue=/var/lib/eskiz-update
backup=/var/backups/eskiz
helper=/usr/local/lib/eskiz
unitdir=/etc/systemd/system
service=eskiz.service
pathunit=eskiz-update.path
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
for source in update.sh eskiz-update.service eskiz-update.path eskiz-managed.service; do
  [[ -f $script_dir/$source && ! -L $script_dir/$source ]] || fail 'Запускайте из полного доверенного checkout.'
done
exec 9>/run/lock/eskiz-install-managed.lock
flock -n 9 || fail 'Другая установка уже выполняется.'
# Не меняем существующие установки, в том числе частично выполненные.
fresh() {
  local p account unit
  for p in "$root" "$data" "$queue" "$backup" "$helper" \
    "$unitdir/$service" "$unitdir/$pathunit" "$unitdir/eskiz-update.service" \
    "$unitdir/$service.d" "$unitdir/$pathunit.d" "$unitdir/eskiz-update.service.d"; do
    [[ ! -e $p && ! -L $p ]] || fail "Уже существует $p. Установка не меняет существующие данные."
  done
  for account in eskiz-app eskiz-build; do
    if getent passwd "$account" >/dev/null || getent group "$account" >/dev/null; then
      fail "Учётная запись или группа $account уже существует. Нужна чистая установка."
    fi
  done
  for unit in "$service" "$pathunit" eskiz-update.service; do
    if systemctl cat "$unit" >/dev/null 2>&1; then fail "Юнит $unit уже существует."; fi
  done
}
fresh
[[ -t 0 && -t 1 ]] || fail 'Запускайте из локального или SSH-терминала без перенаправления вывода.'
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends ca-certificates curl xz-utils openssl git iproute2 util-linux
git check-ref-format "refs/heads/$branch" >/dev/null || fail 'Недопустимая ветка Git.'
listeners=$(ss -H -ltn "sport = :$port") || fail "Не удалось проверить порт."
[[ -z $listeners ]] || fail 'Порт уже занят. Выберите другой.'
fresh

# Ошибки оставляют состояние для диагностики и не стирают базу.
tmp=$(mktemp -d /tmp/eskiz-install.XXXXXXXX)
started=0
path_enabled=0
finished=0
finish() {
  local rc=$?
  trap - EXIT
  set +e
  [[ -n $tmp && $tmp == /tmp/eskiz-install.* && -d $tmp ]] && rm -rf -- "$tmp"
  if ((rc != 0 && !finished)); then
    systemctl stop eskiz-install-build.service >/dev/null 2>&1 || true
    ((path_enabled)) && systemctl disable --now "$pathunit" >/dev/null 2>&1
    ((started)) && systemctl disable --now "$service" >/dev/null 2>&1
    echo 'Установка не завершена. Рабочая служба не подтверждена. Состояние оставлено для диагностики; не переустанавливайте поверх него.' >&2
    echo 'Проверьте: journalctl -u eskiz.service -n 100 --no-pager' >&2
  fi
  exit "$rc"
}
trap finish EXIT
trap 'exit 1' INT TERM
install -d -o root -g root -m 755 "$root" "$root/releases"
install -d -o root -g root -m 700 "$backup"
useradd --system --user-group --no-create-home --home-dir "$data" --shell /usr/sbin/nologin eskiz-app
useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin eskiz-build
install -d -o eskiz-app -g eskiz-app -m 700 "$data" "$data/uploads"
install -d -o root -g root -m 755 "$queue"
install -d -o root -g eskiz-app -m 770 "$queue/requests"
install -d -o root -g root -m 755 "$helper"
runuser -u eskiz-build -- test ! -x "$data" || fail 'Сборщик не должен иметь доступа к данным.'

# Официальный Node 22.x: проверяем точное имя архива и SHA-256.
base=https://nodejs.org/dist/latest-v22.x
curl --proto '=https' --tlsv1.2 -fsS --retry 3 "$base/SHASUMS256.txt" -o "$tmp/sums"
mapfile -t matches < <(awk -v a="$arch" '$1 ~ /^[a-f0-9]+$/ && length($1)==64 && $2 ~ ("^node-v22\\.[0-9]+\\.[0-9]+-linux-" a "\\.tar\\.xz$") {print $2}' "$tmp/sums")
[[ ${#matches[@]} -eq 1 ]] || fail 'Не найден единственный подходящий архив Node 22.x.'
archive=${matches[0]}
[[ $archive =~ ^node-v22\.([0-9]+)\.([0-9]+)-linux-(x64|arm64)\.tar\.xz$ && ${BASH_REMATCH[1]} -ge 13 ]] ||
  fail 'Требуется Node 22.13+.'
(
  cd "$tmp"
  curl --proto '=https' --tlsv1.2 -fsS --retry 3 "$base/$archive" -o "$archive"
  awk -v file="$archive" '$2==file' sums | sha256sum --check --strict -
  install -d -m 755 "$root/node"
  tar --no-same-owner -xJf "$archive" -C "$root/node" --strip-components=1
)
runtime=$root/node/bin/node
"$runtime" -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major!==22||minor<13) process.exit(1)'
# Сборщик не читает данные, конфиг и очередь. Никаких npm-скриптов.
release=$(mktemp -d "$root/releases/build-XXXXXXXX")
chown eskiz-build:eskiz-build "$release"
# Транзиентный unit гарантирует остановку всей cgroup (включая фоновые
# дочерние процессы npm/test) до смены владельца каталога на root.
systemd-run --unit=eskiz-install-build.service --wait --pipe --collect --quiet \
  --property=Type=exec --property=User=eskiz-build --property=Group=eskiz-build \
  --property=KillMode=control-group --property=SendSIGKILL=yes \
  --property=TimeoutStopSec=15s --property=RuntimeMaxSec=20min \
  --property=NoNewPrivileges=yes --property=ProtectSystem=strict \
  --property=ReadWritePaths="$release" --property=PrivateTmp=yes --property=ProtectHome=yes \
  --property=RestrictSUIDSGID=yes \
  --setenv=HOME="$release/.build" --setenv=PATH="$root/node/bin:/usr/bin:/bin" \
  --setenv=GIT_TERMINAL_PROMPT=0 --setenv=GIT_CONFIG_NOSYSTEM=1 --setenv=GIT_CONFIG_GLOBAL=/dev/null \
  /bin/bash -eu -o pipefail -s -- "$release" "$repo" "$branch" <<'BUILD'
cd "$1"
mkdir -m 700 "$HOME"
git -c http.followRedirects=false clone --quiet --no-checkout --single-branch --branch "$3" -- "$2" "$HOME/source"
[[ $(git -C "$HOME/source" symbolic-ref --quiet HEAD) == "refs/heads/$3" ]]
# Не используем GNU tar внутри RestrictSUIDSGID: Ubuntu 26.04 блокирует openat2.
# Индекс получаем только из проверенного HEAD; .git и незарегистрированные файлы не копируются.
git -C "$HOME/source" read-tree HEAD
git -C "$HOME/source" diff --cached --quiet HEAD --
git -C "$HOME/source" -c core.hooksPath=/dev/null checkout-index --all --prefix="$1/"
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
node --test --test-concurrency=1 test/demo.test.mjs
git -C "$HOME/source" rev-parse --verify HEAD > "$HOME/revision"
BUILD
[[ -d $release && ! -L $release && -d $release/public && ! -L $release/public &&
   -d $release/.build && ! -L $release/.build &&
   -f $release/.build/revision && ! -L $release/.build/revision ]] || fail 'Сборка не создала ожидаемый релиз.'
# После завершения build cgroup запрещаем hardlinks и нестандартные элементы перед root handoff.
[[ -z $(find "$release" -type f -links +1 -print -quit) ]]
[[ -z $(find "$release" -mindepth 1 ! -type d ! -type f ! -type l -print -quit) ]]
chown -Rh root:root "$release"
chmod 755 "$release"
find "$release" -type d -exec chmod go-w {} +
find "$release" -type f -exec chmod go-w {} +
# После завершения unit и смены владельца повторно проверяем каждый
# компонент пути. Не читаем revision и не удаляем файлы через symlink.
[[ -d $release && ! -L $release && -d $release/public && ! -L $release/public &&
   -d $release/.build && ! -L $release/.build &&
   -f $release/.build/revision && ! -L $release/.build/revision ]] ||
  fail 'Небезопасный путь релиза после смены владельца.'
for locked in "$release" "$release/public" "$release/.build" "$release/.build/revision"; do
  [[ $(stat -c '%u:%g' -- "$locked") == 0:0 ]] || fail 'Релиз не принадлежит root.'
  [[ -z $(find "$locked" -maxdepth 0 -perm /022 -print) ]] || fail 'Релиз допускает запись не от root.'
done
revision=$(cat "$release/.build/revision")
[[ $revision =~ ^[a-f0-9]{40}$ ]] || fail 'Не удалось определить точную ревизию.'
rm -f -- "$release/revision"
printf '%s\n' "$revision" > "$release/revision"
rm -rf -- "$release/.build"
rm -rf -- "$release/public/uploads"
ln -s "$data/uploads" "$release/public/uploads"
# systemd читает конфиг до сброса привилегий.
secret=$(openssl rand -hex 32)
[[ $secret =~ ^[a-f0-9]{64}$ ]] || fail 'Не удалось создать секрет.'
(umask 077; cat > "$root/.env" <<EOF
PSC_AUTH=1
PSC_HOST=127.0.0.1
PORT=$port
PSC_SECRET=$secret
PSC_DB=$data/eskiz.db
PSC_CONTROL_DB=$data/control.db
PSC_ADMIN_EMAIL=$admin
PSC_SOURCE_URL=
ESKIZ_UPDATE_ENABLED=1
ESKIZ_UPDATE_REPOSITORY=$repo
ESKIZ_UPDATE_BRANCH=$branch
EOF
)
unset secret
chmod 600 "$root/.env"
# Root helper из того же доверенного пакета установщика, НЕ из сборки.
install -o root -g root -m 755 "$script_dir/update.sh" "$helper/update.sh"
install -o root -g root -m 644 "$script_dir/eskiz-managed.service" "$unitdir/$service"
install -o root -g root -m 644 "$script_dir/eskiz-update.service" "$unitdir/eskiz-update.service"
install -o root -g root -m 644 "$script_dir/eskiz-update.path" "$unitdir/$pathunit"
ln -s "$release" "$root/current"
systemctl daemon-reload
# Зарезервированный адрес администратора создаёт штатная CLI.
# --pipe подключает потоки команды к терминалу, а не к журналу.
echo 'Первичная учётная запись. Сохраните пароль в безопасном месте:'
systemd-run --unit=eskiz-bootstrap --wait --pipe --collect \
  --property=Type=exec --property=User=eskiz-app --property=Group=eskiz-app \
  --property=WorkingDirectory="$root/current" --property=EnvironmentFile="$root/.env" \
  --property=UMask=0077 --property=NoNewPrivileges=yes --property=ProtectSystem=strict \
  --property=ReadWritePaths="$data" --property=PrivateTmp=yes --property=ProtectHome=yes \
  "$runtime" --no-warnings bin/admin.mjs create-shop 'ЭСКИЗ' "$admin"
listeners=$(ss -H -ltn "sport = :$port") || fail "Не удалось проверить порт."
[[ -z $listeners ]] || fail 'Порт был занят во время установки.'
started=1
systemctl start "$service"
ok=0
for ((i=0;i<36;i++)); do
  pid=$(systemctl show --property=MainPID --value "$service" 2>/dev/null || true)
  if [[ $pid =~ ^[1-9][0-9]*$ ]] && systemctl is-active --quiet "$service" &&
     ss -H -ltnp "sport = :$port" | grep -E "127\.0\.0\.1:$port[[:space:]]" | grep -Eq "pid=$pid([,)]|$)" &&
     curl --noproxy '*' -fsS --max-time 5 "http://127.0.0.1:$port/health?strict=1" |
       "$runtime" --input-type=module -e 'import fs from "node:fs";const x=JSON.parse(fs.readFileSync(0,"utf8"));if(x.ok!==true||x.degraded===true||x.release!==process.argv[1])process.exit(1)' "$(basename "$release")" 2>/dev/null &&
     systemctl is-active --quiet "$service" && [[ $(systemctl show --property=MainPID --value "$service") == "$pid" ]]; then
    ok=1; break
  fi
  sleep 2
done
((ok)) || fail 'Строгая проверка здоровья не прошла.'
systemctl enable "$service"
path_enabled=1
systemctl enable --now "$pathunit"
systemctl is-active --quiet "$pathunit" || fail 'Не запущен наблюдатель обновлений.'
finished=1
printf 'ЭСКИЗ готов: ревизия %s, адрес http://127.0.0.1:%s/\n' "$revision" "$port"
echo 'Внешний доступ: создайте HTTPS-прокси; настройки и секреты в /opt/eskiz/.env (root-only).'
