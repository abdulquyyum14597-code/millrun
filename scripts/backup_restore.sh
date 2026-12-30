#!/usr/bin/env bash
# Prove the backup works: restore the database, files and app into a second, empty stack and compare.
# KEEP=1 leaves the restored site running on RESTORE_PORT (8081) to look at.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
result="$PWD/../out/restore.result" out="$PWD/../out/backup"
rm -rf "$result" "$out"; mkdir -p "$out"

echo "1/6 Back up the database, public files, private files and site configuration"
bench --site "$SITE" backup --with-files --backup-path /tmp/millrun-backup >/dev/null
docker compose cp backend:/tmp/millrun-backup/. "$out" 2>/dev/null
docker compose exec -T backend rm -rf /tmp/millrun-backup
bench --site "$SITE" execute millrun.checks.fingerprint | tail -1 > "$out/before.json"
(cd "$out" && ls -1 *.gz *.tar *.json | grep -v before)

export COMPOSE_PROJECT_NAME=millrun-restore HTTP_PORT="${RESTORE_PORT:-8081}"
[ -n "${KEEP:-}" ] || trap 'docker compose down -v >/dev/null 2>&1' EXIT
echo "2/6 Start a second stack with its own containers, database and volumes"
if [ -n "${KEEP:-}" ]; then docker compose --progress quiet up -d; else docker compose --progress quiet up -d backend redis-cache redis-queue; fi
docker compose ps --format '{{.Name}}  {{.Image}}'
echo "3/6 Create an empty site there"
new_site >/dev/null
docker compose cp "$out" backend:/tmp/restore 2>/dev/null
docker compose exec -T -u root backend chown -R frappe /tmp/restore
echo "4/6 Restore the database and files"
docker compose exec -T backend bash -ec "
	bench --site $SITE restore /tmp/restore/*-database.sql.gz \
		--with-public-files \$(ls /tmp/restore/*files.tar | grep -v private) \
		--with-private-files /tmp/restore/*-private-files.tar \
		--db-root-username root --db-root-password '$DB_ROOT_PASSWORD' --force" > "$out/restore.log" 2>&1 || { tail -20 "$out/restore.log"; exit 1; }
# Saved passwords and API secrets can only be read with the original key.
key="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1])).get("encryption_key", ""))' "$out"/*-site_config_backup.json)"
[ -z "$key" ] || bench --site "$SITE" set-config encryption_key "$key" >/dev/null
echo "5/6 Apps on the restored site"
bench --site "$SITE" list-apps
bench --site "$SITE" execute millrun.checks.fingerprint | tail -1 > "$out/after.json"

echo "6/6 Compare the original with the restored site"
python3 - "$out/before.json" "$out/after.json" <<'PY'
import json, sys
a, b = (json.load(open(f)) for f in sys.argv[1:])
rows = [("Record types", *(len(x["records"]) for x in (a, b))), ("Records", *(sum(x["records"].values()) for x in (a, b)))]
rows += [("Files, same content", len(a["files"]), sum(b["files"].get(k) == v for k, v in a["files"].items()))]
rows += [(f"{app} version", v, b["apps"].get(app)) for app, v in a["apps"].items()]
rows += [("Stock value", a["stock_value"], b["stock_value"]), ("Stock vs accounts gap", a["stock_difference"], b["stock_difference"])]
print(f"{'':24}{'Original':>12}{'Restored':>12}")
for name, x, y in rows:
    print(f"{name:24}{x:>12}{y:>12}")
PY
diff "$out/before.json" "$out/after.json"  # a difference stops the script here
echo "Restore matches: every record count, file and version, and the stock value, are the same."
echo pass > "$result"
