<?php
/**
 * Unit tests for WCABA_My_Account::handle_form_submission() and
 * WCABA_Address_Book::prevent_page_caching().
 *
 * exit is never reached: the wp_safe_redirect() stub throws instead.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\TestCase;

// ---------------------------------------------------------------------------
// Stubs (guarded: other test files define some of the same ones)
// ---------------------------------------------------------------------------

if ( ! class_exists( 'WCABA_Test_Redirect' ) ) {
    class WCABA_Test_Redirect extends RuntimeException {}
}

// Same no-build fixture as CheckoutBlocksCacheTest (guarded: whichever file
// loads first wins, both compute the same path).
defined( 'WCABA_PLUGIN_PATH' ) || define( 'WCABA_PLUGIN_PATH', __DIR__ . '/fixtures/no-build/' );
defined( 'WCABA_PLUGIN_URL' )  || define( 'WCABA_PLUGIN_URL', 'https://example.test/wp-content/plugins/woocommerce-addressbook-autocomplete/' );
defined( 'WCABA_VERSION' )     || define( 'WCABA_VERSION', '1.0.7-test' );

foreach ( [
    'add_action'  => 'function add_action( $h, $c, $p = 10, $a = 1 ) {}',
    'add_filter'  => 'function add_filter( $h, $c, $p = 10, $a = 1 ) { return true; }',
    '__'          => 'function __( $t, $d = "default" ) { return $t; }',
    'get_option'  => 'function get_option( $n, $d = false ) { return $GLOBALS["_wcaba_test_stubs"]["options"][ $n ] ?? $d; }',
    'is_user_logged_in' => 'function is_user_logged_in() { return ! empty( $GLOBALS["_wcaba_test_stubs"]["logged_in"] ); }',
    'sanitize_key' => 'function sanitize_key( $k ) { return strtolower( preg_replace( "/[^a-z0-9_\-]/i", "", (string) $k ) ); }',
    'is_email' => 'function is_email( $e ) { return (bool) filter_var( $e, FILTER_VALIDATE_EMAIL ); }',
    'wp_unslash'  => 'function wp_unslash( $v ) { return $v; }',
    'wp_verify_nonce' => 'function wp_verify_nonce( $n, $a ) { return $n === "valid:" . $a ? 1 : false; }',
    'wc_add_notice' => 'function wc_add_notice( $m, $t = "success" ) { $GLOBALS["_wcaba_test_stubs"]["notices"][] = [ $t, $m ]; }',
    'wc_get_account_endpoint_url' => 'function wc_get_account_endpoint_url( $e ) { return "/my-account/" . $e . "/"; }',
    'get_transient' => 'function get_transient( string $key ): mixed { $transients = $GLOBALS["_wcaba_test_stubs"]["transients"] ?? []; return array_key_exists( $key, $transients ) ? $transients[ $key ] : false; }',
    'set_transient' => 'function set_transient( string $key, mixed $value, int $expiration = 0 ): bool { $GLOBALS["_wcaba_test_stubs"]["transients"][ $key ] = $value; return true; }',
    // Same tripwire as UninstallTest's own stub (which loads after this file and
    // therefore defers to it): uninstall.php must never touch transients.
    'delete_transient' => 'function delete_transient( $k ) { unset( $GLOBALS["_wcaba_test_stubs"]["transients"][ $k ] ); $GLOBALS["_wcaba_uninstall"]["forbidden"][] = "delete_transient:$k"; return true; }',
    'wc_get_template' => 'function wc_get_template( $t, $a = [], $p = "", $o = "" ) { $GLOBALS["_wcaba_test_stubs"]["templates"][] = [ $t, $a ]; }',
    'nocache_headers' => 'function nocache_headers() { $GLOBALS["_wcaba_test_stubs"]["nocache_called"] = true; }',
    'is_wc_endpoint_url' => 'function is_wc_endpoint_url( $e = "" ) { return ( $GLOBALS["_wcaba_test_stubs"]["endpoint"] ?? "" ) === $e; }',
    'is_account_page'    => 'function is_account_page() { return true; }',
    'wp_enqueue_style'   => 'function wp_enqueue_style( $h, $s = "" ) { $GLOBALS["_wcaba_test_stubs"]["enqueued"][] = $h; }',
    'wp_enqueue_script'  => 'function wp_enqueue_script( $h, $s = "", $d = [], $v = false ) { $GLOBALS["_wcaba_test_stubs"]["scripts"][] = $h; }',
    'wp_safe_redirect' => 'function wp_safe_redirect( $u, $s = 302 ) { $GLOBALS["_wcaba_test_stubs"]["redirect"] = $u; $GLOBALS["_wcaba_test_stubs"]["redirect_status"] = $s; throw new WCABA_Test_Redirect( $u ); }',
] as $name => $code ) {
    if ( ! function_exists( $name ) ) {
        eval( $code ); // phpcs:ignore
    }
}

require_once __DIR__ . '/../../includes/class-wcaba-my-account.php';

/**
 * Address book double that records writes instead of touching $wpdb.
 */
