#!/usr/bin/env bash
# Every check that needs no WordPress site, in one command. Run before each release
# (CI runs the same steps):
#
#   npm run check            (or: bash bin/check.sh)
#
# Site-based suites are separate and need the local site: `composer test:integration`
# and `npm run test:e2e` (see README).
set -euo pipefail

cd "$(dirname "$0")/.."

step() { printf '\n==> %s\n' "$*"; }

step "PHP syntax (runtime files)"
find . -name '*.php' -not -path './vendor/*' -not -path './node_modules/*' -print0 \
    | xargs -0 -n1 php -l > /dev/null

step "PHPUnit";      composer test
step "PHPStan";      composer analyse
step "PHPCS";        composer lint
step "Jest";         npm test -- --silent
step "Build";        npm run build
step "Audits";       composer audit && npm audit --omit=dev

printf '\nAll checks passed.\n'
