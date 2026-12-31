#!/usr/bin/env bash
#
# Nightly backup of every ЭСКИЗ database plus customer artwork.
#
#   sudo cp deploy/backup.sh /usr/local/bin/eskiz-backup
#   sudo chmod +x /usr/local/bin/eskiz-backup
#   sudo crontab -e     →   0 3 * * * /usr/local/bin/eskiz-backup
#
# Uses SQLite's own `.backup`, never `cp`. Copying a live SQLite file can capture a write in
# progress and produce an archive that restores to a corrupt database — and you find out on the
# day you need it. `.backup` takes a consistent snapshot of a database that is being written to.
#
# Requires sqlite3:  apt-get install -y sqlite3
#
# THIS WRITES TO THE SAME MACHINE. A backup sitting on the disk that just died is not a backup.
# See the note at the bottom for getting a copy off the box — that part is not optional.

set -uo pipefail
# Database snapshots, archives and temporary lists contain production/customer data.
umask 077

DATA_ROOT="${DATA_ROOT:-/var/lib/eskiz}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/eskiz}"
KEEP_DAYS="${KEEP_DAYS:-30}"
STAMP="$(date +%Y%m%d-%H%M%S)"
[[ $STAMP =~ ^[0-9]{8}-[0-9]{6}$ ]] || { echo "cannot determine backup timestamp" >&2; exit 1; }

command -v sqlite3 >/dev/null 2>&1 || { echo "sqlite3 is not installed — apt-get install -y sqlite3" >&2; exit 1; }
[ -d "$DATA_ROOT" ] || { echo "no data directory at $DATA_ROOT (set DATA_ROOT)" >&2; exit 1; }
[[ $KEEP_DAYS =~ ^(0|[1-9][0-9]{0,4})$ ]] || { echo "KEEP_DAYS must be a nonnegative integer (for example 30)" >&2; exit 1; }
DATA_ROOT="$(realpath -e -- "$DATA_ROOT")" || exit 1
BACKUP_ROOT="$(realpath -m -- "$BACKUP_ROOT")" || exit 1
# The historic data/backups directory is an explicitly pruned subtree. Any other
# nested destination would let the database walk pick up its own partial backups.
if [[ $BACKUP_ROOT == "$DATA_ROOT" || ( $BACKUP_ROOT == "$DATA_ROOT/"* && $BACKUP_ROOT != "$DATA_ROOT/backups" && $BACKUP_ROOT != "$DATA_ROOT/backups/"* ) ]]; then
  echo "BACKUP_ROOT must be outside DATA_ROOT (or under its dedicated backups directory)" >&2
  exit 1
fi
mkdir -p -- "$BACKUP_ROOT" || { echo "cannot create backup directory $BACKUP_ROOT" >&2; exit 1; }
ARCHIVE="$BACKUP_ROOT/$STAMP.tar.gz"
if [[ -e $ARCHIVE || -L $ARCHIVE ]]; then
  echo "FAILED: backup name already exists: $ARCHIVE — it will not be overwritten; retry later" >&2
  exit 1
fi

# Refuse up front rather than half-succeeding. Roughly 2x the data size covers the uncompressed
# snapshot plus its archive; failing here is a loud, actionable exit rather than a partial run.
AVAIL="$(df -Pk "$BACKUP_ROOT" 2>/dev/null | awk 'NR==2{print $4}')"
NEED="$(du -sk "$DATA_ROOT" 2>/dev/null | cut -f1)"
if [ -n "$AVAIL" ] && [ -n "$NEED" ] && [ "$AVAIL" -le $((NEED * 2)) ]; then
  echo "not enough free space for a backup: ${AVAIL}K available, about $((NEED * 2))K needed" >&2
  exit 1
fi