class WCABA_Test_Address_Book extends WCABA_Address_Book {
    public array $entries = [];
    public array $calls   = [];
    public bool $fail_writes = false; // simulate the book refusing a write (lock/DB failure)

    public function get_entries( ?int $user_id = null ): array {
        return $this->entries;
    }
    public function add_entry( array $data, ?int $user_id = null ): array|false {
        $this->calls[] = [ 'add', $data ];
        return $this->fail_writes ? false : $data;
    }
    public function update_entry( array $data, ?int $user_id = null ): array|false {
        $this->calls[] = [ 'update', $data ];
        return isset( $this->entries[ (int) $data['address_id'] ] ) ? $data : false;
    }
    public function delete_entry( int $address_id, ?int $user_id = null ): bool {
        $this->calls[] = [ 'delete', $address_id ];
        return true;
    }
}

#[CoversClass( WCABA_My_Account::class )]
#[CoversClass( WCABA_Address_Book::class )]
class MyAccountTest extends TestCase {

    private WCABA_Test_Address_Book $book;
    private WCABA_My_Account $account;

    protected function setUp(): void {
        parent::setUp();
        $GLOBALS['_wcaba_test_stubs'] = [ 'logged_in' => true, 'notices' => [], 'options' => [], 'current_user_id' => 1 ];
        $_POST = [];

        $this->book = ( new ReflectionClass( WCABA_Test_Address_Book::class ) )->newInstanceWithoutConstructor();
        ( new ReflectionProperty( WCABA_Address_Book::class, 'instance' ) )->setValue( null, $this->book );

        $this->account = WCABA_My_Account::instance();
        // The singleton outlives a test; in production it lives for one request. Start each test clean.
        $this->setSubmittedInput( null );
    }

    // CR-010: previously untested handlers ------------------------------------

    public function test_legacy_edit_address_endpoint_redirects_with_a_temporary_302(): void {
        $GLOBALS['_wcaba_test_stubs']['endpoint'] = 'edit-address';
        try {
            $this->account->redirect_legacy_address_page();
            $this->fail( 'Expected a redirect.' );
        } catch ( WCABA_Test_Redirect $e ) {
            $this->assertSame( '/my-account/address-book/', $GLOBALS['_wcaba_test_stubs']['redirect'] );
            // 302, not 301: a permanent redirect would outlive the plugin in browser caches.
            $this->assertSame( 302, $GLOBALS['_wcaba_test_stubs']['redirect_status'] );
        }
    }

    public function test_legacy_redirect_only_for_logged_in_users_on_the_edit_address_endpoint(): void {
        // On edit-address, logged in: redirected.
        $GLOBALS['_wcaba_test_stubs']['endpoint'] = 'edit-address';
        try {
            $this->account->maybe_redirect_legacy_address_page();
            $this->fail( 'Expected a redirect.' );
        } catch ( WCABA_Test_Redirect $e ) {
            $this->assertSame( '/my-account/address-book/', $e->getMessage() );
        }

        // Another endpoint: untouched.
        $GLOBALS['_wcaba_test_stubs']['endpoint'] = 'orders';
        unset( $GLOBALS['_wcaba_test_stubs']['redirect'] );
        $this->account->maybe_redirect_legacy_address_page();
        $this->assertArrayNotHasKey( 'redirect', $GLOBALS['_wcaba_test_stubs'] );

        // Logged out on edit-address: untouched (WC shows its login form).
        $GLOBALS['_wcaba_test_stubs']['endpoint'] = 'edit-address';
        $GLOBALS['_wcaba_test_stubs']['logged_in'] = false;
        $this->account->maybe_redirect_legacy_address_page();
        $this->assertArrayNotHasKey( 'redirect', $GLOBALS['_wcaba_test_stubs'] );
    }

