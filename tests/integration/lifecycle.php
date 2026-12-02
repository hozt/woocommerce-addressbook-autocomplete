<?php
defined( 'ABSPATH' ) || exit; // dev script: only meaningful under WP-CLI, inert if requested over HTTP
/**
 * wp eval-file lifecycle.php <user_id>
 *
 * End-to-end checks through the real REST server, WooCommerce data and database.
 */
require __DIR__ . '/_assert.php';

$uid = (int) $args[0];
wp_set_current_user( $uid );
$book = WCABA_Address_Book::instance();
$KEY  = WCABA_Address_Book::META_KEY;
global $wpdb;

$reset = function () use ( $uid, $KEY ) {
    delete_user_meta( $uid, $KEY );
    delete_transient( "wcaba_create_rate_$uid" );
    delete_transient( "wcaba_modify_rate_$uid" );
    it_flush( $uid );
};
$reset();

// ---- Auth -------------------------------------------------------------------
echo "auth\n";
wp_set_current_user( 0 );
it_same( 401, it_rest( 'GET', '/addresses' )->get_status(), 'GET requires login' );
it_same( 401, it_rest( 'POST', '/addresses', it_addr() )->get_status(), 'POST requires login' );
it_same( 401, it_rest( 'PUT', '/addresses/12345', [ 'city' => 'X' ] )->get_status(), 'PUT requires login' );
it_same( 401, it_rest( 'DELETE', '/addresses/12345' )->get_status(), 'DELETE requires login' );
wp_set_current_user( $uid );

// ---- CRUD + defaults --------------------------------------------------------
echo "crud\n";
$a = it_rest( 'POST', '/addresses', it_addr( [ 'default_shipping' => 1 ] ) );
it_same( 201, $a->get_status(), 'create returns 201' );
$a_id = $a->get_data()['address_id'] ?? 0;
$b = it_rest( 'POST', '/addresses', it_addr( [ 'first_name' => 'Second', 'default_shipping' => 1 ] ) );
$b_id = $b->get_data()['address_id'] ?? 0;
it_flush( $uid );
$entries = $book->get_entries( $uid );
it_same( 0, $entries[ $a_id ]['default_shipping'], 'a new default shipping clears the previous one' );
it_same( 1, $entries[ $b_id ]['default_shipping'], 'the new entry is the default' );
it_same( 200, it_rest( 'PUT', "/addresses/$a_id", [ 'city' => 'Towson' ] )->get_status(), 'partial update ok' );
it_flush( $uid );
it_same( 'IT', $book->get_entries( $uid )[ $a_id ]['first_name'], 'partial update keeps other fields' );
it_same( 404, it_rest( 'PUT', '/addresses/99999999', [ 'city' => 'X' ] )->get_status(), 'unknown id -> 404' );
it_same( 200, it_rest( 'DELETE', "/addresses/$b_id" )->get_status(), 'delete ok' );
it_same( 404, it_rest( 'DELETE', "/addresses/$b_id" )->get_status(), 'second delete -> 404' );
it_same( 1, count( it_rest( 'GET', '/addresses' )->get_data() ), 'list returns the remaining entry' );

// ---- Ownership (IDOR) -------------------------------------------------------
echo "ownership\n";
$other = wp_insert_user( [ 'user_login' => 'wcaba_it_other_' . wp_rand(), 'user_pass' => wp_generate_password(), 'user_email' => 'o' . wp_rand() . '@example.invalid' ] );
wp_set_current_user( $other );
it_same( 404, it_rest( 'PUT', "/addresses/$a_id", [ 'city' => 'Hacked' ] )->get_status(), "another user can't update my address" );
it_same( 404, it_rest( 'DELETE', "/addresses/$a_id" )->get_status(), "another user can't delete my address" );
it_same( [], it_rest( 'GET', '/addresses' )->get_data(), "another user can't list my addresses" );
require_once ABSPATH . 'wp-admin/includes/user.php';
wp_delete_user( $other );
wp_set_current_user( $uid );
it_flush( $uid );
it_same( 'Towson', $book->get_entries( $uid )[ $a_id ]['city'], 'my address is untouched' );

