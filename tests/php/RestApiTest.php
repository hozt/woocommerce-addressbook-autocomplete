<?php
/**
 * Unit tests for WCABA_REST_API.
 *
 * Covers:
 *   - entry_schema_args() field schema generation (required flags, types,
 *     sanitize callbacks, format, enum values, address_id exclusion)
 *   - check_rate_limit() per-user transient-based rate limiting
 *
 * Stubs for WordPress globals that are not provided by bootstrap.php are
 * defined here with function_exists guards so they compose safely with any
 * other test files that may run in the same process.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

// ---------------------------------------------------------------------------
// Additional WordPress stubs required by WCABA_REST_API
// ---------------------------------------------------------------------------

if ( ! defined( 'HOUR_IN_SECONDS' ) ) {
    define( 'HOUR_IN_SECONDS', 3600 );
}

if ( ! function_exists( 'rest_validate_request_arg' ) ) {
    function rest_validate_request_arg( $value, $request, $param ) {
        $GLOBALS['_wcaba_test_stubs']['validated'][] = [ $param, $value ];
        return true;
    }
}

if ( ! class_exists( 'WP_REST_Server' ) ) {
    class WP_REST_Server {
        const READABLE  = 'GET';
        const CREATABLE = 'POST';
        const EDITABLE  = 'POST, PUT, PATCH';
        const DELETABLE = 'DELETE';
    }
}

if ( ! function_exists( 'register_rest_route' ) ) {
    function register_rest_route( $ns, $route, $args ) {
        $GLOBALS['_wcaba_test_stubs']['routes'][] = [ $ns, $route, $args ];
        return true;
    }
}

if ( ! function_exists( 'is_user_logged_in' ) ) {
    function is_user_logged_in() {
        return ! empty( $GLOBALS['_wcaba_test_stubs']['logged_in'] );
    }
}

if ( ! function_exists( 'add_action' ) ) {
    /**
     * No-op stub: the constructor calls add_action('rest_api_init', …) which
     * must not throw during unit tests.
     */
    function add_action( string $hook, mixed $callback, int $priority = 10, int $accepted_args = 1 ): void {
        // intentional no-op
    }
}

if ( ! function_exists( 'add_filter' ) ) {
    function add_filter( string $hook, mixed $callback, int $priority = 10, int $accepted_args = 1 ): bool {
        return true;
    }
}

if ( ! function_exists( 'get_transient' ) ) {
    /**
     * Reads from $GLOBALS['_wcaba_test_stubs']['transients'][$key].
     * Returns false when the key is absent, mirroring WordPress behaviour.
     */
    function get_transient( string $key ): mixed {
        $transients = $GLOBALS['_wcaba_test_stubs']['transients'] ?? [];
        return array_key_exists( $key, $transients ) ? $transients[ $key ] : false;
    }
}

if ( ! function_exists( 'set_transient' ) ) {
    /**
     * Writes to $GLOBALS['_wcaba_test_stubs']['transients'][$key].
     * The $expiration argument is accepted but ignored in tests.
     */
    function set_transient( string $key, mixed $value, int $expiration = 0 ): bool {
        $GLOBALS['_wcaba_test_stubs']['transients'][ $key ] = $value;
        return true;
    }
}

if ( ! class_exists( 'WP_Error' ) ) {
    class WP_Error {
        public function __construct( public string $code = '', public string $message = '', public mixed $data = '' ) {}
    }
}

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

if ( ! class_exists( 'WP_HTTP_Response' ) ) {
    class WP_HTTP_Response {
        public array $headers = [];
        public function header( string $k, string $v, bool $replace = true ): void {
            $this->headers[ $k ] = $v;
        }
    }
}

if ( ! class_exists( 'WP_REST_Response' ) ) {
    class WP_REST_Response {
        public function __construct( public mixed $data = null, public int $status = 200 ) {}
    }
}

if ( ! function_exists( 'rest_ensure_response' ) ) {
    function rest_ensure_response( mixed $data ): WP_REST_Response {
        return $data instanceof WP_REST_Response ? $data : new WP_REST_Response( $data );
    }
}

if ( ! function_exists( 'is_wp_error' ) ) {
    function is_wp_error( mixed $thing ): bool {
        return $thing instanceof WP_Error;
    }
}

if ( ! function_exists( 'get_option' ) ) {
    function get_option( string $name, mixed $default = false ): mixed {
        return $GLOBALS['_wcaba_test_stubs']['options'][ $name ] ?? $default;
    }
}