    public function test_menu_replaces_addresses_item_and_inserts_after_orders(): void {
        $items = $this->account->add_menu_item( [
            'dashboard' => 'Dashboard', 'orders' => 'Orders', 'edit-address' => 'Addresses', 'customer-logout' => 'Log out',
        ] );
        $this->assertSame( [ 'dashboard', 'orders', 'address-book', 'customer-logout' ], array_keys( $items ) );
    }

    public function test_menu_appends_address_book_when_there_is_no_orders_item(): void {
        $items = $this->account->add_menu_item( [ 'dashboard' => 'Dashboard', 'edit-address' => 'Addresses' ] );
        $this->assertSame( [ 'dashboard', 'address-book' ], array_keys( $items ) );
    }

    public function test_endpoint_query_var_is_registered(): void {
        $this->assertContains( 'address-book', $this->account->add_query_vars( [ 'p' ] ) );
    }

    public function test_guests_get_no_assets_on_the_address_book_endpoint(): void {
        $GLOBALS['_wcaba_test_stubs']['logged_in'] = false;
        $GLOBALS['_wcaba_test_stubs']['endpoint']  = 'address-book';
        $this->account->enqueue_assets();
        $this->assertEmpty( $GLOBALS['_wcaba_test_stubs']['enqueued'] ?? [] );
        $this->assertArrayNotHasKey( 'nocache_called', $GLOBALS['_wcaba_test_stubs'] );
    }

    public function test_missing_build_skips_my_account_script_but_keeps_static_css(): void {
        $GLOBALS['_wcaba_test_stubs']['endpoint'] = 'address-book';
        $GLOBALS['_wcaba_test_stubs']['scripts']  = [];
        // Would reach get_userdata()/WC() (undefined here) without the guard.
        $this->account->enqueue_assets();
        $this->assertContains( 'wcaba-my-account', $GLOBALS['_wcaba_test_stubs']['enqueued'] );
        $this->assertSame( [], $GLOBALS['_wcaba_test_stubs']['scripts'] );
    }

    protected function tearDown(): void {
        $_POST = [];
        ( new ReflectionProperty( WCABA_Address_Book::class, 'instance' ) )->setValue( null, null );
        parent::tearDown();
    }

    private function validPost( array $over = [] ): array {
        return array_merge( [
            'wcaba_action' => 'save_address',
            '_nonce'       => 'valid:wcaba_save_address',
            'first_name'   => 'Jane', 'last_name' => 'Doe', 'address_1' => '1 Main St',
            'city'         => 'Baltimore', 'postcode' => '21201', 'country' => 'US', 'phone' => '555',
        ], $over );
    }

    private function submit(): ?string {
        try {
            $this->account->handle_form_submission();
        } catch ( WCABA_Test_Redirect $e ) {
            return $e->getMessage();
        }
        return null;
    }

    /** What render_content() hands the template as the repopulation payload. */
    private function renderedSubmitted(): ?array {
        $GLOBALS['_wcaba_test_stubs']['templates'] = [];
        $this->account->render_content();
        return $GLOBALS['_wcaba_test_stubs']['templates'][0][1]['submitted'];
    }

    /** Simulate "input kept for this request" without going through a failed POST. */
    private function setSubmittedInput( ?array $payload ): void {
        ( new ReflectionProperty( WCABA_My_Account::class, 'submitted_input' ) )->setValue( $this->account, $payload );
    }

    /** True when nothing was written to any persistent store during the test. */
    private function nothingPersisted(): bool {
        return [] === ( $GLOBALS['_wcaba_test_stubs']['transients'] ?? [] )
            && [] === ( $GLOBALS['_wcaba_test_stubs']['options_written'] ?? [] );
    }

