#!/usr/bin/env bash
# Только восстановление неудачной ПЕРВОЙ установки, остановившейся на сборке.
# Существующие рабочие установки и данные не изменяются.
set -euo pipefail
umask 077
fail() { printf 'Восстановление не выполнено: %s\n' "$*" >&2; exit 1; }
apply=0
case "$#:$*" in
  0:) ;;
  1:--apply) apply=1 ;;
  1:--help|1:-h)
    printf '%s\n' 'sudo bash deploy/recover-failed-managed.sh [--apply]' \
      'Без --apply — только проверка и план. После проверки --apply переносит частичную установку в карантин и удаляет только две служебные учётные записи, без -r.'
    exit 0 ;;
  *) fail 'Неизвестный параметр. См. --help.' ;;
esac
[[ $EUID -eq 0 && -d /run/systemd/system ]] || fail 'Требуется root и работающий systemd.'
systemctl show --property=Version --value >/dev/null || fail 'Не удалось связаться с systemd.'
root=/opt/eskiz
data=/var/lib/eskiz
queue=/var/lib/eskiz-update
backup=/var/backups/eskiz
helper=/usr/local/lib/eskiz
unitdir=/etc/systemd/system
lock=/run/lock/eskiz-install-managed.lock
[[ ! -L $lock ]] || fail 'Небезопасный путь блокировки.'
exec 9>"$lock"
flock -n 9 || fail 'Другая установка уже выполняется.'

# Не доверяем только имени пользователя. Проверяем точные свойства, приватную группу,
# системный UID/GID, отключённый вход и отсутствие любых запущенных процессов.
account() {
  local name=$1 expected_home=$2 row group shadow member uid gid home login actual groups processes
  row=$(getent passwd "$name") || fail "Не найдена ожидаемая служебная учётная запись $name."
  IFS=: read -r actual _ uid gid _ home login <<<"$row"
  [[ $actual == "$name" && $uid =~ ^[0-9]+$ && $gid =~ ^[0-9]+$ &&
     $uid -gt 0 && $uid -lt 1000 && $gid -gt 0 && $gid -lt 1000 &&
     $home == "$expected_home" && $login == /usr/sbin/nologin ]] ||
    fail "Свойства $name отличаются от созданных установщиком."
  group=$(getent group "$name") || fail "Нет отдельной группы $name."
  IFS=: read -r actual _ member groups <<<"$group"
  [[ $actual == "$name" && $member == "$gid" && -z $groups ]] ||
    fail "Группа $name не является приватной."
  member=$(getent passwd | awk -F: -v gid="$gid" '$4==gid {print $1}') ||
    fail 'Не удалось проверить участников группы.'
  [[ $member == "$name" && $(id -G "$name") == "$gid" ]] ||
    fail "К $name привязана дополнительная учётная запись или группа."
  shadow=$(getent shadow "$name") || fail "Не удалось проверить блокировку входа $name."
  IFS=: read -r actual member _ <<<"$shadow"
  [[ $actual == "$name" && ( $member == '!'* || $member == '*'* ) ]] ||
    fail "Вход $name не заблокирован."
  unset shadow member
  processes=$(ps -eo uid=,ruid=) || fail 'Не удалось проверить работающие процессы.'
  if awk -v u="$uid" '$1==u || $2==u {found=1} END{exit !found}' <<<"$processes"; then
    fail "Обнаружен работающий процесс $name."
  fi
  printf '%s:%s\n' "$uid" "$gid"
}

dir() {
  local path=$1 owner=$2 mode=$3
  [[ -d $path && ! -L $path && $(realpath -e -- "$path") == "$path" &&
     $(stat -c '%u:%g' -- "$path") == "$owner" &&
     $(stat -c '%a' -- "$path") == "$mode" ]] ||
    fail "Непредвиденный тип, владелец, режим или ссылка: $path."
}
empty() {
  local extra
  extra=$(find "$1" -mindepth 1 -maxdepth 1 -print -quit) || fail "Не удалось проверить $1."
  [[ -z $extra ]] || fail "В $1 есть данные. Ничего не перемещаем."
}
only() {
  local path=$1 allowed=$2 extra
  extra=$(find "$path" -mindepth 1 -maxdepth 1 ! -name "$allowed" -print -quit) ||
    fail "Не удалось проверить $path."
  [[ -z $extra ]] || fail "В $path есть неожиданные данные."
}