if ( ! function_exists( '__' ) ) {
    function __( string $text, string $domain = 'default' ): string { return $text; }
}

// ---------------------------------------------------------------------------
// Load the class under test (bootstrap already loaded WCABA_Address_Book)
// ---------------------------------------------------------------------------

require_once __DIR__ . '/../../includes/class-wcaba-rest-api.php';

// ---------------------------------------------------------------------------
// Test case
// ---------------------------------------------------------------------------

use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\TestCase;

#[CoversClass( WCABA_REST_API::class )]
class RestApiTest extends TestCase {

    /** @var WCABA_REST_API */
    private WCABA_REST_API $api;

    // -------------------------------------------------------------------------
    // Fixture
    // -------------------------------------------------------------------------

    protected function setUp(): void {
        // Reset stub state shared across all WordPress function stubs.
        $GLOBALS['_wcaba_test_stubs'] = [
            'current_user_id' => 1,
            'transients'      => [],
            'user_meta'       => [],
        ];

        // Reset the singleton so each test starts with a fresh instance.
        // setAccessible() is omitted: it is a no-op since PHP 8.1.
        $ref = new ReflectionClass( WCABA_REST_API::class );
        $prop = $ref->getProperty( 'instance' );
        $prop->setValue( null, null );

        $this->api = WCABA_REST_API::instance();
    }

    // -------------------------------------------------------------------------
    // Private method helper
    // -------------------------------------------------------------------------

    /**
     * Invoke a private method on an object via reflection.
     *
     * @param object   $object Object instance.
     * @param string   $method Method name.
     * @param array    $args   Arguments to pass.
     * @return mixed           Return value of the method.
     */
    private function callPrivate( object $object, string $method, array $args = [] ): mixed {
        // setAccessible() is omitted: it is a no-op since PHP 8.1.
        $ref = new ReflectionMethod( $object, $method );
        return $ref->invokeArgs( $object, $args );
    }

    // -------------------------------------------------------------------------
    // validate_required_not_blank (CR-002)
    // -------------------------------------------------------------------------

    public function test_rest_responses_in_namespace_get_no_store_headers(): void {
        $res = $this->api->add_no_store_headers( new WP_HTTP_Response(), null, new WP_REST_Request( [], '/wc-address-book/v1/addresses' ) );
        $this->assertStringContainsString( 'no-store', $res->headers['Cache-Control'] );

        $other = $this->api->add_no_store_headers( new WP_HTTP_Response(), null, new WP_REST_Request( [], '/wp/v2/posts' ) );
        $this->assertArrayNotHasKey( 'Cache-Control', $other->headers );
    }

    private function validate( array $params, ?array $existing = null ): ?WP_Error {
        return $this->callPrivate( $this->api, 'validate_required_not_blank', [ new WP_REST_Request( $params ), $existing ] );
    }

    private function fullCreate( array $over = [] ): array {
        return array_merge( [
            'first_name' => 'A', 'last_name' => 'B', 'address_1' => '1 St', 'city' => 'X',
            'postcode' => '12345', 'country' => 'US', 'phone' => '555',
        ], $over );
    }

    public function test_create_rejects_blank_or_non_scalar_required_fields(): void {
        foreach ( [ '', '   ', [ 'x' ] ] as $bad ) {
            $err = $this->validate( $this->fullCreate( [ 'city' => $bad ] ) );
            $this->assertInstanceOf( WP_Error::class, $err );
            $this->assertSame( 'wcaba_invalid_field', $err->code );
        }
    }

    public function test_create_rejects_missing_postcode_for_postcode_country(): void {
        $params = $this->fullCreate();
        unset( $params['postcode'] );
        $this->assertInstanceOf( WP_Error::class, $this->validate( $params ) );
    }

    public function test_create_passes_with_all_fields(): void {
        $this->assertNull( $this->validate( $this->fullCreate() ) );
    }

    public function test_update_only_rejects_fields_being_blanked(): void {
        $existing = [ 'country' => 'US' ];
        $this->assertNull( $this->validate( [ 'first_name' => 'A', 'address_2' => '' ], $existing ) );
        $this->assertInstanceOf( WP_Error::class, $this->validate( [ 'postcode' => ' ' ], $existing ) );
    }

