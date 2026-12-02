#!/usr/bin/env bash
#
# Integration tests against a REAL WordPress + WooCommerce + database.
#
# The PHPUnit suite uses stubs and a fake $wpdb, so it cannot prove things that
# depend on the real database (advisory lock, transactions, usermeta, hooks,
# real WooCommerce country/state data). This script does, using WP-CLI.
#
#   composer test:integration            # or: bash tests/integration/run.sh
#
# Environment:
#   WP        path to the wp-cli binary            (default: wp)
#   WP_PATH   WordPress root                       (default: derived from this file's location)
#   WORKERS   parallel processes in the lock test  (default: 4)
#   PER       addresses added per process          (default: 5)
#
# SAFE FOR A LOCAL/DEV SITE ONLY: it creates a throwaway user, writes address
# book data for it, and deletes the user afterwards (also on failure or Ctrl-C).
# Never point it at production.

set -u

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WP="${WP:-wp}"
WP_PATH="${WP_PATH:-$(cd "$DIR/../../../../.." && pwd)}"
WORKERS="${WORKERS:-4}"
PER="${PER:-5}"
export PHP_INI_SCAN_DIR="${PHP_INI_SCAN_DIR:-}"

# Run wp-cli, drop the PHP startup noise some local setups print (broken optional
# extensions), keep everything else. Returns wp-cli's exit status.
wpc() {
    local out rc
    out="$("$WP" --path="$WP_PATH" "$@" 2>&1)"
    rc=$?
    printf '%s\n' "$out" | grep -v -E 'PHP Startup|Failed loading|Xdebug requires|Zend Engine API|Contact Derick|PHP Deprecated|^Deprecated:|^$' || true
    return $rc
}

login="wcaba_it_$$_$RANDOM"
USER_ID=""

cleanup() {
    if [ -n "$USER_ID" ]; then
        wpc user delete "$USER_ID" --yes >/dev/null 2>&1
        echo "cleanup: removed throwaway user $USER_ID"
    fi
}
trap cleanup EXIT INT TERM

if ! wpc eval 'exit( class_exists( "WCABA_Address_Book" ) ? 0 : 1 );' >/dev/null 2>&1; then
    echo "The plugin is not active on $WP_PATH (or WP-CLI cannot load WordPress)." >&2
    exit 2
fi

USER_ID="$(wpc user create "$login" "$login@example.invalid" --role=customer --porcelain | tail -n 1)"
case "$USER_ID" in (*[!0-9]*|"") USER_ID=""; echo "could not create throwaway user" >&2; exit 2;; esac
[ -n "$USER_ID" ] || { echo "could not create throwaway user" >&2; exit 2; }
echo "throwaway user: $USER_ID ($login)"

status=0

echo; echo "== 1. REST + data layer lifecycle =="
wpc eval-file "$DIR/lifecycle.php" "$USER_ID" || status=1

echo; echo "== 2. Concurrent writers (lost-update check): $WORKERS processes x $PER adds =="
wpc eval 'delete_user_meta( '"$USER_ID"', WCABA_Address_Book::META_KEY );' >/dev/null 2>&1
pids=()
for w in $(seq 1 "$WORKERS"); do
    wpc eval-file "$DIR/worker.php" "$USER_ID" "$w" "$PER" >/dev/null &
    pids+=($!)
done
for p in "${pids[@]}"; do wait "$p" || status=1; done
wpc eval-file "$DIR/verify-concurrency.php" "$USER_ID" "$WORKERS" "$PER" || status=1

echo; echo "== 3. Checkout page carries no personal address data =="
wpc eval-file "$DIR/checkout-payload.php" "$USER_ID" || status=1

echo
if [ "$status" -eq 0 ]; then echo "ALL INTEGRATION CHECKS PASSED"; else echo "INTEGRATION CHECKS FAILED"; fi
exit "$status"
