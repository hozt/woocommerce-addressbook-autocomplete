<?php
/**
 * A guest who ticks "Create an account" with an email that already has an
 * account checks out as a guest instead of being blocked by WC's
 * "An account is already registered" error.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\TestCase;

// Must match the stub in RestApiTest.php: whichever test file loads first defines it.
if ( ! class_exists( 'WP_REST_Request' ) ) {
    class WP_REST_Request {
        public function __construct( private array $params = [], private string $route = '', private string $method = 'GET' ) {}
        public function get_route(): string { return $this->route; }
        public function get_method(): string { return $this->method; }
        public function has_param( string $k ): bool { return array_key_exists( $k, $this->params ); }
        public function get_param( string $k ): mixed { return $this->params[ $k ] ?? null; }
        public function set_param( string $k, mixed $v ): void { $this->params[ $k ] = $v; }
    }
}

if ( ! class_exists( 'WC_Order' ) ) {
    class WC_Order {
        public array $meta = [];
        public array $notes = [];
        public int $id = 501;
        public function get_id(): int { return $this->id; }
        public function add_order_note( string $note ): int { $this->notes[] = $note; return count( $this->notes ); }
        public function update_meta_data( string $k, mixed $v ): void { $this->meta[ $k ] = $v; }
        public function get_meta( string $k ): mixed { return $this->meta[ $k ] ?? ''; }
        public function delete_meta_data( string $k ): void { unset( $this->meta[ $k ] ); }
    }
}

if ( ! class_exists( 'WCABA_Test_Checkout' ) ) {
    class WCABA_Test_Checkout {
        public function is_registration_required(): bool {
            return ! empty( $GLOBALS['_wcaba_test_stubs']['registration_required'] );
        }
    }
    class WCABA_Test_WC {
        // Null keeps other tests on their "WC not loaded" fallbacks (WC()->countries).
        public $countries = null;
        public function checkout(): WCABA_Test_Checkout { return new WCABA_Test_Checkout(); }
    }
}

foreach ( [
    'add_action'        => 'function add_action( $h, $c, $p = 10, $a = 1 ) {}',
    'add_filter'        => 'function add_filter( $h, $c, $p = 10, $a = 1 ) {}',
    'is_user_logged_in' => 'function is_user_logged_in() { return ! empty( $GLOBALS["_wcaba_test_stubs"]["logged_in"] ); }',
    'email_exists'      => 'function email_exists( $e ) { return in_array( $e, $GLOBALS["_wcaba_test_stubs"]["existing_emails"] ?? [], true ) ? 1 : false; }',
    'WC'                => 'function WC() { return new WCABA_Test_WC(); }',
    'wc_get_order'      => 'function wc_get_order( $id ) { return $GLOBALS["_wcaba_test_stubs"]["orders"][ $id ] ?? false; }',
    'wc_get_page_permalink' => 'function wc_get_page_permalink( $p ) { return "https://example.test/my-account/"; }',
    'wc_get_logger'     => 'function wc_get_logger() { return new class { public function info( $m, $c = [] ) { $GLOBALS["_wcaba_test_stubs"]["log"][] = [ $m, $c ]; } public function warning( $m, $c = [] ) {} }; }',
    '__'                => 'function __( $t, $d = "default" ) { return $t; }',
    'esc_url'           => 'function esc_url( $u ) { return $u; }',
    'esc_html__'        => 'function esc_html__( $t, $d = "default" ) { return $t; }',
] as $name => $code ) {
    if ( ! function_exists( $name ) ) {
        eval( $code ); // phpcs:ignore
    }
}

require_once __DIR__ . '/../../includes/class-wcaba-guest-account-fallback.php';

#[CoversClass( WCABA_Guest_Account_Fallback::class )]
class GuestAccountFallbackTest extends TestCase {

    private WCABA_Guest_Account_Fallback $sut;

    protected function setUp(): void {
        parent::setUp();
        $GLOBALS['_wcaba_test_stubs'] = [ 'existing_emails' => [ 'jane@example.test' ] ];
        $this->sut = WCABA_Guest_Account_Fallback::instance();
        if ( ! method_exists( WC(), 'checkout' ) ) {
            $this->markTestSkipped( 'Another test file defined a WC() stub without checkout().' );
        }
    }

    private function request( array $params, string $method = 'POST' ): WP_REST_Request {
        return new WP_REST_Request(
            $params + [
                'create_account'    => true,
                'customer_password' => 'secret',
                'billing_address'   => [ 'email' => 'jane@example.test' ],
            ],
            '/wc/store/v1/checkout',
            $method
        );
    }

    private function run_checkout( WP_REST_Request $req, ?WC_Order $order = null ): WC_Order {
        $order ??= new WC_Order();
        $this->sut->maybe_skip_account_creation( $order, $req );
        return $order;
    }

    public function test_existing_email_downgrades_to_guest_and_flags_order(): void {
        $req   = $this->request( [] );
        $order = $this->run_checkout( $req );

        $this->assertFalse( $req->get_param( 'create_account' ) );
        $this->assertSame( '', $req->get_param( 'customer_password' ) );
        $this->assertSame( 'yes', $order->get_meta( WCABA_Guest_Account_Fallback::META_KEY ) );
    }

    // Staff see why the order isn't on the account; the log never holds the email.
    public function test_downgrade_adds_one_order_note_and_logs_without_the_email(): void {
        $order = $this->run_checkout( $this->request( [] ) );
        $this->assertCount( 1, $order->notes );
        $this->assertStringContainsString( 'already exists', $order->notes[0] );

        $log = $GLOBALS['_wcaba_test_stubs']['log'] ?? [];
        $this->assertCount( 1, $log );
        $this->assertStringContainsString( '#501', $log[0][0] );
        $this->assertStringNotContainsString( 'jane@example.test', $log[0][0] );
        $this->assertSame( 'wcaba', $log[0][1]['source'] );

        // A retry of the same order (e.g. after a declined card) adds nothing more.
        $this->run_checkout( $this->request( [] ), $order );
        $this->assertCount( 1, $order->notes );
        $this->assertCount( 1, $GLOBALS['_wcaba_test_stubs']['log'] );
    }

    public function test_new_email_still_creates_account(): void {
        $req   = $this->request( [ 'billing_address' => [ 'email' => 'new@example.test' ] ] );
        $order = $this->run_checkout( $req );

        $this->assertTrue( $req->get_param( 'create_account' ) );
        $this->assertSame( '', $order->get_meta( WCABA_Guest_Account_Fallback::META_KEY ) );
        $this->assertSame( [], $order->notes );
    }

    // NR-020: registration required by the store OR by the cart (subscriptions
    // filter is_registration_required(), evaluated here after the cart loads).
    public function test_required_registration_keeps_wc_error(): void {
        $GLOBALS['_wcaba_test_stubs']['registration_required'] = true;
        $req   = $this->request( [] );
        $order = $this->run_checkout( $req );

        $this->assertTrue( $req->get_param( 'create_account' ) );
        $this->assertSame( 'secret', $req->get_param( 'customer_password' ) );
        $this->assertSame( '', $order->get_meta( WCABA_Guest_Account_Fallback::META_KEY ) );
    }

    // NR-021: WC reuses the draft order across attempts; a flag from an earlier
    // attempt must not survive one that doesn't downgrade.
    public function test_reused_draft_order_loses_stale_flag(): void {
        $order = $this->run_checkout( $this->request( [] ) );
        $this->assertSame( 'yes', $order->get_meta( WCABA_Guest_Account_Fallback::META_KEY ) );

        $this->run_checkout( $this->request( [ 'create_account' => false, 'billing_address' => [ 'email' => 'new@example.test' ] ] ), $order );
        $this->assertSame( '', $order->get_meta( WCABA_Guest_Account_Fallback::META_KEY ) );
    }

    public function test_ignores_logged_in_unchecked_and_non_post(): void {
        $GLOBALS['_wcaba_test_stubs']['logged_in'] = true;
        $req = $this->request( [] );
        $this->run_checkout( $req );
        $this->assertTrue( $req->get_param( 'create_account' ) );

        $GLOBALS['_wcaba_test_stubs']['logged_in'] = false;
        $put = $this->request( [], 'PUT' );
        $this->run_checkout( $put );
        $this->assertTrue( $put->get_param( 'create_account' ) );

        $unchecked = $this->request( [ 'create_account' => false ] );
        $this->run_checkout( $unchecked );
        $this->assertSame( 'secret', $unchecked->get_param( 'customer_password' ) );
    }

    public function test_thankyou_notice_only_for_flagged_guest_orders(): void {
        $flagged = new WC_Order();
        $flagged->update_meta_data( WCABA_Guest_Account_Fallback::META_KEY, 'yes' );
        $GLOBALS['_wcaba_test_stubs']['orders'] = [ 1 => $flagged, 2 => new WC_Order() ];

        ob_start();
        $this->sut->render_thankyou_notice( 1 );
        $this->assertStringContainsString( 'wcaba-existing-account-notice', (string) ob_get_clean() );

        ob_start();
        $this->sut->render_thankyou_notice( 2 );
        $this->assertSame( '', ob_get_clean() );

        $GLOBALS['_wcaba_test_stubs']['logged_in'] = true;
        ob_start();
        $this->sut->render_thankyou_notice( 1 );
        $this->assertSame( '', ob_get_clean() );
    }
}