    // -------------------------------------------------------------------------
    // get_required_fields — country/setting dependent (CR-003)
    // -------------------------------------------------------------------------

    public function test_required_fields_drop_postcode_when_locale_says_optional(): void {
        $book   = WCABA_Address_Book::instance();
        $locale = [ 'HK' => [ 'postcode' => [ 'required' => false ] ], 'AE' => [ 'postcode' => [ 'hidden' => true ] ] ];

        $this->assertContains( 'postcode', $book->get_required_fields( 'US', $locale, 'required' ) );
        $this->assertNotContains( 'postcode', $book->get_required_fields( 'HK', $locale, 'required' ) );
        $this->assertNotContains( 'postcode', $book->get_required_fields( 'AE', $locale, 'required' ) );
    }

    public function test_required_fields_phone_follows_store_setting(): void {
        $book = WCABA_Address_Book::instance();
        $this->assertContains( 'phone', $book->get_required_fields( 'US', [], 'required' ) );
        $this->assertNotContains( 'phone', $book->get_required_fields( 'US', [], 'optional' ) );
        $this->assertNotContains( 'phone', $book->get_required_fields( 'US', [], 'hidden' ) );
    }

    // CR-012: state follows the locale, else "country has subdivisions".
    public function test_required_fields_state_required_when_country_has_states(): void {
        $book = WCABA_Address_Book::instance();
        $us   = [ 'MD' => 'Maryland', 'NY' => 'New York' ];
        $this->assertContains( 'state', $book->get_required_fields( 'US', [], 'optional', $us ) );
        $this->assertNotContains( 'state', $book->get_required_fields( 'NZ', [], 'optional', [] ) );
    }

    public function test_required_fields_state_locale_overrides_state_list(): void {
        $book   = WCABA_Address_Book::instance();
        $states = [ 'A' => 'A' ];
        $this->assertNotContains( 'state', $book->get_required_fields( 'XX', [ 'XX' => [ 'state' => [ 'required' => false ] ] ], 'optional', $states ) );
        $this->assertNotContains( 'state', $book->get_required_fields( 'XX', [ 'XX' => [ 'state' => [ 'hidden' => true ] ] ], 'optional', $states ) );
        $this->assertContains( 'state', $book->get_required_fields( 'XX', [ 'XX' => [ 'state' => [ 'required' => true ] ] ], 'optional', [] ) );
    }

    // CR-011: country/state values and length caps.
    public function test_validate_values_rejects_unknown_country_and_state(): void {
        $book      = WCABA_Address_Book::instance();
        $countries = [ 'US' => 'United States', 'NZ' => 'New Zealand' ];
        $states    = [ 'MD' => 'Maryland' ];

        $this->assertSame( 'country', $book->validate_values( [ 'country' => 'ZZ' ], null, $countries, [] ) );
        $this->assertNull( $book->validate_values( [ 'country' => 'US', 'state' => 'MD' ], null, $countries, $states ) );
        $this->assertSame( 'state', $book->validate_values( [ 'country' => 'US', 'state' => 'ZZZ' ], null, $countries, $states ) );
        // Countries with no state list accept free text; blanks are not this method's concern.
        $this->assertNull( $book->validate_values( [ 'country' => 'NZ', 'state' => 'Otago' ], null, $countries, [] ) );
        $this->assertNull( $book->validate_values( [ 'country' => '', 'state' => '' ], null, $countries, $states ) );
    }

    public function test_sanitize_entry_truncates_to_max_lengths_multibyte_safe(): void {
        $entry = WCABA_Address_Book::instance()->sanitize_entry( [
            'address_1'     => str_repeat( 'é', 5000 ),
            'address_label' => str_repeat( 'L', 500 ),
            'country'       => 'USA',
        ] );
        $this->assertSame( 150, mb_strlen( $entry['address_1'] ) );
        $this->assertSame( 50, strlen( $entry['address_label'] ) );
        $this->assertSame( 'US', $entry['country'] );
    }

    public function test_rate_limit_buckets_are_independent_and_limits_configurable(): void {
        for ( $i = 0; $i < 20; $i++ ) {
            $this->assertTrue( $this->callPrivate( $this->api, 'check_rate_limit', [ 'create', 20 ] ) );
        }
        $this->assertFalse( $this->callPrivate( $this->api, 'check_rate_limit', [ 'create', 20 ] ) );

        // Exhausting 'create' must not affect updates/deletes.
        for ( $i = 0; $i < 60; $i++ ) {
            $this->assertTrue( $this->callPrivate( $this->api, 'check_rate_limit', [ 'modify', 60 ] ) );
        }
        $this->assertFalse( $this->callPrivate( $this->api, 'check_rate_limit', [ 'modify', 60 ] ) );
    }

