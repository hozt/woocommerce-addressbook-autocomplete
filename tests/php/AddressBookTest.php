<?php
/**
 * Unit tests for WCABA_Address_Book.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

use PHPUnit\Framework\TestCase;

/**
 * @covers WCABA_Address_Book
 */
class AddressBookTest extends TestCase {

    /** @var WCABA_Address_Book */
    private WCABA_Address_Book $book;

    // -------------------------------------------------------------------------
    // Fixtures
    // -------------------------------------------------------------------------

    /**
     * Reset all stubs and the singleton before every test.
     */
    protected function setUp(): void {
        parent::setUp();

        // Reset WordPress function stubs to their defaults.
        $GLOBALS['_wcaba_test_stubs'] = [
            'current_user_id' => 0,
            'transients'      => [],
            'user_meta'       => [],
        ];

        // Destroy the singleton so each test starts with a fresh instance.
        // setAccessible() is a no-op since PHP 8.1 and deprecated since 8.5;
        // ReflectionProperty can access private members directly.
        $ref = new ReflectionClass( WCABA_Address_Book::class );
        $prop = $ref->getProperty( 'instance' );
        $prop->setValue( null, null );

        $this->book = WCABA_Address_Book::instance();
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    /**
     * Invoke a private/protected method on $obj and return its result.
     *
     * @param object $obj    Target object.
     * @param string $method Method name.
     * @param array  $args   Arguments to pass.
     * @return mixed
     */
    private function callPrivate( object $obj, string $method, array $args = [] ): mixed {
        // setAccessible() is a no-op since PHP 8.1 and deprecated since 8.5.
        $ref = new ReflectionMethod( $obj, $method );
        return $ref->invokeArgs( $obj, $args );
    }

    /**
     * Build a set of complete address entries for use in tests.
     *
     * $defs is keyed by address_id (int). Each value is an array of field
     * overrides; all other FIELDS are populated with sensible defaults.
     *
     * @param array<int, array<string, mixed>> $defs Overrides per address_id.
     * @return array<int, array<string, mixed>>
     */
    private function makeEntries( array $defs ): array {
        $entries = [];

        foreach ( $defs as $id => $overrides ) {
            $base = [
                'address_id'      => $id,
                'first_name'      => 'Jane',
                'last_name'       => 'Doe',
                'company'         => 'Acme',
                'address_1'       => '123 Main St',
                'address_2'       => '',
                'city'            => 'Baltimore',
                'state'           => 'MD',
                'postcode'        => '21201',
                'country'         => 'US',
                'phone'           => '555-0100',
                'email'           => 'jane@example.com',
                'address_label'   => 'Home',
                'default_shipping' => 0,
                'default_billing'  => 0,
            ];

            $entries[ $id ] = array_merge( $base, $overrides );
        }

        return $entries;
    }

    // =========================================================================
    // sanitize_entry tests
    // =========================================================================

    /** Text fields: HTML tags are stripped. */
    public function test_sanitize_entry_strips_html_from_text_fields(): void {
        $result = $this->book->sanitize_entry( [
            'first_name' => '<b>John</b>',
            'city'       => '<em>Baltimore</em>',
        ] );

        $this->assertSame( 'John', $result['first_name'] );
        $this->assertSame( 'Baltimore', $result['city'] );
    }

    /** Text fields: surrounding whitespace is trimmed. */
    public function test_sanitize_entry_ignores_array_values(): void {
        $entry = WCABA_Address_Book::instance()->sanitize_entry( [ 'first_name' => [ 'x' ], 'city' => 'Town' ] );
        $this->assertSame( '', $entry['first_name'] );
        $this->assertSame( 'Town', $entry['city'] );
    }

    public function test_sanitize_entry_trims_whitespace(): void {
        $result = $this->book->sanitize_entry( [
            'first_name' => '  Alice  ',
            'city'       => "\tBaltimore\n",
        ] );

        $this->assertSame( 'Alice', $result['first_name'] );
        $this->assertSame( 'Baltimore', $result['city'] );
    }

    /** email field: a valid e-mail passes through unchanged. */
    public function test_sanitize_entry_uses_sanitize_email_for_email_valid(): void {
        $result = $this->book->sanitize_entry( [
            'email' => 'user@example.com',
        ] );

        $this->assertSame( 'user@example.com', $result['email'] );
    }

    /**
     * email field: HTML in the email is handled by sanitize_email (FILTER_SANITIZE_EMAIL),
     * not strip_tags — angle brackets and their content are stripped differently.
     */
    public function test_sanitize_entry_html_in_email_uses_sanitize_email_not_strip_tags(): void {
        // FILTER_SANITIZE_EMAIL removes characters not valid in an address,
        // including `<`, `>`, and spaces. The tag itself collapses but the
        // surrounding text characters that ARE valid in email addresses survive.
        $raw    = 'user<script>@example.com';
        $result = $this->book->sanitize_entry( [ 'email' => $raw ] );

        // strip_tags would give "user@example.com"; FILTER_SANITIZE_EMAIL strips
        // `<`, `>`, the text inside and any invalid chars — result differs.
        // The important assertion: the field went through sanitize_email, not
        // strip_tags. We verify the output matches what our stub produces.
        $expected = (string) filter_var( trim( $raw ), FILTER_SANITIZE_EMAIL );
        $this->assertSame( $expected, $result['email'] );

        // Confirm it did NOT simply strip the tag and leave inner text intact
        // (which strip_tags would do).
        $strip_tags_result = trim( strip_tags( $raw ) );
        // Only assert they differ when they actually do (they will for this input).
        if ( $strip_tags_result !== $expected ) {
            $this->assertNotSame( $strip_tags_result, $result['email'] );
        }
    }

    /** address_id is cast to int. */
    public function test_sanitize_entry_casts_address_id_to_int(): void {
        $result = $this->book->sanitize_entry( [ 'address_id' => '42abc' ] );
        $this->assertSame( 42, $result['address_id'] );
        $this->assertIsInt( $result['address_id'] );
    }

    /** Truthy values for default flags are coerced to 1. */
    public function test_sanitize_entry_coerces_truthy_defaults_to_1(): void {
        foreach ( [ 1, '1', true, 'yes', 100 ] as $truthy ) {
            $result = $this->book->sanitize_entry( [
                'default_shipping' => $truthy,
                'default_billing'  => $truthy,
            ] );
            $this->assertSame( 1, $result['default_shipping'], "default_shipping for truthy: " . var_export( $truthy, true ) );
            $this->assertSame( 1, $result['default_billing'],  "default_billing for truthy: "  . var_export( $truthy, true ) );
        }
    }

    /** Falsy values for default flags are coerced to 0. */
    public function test_sanitize_entry_coerces_falsy_defaults_to_0(): void {
        foreach ( [ 0, '0', false, '', null ] as $falsy ) {
            $data = [
                'default_shipping' => $falsy,
                'default_billing'  => $falsy,
            ];
            $result = $this->book->sanitize_entry( $data );
            $this->assertSame( 0, $result['default_shipping'], "default_shipping for falsy: " . var_export( $falsy, true ) );
            $this->assertSame( 0, $result['default_billing'],  "default_billing for falsy: "  . var_export( $falsy, true ) );
        }
    }

    /** Output contains every key listed in WCABA_Address_Book::FIELDS. */
    public function test_sanitize_entry_all_fields_present_in_output(): void {
        $result = $this->book->sanitize_entry( [] );

        foreach ( WCABA_Address_Book::FIELDS as $field ) {
            $this->assertArrayHasKey( $field, $result, "Missing field: $field" );
        }
        $this->assertCount( count( WCABA_Address_Book::FIELDS ), $result );
    }

    /** Keys not in FIELDS are stripped from the output. */
    public function test_sanitize_entry_extra_keys_stripped(): void {
        $result = $this->book->sanitize_entry( [
            'first_name'       => 'Alice',
            'unknown_field'    => 'should be gone',
            'another_extra'    => 42,
        ] );

        $this->assertArrayNotHasKey( 'unknown_field', $result );
        $this->assertArrayNotHasKey( 'another_extra', $result );
    }

    // =========================================================================
    // normalize_entry tests
    // =========================================================================

    /** Missing string fields are filled with empty string. */
    public function test_normalize_entry_fills_missing_string_fields_with_empty_string(): void {
        $stringFields = array_diff( WCABA_Address_Book::FIELDS, [ 'address_id', 'default_shipping', 'default_billing' ] );
        $result = $this->callPrivate( $this->book, 'normalize_entry', [ [] ] );

        foreach ( $stringFields as $field ) {
            $this->assertSame( '', $result[ $field ], "Field '$field' should default to empty string." );
        }
    }

    /** Missing flag fields are filled with 0. */
    public function test_normalize_entry_fills_missing_flag_fields_with_0(): void {
        $result = $this->callPrivate( $this->book, 'normalize_entry', [ [] ] );

        $this->assertSame( 0, $result['default_shipping'] );
        $this->assertSame( 0, $result['default_billing'] );
    }

    /** Existing values are not overwritten. */
    public function test_normalize_entry_does_not_overwrite_existing_values(): void {
        $entry = [
            'first_name'      => 'Bob',
            'city'            => 'Annapolis',
            'default_shipping' => 1,
            'default_billing'  => 1,
        ];
        $result = $this->callPrivate( $this->book, 'normalize_entry', [ $entry ] );

        $this->assertSame( 'Bob', $result['first_name'] );
        $this->assertSame( 'Annapolis', $result['city'] );
        $this->assertSame( 1, $result['default_shipping'] );
        $this->assertSame( 1, $result['default_billing'] );
    }

    /** All FIELDS keys are present after normalization. */
    public function test_normalize_entry_all_fields_present_in_output(): void {
        $result = $this->callPrivate( $this->book, 'normalize_entry', [ [] ] );

        foreach ( WCABA_Address_Book::FIELDS as $field ) {
            $this->assertArrayHasKey( $field, $result, "Field '$field' missing after normalize_entry." );
        }
    }

    // =========================================================================
    // clear_conflicting_defaults tests
    // =========================================================================

    /**
     * When new entry has default_shipping = 1, all OTHER entries have their
     * default_shipping cleared to 0, but the skip_id entry is left untouched.
     */
    public function test_clear_conflicting_defaults_clears_default_shipping_except_skip_id(): void {
        $entries = $this->makeEntries( [
            10 => [ 'default_shipping' => 1 ],  // will be the skip_id
            20 => [ 'default_shipping' => 1 ],  // should be cleared
            30 => [ 'default_shipping' => 1 ],  // should be cleared
        ] );

        $new_entry = [ 'default_shipping' => 1, 'default_billing' => 0 ];
        $result    = $this->callPrivate( $this->book, 'clear_conflicting_defaults', [ $entries, $new_entry, 10 ] );

        // skip_id entry untouched.
        $this->assertSame( 1, $result[10]['default_shipping'] );
        // All other entries cleared.
        $this->assertSame( 0, $result[20]['default_shipping'] );
        $this->assertSame( 0, $result[30]['default_shipping'] );
    }

    /**
     * When new entry has default_billing = 1, all OTHER entries have their
     * default_billing cleared to 0, but the skip_id entry is left untouched.
     */
    public function test_clear_conflicting_defaults_clears_default_billing_except_skip_id(): void {
        $entries = $this->makeEntries( [
            10 => [ 'default_billing' => 1 ],
            20 => [ 'default_billing' => 1 ],
            30 => [ 'default_billing' => 1 ],
        ] );

        $new_entry = [ 'default_shipping' => 0, 'default_billing' => 1 ];
        $result    = $this->callPrivate( $this->book, 'clear_conflicting_defaults', [ $entries, $new_entry, 10 ] );

        $this->assertSame( 1, $result[10]['default_billing'] );
        $this->assertSame( 0, $result[20]['default_billing'] );
        $this->assertSame( 0, $result[30]['default_billing'] );
    }

    /**
     * When the new entry has a flag = 0, existing entries' flags are left alone.
     */
    public function test_clear_conflicting_defaults_leaves_flags_untouched_when_new_entry_flag_is_0(): void {
        $entries = $this->makeEntries( [
            10 => [ 'default_shipping' => 1, 'default_billing' => 1 ],
            20 => [ 'default_shipping' => 1, 'default_billing' => 1 ],
        ] );

        $new_entry = [ 'default_shipping' => 0, 'default_billing' => 0 ];
        $result    = $this->callPrivate( $this->book, 'clear_conflicting_defaults', [ $entries, $new_entry, 99 ] );

        // Nothing should have changed.
        $this->assertSame( 1, $result[10]['default_shipping'] );
        $this->assertSame( 1, $result[10]['default_billing'] );
        $this->assertSame( 1, $result[20]['default_shipping'] );
        $this->assertSame( 1, $result[20]['default_billing'] );
    }

    /**
     * When skip_id is null (add operation), ALL existing entries have their
     * conflicting defaults cleared — none are skipped.
     */
    public function test_clear_conflicting_defaults_with_null_skip_id_clears_all_entries(): void {
        $entries = $this->makeEntries( [
            10 => [ 'default_shipping' => 1 ],
            20 => [ 'default_shipping' => 1 ],
            30 => [ 'default_shipping' => 1 ],
        ] );

        $new_entry = [ 'default_shipping' => 1, 'default_billing' => 0 ];
        $result    = $this->callPrivate( $this->book, 'clear_conflicting_defaults', [ $entries, $new_entry, null ] );

        $this->assertSame( 0, $result[10]['default_shipping'] );
        $this->assertSame( 0, $result[20]['default_shipping'] );
        $this->assertSame( 0, $result[30]['default_shipping'] );
    }

    // =========================================================================
    // get_entries tests
    // =========================================================================

    /** Guest users (user_id resolves to 0) receive an empty array. */
    public function test_get_entries_returns_empty_for_guest_user(): void {
        // current_user_id stub returns 0 (already set in setUp).
        $result = $this->book->get_entries();
        $this->assertSame( [], $result );
    }

    /** When the stored meta is not an array, get_entries returns []. */
    public function test_get_entries_returns_empty_when_meta_is_not_an_array(): void {
        $GLOBALS['_wcaba_test_stubs']['user_meta'][1][ WCABA_Address_Book::META_KEY ] = 'not-an-array';

        $result = $this->book->get_entries( 1 );
        $this->assertSame( [], $result );
    }

    /** When the stored meta is an empty string (default), get_entries returns []. */
    public function test_get_entries_returns_empty_when_meta_is_empty_string(): void {
        // user_meta not set at all — stub returns ''.
        $result = $this->book->get_entries( 1 );
        $this->assertSame( [], $result );
    }

    /** Entries are returned keyed by their address_id (integer). */
    public function test_get_entries_returns_entries_keyed_by_address_id(): void {
        $raw = [
            42 => [
                'address_id' => 42,
                'first_name' => 'Alice',
                'city'       => 'Baltimore',
            ],
            99 => [
                'address_id' => 99,
                'first_name' => 'Bob',
                'city'       => 'Annapolis',
            ],
        ];
        $GLOBALS['_wcaba_test_stubs']['user_meta'][5][ WCABA_Address_Book::META_KEY ] = $raw;

        $result = $this->book->get_entries( 5 );

        $this->assertArrayHasKey( 42, $result );
        $this->assertArrayHasKey( 99, $result );
        $this->assertSame( 'Alice', $result[42]['first_name'] );
        $this->assertSame( 'Bob',   $result[99]['first_name'] );
    }

    /** address_id is backfilled from the outer array key when missing. */
    public function test_get_entries_backfills_address_id_from_outer_key(): void {
        $raw = [
            77 => [
                // intentionally omit address_id
                'first_name' => 'Charlie',
            ],
        ];
        $GLOBALS['_wcaba_test_stubs']['user_meta'][7][ WCABA_Address_Book::META_KEY ] = $raw;

        $result = $this->book->get_entries( 7 );

        $this->assertArrayHasKey( 77, $result );
        $this->assertSame( 77, $result[77]['address_id'] );
    }

    /** Inner entries that are not arrays are silently skipped. */
    public function test_get_entries_skips_non_array_inner_entries(): void {
        $raw = [
            1  => 'not-an-array',
            2  => null,
            42 => [ 'address_id' => 42, 'first_name' => 'Valid' ],
        ];
        $GLOBALS['_wcaba_test_stubs']['user_meta'][3][ WCABA_Address_Book::META_KEY ] = $raw;

        $result = $this->book->get_entries( 3 );

        $this->assertCount( 1, $result );
        $this->assertArrayHasKey( 42, $result );
        $this->assertArrayNotHasKey( 1, $result );
        $this->assertArrayNotHasKey( 2, $result );
    }

    // =========================================================================
    // get_default_id tests
    // =========================================================================

    /** Returns null when the user has no entries. */
    public function test_get_default_id_returns_null_when_no_entries(): void {
        // No meta set — get_entries returns [].
        $result = $this->book->get_default_id( 'shipping', 1 );
        $this->assertNull( $result );
    }

    /** Returns null when entries exist but none has the flag set. */
    public function test_get_default_id_returns_null_when_no_default_set(): void {
        $raw = [
            10 => [ 'address_id' => 10, 'default_shipping' => 0, 'default_billing' => 0 ],
            20 => [ 'address_id' => 20, 'default_shipping' => 0, 'default_billing' => 0 ],
        ];
        $GLOBALS['_wcaba_test_stubs']['user_meta'][1][ WCABA_Address_Book::META_KEY ] = $raw;

        $this->assertNull( $this->book->get_default_id( 'shipping', 1 ) );
        $this->assertNull( $this->book->get_default_id( 'billing',  1 ) );
    }

    /** Returns the address_id of the entry with default_shipping = 1. */
    public function test_get_default_id_returns_correct_shipping_id(): void {
        $raw = [
            10 => [ 'address_id' => 10, 'default_shipping' => 0, 'default_billing' => 0 ],
            20 => [ 'address_id' => 20, 'default_shipping' => 1, 'default_billing' => 0 ],
        ];
        $GLOBALS['_wcaba_test_stubs']['user_meta'][1][ WCABA_Address_Book::META_KEY ] = $raw;

        $result = $this->book->get_default_id( 'shipping', 1 );

        $this->assertSame( 20, $result );
        $this->assertIsInt( $result );
    }

    /** Returns the address_id of the entry with default_billing = 1. */
    public function test_get_default_id_returns_correct_billing_id(): void {
        $raw = [
            10 => [ 'address_id' => 10, 'default_shipping' => 0, 'default_billing' => 1 ],
            20 => [ 'address_id' => 20, 'default_shipping' => 1, 'default_billing' => 0 ],
        ];
        $GLOBALS['_wcaba_test_stubs']['user_meta'][1][ WCABA_Address_Book::META_KEY ] = $raw;

        $result = $this->book->get_default_id( 'billing', 1 );

        $this->assertSame( 10, $result );
        $this->assertIsInt( $result );
    }

    /** The entry cap defaults to 100 and honours the wcaba_address_book_limit filter. */
    public function test_get_limit_defaults_to_100_and_honours_the_filter(): void {
        $this->assertSame( 100, $this->book->get_limit() );

        $GLOBALS['_wcaba_test_stubs']['filters']['wcaba_address_book_limit'] = 3;
        $this->assertSame( 3, $this->book->get_limit() );
    }

    /** Shipping and billing defaults can resolve to different entries. */
    public function test_get_default_id_resolves_shipping_and_billing_independently(): void {
        $raw = [
            10 => [ 'address_id' => 10, 'default_shipping' => 1, 'default_billing' => 0 ],
            20 => [ 'address_id' => 20, 'default_shipping' => 0, 'default_billing' => 1 ],
        ];
        $GLOBALS['_wcaba_test_stubs']['user_meta'][1][ WCABA_Address_Book::META_KEY ] = $raw;

        $shipping_id = $this->book->get_default_id( 'shipping', 1 );
        $billing_id  = $this->book->get_default_id( 'billing',  1 );

        $this->assertSame( 10, $shipping_id );
        $this->assertSame( 20, $billing_id );
        $this->assertNotSame( $shipping_id, $billing_id );
    }
}
