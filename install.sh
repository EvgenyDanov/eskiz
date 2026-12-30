#!/usr/bin/env bash
# Install dependencies without changing system Node.js or starting the server.
set -euo pipefail

dry_run=0
no_install=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry_run=1 ;;
    --no-install) no_install=1 ;;
    *) printf 'Неизвестный параметр: %s\n' "$arg" >&2; exit 2 ;;
  esac
done
fail() { printf '%s\n' "$*" >&2; exit 1; }
cd -- "$(dirname -- "$0")"
[[ -f package.json && -f package-lock.json ]] || fail 'Не найдены package.json и package-lock.json.'
runtime_ok() {
  local ver
  command -v node >/dev/null && command -v npm >/dev/null || return 1
  ver=$(node --version 2>/dev/null) || return 1
  [[ "$ver" =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]] || return 1
  (( 10#${BASH_REMATCH[1]} > 22 || (10#${BASH_REMATCH[1]} == 22 && 10#${BASH_REMATCH[2]} >= 13) )) || return 1
  npm --version >/dev/null 2>&1
}
install_root="${XDG_DATA_HOME:-$HOME/.local/share}/eskiz/node"
# Reuse a previous installation without editing shell startup files.
if ! runtime_ok && [[ -d "$install_root/current/bin" ]]; then
  export PATH="$install_root/current/bin:$PATH"
fi
if ! runtime_ok; then
  (( no_install == 0 )) || fail 'Нужны Node.js >=22.13.0 и npm. Установка отключена (--no-install).'
  [[ "$(uname -s)" == Linux ]] || fail 'Автоматическая загрузка рассчитана на Linux. Установите Node.js LTS с https://nodejs.org/en/download.'
  case "$(uname -m)" in
    x86_64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) fail 'Для этой архитектуры установите Node.js LTS вручную: https://nodejs.org/en/download.' ;;
  esac
  if (( dry_run )); then
    printf 'Будет выбран актуальный Node.js LTS для Linux %s с nodejs.org; архив проверяется по SHA256.\n' "$arch"
  else
    for cmd in curl sha256sum tar xz python3 mktemp; do
      command -v "$cmd" >/dev/null || fail "Требуется $cmd. Установите его средствами своей системы или Node.js LTS вручную: https://nodejs.org/en/download."
    done
    umask 077
    mkdir -p -- "$install_root"
    temp=$(mktemp -d "$install_root/.download.XXXXXXXX")
    cleanup() { case "$temp" in "$install_root"/.download.*) rm -rf -- "$temp";; esac; }
    trap cleanup EXIT
    download() { curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --retry 2 "$1" -o "$2"; }
    download 'https://nodejs.org/dist/index.json' "$temp/index.json"
    version=$(python3 - "$temp/index.json" "$arch" <<'PY'
import json, re, sys
with open(sys.argv[1], encoding="utf-8") as file:
    rows = json.load(file)
versions = []
for r in rows:
    v = r.get("version", "")
    if r.get("lts") and re.fullmatch(r"v\d+\.\d+\.\d+", v) and "linux-" + sys.argv[2] in r.get("files", []):
        nums = tuple(map(int, v[1:].split(".")))
        if nums >= (22, 13, 0):
            versions.append((nums, v))
if not versions:
    sys.exit("Не найден подходящий официальный Node.js LTS.")
print(max(versions)[1])
PY
) || fail 'Не удалось выбрать Node.js LTS.'
    [[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 'Некорректная версия в индексе Node.js.'
    name="node-$version-linux-$arch"
    archive="$name.tar.xz"
    url="https://nodejs.org/dist/$version"
    printf 'Установка Node.js %s в пользовательский каталог %s.\n' "$version" "$install_root"
    download "$url/$archive" "$temp/$archive"
    download "$url/SHASUMS256.txt" "$temp/SHASUMS256.txt"
    python3 - "$temp/SHASUMS256.txt" "$archive" >"$temp/checksum" <<'PY'
import re, sys
matches = []
with open(sys.argv[1], encoding="utf-8") as file:
    for line in file:
        fields = line.split()
        if len(fields) == 2 and fields[1] == sys.argv[2] and re.fullmatch(r"[a-fA-F0-9]{64}", fields[0]):
            matches.append(fields[0])
if len(matches) != 1:
    sys.exit("Не найден однозначный SHA256 для архива.")
print(matches[0] + "  " + sys.argv[2])
PY
    (cd -- "$temp"; sha256sum -c checksum) || fail 'Контрольная сумма архива не совпала. Установка отменена.'
    tar -xJf "$temp/$archive" -C "$temp"
    [[ -x "$temp/$name/bin/node" && -x "$temp/$name/bin/npm" ]] || fail 'Некорректный архив Node.js.'
    (export PATH="$temp/$name/bin:$PATH"; runtime_ok) || fail 'Загруженный Node.js не запускается на этой системе. Установите совместимый Node.js LTS вручную.'
    destination="$install_root/$name"
    if [[ -e "$destination" || -L "$destination" ]]; then
      (export PATH="$destination/bin:$PATH"; runtime_ok) || fail "Каталог $destination уже существует, но Node.js не работает. Проверьте его вручную."
    else
      mv -- "$temp/$name" "$destination"
    fi
    # Current is only an application-specific symlink; never replace a real directory.
    if [[ -e "$install_root/current" && ! -L "$install_root/current" ]]; then
      fail "Путь $install_root/current уже существует и не является ссылкой."
    fi
    ln -sfn -- "$name" "$install_root/current"
    export PATH="$install_root/current/bin:$PATH"
    hash -r
  fi
fi
if (( dry_run )); then
  if runtime_ok; then printf 'Node.js %s, npm %s.\n' "$(node --version)" "$(npm --version)"; fi
  printf 'Проверочный режим: npm ci и npm run doctor не выполнялись; изменений нет.\n'
  exit 0
fi
runtime_ok || fail 'Node.js >=22.13.0 и npm недоступны.'
printf 'Node.js %s, npm %s.\n' "$(node --version)" "$(npm --version)"
npm ci
npm run doctor
printf 'ЭСКИЗ готов к настройке. Сервер не запущен. Перед запуском настройте .env по INSTALL.md.\n'
if [[ "$(command -v node)" == "$install_root/current/bin/node" ]]; then
  printf 'Для запуска в новом терминале сначала выполните:\n  export PATH=%q:$PATH\n' "$install_root/current/bin"
fi
