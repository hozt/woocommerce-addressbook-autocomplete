<?php
defined( 'ABSPATH' ) || exit; // dev script: only meaningful under WP-CLI, inert if requested over HTTP
/**
 * wp eval-file checkout-payload.php <user_id>
 *
 * CR-007: a logged-in customer's checkout page must not contain their saved
 * addresses (names, phone, email, street) or their default ids. The browser
 * fetches those from the no-store REST endpoint instead.
 */
require __DIR__ . '/_assert.php';

$uid = (int) $args[0];
wp_set_current_user( $uid );
delete_user_meta( $uid, WCABA_Address_Book::META_KEY );
WCABA_Address_Book::instance()->add_entry( [
    'first_name' => 'PIIFIRST', 'last_name' => 'PIILAST', 'address_1' => '1 PIISTREET Rd', 'city' => 'PIICITY',
    'state' => 'MD', 'postcode' => '21201', 'country' => 'US', 'phone' => 'PIIPHONE', 'email' => 'pii@example.test',
    'default_shipping' => 1, 'default_billing' => 1,
], $uid );

// Render the checkout page's script setup as a logged-in customer.
$_SERVER['REQUEST_URI'] = wp_parse_url( wc_get_checkout_url(), PHP_URL_PATH );
$wp = $GLOBALS['wp'];
$wp->parse_request();
$wp->query_posts();
$wp->register_globals();
do_action( 'wp_enqueue_scripts' );
$data = (string) wp_scripts()->get_data( 'wcaba-checkout', 'data' );

it_check( '' !== $data, 'the checkout script and its localized params are enqueued for a logged-in customer' );
foreach ( [ 'PIIFIRST', 'PIILAST', 'PIISTREET', 'PIICITY', 'PIIPHONE', 'pii@example.test', '"addresses"', 'default_shipping_id', 'default_billing_id' ] as $needle ) {
    it_check( false === strpos( $data, $needle ), "page data does not contain $needle" );
}
foreach ( [ 'rest_url', 'nonce', 'countries', 'states', 'locale', 'phone_required', 'base_country', 'i18n' ] as $key ) {
    it_check( false !== strpos( $data, "\"$key\"" ), "page data still has '$key' (needed by the script)" );
}

// The same data IS available to the signed-in customer through REST.
$res = it_rest( 'GET', '/addresses' );
it_same( 200, $res->get_status(), 'the REST endpoint serves the address book' );
it_same( 'PIIFIRST', $res->get_data()[0]['first_name'] ?? null, 'and returns the saved address' );
delete_user_meta( $uid, WCABA_Address_Book::META_KEY );
it_finish();