    public function test_rate_limit_error_is_429_and_null_when_allowed(): void {
        $this->assertNull( $this->callPrivate( $this->api, 'rate_limit_error', [ 'create', 1 ] ) );
        $err = $this->callPrivate( $this->api, 'rate_limit_error', [ 'create', 1 ] );
        $this->assertInstanceOf( WP_Error::class, $err );
        $this->assertSame( 429, $err->data['status'] );
    }

    // Route registration / authentication ------------------------------------

    public function test_every_route_handler_requires_login_and_none_is_public(): void {
        $GLOBALS['_wcaba_test_stubs']['routes'] = [];
        $this->api->register_routes();

        $routes = $GLOBALS['_wcaba_test_stubs']['routes'];
        $this->assertCount( 2, $routes, 'two route patterns: collection and item' );

        $methods = [];
        foreach ( $routes as [ $ns, $route, $handlers ] ) {
            $this->assertSame( 'wc-address-book/v1', $ns );
            foreach ( $handlers as $handler ) {
                $methods[] = $route . ' ' . $handler['methods'];
                $this->assertSame(
                    [ $this->api, 'require_logged_in' ],
                    $handler['permission_callback'],
                    "{$route} {$handler['methods']} must be gated by require_logged_in"
                );
                $this->assertTrue( is_callable( $handler['callback'] ) );
            }
        }
        $this->assertEqualsCanonicalizing(
            [ '/addresses GET', '/addresses POST', '/addresses/(?P<id>[\\d]+) POST, PUT, PATCH', '/addresses/(?P<id>[\\d]+) DELETE' ],
            $methods
        );
    }

    public function test_item_routes_validate_the_id_as_a_positive_integer(): void {
        $GLOBALS['_wcaba_test_stubs']['routes'] = [];
        $this->api->register_routes();
        [ , , $handlers ] = $GLOBALS['_wcaba_test_stubs']['routes'][1];
        foreach ( $handlers as $h ) {
            $this->assertSame( 'integer', $h['args']['id']['type'] );
            $this->assertSame( 1, $h['args']['id']['minimum'] );
            $this->assertTrue( $h['args']['id']['required'] );
        }
    }

    public function test_require_logged_in_allows_users_and_returns_401_for_guests(): void {
        $GLOBALS['_wcaba_test_stubs']['logged_in'] = true;
        $this->assertTrue( $this->api->require_logged_in() );

        $GLOBALS['_wcaba_test_stubs']['logged_in'] = false;
        $err = $this->api->require_logged_in();
        $this->assertInstanceOf( WP_Error::class, $err );
        $this->assertSame( 401, $err->data['status'] );
    }

    // CR-021: string args are validated (maxLength / email format) via validate_callback.
    public function test_string_args_have_a_validate_callback_and_integer_flags_do_not(): void {
        $schema = $this->callPrivate( $this->api, 'entry_schema_args' );
        foreach ( [ 'first_name', 'address_1', 'email', 'address_label', 'phone' ] as $field ) {
            $this->assertTrue( is_callable( $schema[ $field ]['validate_callback'] ), $field );
        }
        // Integer flags keep core's default validation (enum [0,1]).
        $this->assertArrayNotHasKey( 'validate_callback', $schema['default_shipping'] );
        $this->assertArrayNotHasKey( 'validate_callback', $schema['default_billing'] );
    }

    public function test_validate_string_arg_lets_blanks_through_and_delegates_the_rest(): void {
        $GLOBALS['_wcaba_test_stubs']['validated'] = [];
        $req = new WP_REST_Request();

        $this->assertTrue( $this->api->validate_string_arg( '', $req, 'email' ) );
        $this->assertSame( [], $GLOBALS['_wcaba_test_stubs']['validated'], 'blank must not reach core validation' );

        $this->api->validate_string_arg( 'a@b.co', $req, 'email' );
        // JSON numbers are accepted for string fields (numeric postcode) by stringifying first.
        $this->api->validate_string_arg( 21201, $req, 'postcode' );
        $this->assertSame( [ [ 'email', 'a@b.co' ], [ 'postcode', '21201' ] ], $GLOBALS['_wcaba_test_stubs']['validated'] );
    }

