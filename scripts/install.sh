#!/usr/bin/env bash
# Build the image, start the stack and create the site. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -f docker/.env ]; then
	umask 077
	for name in DB_ROOT_PASSWORD ADMIN_PASSWORD DEMO_PASSWORD; do
		echo "$name=$(openssl rand -hex 16)"
	done > docker/.env
fi
source scripts/lib.sh

docker compose up -d --build --quiet-pull
if ! docker compose exec -T backend test -d "sites/$SITE"; then
	new_site --install-app erpnext
	bench --site "$SITE" install-app millrun
fi
echo "Ready on http://localhost:${HTTP_PORT:-8080}. Passwords are in docker/.env"