    private function lastNotice(): ?array {
        return end( $GLOBALS['_wcaba_test_stubs']['notices'] ) ?: null;
    }

    public function test_ignores_requests_without_our_action(): void {
        $_POST = [ 'something' => 'else' ];
        $this->assertNull( $this->submit() );
        $this->assertSame( [], $this->book->calls );
    }

    public function test_ignores_logged_out_users(): void {
        $GLOBALS['_wcaba_test_stubs']['logged_in'] = false;
        $_POST = $this->validPost();
        $this->assertNull( $this->submit() );
        $this->assertSame( [], $this->book->calls );
    }

    public function test_save_with_bad_nonce_is_rejected_and_redirected(): void {
        $_POST = $this->validPost( [ '_nonce' => 'forged' ] );
        $redirect = $this->submit();
        $this->assertSame( [], $this->book->calls );
        $this->assertSame( 'error', $this->lastNotice()[0] );
        // Post/redirect/get: the forged POST must not get a rendered response of its own.
        $this->assertSame( '/my-account/address-book/', $redirect );
    }

    // CR-026: an unauthenticated (bad-nonce) request must never be stored or echoed back.
    public function test_bad_nonce_stashes_nothing_for_a_new_address(): void {
        $_POST = $this->validPost( [ '_nonce' => 'forged', 'first_name' => 'Mallory', 'address_1' => '1 Evil Way' ] );
        $this->submit();
        $this->assertTrue( $this->nothingPersisted() );
        $this->assertNull( $this->renderedSubmitted() );
    }

    public function test_bad_nonce_stashes_nothing_even_when_it_names_a_victims_real_address_id(): void {
        // The reproduced attack: a forged cross-site POST naming the customer's real address.
        $this->book->entries = [ 5 => [ 'address_id' => 5 ] ];
        $_POST = $this->validPost( [ 'address_id' => '5', '_nonce' => '', 'first_name' => 'Mallory', 'address_1' => '1 Evil Way' ] );
        $this->submit();
        $this->assertTrue( $this->nothingPersisted() );
        $this->assertNull( $this->renderedSubmitted(), 'nothing attacker-chosen reaches the page' );
    }

    public function test_the_add_nonce_cannot_authenticate_an_update_stash(): void {
        $this->book->entries = [ 5 => [ 'address_id' => 5 ] ];
        $_POST = $this->validPost( [ 'address_id' => '5', 'first_name' => 'Mallory' ] ); // add-nonce, but naming address 5
        $this->submit();
        $this->assertTrue( $this->nothingPersisted() );
        $this->assertNull( $this->renderedSubmitted() );
        $this->assertSame( [], $this->book->calls );
    }

    public function test_input_naming_an_address_the_customer_does_not_own_is_treated_as_add_new(): void {
        $this->book->entries = [ 5 => [ 'address_id' => 5 ] ];
        $this->setSubmittedInput( [ 'address_id' => 999, 'fields' => [ 'first_name' => 'Jane' ] ] );

        $submitted = $this->renderedSubmitted();
        $this->assertSame( 0, $submitted['address_id'], 'no edit nonce may be minted for someone else\'s id' );
        $this->assertSame( 'Jane', $submitted['fields']['first_name'] );
    }

    public function test_input_for_an_owned_address_keeps_its_id(): void {
        $this->book->entries = [ 5 => [ 'address_id' => 5 ] ];
        $this->setSubmittedInput( [ 'address_id' => 5, 'fields' => [] ] );
        $this->assertSame( 5, $this->renderedSubmitted()['address_id'] );
    }

    public function test_add_nonce_cannot_be_used_to_update_an_address(): void {
        $this->book->entries = [ 5 => [ 'address_id' => 5 ] ];
        $_POST = $this->validPost( [ 'address_id' => '5' ] ); // carries the *add* nonce
        $this->submit();
        $this->assertSame( [], $this->book->calls );
    }

    public function test_valid_add_saves_and_redirects(): void {
        $_POST = $this->validPost();
        $this->assertSame( '/my-account/address-book/', $this->submit() );
        $this->assertSame( 'add', $this->book->calls[0][0] );
        $this->assertSame( 'Jane', $this->book->calls[0][1]['first_name'] );
        $this->assertSame( 'success', $this->lastNotice()[0] );
    }

