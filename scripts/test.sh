#!/usr/bin/env bash
# Run the acceptance tests on the demo site. One test only: bash scripts/test.sh --test <name>
set -euo pipefail
source "$(dirname "$0")/lib.sh"
bench --site "$SITE" set-config allow_tests true
bench --site "$SITE" run-tests --app millrun "$@"
