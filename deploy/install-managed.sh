#!/usr/bin/env bash
# Первичная управляемая установка на Debian/Ubuntu, не мигратор.
set +x
set -euo pipefail
umask 022
phase='параметры'
fail() { printf 'Ошибка установки ЭСКИЗ (%s): %s\n' "$phase" "$*" >&2; exit 1; }
step() { phase=$1; printf '\n==> %s\n' "$phase"; }
usage() {
  cat <<'HELP'
sudo bash deploy/install-managed.sh
    Интерактивно: email администратора, порт (3333), подтверждение. Для LAN добавьте --listen lan.
sudo bash deploy/install-managed.sh --admin-email admin@example.com [--port 3333] [--listen localhost|lan]
    [--repo https://github.com/EvgenyDanov/eskiz.git] [--branch main]
sudo bash deploy/install-managed.sh --check [--port 3333] [--listen localhost|lan] [--admin-email admin@example.com]
    Проверка готовности без установки, без создания учётных записей и путей.
Только чистая установка на Debian/Ubuntu (systemd), x64/arm64.
По умолчанию ЭСКИЗ слушает 127.0.0.1; --listen lan открывает тот же порт на IPv4-интерфейсах.
LAN: ограничьте порт локальной сетью в firewall; для внешнего доступа нужен HTTPS-прокси.
HELP
}
admin=''
port=3333
port_given=0
listen=localhost
check_only=0
interactive=0
repo=https://github.com/EvgenyDanov/eskiz.git
branch=main
while (($#)); do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --check) check_only=1; shift ;;
    --admin-email|--port|--repo|--branch|--listen)
      (($# >= 2)) && [[ -n $2 && $2 != --* ]] || fail "Укажите значение $1."
      case "$1" in
        --admin-email) admin=$2 ;;
        --port) port=$2; port_given=1 ;;
        --listen) listen=$2 ;;
        --repo) repo=$2 ;;
        --branch) branch=$2 ;;
      esac
      shift 2 ;;
    *) fail 'Неизвестный параметр. См. --help.' ;;
  esac
done
step 'Проверка системы'
[[ $EUID -eq 0 ]] || fail 'Запустите команду через sudo: sudo bash deploy/install-managed.sh'
[[ -d /run/systemd/system && -x /usr/bin/apt-get ]] ||
  fail 'Требуются Debian/Ubuntu с работающим systemd и apt-get. Не устанавливайте в контейнер без systemd.'
[[ -r /etc/os-release ]] || fail 'Не удалось определить дистрибутив.'
os=$(sed -nE 's/^ID="?([a-z]+)"?$/\1/p' /etc/os-release)
[[ $os == debian || $os == ubuntu ]] || fail 'Поддерживаются только Debian и Ubuntu.'
for required in systemctl getent dpkg flock timeout awk; do
  command -v "$required" >/dev/null || fail "Отсутствует системная команда $required. Установите штатный пакет Debian/Ubuntu и повторите проверку."
done
systemctl show --property=Version --value >/dev/null || fail 'Не удалось связаться с systemd. Проверьте состояние системы.'
prompt_admin() {
  interactive=1
  read -r -p 'Email администратора ЭСКИЗ: ' admin || fail 'Не получен email.'
  if ((!port_given)); then
    local entered_port
    read -r -p 'Порт приложения [3333]: ' entered_port || fail 'Не получен порт.'
    port=${entered_port:-3333}
  fi
}
if ((!check_only)); then
  [[ -t 0 && -t 1 ]] || fail 'Запускайте из SSH-терминала без перенаправления вывода: пароль администратора будет показан один раз.'
  if [[ -z $admin ]]; then prompt_admin; fi