    public function test_valid_update_uses_per_id_nonce(): void {
        $this->book->entries = [ 5 => [ 'address_id' => 5 ] ];
        $_POST = $this->validPost( [ 'address_id' => '5', '_nonce' => 'valid:wcaba_save_address_5' ] );
        $this->submit();
        $this->assertSame( 'update', $this->book->calls[0][0] );
        $this->assertSame( 5, $this->book->calls[0][1]['address_id'] );
    }

    public function test_update_of_unowned_address_reports_failure(): void {
        $_POST = $this->validPost( [ 'address_id' => '99', '_nonce' => 'valid:wcaba_save_address_99' ] );
        $this->submit();
        $this->assertSame( 'error', $this->lastNotice()[0] );
    }

    public function test_missing_required_field_is_rejected(): void {
        $_POST = $this->validPost( [ 'city' => '   ' ] );
        // Re-rendered, not redirected (WooCommerce's own address-form pattern).
        $this->assertNull( $this->submit() );
        $this->assertSame( [], $this->book->calls );
        $this->assertSame( 'error', $this->lastNotice()[0] );
    }

    public function test_zero_string_is_not_treated_as_blank(): void {
        $_POST = $this->validPost( [ 'address_2' => '0', 'address_1' => '0' ] );
        $this->submit();
        $this->assertSame( 'add', $this->book->calls[0][0] );
    }

    public function test_array_valued_required_field_is_rejected_without_warning(): void {
        $_POST = $this->validPost( [ 'first_name' => [ 'x' ] ] );
        $this->submit();
        $this->assertSame( [], $this->book->calls );
        $this->assertSame( 'error', $this->lastNotice()[0] );
    }

    public function test_phone_may_be_omitted_when_store_makes_it_optional(): void {
        $GLOBALS['_wcaba_test_stubs']['options']['woocommerce_checkout_phone_field'] = 'optional';
        $post = $this->validPost();
        unset( $post['phone'] );
        $_POST = $post;
        $this->submit();
        $this->assertSame( 'add', $this->book->calls[0][0] );
    }

    public function test_phone_is_required_by_default(): void {
        $post = $this->validPost();
        unset( $post['phone'] );
        $_POST = $post;
        $this->submit();
        $this->assertSame( [], $this->book->calls );
    }

    public function test_malformed_email_is_rejected_like_the_rest_api_rejects_it(): void {
        $_POST = $this->validPost( [ 'email' => 'not-an-email' ] );
        $this->assertNull( $this->submit() );
        $this->assertSame( [], $this->book->calls );
        $this->assertSame( 'error', $this->lastNotice()[0] );
    }

    public function test_valid_email_is_accepted_and_blank_email_stays_optional(): void {
        $_POST = $this->validPost( [ 'email' => 'jane@example.com' ] );
        $this->submit();
        $this->assertSame( 'add', $this->book->calls[0][0] );
        $this->assertSame( 'jane@example.com', $this->book->calls[0][1]['email'] );
    }

    // CR-029: a failed save re-renders the form with the customer's input and stores NOTHING.
    public function test_failed_save_repopulates_the_form_from_memory_only(): void {
        $_POST = $this->validPost( [ 'city' => '   ' ] );
        $this->assertNull( $this->submit() ); // no redirect: same response

        $submitted = $this->renderedSubmitted();
        $this->assertSame( 0, $submitted['address_id'] );
        $this->assertSame( 'Jane', $submitted['fields']['first_name'] );
        $this->assertSame( '', $submitted['fields']['city'] );
        $this->assertTrue( $this->nothingPersisted(), 'no transient/option/session write of personal data' );
    }

    public function test_every_validation_failure_keeps_the_input_without_persisting_it(): void {
        $cases = [
            'missing required field' => [ 'city' => '' ],
            'bad email'              => [ 'email' => 'nope' ],
        ];
        foreach ( $cases as $label => $override ) {
            $this->setSubmittedInput( null );
            $_POST = $this->validPost( $override + [ 'first_name' => 'Jane' ] );
            $this->assertNull( $this->submit(), $label );
            $this->assertSame( 'Jane', $this->renderedSubmitted()['fields']['first_name'], $label );
        }
        $this->assertTrue( $this->nothingPersisted() );
    }

