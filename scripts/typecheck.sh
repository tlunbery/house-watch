#!/usr/bin/env bash
# Type-check the Worker and the front end separately (they use different runtime types).
set -e
cd "$(dirname "$0")/.."
npx tsc -p tsconfig.json
npx tsc -p web/tsconfig.json
