# Shared by the scripts here: reads docker/.env and defines bench().
cd "$(dirname "${BASH_SOURCE[0]}")/../docker"
set -a; source .env; set +a
SITE="${SITE:-millrun.localhost}"
bench() { docker compose exec -T backend bench "$@" < /dev/null; }
new_site() {
	bench new-site "$SITE" --mariadb-user-host-login-scope='%' --db-root-username=root \
		--db-root-password="$DB_ROOT_PASSWORD" --admin-password="$ADMIN_PASSWORD" --set-default "$@"
}
