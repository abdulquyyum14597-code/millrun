#!/usr/bin/env bash
# Prove the backup works: restore it into a second, empty stack and compare every record count.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
result="$PWD/../out/restore.result" out="$PWD/../out/backup"
rm -rf "$result" "$out"; mkdir -p "$out"

bench --site "$SITE" backup --with-files --backup-path /tmp/millrun-backup >/dev/null
docker compose cp backend:/tmp/millrun-backup/. "$out" 2>/dev/null
docker compose exec -T backend rm -rf /tmp/millrun-backup
bench --site "$SITE" execute millrun.checks.fingerprint | tail -1 > "$out/before.json"

export COMPOSE_PROJECT_NAME=millrun-restore
trap 'docker compose down -v >/dev/null 2>&1' EXIT
docker compose up -d backend redis-cache redis-queue
new_site >/dev/null
docker compose cp "$out" backend:/tmp/restore
docker compose exec -T -u root backend chown -R frappe /tmp/restore
docker compose exec -T backend bash -ec "
	bench --site $SITE restore /tmp/restore/*-database.sql.gz \
		--with-public-files \$(ls /tmp/restore/*files.tar | grep -v private) \
		--with-private-files /tmp/restore/*-private-files.tar \
		--db-root-username root --db-root-password '$DB_ROOT_PASSWORD' --force" > "$out/restore.log" 2>&1 || { tail -20 "$out/restore.log"; exit 1; }
bench --site "$SITE" execute millrun.checks.fingerprint | tail -1 > "$out/after.json"

diff "$out/before.json" "$out/after.json"  # a difference stops the script here
echo "Restore matches: every record count and the stock value are the same."
echo pass > "$result"
