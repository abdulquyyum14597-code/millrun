#!/usr/bin/env bash
# Load the synthetic factory. Use an empty site: it creates a company, users and orders.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
bench --site "$SITE" execute millrun.demo.run --kwargs "{'password': '$DEMO_PASSWORD'}"