    // CR-020: changing only the country re-validates the merged entry.
    private function withBook( object $book, callable $fn ): void {
        $prop = new ReflectionProperty( WCABA_Address_Book::class, 'instance' );
        $prop->setValue( null, $book );
        try {
            $fn();
        } finally {
            $prop->setValue( null, null );
        }
    }

    private function germanyBook(): WCABA_Address_Book {
        return new class() extends WCABA_Address_Book {
            public function __construct() {}
            public function get_required_fields( string $country, ?array $locale = null, ?string $phone_setting = null, ?array $states = null ): array {
                return 'DE' === $country ? [ 'first_name', 'city', 'country', 'state' ] : [ 'first_name', 'city', 'country' ];
            }
            public function validate_values( array $data, ?string $country = null, ?array $countries = null, ?array $states = null ): ?string {
                $c = $data['country'] ?? $country;
                $st = $data['state'] ?? '';
                return ( 'DE' === $c && '' !== $st && 'BE' !== $st ) ? 'state' : null;
            }
        };
    }

    public function test_country_only_update_requires_state_when_the_new_country_needs_one(): void {
        $this->withBook( $this->germanyBook(), function () {
            $existing = [ 'first_name' => 'A', 'city' => 'X', 'country' => 'NZ', 'state' => '' ];
            $err = $this->callPrivate( $this->api, 'validate_country_change', [ [ 'country' => 'DE' ], $existing ] );
            $this->assertInstanceOf( WP_Error::class, $err );
            $this->assertStringContainsString( 'state', $err->message );

            // Supplying a valid state in the same request is fine.
            $this->assertNull( $this->callPrivate( $this->api, 'validate_country_change', [ [ 'country' => 'DE', 'state' => 'BE' ], $existing ] ) );
        } );
    }

    public function test_country_only_update_rejects_a_stored_state_from_the_old_country(): void {
        $this->withBook( $this->germanyBook(), function () {
            $existing = [ 'first_name' => 'A', 'city' => 'X', 'country' => 'US', 'state' => 'MD' ];
            $err = $this->callPrivate( $this->api, 'validate_country_change', [ [ 'country' => 'DE' ], $existing ] );
            $this->assertInstanceOf( WP_Error::class, $err );
            $this->assertStringContainsString( 'invalid value', $err->message );
        } );
    }

    public function test_updates_that_do_not_change_the_country_skip_the_merged_check(): void {
        $this->withBook( $this->germanyBook(), function () {
            $existing = [ 'first_name' => 'A', 'city' => 'X', 'country' => 'DE', 'state' => '' ];
            $this->assertNull( $this->callPrivate( $this->api, 'validate_country_change', [ [ 'city' => 'Y' ], $existing ] ) );
            $this->assertNull( $this->callPrivate( $this->api, 'validate_country_change', [ [ 'country' => 'DE' ], $existing ] ) );
        } );
    }

    public function test_entry_schema_args_carry_max_length(): void {
        $schema = $this->callPrivate( $this->api, 'entry_schema_args' );
        $this->assertSame( 150, $schema['address_1']['maxLength'] );
        $this->assertSame( 50, $schema['address_label']['maxLength'] );
        $this->assertArrayNotHasKey( 'maxLength', $schema['default_shipping'] );
    }

    public function test_create_allows_missing_postcode_and_phone_when_not_required(): void {
        $GLOBALS['_wcaba_test_stubs']['options']['woocommerce_checkout_phone_field'] = 'optional';
        $params = $this->fullCreate( [ 'country' => 'US' ] );
        unset( $params['phone'] );
        $this->assertNull( $this->validate( $params ) );
        unset( $GLOBALS['_wcaba_test_stubs']['options'] );
    }

    // create_address — a full address book is a 400, a write failure is a 500.
    public function test_create_returns_400_when_the_address_book_is_full(): void {
        $book = new class() extends WCABA_Address_Book {
            public function __construct() {}
            public function get_entries( ?int $user_id = null ): array {
                $entries = [];
                for ( $i = 0; $i < 100; $i++ ) {
                    $entries[ 10000 + $i ] = [ 'address_id' => 10000 + $i ];
                }
                return $entries;
            }
            public function add_entry( array $data, ?int $user_id = null ): array|false {
                return false;
            }
        };
        $this->withBook( $book, function () {
            $err = $this->api->create_address( new WP_REST_Request( $this->fullCreate() ) );
            $this->assertInstanceOf( WP_Error::class, $err );
            $this->assertSame( 'wcaba_limit_reached', $err->code );
            $this->assertSame( 400, $err->data['status'] );
        } );
    }

