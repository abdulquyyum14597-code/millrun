#!/usr/bin/env bash
# Build the image, start the stack and create the site. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/../docker"

if [ ! -f .env ]; then
	umask 077
	for name in DB_ROOT_PASSWORD ADMIN_PASSWORD DEMO_PASSWORD; do
		echo "$name=$(openssl rand -hex 16)"
	done > .env
fi
set -a; source .env; set +a
SITE="${SITE:-millrun.localhost}"

docker compose up -d --build --quiet-pull
if ! docker compose exec -T backend test -d "sites/$SITE"; then
	docker compose exec -T backend bench new-site "$SITE" \
		--mariadb-user-host-login-scope='%' \
		--db-root-username=root --db-root-password="$DB_ROOT_PASSWORD" \
		--admin-password="$ADMIN_PASSWORD" --install-app erpnext --set-default
	docker compose exec -T backend bench --site "$SITE" install-app millrun
fi
echo "Ready on http://localhost:${HTTP_PORT:-8080}. Passwords are in docker/.env"
