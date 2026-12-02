<?php
/**
 * Checkout must be marked uncacheable for guests as well as logged-in users.
 * Observed via the nocache_headers() call (constants are process-global and
 * may already be set by other tests).
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\TestCase;

// Point the plugin path at a fixture without build/ output so the
// missing-build early return can be exercised (guarded: other test files
// use the same fixture).
defined( 'WCABA_PLUGIN_PATH' ) || define( 'WCABA_PLUGIN_PATH', __DIR__ . '/fixtures/no-build/' );
defined( 'WCABA_PLUGIN_URL' )  || define( 'WCABA_PLUGIN_URL', 'https://example.test/wp-content/plugins/woocommerce-addressbook-autocomplete/' );
defined( 'WCABA_VERSION' )     || define( 'WCABA_VERSION', '1.0.7-test' );

foreach ( [
    'add_action'        => 'function add_action( $h, $c, $p = 10, $a = 1 ) {}',
    'wp_enqueue_script' => 'function wp_enqueue_script( $h, $s = "", $d = [], $v = false ) { $GLOBALS["_wcaba_test_stubs"]["scripts"][] = $h; }',
    'wp_register_script' => 'function wp_register_script( $h, $s = "", $d = [], $v = false, $f = false ) { return true; }',
    'wp_add_inline_script' => 'function wp_add_inline_script( $h, $d, $p = "after" ) { $GLOBALS["_wcaba_test_stubs"]["inline"][ $h ] = $d; return true; }',
    'get_option'        => 'function get_option( $n, $d = false ) { return $GLOBALS["_wcaba_test_stubs"]["options"][ $n ] ?? $d; }',
    'is_user_logged_in' => 'function is_user_logged_in() { return ! empty( $GLOBALS["_wcaba_test_stubs"]["logged_in"] ); }',
    'wc_get_page_id'    => 'function wc_get_page_id( $p ) { return 10; }',
    'is_page'           => 'function is_page( $id = 0 ) { return true; }',
    'get_post'          => 'function get_post( $id ) { return (object) [ "post_content" => "<!-- wp:woocommerce/checkout -->" ]; }',
    'is_checkout'       => 'function is_checkout() { return true; }',
    'is_wc_endpoint_url' => 'function is_wc_endpoint_url( $e = "" ) { return ( $GLOBALS["_wcaba_test_stubs"]["endpoint"] ?? "" ) === $e; }',
    'nocache_headers'   => 'function nocache_headers() { $GLOBALS["_wcaba_test_stubs"]["nocache_called"] = true; }',
] as $name => $code ) {
    if ( ! function_exists( $name ) ) {
        eval( $code ); // phpcs:ignore
    }
}

require_once __DIR__ . '/../../includes/class-wcaba-checkout-blocks.php';

#[CoversClass( WCABA_Checkout_Blocks::class )]
class CheckoutBlocksCacheTest extends TestCase {

    protected function setUp(): void {
        parent::setUp();
        // is_block_checkout_page() memoises per request; reset between tests.
        ( new ReflectionProperty( WCABA_Checkout_Blocks::class, 'is_block_checkout' ) )->setValue( null, null );
    }

    // CR-017: thank-you / pay-for-order are served from the checkout page but have no address form.
    public function test_order_received_and_order_pay_load_nothing(): void {
        foreach ( [ 'order-received', 'order-pay' ] as $endpoint ) {
            ( new ReflectionProperty( WCABA_Checkout_Blocks::class, 'is_block_checkout' ) )->setValue( null, null );
            $GLOBALS['_wcaba_test_stubs'] = [ 'nocache_called' => false, 'endpoint' => $endpoint ];
            // Would reach get_option()/wp_enqueue_script() (undefined here) if it didn't bail out.
            WCABA_Checkout_Blocks::instance()->enqueue_assets();
            $this->assertFalse( $GLOBALS['_wcaba_test_stubs']['nocache_called'], $endpoint );
        }
    }

    public function test_guest_checkout_is_marked_uncacheable(): void {
        if ( headers_sent() ) {
            $this->markTestSkipped( 'nocache_headers() is skipped once output has started.' );
        }
        $GLOBALS['_wcaba_test_stubs'] = [ 'nocache_called' => false ];
        WCABA_Checkout_Blocks::instance()->enqueue_assets();
        $this->assertTrue( $GLOBALS['_wcaba_test_stubs']['nocache_called'] );
    }

    // Guests get a script that keeps an unfilled address step expanded instead
    // of collapsed behind WC's empty "Edit" summary card.
    public function test_guest_checkout_enqueues_address_expand_script(): void {
        $GLOBALS['_wcaba_test_stubs'] = [ 'scripts' => [], 'inline' => [] ];
        WCABA_Checkout_Blocks::instance()->enqueue_assets();
        $this->assertContains( 'wcaba-guest-expand', $GLOBALS['_wcaba_test_stubs']['scripts'] );
        $this->assertStringContainsString( 'setEditingShippingAddress(true)', $GLOBALS['_wcaba_test_stubs']['inline']['wcaba-guest-expand'] );
    }

    public function test_missing_build_enqueues_no_checkout_script(): void {
        $GLOBALS['_wcaba_test_stubs'] = [ 'logged_in' => true, 'scripts' => [] ];
        // Would reach wp_localize_script()/WC() (undefined here) without the guard.
        WCABA_Checkout_Blocks::instance()->enqueue_assets();
        $this->assertSame( [], $GLOBALS['_wcaba_test_stubs']['scripts'] );
    }
}