    // get/update/delete callbacks — wiring around the tested validators.
    private function crudBook( array $entries ): WCABA_Address_Book {
        return new class( $entries ) extends WCABA_Address_Book {
            public array $calls = [];
            public function __construct( private array $entries ) {}
            public function get_entries( ?int $user_id = null ): array {
                return $this->entries;
            }
            public function update_entry( array $data, ?int $user_id = null ): array|false {
                $this->calls[] = [ 'update', $data ];
                $id = (int) $data['address_id'];
                if ( ! isset( $this->entries[ $id ] ) ) {
                    return false;
                }
                return $this->entries[ $id ] = array_merge( $this->entries[ $id ], $data );
            }
            public function delete_entry( int $address_id, ?int $user_id = null ): bool {
                $this->calls[] = [ 'delete', $address_id ];
                unset( $this->entries[ $address_id ] );
                return true;
            }
        };
    }

    private function storedEntry( int $id = 5 ): array {
        return [
            'address_id' => $id, 'first_name' => 'A', 'last_name' => 'B',
            'address_1' => '1 St', 'city' => 'X', 'country' => 'US',
            'postcode' => '1', 'phone' => '1',
        ];
    }

    public function test_get_addresses_returns_the_users_entries_as_a_list(): void {
        $entries = [ 5 => $this->storedEntry( 5 ), 7 => $this->storedEntry( 7 ) ];
        $this->withBook( $this->crudBook( $entries ), function () use ( $entries ) {
            $res = $this->api->get_addresses( new WP_REST_Request() );
            $this->assertSame( array_values( $entries ), $res->data );
        } );
    }

    public function test_update_address_saves_and_returns_the_entry(): void {
        $book = $this->crudBook( [ 5 => $this->storedEntry( 5 ) ] );
        $this->withBook( $book, function () use ( $book ) {
            $res = $this->api->update_address( new WP_REST_Request( [ 'id' => 5, 'city' => 'Towson' ] ) );
            $this->assertSame( 'Towson', $res->data['city'] );
            $this->assertSame( [ [ 'update', [ 'city' => 'Towson', 'address_id' => 5 ] ] ], $book->calls );
        } );
    }

    public function test_update_address_returns_404_for_unknown_id(): void {
        $this->withBook( $this->crudBook( [] ), function () {
            $err = $this->api->update_address( new WP_REST_Request( [ 'id' => 99, 'city' => 'X' ] ) );
            $this->assertInstanceOf( WP_Error::class, $err );
            $this->assertSame( 'wcaba_not_found', $err->code );
            $this->assertSame( 404, $err->data['status'] );
        } );
    }

    public function test_update_address_rejects_blanking_a_required_field(): void {
        $book = $this->crudBook( [ 5 => $this->storedEntry( 5 ) ] );
        $this->withBook( $book, function () use ( $book ) {
            $err = $this->api->update_address( new WP_REST_Request( [ 'id' => 5, 'city' => '   ' ] ) );
            $this->assertInstanceOf( WP_Error::class, $err );
            $this->assertSame( 'wcaba_invalid_field', $err->code );
            $this->assertSame( [], $book->calls );
        } );
    }

    public function test_delete_address_returns_deleted_true(): void {
        $book = $this->crudBook( [ 5 => $this->storedEntry( 5 ) ] );
        $this->withBook( $book, function () use ( $book ) {
            $res = $this->api->delete_address( new WP_REST_Request( [ 'id' => 5 ] ) );
            $this->assertInstanceOf( WP_REST_Response::class, $res );
            $this->assertSame( [ 'deleted' => true, 'id' => 5 ], $res->data );
            $this->assertSame( 200, $res->status );
            $this->assertSame( [ [ 'delete', 5 ] ], $book->calls );
        } );
    }

    public function test_delete_address_returns_404_for_unknown_id(): void {
        $this->withBook( $this->crudBook( [] ), function () {
            $err = $this->api->delete_address( new WP_REST_Request( [ 'id' => 99 ] ) );
            $this->assertInstanceOf( WP_Error::class, $err );
            $this->assertSame( 'wcaba_not_found', $err->code );
        } );
    }