fi
validate_args() {
  case "$listen" in
    localhost) host=127.0.0.1; trust_proxy=1 ;;
    lan) host=0.0.0.0; trust_proxy=false ;;
    *) fail 'Режим --listen: localhost или lan.' ;;
  esac
  if [[ -n $admin || $check_only -eq 0 ]]; then
    [[ $admin =~ ^[A-Za-z0-9][A-Za-z0-9._+-]{0,62}@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,63}$ &&
       ${#admin} -le 254 && $admin != *..* ]] || fail 'Укажите корректный email администратора (например, --admin-email admin@example.com).'
    admin=${admin,,}
  fi
  [[ $port =~ ^[1-9][0-9]{3,4}$ && $port -ge 1024 && $port -le 65535 ]] || fail 'Порт должен быть от 1024 до 65535.'
  [[ $repo =~ ^https://github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]+(\.git)?$ && $repo != *..* ]] ||
    fail 'Разрешён только публичный репозиторий HTTPS GitHub без параметров.'
  [[ $branch =~ ^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$ && $branch != *..* ]] || fail 'Недопустимая ветка Git.'
}
validate_args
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
  [[ -f $script_dir/$source && ! -L $script_dir/$source ]] || fail 'Запустите из полного доверенного checkout ЭСКИЗ: git pull --ff-only.'
done

confirm_install() {
  local answer
  printf 'Адрес прослушивания: %s (%s)\n' "$host" "$listen"
  if [[ $listen == lan ]]; then echo 'LAN: ограничьте порт локальной сетью; прямой HTTP без TLS.'; fi
  printf '\nПлан: новая установка ЭСКИЗ\n  Адрес (локально): http://127.0.0.1:%s/\n  Администратор: %s\n  Источник: %s (%s)\n' "$port" "$admin" "$repo" "$branch"
  printf '  Создаст служебные учётные записи eskiz-app и eskiz-build, каталоги %s и %s.\n' "$root" "$data"
  read -r -p 'Начать установку? [нет]: ' answer || return 1
  case "${answer,,}" in y|yes|да|д) return 0 ;; *) return 1 ;; esac
}
# В режиме проверки не создаём даже файл блокировки.
if ((!check_only)); then
  if ((interactive)) && ! confirm_install; then echo 'Установка отменена, изменения не внесены.'; exit 0; fi
  exec 9>/run/lock/eskiz-install-managed.lock
  flock -n 9 || fail 'Другая установка уже выполняется. Дождитесь её завершения.'
fi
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
step 'Проверка отсутствия существующей установки'
fresh
check_port() {
  local required=$1 listeners
  if ! command -v ss >/dev/null; then
    ((required)) && fail 'Команда ss отсутствует после установки iproute2.'
    echo '  Порт: не проверен (нет ss; установщик добавит iproute2 и проверит повторно).'
    return
  fi
  listeners=$(ss -H -ltn "sport = :$port") || fail 'Не удалось проверить, свободен ли порт.'
  [[ -z $listeners ]] || fail "Порт $port уже занят. Выберите другой: --port 3334"
  printf '  Порт %s свободен.\n' "$port"
}
check_repository() {
  local required=$1
  if [[ ! -x /usr/bin/git ]]; then
    ((required)) && fail 'Git не найден после установки пакетов.'
    echo '  Репозиторий: не проверен (Git будет установлен).'
    return
  fi
  git check-ref-format "refs/heads/$branch" >/dev/null || fail 'Недопустимая ветка Git.'
  # Публичный HTTPS, без конфигурации checkout/пользователя, интерактивного входа и перенаправлений.
  timeout 45 env -i PATH=/usr/bin:/bin HOME=/nonexistent GIT_CONFIG_NOSYSTEM=1 \
    GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/bin/false \
    /usr/bin/git -C / -c credential.helper= -c http.followRedirects=false \
    ls-remote --exit-code --heads -- "$repo" "refs/heads/$branch" >/dev/null ||
    fail "Не удалось получить публичную ветку $branch. Проверьте адрес репозитория и доступ к github.com по HTTPS."
  echo '  Публичная ветка GitHub доступна.'
}
base=https://nodejs.org/dist/latest-v22.x
select_archive() {
  local -a matches
  mapfile -t matches < <(awk -v a="$arch" '$1 ~ /^[a-f0-9]+$/ && length($1)==64 && $2 ~ ("^node-v22[.][0-9]+[.][0-9]+-linux-" a "[.]tar[.]xz$") {print $2}')
  [[ ${#matches[@]} -eq 1 ]] || fail 'Не найден единственный подходящий архив Node 22.x.'
  archive=${matches[0]}
  [[ $archive =~ ^node-v22\.([0-9]+)\.([0-9]+)-linux-(x64|arm64)\.tar\.xz$ && ${BASH_REMATCH[1]} -ge 13 ]] ||
    fail 'Требуется Node 22.13+.'
}
download_manifest() {
  /usr/bin/curl -q --proto '=https' --tlsv1.2 -fsS --connect-timeout 15 --max-time 60 --retry 2 "$base/SHASUMS256.txt"
}
if ((check_only)); then
  step 'Проверка места и инструментов'
  df -h /opt /var/lib /tmp || fail 'Не удалось проверить свободное место.'
  for tool in curl git ss xz openssl; do
    if ! command -v "$tool" >/dev/null; then printf '  %s не найден: будет установлен из системных пакетов.\n' "$tool"; fi
  done
  step 'Проверка порта и доступа в интернет'
  printf 'Адрес прослушивания: %s (%s)\n' "$host" "$listen"
  check_port 0
  check_repository 0
  if [[ -x /usr/bin/curl ]]; then
    manifest=$(download_manifest) || fail 'Не удалось получить список архивов Node.js. Проверьте HTTPS-доступ к nodejs.org и сертификаты.'
    select_archive <<<"$manifest"
    printf '  Архив Node.js доступен в официальном списке: %s\n' "$archive"
  else
    echo '  Node.js: не проверен по сети (curl будет установлен).'
  fi
  if [[ -z $admin ]]; then echo '  Email администратора будет запрошен при установке.'; fi
  echo 'Предварительная проверка завершена. Установка не выполнялась. Пропущенные проверки будут обязательны во время установки.'
  exit 0
fi

# Ошибки оставляют состояние для диагностики и не стирают базу.
tmp=$(mktemp -d /tmp/eskiz-install.XXXXXXXX)
started=0
path_enabled=0
finished=0
builder_started=0
persistent_started=0
finish() {
  local rc=$?
  trap - EXIT
  set +e
  [[ -n $tmp && $tmp == /tmp/eskiz-install.* && -d $tmp ]] && rm -rf -- "$tmp"
  if ((rc != 0 && !finished)); then
    ((builder_started)) && systemctl stop eskiz-install-build.service >/dev/null 2>&1
    ((path_enabled)) && systemctl disable --now "$pathunit" >/dev/null 2>&1
    ((started)) && systemctl disable --now "$service" >/dev/null 2>&1
    printf 'Установка не завершена. Этап: %s (код %s).\n' "$phase" "$rc" >&2
    if ((!persistent_started)); then
      echo 'Каталоги данных и учётные записи ЭСКИЗ не создавались. Системные пакеты могли быть установлены. Устраните ошибку и повторите команду.' >&2
    else
      echo 'Рабочая служба не подтверждена. Состояние оставлено для диагностики; не переустанавливайте поверх него и не удаляйте файлы вручную.' >&2
      if [[ $phase == 'Сборка приложения' && ! -e $root/.env && ! -e $root/current ]]; then
        echo 'Если сбой произошёл до создания БД, допустима только предварительная проверка: sudo bash deploy/recover-failed-managed.sh' >&2
      fi
      echo 'Проверьте: journalctl -u eskiz.service -n 100 --no-pager' >&2
    fi
  fi
  exit "$rc"
}
trap finish EXIT
trap 'exit 1' INT TERM
step 'Установка системных пакетов'
export DEBIAN_FRONTEND=noninteractive
apt-get update || fail 'Не удалось обновить список пакетов. Проверьте интернет и источники apt.'
apt-get install -y --no-install-recommends ca-certificates curl xz-utils openssl git iproute2 util-linux ||
  fail 'Не удалось установить системные пакеты. Проверьте ошибки apt выше и свободное место.'
step 'Проверка GitHub, порта и скачивание Node.js'
check_port 1
check_repository 1
download_manifest > "$tmp/sums" || fail 'Не удалось получить список архивов Node.js. Проверьте доступ к nodejs.org по HTTPS.'
select_archive < "$tmp/sums"
(
  cd "$tmp"
  /usr/bin/curl -q --proto '=https' --tlsv1.2 -fsS --connect-timeout 15 --max-time 300 --retry 3 "$base/$archive" -o "$archive" ||
    fail 'Не удалось скачать Node.js. Проверьте сеть и свободное место в /tmp.'
  awk -v file="$archive" '$2==file' sums | sha256sum --check --strict - ||
    fail 'Контрольная сумма Node.js не совпала. Не используйте скачанный архив.'
)
# Повторно проверяем непосредственно перед созданием постоянных путей.
fresh
step 'Создание изолированной установки'
persistent_started=1
install -d -o root -g root -m 755 "$root" "$root/releases"
install -d -o root -g root -m 700 "$backup"
useradd --system --user-group --no-create-home --home-dir "$data" --shell /usr/sbin/nologin eskiz-app
useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin eskiz-build
install -d -o eskiz-app -g eskiz-app -m 700 "$data" "$data/uploads"
install -d -o root -g root -m 755 "$queue"
install -d -o root -g eskiz-app -m 770 "$queue/requests"
install -d -o root -g root -m 755 "$helper"
runuser -u eskiz-build -- test ! -x "$data" || fail 'Сборщик не должен иметь доступа к данным.'
install -d -m 755 "$root/node"
tar --no-same-owner -xJf "$tmp/$archive" -C "$root/node" --strip-components=1 ||
  fail 'Не удалось распаковать проверенный Node.js. Проверьте свободное место и ошибки tar.'
runtime=$root/node/bin/node
"$runtime" -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major!==22||minor<13) process.exit(1)' ||
  fail 'Установленный Node.js не запускается на этой системе.'
step 'Сборка приложения'
# Сборщик не читает данные, конфиг и очередь. Никаких npm-скриптов.
release=$(mktemp -d "$root/releases/build-XXXXXXXX")
chown eskiz-build:eskiz-build "$release"
# Транзиентный unit гарантирует остановку всей cgroup (включая фоновые
# дочерние процессы npm/test) до смены владельца каталога на root.
builder_started=1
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
builder_started=0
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
rm -f -- "$release/revision" "$release/branch"
printf '%s\n' "$revision" > "$release/revision"
printf '%s\n' "$branch" > "$release/branch"
rm -rf -- "$release/.build"
rm -rf -- "$release/public/uploads"
ln -s "$data/uploads" "$release/public/uploads"
step 'Настройка рабочей службы'
# systemd читает конфиг до сброса привилегий.
secret=$(openssl rand -hex 32)
[[ $secret =~ ^[a-f0-9]{64}$ ]] || fail 'Не удалось создать секрет.'
(umask 077; cat > "$root/.env" <<EOF
PSC_AUTH=1
PSC_HOST=$host
PSC_TRUST_PROXY=$trust_proxy
PORT=$port
PSC_SECRET=$secret
PSC_DB=$data/eskiz.db
PSC_CONTROL_DB=$data/control.db
PSC_ADMIN_EMAIL=$admin
PSC_SOURCE_URL=
ESKIZ_UPDATE_ENABLED=1
ESKIZ_UPDATE_REPOSITORY=$repo
ESKIZ_UPDATE_BRANCH=$branch
# Настраиваемые роли доступны по умолчанию. Для временного отключения раскомментируйте:
# ESKIZ_CUSTOM_ACCESS_PILOT=0
# По умолчанию список веток получается из доверенного репозитория GitHub.
# При необходимости root может ограничить список веток через запятую.
# ESKIZ_UPDATE_ALLOWED_BRANCHES=main,feature/example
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
step 'Создание администратора и базы'
echo 'Первичная учётная запись. Сохраните пароль в безопасном месте; он показывается один раз:'
systemd-run --unit=eskiz-bootstrap --wait --pipe --collect \
  --property=Type=exec --property=User=eskiz-app --property=Group=eskiz-app \
  --property=WorkingDirectory="$root/current" --property=EnvironmentFile="$root/.env" \
  --property=UMask=0077 --property=NoNewPrivileges=yes --property=ProtectSystem=strict \
  --property=ReadWritePaths="$data" --property=PrivateTmp=yes --property=ProtectHome=yes \
  "$runtime" --no-warnings bin/admin.mjs create-shop 'ЭСКИЗ' "$admin"
listeners=$(ss -H -ltn "sport = :$port") || fail "Не удалось проверить порт."
[[ -z $listeners ]] || fail 'Порт был занят во время установки.'
step 'Запуск и проверка здоровья'
started=1
systemctl start "$service"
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
ok=0
for ((i=0;i<36;i++)); do
  pid=$(systemctl show --property=MainPID --value "$service" 2>/dev/null || true)
  if [[ $pid =~ ^[1-9][0-9]*$ ]] && systemctl is-active --quiet "$service" &&
     listener_matches "$pid" &&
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
if [[ $listen == lan ]]; then
  printf 'Доступ из LAN: http://<IPv4-адрес-сервера>:%s/ (ограничьте доступ firewall).\n' "$port"
  ip -4 -brief address show scope global || true
fi
echo 'Проверка службы: sudo systemctl status eskiz.service --no-pager'
echo 'Журнал: sudo journalctl -u eskiz.service -n 100 --no-pager'
echo 'Внешний доступ: создайте HTTPS-прокси; настройки и секреты в /opt/eskiz/.env (root-only). Не открывайте порт приложения напрямую в интернет.'