# Применимо именно к состоянию после сбоя распаковки исходников на этапе build.
verify() {
  local p u target mounts extra
  for u in eskiz.service eskiz-update.path eskiz-update.service; do
    if systemctl cat "$u" >/dev/null 2>&1 || systemctl is-active --quiet "$u"; then
      fail "Уже существует или работает $u."
    fi
    for p in "$unitdir/$u" "$unitdir/$u.d"; do
      [[ ! -e $p && ! -L $p ]] || fail "Уже существует $p."
    done
  done
  for u in eskiz-install-build.service eskiz-update-build.service eskiz-bootstrap.service; do
    ! systemctl is-active --quiet "$u" || fail "Ещё выполняется $u."
  done
  app_id=$(account eskiz-app "$data") || exit 1
  build_id=$(account eskiz-build /nonexistent) || exit 1

  dir "$root" 0:0 755
  dir "$root/node" 0:0 755
  dir "$root/releases" 0:0 755
  extra=$(find "$root" -mindepth 1 -maxdepth 1 ! -name node ! -name releases -print -quit) ||
    fail "Не удалось проверить $root."
  [[ -z $extra ]] || fail 'Обнаружен конфиг, активная версия или другой неожиданный файл.'

  dir "$data" "$app_id" 700
  only "$data" uploads
  dir "$data/uploads" "$app_id" 700
  empty "$data/uploads"
  dir "$queue" 0:0 755
  only "$queue" requests
  dir "$queue/requests" "0:${app_id#*:}" 770
  empty "$queue/requests"
  dir "$backup" 0:0 700
  empty "$backup"
  dir "$helper" 0:0 755
  empty "$helper"

  # Не перемещаем точки монтирования или вложенные тома: исходные каталоги должны
  # переименовываться в том же родительском каталоге, без копирования и удаления.
  mounts=$(findmnt -rn -o TARGET) || fail 'Не удалось проверить точки монтирования.'
  while IFS= read -r target; do
    for p in "$root" "$data" "$queue" "$backup" "$helper"; do
      [[ $target != "$p" && $target != "$p/"* ]] || fail "Обнаружена точка монтирования: $target."
    done
  done <<<"$mounts"

  extra=$(find "$root/releases" -mindepth 1 -maxdepth 1 ! -name 'build-*' -print -quit) ||
    fail 'Не удалось проверить каталог релизов.'
  [[ -z $extra ]] || fail 'Обнаружен неожиданный релиз.'
  shopt -s nullglob
  local releases=("$root"/releases/build-*)
  [[ ${#releases[@]} -eq 1 ]] || fail 'Ожидался один частично собранный релиз.'
  p=${releases[0]}
  [[ $(basename -- "$p") =~ ^build-[A-Za-z0-9]{8}$ ]] || fail 'Непредвиденное имя каталога сборки.'
  dir "$p" "$build_id" 700
  dir "$p/.build" "$build_id" 700
  [[ -d $p/.build/source/.git && ! -L $p/.build/source && ! -L $p/.build/source/.git &&
     ! -e $p/revision && ! -L $p/revision ]] ||
    fail 'Не подтверждён прерванный этап сборки исходников.'
}

verify
stamp="$(date -u +%Y%m%dT%H%M%SZ)-$$"
paths=("$root" "$data" "$queue" "$backup" "$helper")
printf '%s\n' 'Подтверждена частичная установка до запуска службы и создания БД. План:'
for p in "${paths[@]}"; do
  target="$p.failed-$stamp"
  [[ ! -e $target && ! -L $target ]] || fail "Занят путь карантина $target."
  printf '  %s → %s\n' "$p" "$target"
done
printf '%s\n' '  Удалить только отдельные системные учётные записи и приватные группы eskiz-app / eskiz-build без удаления их файлов (userdel без -r).' \
  '  Обычная SSH-учётная запись eskiz не затрагивается.'
((apply)) || { printf '%s\n' 'Это только проверка. Для применения повторите с --apply.'; exit 0; }

# Повторно проверяем непосредственно перед изменением файлов.
verify
for p in "${paths[@]}"; do
  target="$p.failed-$stamp"
  [[ ! -e $target && ! -L $target ]] || fail "Занят путь карантина $target."
  mv -T -- "$p" "$target" || fail "Не удалось переместить $p. Уже перемещённые каталоги сохранены."
  chown root:root -- "$target" && chmod 700 -- "$target" ||
    fail "Не удалось защитить карантин $target. Проверьте владельца до повторной установки."
  printf 'Сохранено в карантине: %s\n' "$target"
done
# Эти имена неизменяемы и не могут быть пользовательским вводом. Без -r: файлы сохранены.
for name in eskiz-app eskiz-build; do
  if [[ $name == eskiz-app ]]; then expected_id=$app_id; expected_home=$data; else expected_id=$build_id; expected_home=/nonexistent; fi
  [[ $(account "$name" "$expected_home") == "$expected_id" ]] || fail "Свойства $name изменились."
  userdel "$name" || fail "Не удалось удалить служебную учётную запись $name."
  if getent group "$name" >/dev/null; then
    group=$(getent group "$name") || fail "Не удалось перепроверить группу $name."
    IFS=: read -r group_name _ gid members <<<"$group"
    [[ $group_name == "$name" && $gid == "${expected_id#*:}" && -z $members ]] || fail "Группа $name изменилась."
    member=$(getent passwd | awk -F: -v gid="$gid" '$4==gid {print $1}') || fail "Не удалось проверить группу $name."
    [[ -z $member ]] || fail "Группа $name больше не пустая."
    groupdel "$name" || fail "Не удалось удалить приватную группу $name."
  fi
  ! getent passwd "$name" >/dev/null && ! getent group "$name" >/dev/null ||
    fail "Учётная запись или группа $name сохранилась."
done
printf '%s\n' 'Частичная установка сохранена в карантине. Теперь повторите обычную команду install-managed.sh из обновлённого checkout.'
