<?php
/**
 * wp eval-file data.php <action> [user_id] [flags]
 *
 *   setup           create a throwaway customer, seed addresses, print JSON state
 *   reseed <uid> [wc_mismatch]   restore the seeded address book (and WC meta)
 *   teardown <uid> [product_id]  delete the customer (and the throwaway virtual product)
 *   existing-account   create a throwaway account with an @example.test email (guest fallback tests)
 *   wc-contract     check the WooCommerce behaviour the plugin relies on (read-only)
 *
 * Prints one line: @@JSON@@{...}. Dev/local sites only.
 *
 * Safety: this script deletes users and orders, so it only ever touches throwaway data:
 * users whose login starts with "wcaba_e2e_", emails ending in "@example.test", and
 * products whose SKU starts with "wcaba-e2e-".
 * Anything else aborts. It is also inert when requested over HTTP (needs WP-CLI).
 */
defined( 'ABSPATH' ) || exit;
if ( ! defined( 'WP_CLI' ) || ! WP_CLI ) {
    exit;
}
require_once ABSPATH . 'wp-admin/includes/user.php';

/** Abort unless $uid is a throwaway test customer. */
$assert_throwaway = function ( int $uid ): void {
    $u = get_userdata( $uid );
    if ( ! $u || 0 !== strpos( $u->user_login, 'wcaba_e2e_' ) ) {
        fwrite( STDERR, "Refusing: user $uid is not a wcaba_e2e_ throwaway user.\n" );
        exit( 3 );
    }
};
$assert_test_email = function ( string $email ): void {
    if ( '' !== $email && ! str_ends_with( $email, '@example.test' ) ) {
        fwrite( STDERR, "Refusing: '$email' is not an @example.test address.\n" );
        exit( 3 );
    }
};

$assert_test_product = function ( int $pid ): void {
    $p = $pid ? wc_get_product( $pid ) : null;
    if ( ! $p || 0 !== strpos( (string) $p->get_sku(), 'wcaba-e2e-' ) ) {
        fwrite( STDERR, "Refusing: product $pid is not a wcaba-e2e- throwaway product.\n" );
        exit( 3 );
    }
};

$action = $args[0] ?? '';
$out    = fn( array $d ) => print( '@@JSON@@' . wp_json_encode( $d ) . "\n" );

$seed = function ( int $uid, bool $wc_mismatch ) {
    $book = WCABA_Address_Book::instance();
    delete_user_meta( $uid, WCABA_Address_Book::META_KEY );
    // WooCommerce keeps a logged-in customer's cart and checkout address in a session
    // keyed by user id (and a persistent cart): clear both so every test starts clean.
    global $wpdb;
    $wpdb->delete( $wpdb->prefix . 'woocommerce_sessions', [ 'session_key' => (string) $uid ] ); // phpcs:ignore
    delete_user_meta( $uid, '_woocommerce_persistent_cart_' . get_current_blog_id() );
    foreach ( [ 'billing', 'shipping' ] as $t ) {
        foreach ( [ 'first_name', 'last_name', 'company', 'address_1', 'address_2', 'city', 'state', 'postcode', 'country', 'phone', 'email' ] as $f ) {
            delete_user_meta( $uid, "{$t}_{$f}" );
        }
    }
    $common = [ 'country' => 'US', 'phone' => '4105550100', 'email' => 'e2e@example.test' ];
    $home   = $book->add_entry( $common + [ 'address_label' => 'Home', 'first_name' => 'Ella', 'last_name' => 'E2EHome', 'address_1' => '100 Home Rd', 'city' => 'Baltimore', 'state' => 'MD', 'postcode' => '21201', 'default_shipping' => 1, 'default_billing' => 1 ], $uid );
    $work   = $book->add_entry( $common + [ 'address_label' => 'Work', 'first_name' => 'Walt', 'last_name' => 'E2EWork', 'address_1' => '200 Work Ave', 'city' => 'Towson', 'state' => 'MD', 'postcode' => '21204' ], $uid );
    $legacy = $book->add_entry( $common + [ 'address_label' => 'Legacy', 'first_name' => 'Lena', 'last_name' => 'E2ELegacy', 'address_1' => '300 Legacy Ln', 'city' => 'Annapolis', 'state' => '', 'postcode' => '' ], $uid );
    // add_entry synced the default (Home) into WC's customer data. Optionally make WC hold a
    // different address than the book's default, as after an order shipped elsewhere.
    if ( $wc_mismatch ) {
        $c = new WC_Customer( $uid );
        $c->set_props( [ 'shipping_first_name' => 'Sam', 'shipping_last_name' => 'Stale', 'shipping_address_1' => '999 Elsewhere St', 'shipping_city' => 'Frederick', 'shipping_state' => 'MD', 'shipping_postcode' => '21701', 'shipping_country' => 'US' ] );
        $c->save();
    }
    return [ 'home' => $home['address_id'], 'work' => $work['address_id'], 'legacy' => $legacy['address_id'] ];
};