    public function test_create_returns_500_when_the_write_fails_below_the_cap(): void {
        $book = new class() extends WCABA_Address_Book {
            public function __construct() {}
            public function get_entries( ?int $user_id = null ): array {
                return [];
            }
            public function add_entry( array $data, ?int $user_id = null ): array|false {
                return false;
            }
        };
        $this->withBook( $book, function () {
            $err = $this->api->create_address( new WP_REST_Request( $this->fullCreate() ) );
            $this->assertInstanceOf( WP_Error::class, $err );
            $this->assertSame( 'wcaba_save_failed', $err->code );
            $this->assertSame( 500, $err->data['status'] );
        } );
    }

    // -------------------------------------------------------------------------
    // entry_schema_args — required fields
    // -------------------------------------------------------------------------

    /**
     * postcode/phone are validated per country, so the schema must not force them.
     */
    public function test_entry_schema_args_does_not_force_postcode_or_phone(): void {
        $schema = $this->callPrivate( $this->api, 'entry_schema_args', [ true ] );
        $this->assertArrayNotHasKey( 'required', $schema['postcode'] );
        $this->assertArrayNotHasKey( 'required', $schema['phone'] );
    }

    /**
     * When $require_core_fields is true the country-independent core fields must carry required=true.
     */
    public function test_entry_schema_args_marks_core_fields_required_when_flag_is_true(): void {
        $schema = $this->callPrivate( $this->api, 'entry_schema_args', [ true ] );

        $expected_required = [
            'first_name',
            'last_name',
            'address_1',
            'city',
            'country',
        ];

        foreach ( $expected_required as $field ) {
            $this->assertArrayHasKey(
                $field,
                $schema,
                "Schema should contain the field '{$field}'."
            );
            $this->assertArrayHasKey(
                'required',
                $schema[ $field ],
                "Field '{$field}' should have a 'required' key when flag is true."
            );
            $this->assertTrue(
                $schema[ $field ]['required'],
                "Field '{$field}' 'required' should be true."
            );
        }
    }

    /**
     * When $require_core_fields is false no field in the schema should have
     * a 'required' key.
     */
    public function test_entry_schema_args_has_no_required_fields_when_flag_is_false(): void {
        $schema = $this->callPrivate( $this->api, 'entry_schema_args', [ false ] );

        foreach ( $schema as $field => $arg ) {
            $this->assertArrayNotHasKey(
                'required',
                $arg,
                "Field '{$field}' should not have a 'required' key when flag is false."
            );
        }
    }

    // -------------------------------------------------------------------------
    // entry_schema_args — address_id exclusion
    // -------------------------------------------------------------------------

    /**
     * address_id must never appear in the returned schema regardless of flag.
     */
    public function test_entry_schema_args_excludes_address_id(): void {
        $schema_required    = $this->callPrivate( $this->api, 'entry_schema_args', [ true ] );
        $schema_not_required = $this->callPrivate( $this->api, 'entry_schema_args', [ false ] );

        $this->assertArrayNotHasKey(
            'address_id',
            $schema_required,
            'address_id must not appear in schema when require_core_fields=true.'
        );
        $this->assertArrayNotHasKey(
            'address_id',
            $schema_not_required,
            'address_id must not appear in schema when require_core_fields=false.'
        );
    }

    // -------------------------------------------------------------------------
    // entry_schema_args — email field
    // -------------------------------------------------------------------------

    /**
     * The email field should use sanitize_email and carry format=email.
     */
    public function test_entry_schema_args_gives_email_field_correct_sanitizer_and_format(): void {
        $schema = $this->callPrivate( $this->api, 'entry_schema_args', [ true ] );

        $this->assertArrayHasKey( 'email', $schema );

        $email_arg = $schema['email'];

        $this->assertSame(
            'sanitize_email',
            $email_arg['sanitize_callback'],
            "email field sanitize_callback should be 'sanitize_email'."
        );
        $this->assertArrayHasKey(
            'format',
            $email_arg,
            "email field should have a 'format' key."
        );
        $this->assertSame(
            'email',
            $email_arg['format'],
            "email field format should be 'email'."
        );
    }

    // -------------------------------------------------------------------------
    // entry_schema_args — boolean/integer flag fields
    // -------------------------------------------------------------------------

