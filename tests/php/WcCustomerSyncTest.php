<?php
/**
 * Default addresses are mirrored into WooCommerce's customer billing_* / shipping_*
 * data so checkout, admin and other plugins see the same default.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\TestCase;

if ( ! class_exists( 'WC_Customer' ) ) {
    class WC_Customer {
        public static array $instances = [];
        public static bool $throw      = false;
        public array $props            = [];
        public int $saved              = 0;

        public function __construct( public int $id = 0 ) {
            if ( self::$throw ) {
                throw new RuntimeException( 'boom' );
            }
            self::$instances[] = $this;
        }
        public function set_props( array $p ): void { $this->props = $p; }
        public function save(): int { return ++$this->saved; }
    }
}

#[CoversClass( WCABA_Address_Book::class )]
class WcCustomerSyncTest extends TestCase {

    private WCABA_Address_Book $book;

    protected function setUp(): void {
        parent::setUp();
        $GLOBALS['_wcaba_test_stubs'] = [ 'current_user_id' => 5 ];
        WC_Customer::$instances = [];
        WC_Customer::$throw     = false;

        $this->book = new class() extends WCABA_Address_Book {
            public array $entries = [];
            public function __construct() {}
            public function get_entries( ?int $user_id = null ): array { return $this->entries; }
        };
    }

    private function entry( int $id, array $over = [] ): array {
        return array_merge( [
            'address_id' => $id, 'first_name' => 'Ann', 'last_name' => 'Lee', 'company' => 'Acme',
            'address_1' => '1 Main', 'address_2' => 'Apt 2', 'city' => 'Baltimore', 'state' => 'MD',
            'postcode' => '21201', 'country' => 'US', 'phone' => '555', 'email' => 'a@b.co',
            'address_label' => '', 'default_shipping' => 0, 'default_billing' => 0,
        ], $over );
    }

    private function sync(): ?WC_Customer {
        $this->book->sync_wc_customer_defaults( 5 );
        return WC_Customer::$instances[0] ?? null;
    }

    public function test_default_billing_and_shipping_are_written_to_their_own_prefixes(): void {
        $this->book->entries = [
            1 => $this->entry( 1, [ 'default_billing' => 1 ] ),
            2 => $this->entry( 2, [ 'default_shipping' => 1, 'address_1' => '2 Ship St', 'email' => 'ship@x.co' ] ),
        ];
        $c = $this->sync();

        $this->assertSame( 5, $c->id );
        $this->assertSame( '1 Main', $c->props['billing_address_1'] );
        $this->assertSame( '2 Ship St', $c->props['shipping_address_1'] );
        $this->assertSame( 'a@b.co', $c->props['billing_email'] );
        $this->assertSame( '21201', $c->props['shipping_postcode'] );
        $this->assertSame( 1, $c->saved );
    }

    public function test_shipping_never_gets_an_email(): void {
        $this->book->entries = [ 1 => $this->entry( 1, [ 'default_shipping' => 1 ] ) ];
        $this->assertArrayNotHasKey( 'shipping_email', $this->sync()->props );
    }

    public function test_a_type_without_a_default_is_left_alone(): void {
        $this->book->entries = [ 1 => $this->entry( 1, [ 'default_shipping' => 1 ] ) ];
        $props = $this->sync()->props;
        $this->assertArrayHasKey( 'shipping_city', $props );
        $this->assertCount( 0, array_filter( array_keys( $props ), fn( $k ) => str_starts_with( $k, 'billing_' ) ) );
    }

    public function test_nothing_is_written_when_there_are_no_defaults(): void {
        $this->book->entries = [ 1 => $this->entry( 1 ) ];
        $this->assertNull( $this->sync() );
        $this->book->entries = [];
        $this->assertNull( $this->sync() );
    }

    public function test_blank_phone_and_email_do_not_erase_wcs_values_but_blank_address_fields_do(): void {
        $this->book->entries = [ 1 => $this->entry( 1, [ 'default_billing' => 1, 'phone' => '', 'email' => '', 'address_2' => '', 'company' => '' ] ) ];
        $props = $this->sync()->props;

        $this->assertArrayNotHasKey( 'billing_phone', $props );
        $this->assertArrayNotHasKey( 'billing_email', $props );
        $this->assertSame( '', $props['billing_address_2'] );
        $this->assertSame( '', $props['billing_company'] );
    }

    public function test_the_wcaba_sync_wc_customer_filter_opts_out(): void {
        $this->book->entries = [ 1 => $this->entry( 1, [ 'default_billing' => 1 ] ) ];
        $GLOBALS['_wcaba_test_stubs']['filters']['wcaba_sync_wc_customer'] = false;
        $this->assertNull( $this->sync() );
    }

    public function test_a_failing_customer_save_never_propagates(): void {
        $this->book->entries = [ 1 => $this->entry( 1, [ 'default_billing' => 1 ] ) ];
        WC_Customer::$throw = true;
        $this->book->sync_wc_customer_defaults( 5 ); // must not throw
        $this->addToAssertionCount( 1 );
    }
}