// ---- Validation against real WooCommerce data -------------------------------
echo "validation\n";
$status = fn( array $over ) => it_rest( 'POST', '/addresses', it_addr( $over ) )->get_status();
it_same( 400, $status( [ 'state' => '' ] ), 'US without a state rejected' );
it_same( 400, $status( [ 'state' => 'ZZZ' ] ), 'state not in the country rejected' );
it_same( 400, $status( [ 'country' => 'ZZ' ] ), 'unknown country rejected' );
it_same( 400, $status( [ 'address_1' => str_repeat( 'a', 151 ) ] ), 'over-long address_1 rejected' );
it_same( 400, $status( [ 'address_label' => str_repeat( 'a', 51 ) ] ), 'over-long label rejected' );
it_same( 400, $status( [ 'email' => 'not-an-email' ] ), 'malformed email rejected' );
it_same( 400, $status( [ 'default_shipping' => 'false' ] ), 'non-0/1 default flag rejected' );
it_same( 400, $status( [ 'first_name' => '   ' ] ), 'blank required field rejected' );
$no_states = null;
foreach ( array_keys( WC()->countries->get_countries() ) as $c ) {
    if ( false === WC()->countries->get_states( $c ) ) {
        $no_states = $c;
        break;
    }
}
it_check( null !== $no_states, 'found a country with no state list on this site' );
if ( $no_states ) {
    $r = it_rest( 'POST', '/addresses', it_addr( [ 'country' => $no_states, 'state' => '' ] ) );
    it_same( 201, $r->get_status(), "country without states ($no_states) saves with no state" );
    $r2 = it_rest( 'POST', '/addresses', it_addr( [ 'country' => $no_states, 'state' => 'Free text' ] ) );
    it_same( 201, $r2->get_status(), "country without states ($no_states) accepts a free-text state" );
    foreach ( [ $r, $r2 ] as $x ) {
        if ( 201 === $x->get_status() ) {
            it_rest( 'DELETE', '/addresses/' . $x->get_data()['address_id'] );
        }
    }
}
$r = it_rest( 'POST', '/addresses', it_addr( [ 'email' => '', 'postcode' => 21201 ] ) );
it_same( 201, $r->get_status(), 'empty email + numeric postcode accepted' );
if ( 201 === $r->get_status() ) {
    it_rest( 'DELETE', '/addresses/' . $r->get_data()['address_id'] );
}
// Country change re-validates the stored state (CR-020).
it_same( 400, it_rest( 'PUT', "/addresses/$a_id", [ 'country' => 'CA' ] )->get_status(), 'country-only change rejects the stale US state' );
it_same( 200, it_rest( 'PUT', "/addresses/$a_id", [ 'country' => 'CA', 'state' => 'ON' ] )->get_status(), 'country change with a valid state ok' );
it_same( 400, it_rest( 'PUT', "/addresses/$a_id", [ 'state' => '' ] )->get_status(), 'cannot blank a required state' );

// ---- Rate limiting ----------------------------------------------------------
echo "rate limiting\n";
$reset();
$codes = [];
for ( $i = 0; $i < 30; $i++ ) {
    it_rest( 'POST', '/addresses', [ 'first_name' => '' ] ); // invalid: must not use quota
}
for ( $i = 0; $i < 22; $i++ ) {
    $codes[] = it_rest( 'POST', '/addresses', it_addr( [ 'address_label' => "rl$i" ] ) )->get_status();
}
$counts = array_count_values( $codes );
it_same( 20, $counts[201] ?? 0, '20 valid creates allowed after 30 invalid ones' );
it_same( 2, $counts[429] ?? 0, 'creates beyond the hourly limit get 429' );
$any = array_key_first( $book->get_entries( $uid ) );
it_same( 200, it_rest( 'PUT', "/addresses/$any", [ 'city' => 'Y' ] )->get_status(), 'update unaffected by an exhausted create bucket' );

// ---- Cache headers ----------------------------------------------------------
echo "caching\n";
$h = it_rest( 'GET', '/addresses' );
$server = rest_get_server();
$h = apply_filters( 'rest_post_dispatch', $h, $server, new WP_REST_Request( 'GET', '/wc-address-book/v1/addresses' ) );
it_check( str_contains( (string) ( $h->get_headers()['Cache-Control'] ?? '' ), 'no-store' ), 'REST responses are Cache-Control: no-store' );

// ---- Data layer: hooks, escaping, integrity ---------------------------------
echo "data layer\n";
$reset();
$GLOBALS['wcaba_hooks'] = [];
$hook = function ( $mid, $u, $k ) use ( $KEY ) {
    if ( $KEY === $k ) {
        $GLOBALS['wcaba_hooks'][] = current_action();
    }
};
add_action( 'added_user_meta', $hook, 10, 3 );
add_action( 'updated_user_meta', $hook, 10, 3 );
$e = $book->add_entry( it_addr( [ 'address_2' => 'Apt \\ 5 "q" \'s' ] ), $uid );
$book->update_entry( [ 'address_id' => $e['address_id'], 'city' => 'Y' ], $uid );
it_same( [ 'added_user_meta', 'updated_user_meta' ], $GLOBALS['wcaba_hooks'], 'meta hooks fire on add and update' );
remove_action( 'added_user_meta', $hook, 10 );
remove_action( 'updated_user_meta', $hook, 10 );
it_flush( $uid );
it_same( 'Apt \\ 5 "q" \'s', $book->get_entries( $uid )[ $e['address_id'] ]['address_2'], 'backslashes and quotes round-trip' );

// Duplicate rows: only the first (the one get_user_meta reads) is written.
$wpdb->insert( $wpdb->usermeta, [ 'user_id' => $uid, 'meta_key' => $KEY, 'meta_value' => serialize( [] ) ] ); // phpcs:ignore
it_flush( $uid );
$book->update_entry( [ 'address_id' => $e['address_id'], 'city' => 'Z' ], $uid );
$rows = $wpdb->get_results( $wpdb->prepare( "SELECT meta_value FROM {$wpdb->usermeta} WHERE user_id=%d AND meta_key=%s ORDER BY umeta_id", $uid, $KEY ) );
it_check( 2 === count( $rows ) && str_contains( $rows[0]->meta_value, 'Z' ) && 'a:0:{}' === $rows[1]->meta_value, 'duplicate rows: only the first is written' );
$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->usermeta} WHERE user_id=%d AND meta_key=%s AND meta_value=%s", $uid, $KEY, 'a:0:{}' ) ); // phpcs:ignore