    /**
     * default_shipping and default_billing must be type=integer, enum=[0,1],
     * and must not carry a sanitize_callback.
     */
    public function test_entry_schema_args_gives_flag_fields_integer_type_and_enum(): void {
        $schema = $this->callPrivate( $this->api, 'entry_schema_args', [ false ] );

        foreach ( [ 'default_shipping', 'default_billing' ] as $field ) {
            $this->assertArrayHasKey( $field, $schema );

            $arg = $schema[ $field ];

            $this->assertSame(
                'integer',
                $arg['type'],
                "Field '{$field}' type should be 'integer'."
            );
            $this->assertArrayHasKey(
                'enum',
                $arg,
                "Field '{$field}' should have an 'enum' key."
            );
            $this->assertSame(
                [ 0, 1 ],
                $arg['enum'],
                "Field '{$field}' enum should be [0, 1]."
            );
            $this->assertArrayNotHasKey(
                'sanitize_callback',
                $arg,
                "Field '{$field}' must not have a 'sanitize_callback'."
            );
        }
    }

    // -------------------------------------------------------------------------
    // entry_schema_args — plain text fields
    // -------------------------------------------------------------------------

    /**
     * Regular text fields (not email, not default_*, not address_id) should be
     * type=string with sanitize_callback=sanitize_text_field.
     */
    public function test_entry_schema_args_gives_text_fields_string_type_and_text_sanitizer(): void {
        $schema = $this->callPrivate( $this->api, 'entry_schema_args', [ false ] );

        $text_fields = [
            'first_name',
            'last_name',
            'company',
            'address_1',
            'address_2',
            'city',
            'state',
            'postcode',
            'country',
            'phone',
            'address_label',
        ];

        foreach ( $text_fields as $field ) {
            $this->assertArrayHasKey( $field, $schema, "Schema should contain '{$field}'." );

            $arg = $schema[ $field ];

            $this->assertSame(
                'string',
                $arg['type'],
                "Field '{$field}' type should be 'string'."
            );
            $this->assertSame(
                'sanitize_text_field',
                $arg['sanitize_callback'],
                "Field '{$field}' sanitize_callback should be 'sanitize_text_field'."
            );
        }
    }

    // -------------------------------------------------------------------------
    // check_rate_limit — allowing up to 20 calls
    // -------------------------------------------------------------------------

    /**
     * The first 20 calls for a user must all return true.
     */
    public function test_check_rate_limit_allows_first_20_calls(): void {
        for ( $i = 1; $i <= 20; $i++ ) {
            $result = $this->callPrivate( $this->api, 'check_rate_limit', [] );
            $this->assertTrue(
                $result,
                "Call #{$i} should be allowed (within the 20-call limit)."
            );
        }
    }

    // -------------------------------------------------------------------------
    // check_rate_limit — blocking the 21st call
    // -------------------------------------------------------------------------

    /**
     * After 20 allowed calls the 21st must be blocked (returns false).
     */
    public function test_check_rate_limit_blocks_21st_call(): void {
        // Exhaust the limit.
        for ( $i = 0; $i < 20; $i++ ) {
            $this->callPrivate( $this->api, 'check_rate_limit', [] );
        }

        $result = $this->callPrivate( $this->api, 'check_rate_limit', [] );
        $this->assertFalse(
            $result,
            'The 21st call should be blocked and return false.'
        );
    }

    // -------------------------------------------------------------------------
    // check_rate_limit — per-user isolation
    // -------------------------------------------------------------------------

    /**
     * Exhausting the limit for user A must not affect user B's quota.
     */
    public function test_check_rate_limit_uses_separate_buckets_per_user(): void {
        // Exhaust user 1's limit.
        $GLOBALS['_wcaba_test_stubs']['current_user_id'] = 1;
        for ( $i = 0; $i < 20; $i++ ) {
            $this->callPrivate( $this->api, 'check_rate_limit', [] );
        }

        // Confirm user 1 is now blocked.
        $this->assertFalse(
            $this->callPrivate( $this->api, 'check_rate_limit', [] ),
            'User 1 should be rate-limited after 20 calls.'
        );

        // Switch to user 2 — their bucket must be untouched.
        $GLOBALS['_wcaba_test_stubs']['current_user_id'] = 2;
        $result = $this->callPrivate( $this->api, 'check_rate_limit', [] );
        $this->assertTrue(
            $result,
            'User 2 should still be allowed (independent bucket from user 1).'
        );
    }
}
