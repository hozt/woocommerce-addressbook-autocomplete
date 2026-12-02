#!/usr/bin/env bash
# Build an installable plugin zip: dist/woocommerce-addressbook-autocomplete-<version>.zip
#
#   npm run release            (or: bash bin/build-zip.sh)
#
# 1. checks the version is the same in the plugin header, WCABA_VERSION and package.json
# 2. installs JS dependencies from the lock file and compiles build/ (production)
# 3. copies only runtime files (everything not listed in .distignore) into the zip
#
# The zip contains a single top-level folder named after the plugin, so it can be
# uploaded through Plugins -> Add New -> Upload Plugin.
set -euo pipefail

cd "$(dirname "$0")/.."
SLUG="woocommerce-addressbook-autocomplete"
MAIN="$SLUG.php"

header_version=$(sed -n 's/^ \* Version: *//p' "$MAIN" | head -1 | tr -d '[:space:]')
const_version=$(sed -n "s/^define( 'WCABA_VERSION', *'\([^']*\)' );/\1/p" "$MAIN" | head -1)
pkg_version=$(node -p "require('./package.json').version")

if [[ -z "$header_version" || "$header_version" != "$const_version" || "$header_version" != "$pkg_version" ]]; then
    echo "Version mismatch: header=$header_version WCABA_VERSION=$const_version package.json=$pkg_version" >&2
    exit 1
fi
VERSION="$header_version"

if [[ "${SKIP_INSTALL:-}" != "1" ]]; then
    npm ci --no-audit --no-fund
fi
npm run build

for f in build/checkout.js build/my-account.js build/style-checkout.css; do
    [[ -s "$f" ]] || { echo "Build output missing: $f" >&2; exit 1; }
done

DIST="dist"
STAGE="$DIST/$SLUG"
rm -rf "$STAGE" "$DIST/$SLUG-$VERSION.zip"
mkdir -p "$STAGE"

# Runtime files only. .distignore holds the exclusions (also used by `wp dist-archive`).
rsync -a --exclude-from=.distignore --exclude="$DIST" --exclude=".git" ./ "$STAGE/"

# Sanity: never ship sources of truth for dev tooling or secrets.
for forbidden in node_modules vendor tests src .code-review .claude; do
    [[ ! -e "$STAGE/$forbidden" ]] || { echo "Refusing: $forbidden ended up in the zip" >&2; exit 1; }
done

(cd "$DIST" && zip -qr "$SLUG-$VERSION.zip" "$SLUG")
rm -rf "$STAGE"

echo "Built $DIST/$SLUG-$VERSION.zip"
unzip -l "$DIST/$SLUG-$VERSION.zip" | tail -1
