#!/usr/bin/env bash
# Install the way Frappe Cloud does: the untouched ERPNext image, then `bench get-app` from GitHub.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
repo="${1:-https://github.com/abdulquyyum14597-code/millrun}"
branch="${2:-main}"
out="$PWD/../out"; mkdir -p "$out"

export COMPOSE_PROJECT_NAME=millrun-clean IMAGE=frappe/erpnext:v16.64.1
trap 'docker compose down -v >/dev/null 2>&1' EXIT
docker compose up -d --no-build --pull missing backend redis-cache redis-queue
bench get-app --branch "$branch" "$repo"
new_site --install-app erpnext
bench --site "$SITE" install-app millrun
bench --site "$SITE" set-config allow_tests true
bench --site "$SITE" run-tests --app millrun
echo pass > "$out/clean_install.result"