    public function test_a_failed_save_to_the_book_keeps_the_input_too(): void {
        $this->book->fail_writes = true;
        $_POST = $this->validPost();
        $this->assertNull( $this->submit() );
        $this->assertSame( 'Jane', $this->renderedSubmitted()['fields']['first_name'] );
        $this->assertSame( 'error', $this->lastNotice()[0] );
        $this->assertTrue( $this->nothingPersisted() );
    }

    public function test_the_input_does_not_survive_into_the_next_request(): void {
        $_POST = $this->validPost( [ 'city' => '' ] );
        $this->submit();
        $this->assertNotNull( $this->renderedSubmitted() );

        // A new request is a new object: nothing was kept anywhere to repopulate from.
        $this->account = ( new ReflectionClass( WCABA_My_Account::class ) )->newInstanceWithoutConstructor();
        $this->assertNull( $this->renderedSubmitted() );
    }

    public function test_failed_update_keeps_the_input_with_its_address_id(): void {
        $this->book->entries = [ 5 => [ 'address_id' => 5 ] ];
        $_POST = $this->validPost( [ 'address_id' => '5', '_nonce' => 'valid:wcaba_save_address_5', 'city' => '' ] );
        $this->submit();

        $this->assertSame( 5, $this->renderedSubmitted()['address_id'] );
    }

    public function test_a_successful_save_redirects_and_keeps_no_input(): void {
        $_POST = $this->validPost();
        $this->assertSame( '/my-account/address-book/', $this->submit() );
        $this->assertNull( $this->renderedSubmitted() );
        $this->assertTrue( $this->nothingPersisted() );
    }

    public function test_render_passes_the_kept_input_to_the_template(): void {
        $payload = [ 'address_id' => 0, 'fields' => [ 'first_name' => 'Jane' ] ];
        $this->setSubmittedInput( $payload );

        $this->account->render_content();

        $templates = $GLOBALS['_wcaba_test_stubs']['templates'];
        $this->assertSame( 'myaccount/address-book.php', $templates[0][0] );
        $this->assertSame( $payload, $templates[0][1]['submitted'] );
    }

    public function test_render_passes_null_submitted_when_nothing_was_kept(): void {
        $this->assertNull( $this->renderedSubmitted() );
    }

    public function test_delete_with_wrong_nonce_is_rejected(): void {
        $this->book->entries = [ 5 => [ 'address_id' => 5 ] ];
        $_POST = [ 'wcaba_action' => 'delete_address', 'address_id' => '5', '_nonce' => 'valid:wcaba_save_address_5' ];
        $this->submit();
        $this->assertSame( [], $this->book->calls );
    }

    public function test_delete_of_unowned_address_is_rejected(): void {
        $_POST = [ 'wcaba_action' => 'delete_address', 'address_id' => '7', '_nonce' => 'valid:wcaba_delete_7' ];
        $this->submit();
        $this->assertSame( [], $this->book->calls );
        $this->assertSame( 'error', $this->lastNotice()[0] );
    }

    public function test_valid_delete_removes_address(): void {
        $this->book->entries = [ 5 => [ 'address_id' => 5 ] ];
        $_POST = [ 'wcaba_action' => 'delete_address', 'address_id' => '5', '_nonce' => 'valid:wcaba_delete_5' ];
        $this->submit();
        $this->assertSame( [ [ 'delete', 5 ] ], $this->book->calls );
        $this->assertSame( 'success', $this->lastNotice()[0] );
    }

    public function test_prevent_page_caching_defines_cache_constants(): void {
        WCABA_Address_Book::prevent_page_caching();
        $this->assertTrue( defined( 'DONOTCACHEPAGE' ) && DONOTCACHEPAGE );
        $this->assertTrue( defined( 'DONOTCACHEOBJECT' ) && defined( 'DONOTCACHEDB' ) );
        if ( ! headers_sent() ) {
            $this->assertTrue( $GLOBALS['_wcaba_test_stubs']['nocache_called'] ?? false );
        }
    }
}