// Corrupt value is refused, not overwritten.
$wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->usermeta} SET meta_value='garbage' WHERE user_id=%d AND meta_key=%s", $uid, $KEY ) ); // phpcs:ignore
it_flush( $uid );
it_same( false, $book->add_entry( it_addr(), $uid ), 'a corrupt stored value makes the write fail' );
it_same( 'garbage', $wpdb->get_var( $wpdb->prepare( "SELECT meta_value FROM {$wpdb->usermeta} WHERE user_id=%d AND meta_key=%s", $uid, $KEY ) ), 'and the corrupt value is left intact' );
it_same( '1', (string) $wpdb->get_var( "SELECT IS_FREE_LOCK('wcaba_addrbook_$uid')" ), 'advisory lock released after a failed write' );

// Serialized objects are dropped, never instantiated.
$wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->usermeta} SET meta_value=%s WHERE user_id=%d AND meta_key=%s", 'a:1:{i:1;O:8:"stdClass":0:{}}', $uid, $KEY ) ); // phpcs:ignore
it_flush( $uid );
it_check( is_array( $book->add_entry( it_addr(), $uid ) ), 'serialized objects in stored meta are dropped, not instantiated' );

// ---- WooCommerce customer sync (CR-006) -------------------------------------
echo "wc customer sync\n";
$reset();
$wcmeta = fn( string $k ) => get_user_meta( $uid, $k, true );
delete_user_meta( $uid, 'billing_address_1' );
delete_user_meta( $uid, 'shipping_address_1' );
delete_user_meta( $uid, 'billing_email' );
update_user_meta( $uid, 'billing_phone', 'WC-PHONE' );

// A store where phone is optional, so an address can legitimately have none.
$phone_optional = fn() => 'optional';
add_filter( 'pre_option_woocommerce_checkout_phone_field', $phone_optional );
$bill_res = it_rest( 'POST', '/addresses', it_addr( [ 'address_1' => '10 Bill St', 'email' => 'bill@example.test', 'phone' => '', 'default_billing' => 1 ] ) );
remove_filter( 'pre_option_woocommerce_checkout_phone_field', $phone_optional );
it_same( 201, $bill_res->get_status(), 'created a billing default without a phone (phone optional)' );
$bill = $bill_res->get_data();
it_same( '10 Bill St', $wcmeta( 'billing_address_1' ), 'default billing is mirrored to billing_* meta' );
it_same( 'bill@example.test', $wcmeta( 'billing_email' ), 'including the billing email' );
it_same( 'WC-PHONE', $wcmeta( 'billing_phone' ), 'a blank phone does not erase WC\'s phone' );
it_same( '', (string) $wcmeta( 'shipping_address_1' ), 'a type with no default is left untouched' );

$ship = it_rest( 'POST', '/addresses', it_addr( [ 'address_1' => '20 Ship Ave', 'default_shipping' => 1 ] ) )->get_data();
it_same( '20 Ship Ave', $wcmeta( 'shipping_address_1' ), 'default shipping is mirrored to shipping_* meta' );
it_same( '10 Bill St', $wcmeta( 'billing_address_1' ), 'and billing is unchanged' );

it_rest( 'PUT', '/addresses/' . $ship['address_id'], [ 'address_1' => '21 Ship Ave', 'city' => 'Towson' ] );
it_same( '21 Ship Ave', $wcmeta( 'shipping_address_1' ), 'editing the default updates WC meta' );
it_same( 'Towson', $wcmeta( 'shipping_city' ), 'all fields follow' );

$other = it_rest( 'POST', '/addresses', it_addr( [ 'address_1' => '30 Other Rd', 'default_shipping' => 1 ] ) )->get_data();
it_same( '30 Other Rd', $wcmeta( 'shipping_address_1' ), 'moving the default moves WC meta' );

it_rest( 'DELETE', '/addresses/' . $other['address_id'] );
it_same( '30 Other Rd', $wcmeta( 'shipping_address_1' ), 'deleting a default never blanks WC meta' );

add_filter( 'wcaba_sync_wc_customer', '__return_false' );
it_rest( 'PUT', '/addresses/' . $bill['address_id'], [ 'address_1' => '99 Filtered St' ] );
remove_filter( 'wcaba_sync_wc_customer', '__return_false' );
it_same( '10 Bill St', $wcmeta( 'billing_address_1' ), 'the wcaba_sync_wc_customer filter opts out' );

foreach ( [ 'billing', 'shipping' ] as $t ) {
    foreach ( [ 'first_name', 'last_name', 'company', 'address_1', 'address_2', 'city', 'state', 'postcode', 'country', 'phone', 'email' ] as $f ) {
        delete_user_meta( $uid, "{$t}_{$f}" );
    }
}

$reset();
it_finish();