if ( 'setup' === $action ) {
    // Remove leftovers from crashed runs, but never a customer that another run is using right now.
    foreach ( get_users( [ 'search' => 'wcaba_e2e_*', 'search_columns' => [ 'user_login' ] ] ) as $old ) {
        if ( strtotime( $old->user_registered . ' UTC' ) < time() - 2 * HOUR_IN_SECONDS ) {
            $assert_throwaway( $old->ID );
            foreach ( wc_get_orders( [ 'customer_id' => $old->ID, 'limit' => -1, 'status' => array_merge( array_keys( wc_get_order_statuses() ), [ 'checkout-draft', 'trash' ] ) ] ) as $o ) {
                $o->delete( true );
            }
            wp_delete_user( $old->ID );
        }
    }
    // Leftover throwaway products from crashed runs (older than 2 hours).
    foreach ( wc_get_products( [ 'limit' => -1, 'status' => [ 'publish', 'private', 'draft' ], 'sku' => 'wcaba-e2e-', 'return' => 'objects' ] ) as $old_p ) {
        if ( 0 === strpos( (string) $old_p->get_sku(), 'wcaba-e2e-' ) && $old_p->get_date_created() && $old_p->get_date_created()->getTimestamp() < time() - 2 * HOUR_IN_SECONDS ) {
            $old_p->delete( true );
        }
    }

    $uid = wp_insert_user( [
        'user_login' => 'wcaba_e2e_' . wp_rand(), 'user_pass' => wp_generate_password(),
        'user_email' => 'e2e' . wp_rand() . '@example.invalid', 'role' => 'customer',
    ] );
    $ids = $seed( $uid, false );

    $product = null;
    foreach ( wc_get_products( [ 'status' => 'publish', 'limit' => 60, 'type' => 'simple' ] ) as $p ) {
        if ( $p->is_purchasable() && $p->is_in_stock() && ! $p->is_virtual() && ! $p->is_sold_individually() && '' !== $p->get_price() ) {
            $product = $p->get_id();
            break;
        }
    }

    // The store has no virtual products, so a no-shipping cart (billing is the only
    // address step) needs one: hidden from the catalogue, deleted at teardown.
    $virtual = new WC_Product_Simple();
    $virtual->set_props( [
        'name' => 'WCABA E2E virtual item', 'sku' => 'wcaba-e2e-' . wp_rand(), 'regular_price' => '5.00',
        'virtual' => true, 'catalog_visibility' => 'hidden', 'status' => 'publish',
    ] );
    $virtual_id = $virtual->save();

    // An in-stock subscription variation (subscriptions force account creation).
    $subscription = null;
    foreach ( wc_get_products( [ 'type' => [ 'subscription', 'variable-subscription' ], 'status' => 'publish', 'limit' => 20 ] ) as $sp ) {
        if ( 'subscription' === $sp->get_type() && $sp->is_purchasable() && $sp->is_in_stock() ) {
            $subscription = [ 'productId' => $sp->get_id(), 'variationId' => 0, 'attributes' => [] ];
            break;
        }
        foreach ( $sp->get_children() as $vid ) {
            $v = wc_get_product( $vid );
            if ( $v && $v->is_purchasable() && $v->is_in_stock() ) {
                $subscription = [ 'productId' => $sp->get_id(), 'variationId' => $vid, 'attributes' => $v->get_variation_attributes() ];
                break 2;
            }
        }
    }

    $expires = time() + 2 * HOUR_IN_SECONDS;
    $token   = WP_Session_Tokens::get_instance( $uid )->create( $expires );
    $out( [
        'userId' => $uid, 'ids' => $ids, 'productId' => $product, 'virtualProductId' => $virtual_id, 'subscription' => $subscription,
        'cookie' => [ 'name' => LOGGED_IN_COOKIE, 'value' => wp_generate_auth_cookie( $uid, $expires, 'logged_in', $token ), 'expires' => $expires ],
        'siteHost' => wp_parse_url( home_url(), PHP_URL_HOST ),
    ] );
} elseif ( 'reseed' === $action ) {
    $out( [ 'ids' => $seed( (int) $args[1], in_array( 'wc_mismatch', $args, true ) ) ] );
} elseif ( 'teardown' === $action ) {
    $assert_throwaway( (int) $args[1] );
    foreach ( wc_get_orders( [ 'customer_id' => (int) $args[1], 'limit' => -1, 'status' => array_merge( array_keys( wc_get_order_statuses() ), [ 'checkout-draft', 'trash' ] ) ] ) as $o ) {
        $o->delete( true );
    }
    wp_delete_user( (int) $args[1] );
    if ( ! empty( $args[2] ) ) {
        $assert_test_product( (int) $args[2] );
        wc_get_product( (int) $args[2] )->delete( true );
    }
    $out( [ 'deleted' => (int) $args[1] ] );
} elseif ( 'persisted' === $action ) {
    // CR-029: is any customer form input stored server-side? (read-only)
    global $wpdb;
    $out( [ 'form_rows' => (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$wpdb->options} WHERE option_name LIKE '%wcaba\\_form\\_data%'" ) ] ); // phpcs:ignore
} elseif ( 'stripe-mode' === $action ) {
    // Orders are only ever placed against Stripe TEST mode. Never prints key material.
    $st = get_option( 'woocommerce_stripe_settings', [] );
    $out( [
        'enabled'      => ( $st['enabled'] ?? '' ) === 'yes',
        'testmode'     => ( $st['testmode'] ?? '' ) === 'yes',
        'testKeysOk'   => str_starts_with( (string) ( $st['test_publishable_key'] ?? '' ), 'pk_test_' ) && str_starts_with( (string) ( $st['test_secret_key'] ?? '' ), 'sk_test_' ),
    ] );
} elseif ( 'orders' === $action || 'cleanup-orders' === $action ) {
    $uid   = (int) $args[1];
    $email = $args[2] ?? '';
    if ( $uid ) {
        $assert_throwaway( $uid );
    }
    $assert_test_email( $email );
    $statuses = array_merge( array_keys( wc_get_order_statuses() ), [ 'checkout-draft', 'trash' ] );
    $found = [];
    foreach ( array_filter( [ $uid ? [ 'customer_id' => $uid ] : null, $email ? [ 'billing_email' => $email ] : null ] ) as $q ) {
        foreach ( wc_get_orders( $q + [ 'limit' => -1, 'status' => $statuses, 'orderby' => 'ID', 'order' => 'DESC' ] ) as $o ) {
            $found[ $o->get_id() ] = $o;
        }
    }
    if ( 'cleanup-orders' === $action ) {
        foreach ( $found as $o ) {
            $o->delete( true );
        }
        // This store auto-creates a customer account for guest orders; remove the one a
        // test created. Only ever for throwaway @example.test addresses.
        $removed = 0;
        if ( $email && str_ends_with( $email, '@example.test' ) && ( $acct = get_user_by( 'email', $email ) ) ) {
            $removed = wp_delete_user( $acct->ID ) ? 1 : 0;
        }
        $out( [ 'deleted' => count( $found ), 'accounts' => $removed ] );
    } else {
        $rows = [];
        foreach ( $found as $o ) {
            $rows[] = [
                'id' => $o->get_id(), 'status' => $o->get_status(), 'payment_method' => $o->get_payment_method(),
                'has_transaction_id' => '' !== (string) $o->get_transaction_id(),
                'stripe_intent' => str_starts_with( (string) $o->get_meta( '_stripe_intent_id' ), 'pi_' ),
                'total' => $o->get_total(), 'currency' => $o->get_currency(), 'customer_id' => $o->get_customer_id(),
                'shipping' => [ 'first_name' => $o->get_shipping_first_name(), 'last_name' => $o->get_shipping_last_name(), 'address_1' => $o->get_shipping_address_1(), 'city' => $o->get_shipping_city(), 'state' => $o->get_shipping_state(), 'postcode' => $o->get_shipping_postcode() ],
                'billing'  => [ 'first_name' => $o->get_billing_first_name(), 'last_name' => $o->get_billing_last_name(), 'address_1' => $o->get_billing_address_1(), 'city' => $o->get_billing_city(), 'email' => $o->get_billing_email() ],
                'existing_account_flag' => $o->get_meta( '_wcaba_existing_account_email' ),
                'items' => array_values( array_map( fn( $i ) => $i->get_product_id(), $o->get_items() ) ),
                'notes' => array_values( array_map( fn( $n ) => wp_strip_all_tags( $n->content ), wc_get_order_notes( [ 'order_id' => $o->get_id() ] ) ) ),
            ];
        }
        $out( [ 'orders' => $rows ] );
    }
} elseif ( 'existing-account' === $action ) {
    // An account the guest-fallback tests check out "as": login wcaba_e2e_*, @example.test
    // email, so cleanup-orders <0> <email> removes it with the orders.
    $n     = wp_rand();
    $email = "e2e-existing-$n@example.test";
    $uid   = wp_insert_user( [ 'user_login' => "wcaba_e2e_existing_$n", 'user_pass' => wp_generate_password(), 'user_email' => $email, 'role' => 'customer' ] );
    $out( [ 'userId' => $uid, 'email' => $email ] );
} elseif ( 'wc-contract' === $action ) {
    // Read-only. Each check names a WooCommerce (or theme) behaviour the plugin depends on;
    // after a WooCommerce update a failure here says exactly what moved.
    $checks = [];
    $check  = function ( string $name, bool $ok, string $detail = '' ) use ( &$checks ) {
        $checks[] = [ 'name' => $name, 'ok' => $ok, 'detail' => $detail ];
    };
    $source = function ( $class, string $method = '' ): string {
        try {
            $r     = $method ? new ReflectionMethod( $class, $method ) : new ReflectionClass( $class );
            $lines = file( $r->getFileName() );
            return $method ? implode( '', array_slice( $lines, $r->getStartLine() - 1, $r->getEndLine() - $r->getStartLine() + 1 ) ) : implode( '', $lines );
        } catch ( \Throwable $e ) {
            return '';
        }
    };

    $trait = $source( 'Automattic\\WooCommerce\\StoreApi\\Utilities\\CheckoutTrait' );
    $check( 'Store API fires woocommerce_store_api_checkout_update_order_from_request( $order, $request )',
        (bool) preg_match( "/do_action\\(\\s*'woocommerce_store_api_checkout_update_order_from_request',\\s*\\\$order,\\s*\\\$request\\s*\\)/", $trait ) );

    $route = 'Automattic\\WooCommerce\\StoreApi\\Routes\\V1\\Checkout';
    $flow  = method_exists( $route, 'process_order' ) ? $source( $route, 'process_order' ) : $source( $route, 'get_route_post_response' );
    $p_upd = strpos( $flow, 'update_order_from_request(' );
    $p_cus = strpos( $flow, 'process_customer(' );
    $check( 'checkout POST updates the order from the request BEFORE creating the customer account',
        false !== $p_upd && false !== $p_cus && $p_upd < $p_cus, "update@$p_upd customer@$p_cus" );

    $should = $source( $route, 'should_create_customer_account' );
    $check( 'account creation re-checks is_registration_required() (backstop for required accounts)',
        str_contains( $should, 'is_registration_required' ) && str_contains( $should, "'create_account'" ) );

    $server = rest_get_server();
    $routes = $server->get_routes();
    $args_ok = false;
    foreach ( $routes['/wc/store/v1/checkout'] ?? [] as $handler ) {
        if ( ! empty( $handler['methods']['POST'] ) ) {
            // Several handlers accept POST (place order; draft update): any one with all three will do.
            $args_ok = $args_ok || isset( $handler['args']['create_account'], $handler['args']['customer_password'], $handler['args']['billing_address'] );
        }
    }
    $check( 'checkout POST accepts create_account, customer_password and billing_address', $args_ok );

    $err = wc_create_new_customer( (string) get_userdata( (int) ( get_users( [ 'number' => 1, 'role__in' => [ 'customer', 'administrator' ], 'fields' => 'ID' ] )[0] ?? 0 ) )->user_email );
    $check( 'an existing email still makes wc_create_new_customer() fail (nothing is created)',
        is_wp_error( $err ) && 'registration-error-email-exists' === $err->get_error_code(), is_wp_error( $err ) ? $err->get_error_code() : 'created?!' );

    $fallback = WCABA_Guest_Account_Fallback::instance();
    $check( 'plugin hooks are registered',
        false !== has_action( 'woocommerce_store_api_checkout_update_order_from_request', [ $fallback, 'maybe_skip_account_creation' ] )
        && false !== has_action( 'woocommerce_before_thankyou', [ $fallback, 'render_thankyou_notice' ] ) );

    $thankyou = wc_locate_template( 'checkout/thankyou.php' );
    $check( 'the thank-you template in use fires woocommerce_before_thankyou',
        is_readable( $thankyou ) && str_contains( (string) file_get_contents( $thankyou ), "do_action( 'woocommerce_before_thankyou'" ), str_replace( ABSPATH, '', $thankyou ) );

    if ( class_exists( 'WC_Subscriptions_Checkout' ) ) {
        $check( 'Subscriptions still forces registration through woocommerce_checkout_registration_required',
            false !== has_filter( 'woocommerce_checkout_registration_required', [ 'WC_Subscriptions_Checkout', 'require_registration_during_checkout' ] ) );
    }

    $loc = wc_get_customer_default_location();
    $check( 'new customers default to a country with no state (theme)', '' !== $loc['country'] && '' === $loc['state'], wp_json_encode( $loc ) );

    $out( [ 'checks' => $checks ] );
} elseif ( 'inspect' === $action ) {
    $uid = (int) $args[1];
    $c   = new WC_Customer( $uid );
    global $wpdb;
    $out( [
        'meta_shipping_address_1' => get_user_meta( $uid, 'shipping_address_1', true ),
        'meta_billing_address_1'  => get_user_meta( $uid, 'billing_address_1', true ),
        'customer_shipping_address_1' => $c->get_shipping_address_1(),
        'session_rows' => (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$wpdb->prefix}woocommerce_sessions WHERE session_key=%s", (string) $uid ) ), // phpcs:ignore
    ] );
} elseif ( 'book' === $action ) {
    clean_user_cache( (int) $args[1] );
    wp_cache_delete( (int) $args[1], 'user_meta' );
    $out( [ 'entries' => array_values( WCABA_Address_Book::instance()->get_entries( (int) $args[1] ) ) ] );
}