# Stage privately under the same filesystem. Only a verified archive may ever
# become visible with the usual date filename; interrupted or concurrent runs
# cannot overwrite a previously published backup.
WORK="$(mktemp -d "$BACKUP_ROOT/.backup-$STAMP-XXXXXXXX")" || { echo "cannot create private backup staging directory" >&2; exit 1; }
cleanup() { rm -rf -- "$WORK" || echo "WARNING: could not clean private staging directory $WORK" >&2; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
DEST="$WORK/$STAMP"
PARTIAL="$WORK/archive.tar.gz"
mkdir -m 700 -- "$DEST" || exit 1
failed=0
count=0

# Detect incomplete or changing standard multi-organization registries. IDs and
# slugs only (never credentials) stay inside the private staging directory.
registry() {
  local root=$1 present invalid
  if [[ ! -e $root/control.db && ! -L $root/control.db ]]; then printf '%s\n' legacy; return; fi
  [[ -f $root/control.db && -s $root/control.db && ! -L $root/control.db ]] || return 1
  present=$(sqlite3 -readonly -batch -noheader "$root/control.db" "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='tenants';") || return 1
  if [[ $present == 0 ]]; then printf '%s\n' legacy; return; fi
  [[ $present == 1 ]] || return 1
  invalid=$(sqlite3 -readonly -batch -noheader "$root/control.db" "SELECT count(*) FROM tenants WHERE typeof(id)!='integer' OR id<=0 OR typeof(slug)!='text' OR length(slug) NOT BETWEEN 1 AND 128 OR slug GLOB '*[^a-z0-9-]*' OR substr(slug,1,1) GLOB '[^a-z0-9]';") || return 1
  [[ $invalid == 0 ]] || return 1
  printf '%s\n' managed
  sqlite3 -readonly -batch -noheader -separator '|' "$root/control.db" 'SELECT id,slug FROM tenants ORDER BY id;'
}

business_schema() {
  [[ -f $1 && -s $1 && ! -L $1 ]] || return 1
  local n
  n=$(sqlite3 -readonly -batch -noheader "$1" "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('contacts','jobs','settings');") || return 1
  [[ $n =~ ^[0-3]$ ]] || return 1
  printf '%s\n' "$n"
}

check_registry() {
  local root=$1 list=$2 reg=$3 mode id slug rel db schema
  local -a actual=()
  mode=$(head -n 1 "$reg") || return 1
  while IFS= read -r -d '' db; do
    rel="${db#"$root"/}"
    if [[ $rel =~ ^tenants/([^/]+)/(eskiz|printshop)\.db$ ]]; then
      actual+=("${BASH_REMATCH[1]}")
      schema=$(business_schema "$db") || return 1
      if [[ $mode == managed ]]; then
        [[ $schema == 3 ]] || return 1
      elif [[ $schema == 3 ]]; then
        # A recognizable tenant database is not a single-shop backup.
        return 1
      fi
    fi
  done <"$list"
  if [[ $mode == managed ]]; then
    # Compare as multisets: missing, extra and duplicate legacy/modern names all fail.
    local expected actual_sorted
    expected=$(tail -n +2 "$reg" | cut -d '|' -f2 | LC_ALL=C sort) || return 1
    actual_sorted=$( [ "${#actual[@]}" -eq 0 ] || printf '%s\n' "${actual[@]}" | LC_ALL=C sort ) || return 1
    [[ $expected == "$actual_sorted" ]] || return 1
  else
    [[ $mode == legacy ]] || return 1
  fi
}
if ! registry "$DATA_ROOT" >"$WORK/registry-before"; then
  echo "FAILED: organization registry could not be read" >&2
  failed=$((failed + 1))
fi

# Every .db under the data root: the control database and one per shop.
# Capture the exit status of find as well as the paths; a partial traversal
# cannot be counted as a complete backup.
if ! find "$DATA_ROOT" \( -path "$DATA_ROOT/backups" -o -path "$DATA_ROOT/_snapshot" -o -name ".eskiz-snapshot-stage-*" -o -name ".eskiz-snapshot-previous-*" \) -prune -o -name '*.db' -not -name '*-wal' -not -name '*-shm' -type f -print0 >"$WORK/databases"; then
  echo "FAILED: could not enumerate all databases" >&2
  failed=$((failed + 1))
fi
if ! check_registry "$DATA_ROOT" "$WORK/databases" "$WORK/registry-before"; then
  echo "FAILED: organization registry does not match the database file set" >&2
  failed=$((failed + 1))
fi
while IFS= read -r -d '' db; do
  rel="${db#"$DATA_ROOT"/}"
  out="$DEST/$rel"
  # SQLite's dot-command parser uses quoted arguments. Keep unusual filenames
  # literal; an embedded line break is unsupported rather than parsed as SQL.
  if [[ $out == *$'\n'* || $out == *$'\r'* ]]; then
    echo "FAILED: unsupported line break in a database path" >&2
    failed=$((failed + 1))
    continue
  fi
  escaped=${out//\\/\\\\}
  escaped=${escaped//\"/\\\"}
  if [[ -f $db && -s $db && ! -L $db ]] && mkdir -p -- "$(dirname "$out")" && sqlite3 -readonly "$db" ".backup \"$escaped\"" 2>/dev/null; then
    count=$((count + 1))
  else
    echo "FAILED to back up $db" >&2
    failed=$((failed + 1))
  fi
done < "$WORK/databases"

# A backup of nothing is not a backup. With count=0 and failed=0 this script printed
# "backup ok - 0 database(s)" and exited 0, so a typo'd DATA_ROOT, a moved PSC_DB or an unmounted
# volume produced a green cron line every night and thirty days of empty archives. You find out on
# the day you need it, which is the one day it must not be a surprise.
if [ "$count" -eq 0 ]; then
  echo "FAILED: no databases found under $DATA_ROOT — is DATA_ROOT right, and is the volume mounted?" >&2
  failed=$((failed + 1))
fi

# Artwork archive membership must match the source, not merely be nonempty.
# Reject newline-containing names outright rather than parse an ambiguous tar listing.
art_manifest() {
  local path rel
  if ! find -L "$DATA_ROOT/uploads" -type f -print0 >"$WORK/art-paths"; then return 1; fi
  while IFS= read -r -d '' path; do
    rel="${path#"$DATA_ROOT"/}"
    [[ $rel != *$'\n'* && $rel != *$'\r'* ]] || return 1
    printf '%s\n' "$rel"
  done <"$WORK/art-paths" | LC_ALL=C sort
}
if [[ -e "$DATA_ROOT/uploads" ]]; then
  if [[ -d "$DATA_ROOT/uploads" ]] && art_manifest >"$WORK/art-before" &&
     tar czhf "$DEST/uploads.tar.gz" -C "$DATA_ROOT" uploads 2>/dev/null &&
     tar --quoting-style=literal -tzf "$DEST/uploads.tar.gz" >"$WORK/art-list" &&
     art_manifest >"$WORK/art-after" &&
     cmp -s "$WORK/art-before" "$WORK/art-after" &&
     { grep -v '/$' "$WORK/art-list" || true; } | LC_ALL=C sort >"$WORK/art-archive-files" &&
     cmp -s "$WORK/art-before" "$WORK/art-archive-files" &&
     art_hash=$(sha256sum <"$DEST/uploads.tar.gz") &&
     printf 'sha256:%s\n' "${art_hash%% *}" >"$DEST/uploads-manifest.txt" &&
     cat "$WORK/art-before" >>"$DEST/uploads-manifest.txt"; then
    :
  else
    echo "FAILED: uploads archive is incomplete, unreadable or source files changed" >&2
    failed=$((failed + 1))
  fi
elif [[ -L $DATA_ROOT/uploads ]]; then
  echo "FAILED: artwork directory is a broken link; check the mounted storage" >&2
  failed=$((failed + 1))
else
  echo "WARNING: no artwork directory at $DATA_ROOT/uploads — restored proofs may be broken images" >&2
fi

# Verify what we just wrote actually opens. A backup nobody has ever restored is a hope, not a plan.
verified=0
if ! find "$DEST" -type f -name '*.db' -print0 >"$WORK/snapshots"; then
  echo "VERIFY FAILED: could not enumerate all snapshots" >&2
  failed=$((failed + 1))
fi
while IFS= read -r -d '' bk; do
  # SQLite may exit 0 while quick_check reports corruption as result rows. A successful
  # invocation is not enough: the entire result must be exactly "ok".
  check="$(sqlite3 "$bk" 'PRAGMA quick_check;' 2>/dev/null)"
  check_status=$?
  if [ "$check_status" -ne 0 ] || [ "$check" != 'ok' ]; then
    echo "VERIFY FAILED: $bk did not pass PRAGMA quick_check" >&2
    failed=$((failed + 1))
  else
    verified=$((verified + 1))
  fi
done < "$WORK/snapshots"
if [ "$verified" -ne "$count" ]; then
  echo "VERIFY FAILED: expected $count database snapshot(s), verified $verified" >&2
  failed=$((failed + 1))
fi

# Re-enumerate after copying and compare the two registry views with the archived one.
# This detects ordinary provisioning/deletion races. It does NOT turn separate live
# SQLite snapshots into one cross-database atomic transaction.
if ! find "$DATA_ROOT" \( -path "$DATA_ROOT/backups" -o -path "$DATA_ROOT/_snapshot" -o -name ".eskiz-snapshot-stage-*" -o -name ".eskiz-snapshot-previous-*" \) -prune -o -name '*.db' -not -name '*-wal' -not -name '*-shm' -type f -print0 >"$WORK/databases-after" ||
   ! LC_ALL=C sort -z "$WORK/databases" >"$WORK/db-before-sorted" ||
   ! LC_ALL=C sort -z "$WORK/databases-after" >"$WORK/db-after-sorted" ||
   ! cmp -s "$WORK/db-before-sorted" "$WORK/db-after-sorted" ||
   ! registry "$DATA_ROOT" >"$WORK/registry-after" ||
   ! registry "$DEST" >"$WORK/registry-copy" ||
   ! cmp -s "$WORK/registry-before" "$WORK/registry-after" ||
   ! cmp -s "$WORK/registry-before" "$WORK/registry-copy" ||
   ! check_registry "$DEST" "$WORK/snapshots" "$WORK/registry-copy"; then
  echo "VERIFY FAILED: organization registry or database file set changed, or snapshot is incomplete" >&2
  failed=$((failed + 1))
fi

# Immutable local artwork references in the recovered DB must be in the archive.
# Old remote proof links and optional metadata are deliberately not inferred.
while IFS= read -r -d '' bk; do
  if ! art_table=$(sqlite3 -readonly -batch -noheader "$bk" "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='art_assets';"); then
    failed=$((failed + 1)); continue
  fi
  [[ $art_table == 1 ]] || continue
  invalid_refs=$(sqlite3 -readonly -batch -noheader "$bk" "SELECT count(*) FROM art_assets WHERE typeof(filename)!='text' OR length(filename) NOT BETWEEN 1 AND 241 OR filename GLOB '*[^A-Za-z0-9._-]*' OR substr(filename,1,1) GLOB '[^A-Za-z0-9]' OR instr(filename,'..')>0;") || invalid_refs=error
  if [[ $invalid_refs != 0 ]]; then
    echo "VERIFY FAILED: invalid local artwork reference" >&2
    failed=$((failed + 1)); continue
  fi
  if ! sqlite3 -readonly -batch -noheader "$bk" "SELECT DISTINCT filename FROM art_assets;" >"$WORK/art-references"; then
    failed=$((failed + 1)); continue
  fi
  while IFS= read -r ref; do
    if [[ ! $ref =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,240}$ || $ref == *..* ]] ||
       ! grep -Fxq -- "uploads/$ref" "$WORK/art-archive-files" 2>/dev/null; then
      echo "VERIFY FAILED: referenced local artwork is missing from the archive or has an invalid filename" >&2
      failed=$((failed + 1)); break
    fi
  done <"$WORK/art-references"
done <"$WORK/snapshots"

# Publish atomically only after snapshot verification and a complete archive read.
# ln -T creates the final name without overwriting an existing file or directory,
# including one created by another backup process between our checks.
archive_members_ok() {
  local snapshot relative
  # A structurally valid but incomplete tar is not a backup. Check that each
  # independently verified database and the artwork archive actually appear.
  tar --quoting-style=literal -tzf "$PARTIAL" >"$WORK/archive-list" || return 1
  while IFS= read -r -d '' snapshot; do
    relative="${snapshot#"$DEST"/}"
    grep -Fxq -- "$STAMP/$relative" "$WORK/archive-list" || return 1
  done <"$WORK/snapshots"
  if [[ -f $DEST/uploads.tar.gz ]]; then
    grep -Fxq -- "$STAMP/uploads.tar.gz" "$WORK/archive-list" || return 1
    grep -Fxq -- "$STAMP/uploads-manifest.txt" "$WORK/archive-list" || return 1
  fi
}
if [ "$failed" -eq 0 ]; then
  if tar czf "$PARTIAL" -C "$WORK" "$STAMP" &&
     archive_members_ok &&
     gzip -t -- "$PARTIAL" &&
     chmod 600 -- "$PARTIAL" &&
     ln -T -- "$PARTIAL" "$ARCHIVE"; then
    :
  else
    echo "FAILED to verify or publish $ARCHIVE — check free space, archive integrity and destination permissions; no existing backup was overwritten" >&2
    failed=$((failed + 1))
  fi
fi

# Retention owns only this script's dated regular archive files. The managed
# updater keeps its independently verified update-* rollback directories and
# the administrator may store config copies, rehearsal folders or other archives
# here; never delete those as a side effect of nightly backup.
if [ "$failed" -eq 0 ]; then
  if ! find "$BACKUP_ROOT" -maxdepth 1 -regextype posix-extended -type f \
      -regex '.*/[0-9]{8}-[0-9]{6}\.tar\.gz' -mtime "+$KEEP_DAYS" -delete; then
    echo "WARNING: could not rotate old nightly archives" >&2
    failed=$((failed + 1))
  fi
else
  echo "not pruning old backups: this run failed, and what is already on disk may be the only good copy left" >&2
fi

SIZE="$(du -h "$ARCHIVE" 2>/dev/null | cut -f1)"

# ---------------------------------------------------------------------------
# Off-site copy. A backup on the disk that just failed is not a backup.
#
# Runs only when PSC_BACKUP_GDRIVE_REFRESH_TOKEN is set, and uploads to the Drive of whoever
# configured it — your install, your Google account. See `npm run drive -- connect`.
# A failed upload is reported but does NOT fail the local backup, which already succeeded.
# ---------------------------------------------------------------------------
# Where the app itself lives, so we can find the uploader.
#
# This used to be only `dirname $0/..` — and the header of this very file tells you to install it
# as /usr/local/bin/eskiz-backup, which makes that /usr/local. bin/backup-drive.mjs is not
# there, the `-f` test below failed, and the script printed "backup ok" having sent NOTHING
# off-site. An operator who had connected Google Drive believed their backups were leaving the box
# for as long as it took the box to die. Look in the documented install locations too, and if the
# uploader still cannot be found while off-site backup is CONFIGURED, say so loudly.
APP_DIR="${APP_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
if [ ! -f "$APP_DIR/bin/backup-drive.mjs" ]; then
  for candidate in /opt/eskiz/current /opt/eskiz; do
    if [ -f "$candidate/bin/backup-drive.mjs" ]; then APP_DIR="$candidate"; break; fi
  done
fi
# Core keeps a verified local backup even when an old off-site token remains configured.
# This read-only status command has no network access; only isolated legacy test harnesses
# can activate the old provider code. No environment variable re-enables it in production.
if [ -f "$APP_DIR/bin/optional-module-status.mjs" ] && node "$APP_DIR/bin/optional-module-status.mjs" drive >/dev/null 2>&1; then
# The off-site credentials live in the app's .env — INSTALL.md step 5 says to put the refresh
# token there, and `npm run drive -- status` works because `npm run` passes --env-file-if-exists.
# CRON DOES NOT. The documented crontab line runs this script with exactly DATA_ROOT, BACKUP_ROOT
# and KEEP_DAYS in its environment, and nothing sources .env for a bash script — so the token was
# empty on every real nightly run, the upload below was skipped in silence, and the script printed
# "backup ok" having sent nothing off the box. The loud warning underneath could not fire either:
# it was gated on the token being set, and the token is exactly what was missing.
#
# Read ONLY the PSC_BACKUP_GDRIVE_* assignments: the rest of .env is not ours to import into a
# process that runs as root out of cron.
if [ -f "$APP_DIR/.env" ]; then
  while IFS= read -r line; do
    [ -n "$line" ] && export "${line?}"
  done <<EOF
$(sed -n 's/^[[:space:]]*\(PSC_BACKUP_GDRIVE_[A-Z_]*=[^#[:space:]].*\)$/\1/p' "$APP_DIR/.env" 2>/dev/null)
EOF
fi

# Configured-but-unreachable must never be silent. Two distinct failures: the uploader is missing,
# or the token is on disk but did not reach this process.
if [ -z "${PSC_BACKUP_GDRIVE_REFRESH_TOKEN:-}" ] && grep -q '^[[:space:]]*PSC_BACKUP_GDRIVE_REFRESH_TOKEN=[^[:space:]#]' "$APP_DIR/.env" 2>/dev/null; then
  echo "WARNING: a Drive refresh token is in $APP_DIR/.env but was not readable from this run." >&2
  echo "         THIS BACKUP EXISTS ONLY ON THIS MACHINE." >&2
  failed=$((failed + 1))
fi
if [ -n "${PSC_BACKUP_GDRIVE_REFRESH_TOKEN:-}" ] && [ ! -f "$APP_DIR/bin/backup-drive.mjs" ]; then
  echo "WARNING: off-site backup is configured, but bin/backup-drive.mjs was not found under $APP_DIR." >&2
  echo "         THIS BACKUP EXISTS ONLY ON THIS MACHINE. Re-run with APP_DIR=/path/to/eskiz." >&2
fi
if [ "$failed" -gt 0 ] && [ -n "${PSC_BACKUP_GDRIVE_REFRESH_TOKEN:-}" ]; then
  echo "WARNING: off-site upload skipped because this backup failed verification" >&2
fi
if [ "$failed" -eq 0 ] && [ -f "$ARCHIVE" ] && [ -n "${PSC_BACKUP_GDRIVE_REFRESH_TOKEN:-}" ] && [ -f "$APP_DIR/bin/backup-drive.mjs" ]; then
  if node --no-warnings "$APP_DIR/bin/backup-drive.mjs" upload "$ARCHIVE"; then
    offsite=" · copied off-site"
  else
    echo "WARNING: off-site upload failed — this backup exists only on this machine" >&2
    offsite=" · OFF-SITE UPLOAD FAILED"
    failed=$((failed + 1))
  fi
else
  offsite=""
fi

else
  offsite=""
  if [ -n "${PSC_BACKUP_GDRIVE_REFRESH_TOKEN:-}" ] || grep -q '^[[:space:]]*PSC_BACKUP_GDRIVE_REFRESH_TOKEN=[^[:space:]#]' "$APP_DIR/.env" 2>/dev/null; then
    echo "WARNING: optional Google Drive module is not installed; backup retained locally only" >&2
    offsite=" · OFF-SITE MODULE DISABLED"
  fi
fi

if [ "$failed" -gt 0 ]; then
  if [[ -f $ARCHIVE && -n ${SIZE:-} && $PARTIAL -ef $ARCHIVE ]]; then
    echo "$(date +%Y-%m-%dT%H:%M:%S%z) backup FINISHED WITH $failed FAILURE(S) — local archive verified: $ARCHIVE ($SIZE)$offsite"
  else
    echo "$(date +%Y-%m-%dT%H:%M:%S%z) backup FINISHED WITH $failed FAILURE(S) — no new verified archive published; previous backups retained"
  fi
  exit 1
fi
echo "$(date +%Y-%m-%dT%H:%M:%S%z) backup ok — $count database(s), $ARCHIVE ($SIZE), keeping ${KEEP_DAYS}d$offsite"

# ---------------------------------------------------------------------------
# OFF-SITE OPTIONS
#
# Google Drive is built in — your own Drive, one-time setup:
#   npm run drive -- connect
# then set PSC_BACKUP_GDRIVE_* in the environment this script runs under.
#
# Or use anything else you already have:
#   rclone copy "$ARCHIVE" remote:eskiz-backups/
#   aws s3 cp   "$ARCHIVE" s3://your-bucket/eskiz/
#   scp         "$ARCHIVE" you@another-host:/backups/
#
# Then actually restore one somewhere else, once, so you know it works. PSC_AUTH=1 matters: the
# printshop.db in the root of the archive is the single-shop DEFAULT HANDLE and holds no shop's
# data on a multi-tenant install — the shops are in tenants/<slug>/printshop.db and control.db.
# Without it you get a server that starts, answers {"ok":true}, and shows an empty customer list
# on a perfectly good archive.
#   tar xzf 20260823-030000.tar.gz
#   PSC_DB=$PWD/20260823-030000/printshop.db npm run admin -- list-shops
#   PSC_DB=$PWD/20260823-030000/printshop.db PSC_AUTH=1 PSC_SECRET=verify-only PORT=3999 npm start
# ---------------------------------------------------------------------------
