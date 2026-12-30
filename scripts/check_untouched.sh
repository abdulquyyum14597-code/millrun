#!/usr/bin/env bash
# Prove this repo does not change ERPNext: hash its code in the official image and in ours.
set -euo pipefail
hash_of() {
	docker run --rm --entrypoint bash "$1" -c 'for app in frappe erpnext; do
		echo "$app $(find apps/$app -type f -not -name "*.pyc" -print0 | sort -z | xargs -0 sha256sum | sha256sum)"
	done'
}
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
hash_of frappe/erpnext:v16.64.1 > "$tmp/official" & official=$!
hash_of millrun:v16.64.1 > "$tmp/ours"
wait $official
echo "Official image"; cut -c1-40 "$tmp/official"
echo "Our image"; cut -c1-40 "$tmp/ours"
diff "$tmp/official" "$tmp/ours"  # a difference stops the script here
echo "Same code. ERPNext and Frappe are not modified."
