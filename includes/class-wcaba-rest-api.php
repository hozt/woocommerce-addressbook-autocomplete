<?php
/**
 * REST API endpoints for the address book.
 *
 * Namespace : wc-address-book/v1
 * Base path : /addresses
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

defined( 'ABSPATH' ) || exit;

class WCABA_REST_API {

    /**
     * Singleton instance.
     *
     * @var self|null
     */
    private static ?self $instance = null;

    /**
     * REST API namespace.
     *
     * @var string
     */
    const NAMESPACE = 'wc-address-book/v1';

    /** Max successful creates per user per hour. */
    const CREATE_LIMIT = 20;

    /** Max updates + deletes per user per hour (shared bucket). */
    const MODIFY_LIMIT = 60;

    /**
     * Private constructor — use instance().
     */
    private function __construct() {
        add_action( 'rest_api_init', [ $this, 'register_routes' ] );
        add_filter( 'rest_post_dispatch', [ $this, 'add_no_store_headers' ], 10, 3 );
    }

    /**
     * Return (or create) the singleton instance.
     */
    public static function instance(): self {
        if ( null === self::$instance ) {
            self::$instance = new self();
        }
        return self::$instance;
    }

    // -------------------------------------------------------------------------
    // Route registration
    // -------------------------------------------------------------------------

    /**
     * Register all REST routes.
     */
    public function register_routes(): void {
        // GET /addresses — list all entries
        register_rest_route(
            self::NAMESPACE,
            '/addresses',
            [
                [
                    'methods'             => WP_REST_Server::READABLE,
                    'callback'            => [ $this, 'get_addresses' ],
                    'permission_callback' => [ $this, 'require_logged_in' ],
                ],
                [
                    'methods'             => WP_REST_Server::CREATABLE,
                    'callback'            => [ $this, 'create_address' ],
                    'permission_callback' => [ $this, 'require_logged_in' ],
                    'args'                => $this->entry_schema_args(),
                ],
            ]
        );

        // PUT/DELETE /addresses/{id}
        register_rest_route(
            self::NAMESPACE,
            '/addresses/(?P<id>[\d]+)',
            [
                [
                    'methods'             => WP_REST_Server::EDITABLE,
                    'callback'            => [ $this, 'update_address' ],
                    'permission_callback' => [ $this, 'require_logged_in' ],
                    'args'                => array_merge(
                        [ 'id' => [ 'required' => true, 'type' => 'integer', 'minimum' => 1 ] ],
                        $this->entry_schema_args( false )
                    ),
                ],
                [
                    'methods'             => WP_REST_Server::DELETABLE,
                    'callback'            => [ $this, 'delete_address' ],
                    'permission_callback' => [ $this, 'require_logged_in' ],
                    'args'                => [
                        'id' => [ 'required' => true, 'type' => 'integer', 'minimum' => 1 ],
                    ],
                ],
            ]
        );
    }

    /**
     * Mark this namespace's responses as private/uncacheable (per-user data).
     *
     * @param WP_HTTP_Response $result
     * @param WP_REST_Server   $server
     * @param WP_REST_Request  $request
     * @return WP_HTTP_Response
     */
    public function add_no_store_headers( $result, $server, $request ) {
        if ( 0 === strpos( $request->get_route(), '/' . self::NAMESPACE ) && $result instanceof WP_HTTP_Response ) {
            $result->header( 'Cache-Control', 'private, no-store, no-cache, max-age=0, must-revalidate' );
            $result->header( 'Vary', 'Cookie', false );
        }
        return $result;
    }

    // -------------------------------------------------------------------------
    // Permission callback
    // -------------------------------------------------------------------------

    /**
     * Allow access only to logged-in users.
     */
    public function require_logged_in(): bool|WP_Error {
        if ( is_user_logged_in() ) {
            return true;
        }
        return new WP_Error(
            'rest_not_logged_in',
            __( 'You must be logged in to manage your address book.', 'woocommerce-addressbook-autocomplete' ),
            [ 'status' => 401 ]
        );
    }

    // -------------------------------------------------------------------------
    // Callbacks
    // -------------------------------------------------------------------------

    /**
     * GET /addresses
     *
     * @param WP_REST_Request $request
     * @return WP_REST_Response
     */
    public function get_addresses( WP_REST_Request $request ): WP_REST_Response {
        $entries = WCABA_Address_Book::instance()->get_entries();
        return rest_ensure_response( array_values( $entries ) );
    }

    /**
     * POST /addresses
     *
     * @param WP_REST_Request $request
     * @return WP_REST_Response|WP_Error
     */
    public function create_address( WP_REST_Request $request ): WP_REST_Response|WP_Error {
        // The schema only enforces presence; reject empty/whitespace values too.
        $blank_error = $this->validate_required_not_blank( $request );
        if ( $blank_error ) {
            return $blank_error;
        }

        $data          = $this->extract_entry_data( $request );
        $invalid_value = $this->validate_country_state( $data );
        if ( $invalid_value ) {
            return $invalid_value;
        }

        // Rate limit last, so requests rejected by validation don't use up the quota.
        $limited = $this->rate_limit_error( 'create', self::CREATE_LIMIT );
        if ( $limited ) {
            return $limited;
        }

        $book  = WCABA_Address_Book::instance();
        $entry = $book->add_entry( $data );

        if ( false === $entry ) {
            // A full address book is the customer's own quota, not a server
            // error: answer 400 with an actionable message instead of a 500.
            if ( count( $book->get_entries() ) >= $book->get_limit() ) {
                return new WP_Error(
                    'wcaba_limit_reached',
                    __( 'You have reached the maximum number of saved addresses.', 'woocommerce-addressbook-autocomplete' ),
                    [ 'status' => 400 ]
                );
            }
            return new WP_Error(
                'wcaba_save_failed',
                __( 'Could not save address.', 'woocommerce-addressbook-autocomplete' ),
                [ 'status' => 500 ]
            );
        }

        return new WP_REST_Response( $entry, 201 );
    }

    /**
     * PUT /addresses/{id}
     *
     * @param WP_REST_Request $request
     * @return WP_REST_Response|WP_Error
     */
    public function update_address( WP_REST_Request $request ): WP_REST_Response|WP_Error {
        $address_id = (int) $request->get_param( 'id' );

        $ownership_error = $this->verify_ownership( $address_id );
        if ( is_wp_error( $ownership_error ) ) {
            return $ownership_error;
        }

        // Prevent explicitly blanking out required fields via the API.
        $existing    = WCABA_Address_Book::instance()->get_entries()[ $address_id ] ?? [];
        $blank_error = $this->validate_required_not_blank( $request, $existing );
        if ( $blank_error ) {
            return $blank_error;
        }

        $data                = $this->extract_entry_data( $request );
        $invalid_value       = $this->validate_country_state( $data, (string) ( $existing['country'] ?? '' ) );
        if ( $invalid_value ) {
            return $invalid_value;
        }

        // Changing the country can make the *stored* state/postcode wrong or newly
        // required, so check the entry as it will look after the merge.
        $country_error = $this->validate_country_change( $data, $existing );
        if ( $country_error ) {
            return $country_error;
        }
        $data['address_id']  = $address_id;

        $limited = $this->rate_limit_error( 'modify', self::MODIFY_LIMIT );
        if ( $limited ) {
            return $limited;
        }

        $entry = WCABA_Address_Book::instance()->update_entry( $data );

        if ( false === $entry ) {
            return new WP_Error(
                'wcaba_update_failed',
                __( 'Could not update address.', 'woocommerce-addressbook-autocomplete' ),
                [ 'status' => 500 ]
            );
        }

        return rest_ensure_response( $entry );
    }

    /**
     * DELETE /addresses/{id}
     *
     * @param WP_REST_Request $request
     * @return WP_REST_Response|WP_Error
     */
    public function delete_address( WP_REST_Request $request ): WP_REST_Response|WP_Error {
        $address_id = (int) $request->get_param( 'id' );

        $ownership_error = $this->verify_ownership( $address_id );
        if ( is_wp_error( $ownership_error ) ) {
            return $ownership_error;
        }

        $limited = $this->rate_limit_error( 'modify', self::MODIFY_LIMIT );
        if ( $limited ) {
            return $limited;
        }

        $deleted = WCABA_Address_Book::instance()->delete_entry( $address_id );

        if ( ! $deleted ) {
            return new WP_Error(
                'wcaba_not_found',
                __( 'Address not found.', 'woocommerce-addressbook-autocomplete' ),
                [ 'status' => 404 ]
            );
        }

        return new WP_REST_Response( [ 'deleted' => true, 'id' => $address_id ], 200 );
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    /**
     * Verify that the address_id belongs to the current user.
     *
     * @param int $address_id
     * @return bool|WP_Error
     */
    private function verify_ownership( int $address_id ): bool|WP_Error {
        $entries = WCABA_Address_Book::instance()->get_entries();

        if ( ! isset( $entries[ $address_id ] ) ) {
            return new WP_Error(
                'wcaba_not_found',
                __( 'Address not found.', 'woocommerce-addressbook-autocomplete' ),
                [ 'status' => 404 ]
            );
        }

        return true;
    }

    /**
     * Validate country-dependent required fields.
     *
     * @param WP_REST_Request $request
     * @param array<string, mixed>|null $existing Stored entry when updating (supplies the country
     *                                  when the request doesn't change it); null on create,
     *                                  where missing required fields are errors too.
     * @return WP_Error|null Error for the first offending field, null if all pass.
     */
    private function validate_required_not_blank( WP_REST_Request $request, ?array $existing = null ): ?WP_Error {
        $country = $request->has_param( 'country' )
            ? $request->get_param( 'country' )
            : ( $existing['country'] ?? '' );
        $country = is_scalar( $country ) ? trim( (string) $country ) : '';

        foreach ( WCABA_Address_Book::instance()->get_required_fields( $country ) as $req_field ) {
            $present = $request->has_param( $req_field );
            $value   = $request->get_param( $req_field );
            $blank   = ! is_scalar( $value ) || '' === trim( (string) $value );

            // Create: must be present and non-blank. Update: only reject fields being blanked.
            if ( ( $present && $blank ) || ( null === $existing && ! $present ) ) {
                return new WP_Error(
                    'wcaba_invalid_field',
                    /* translators: %s: field name */
                    sprintf( __( 'Field "%s" cannot be empty.', 'woocommerce-addressbook-autocomplete' ), $req_field ),
                    [ 'status' => 400 ]
                );
            }
        }
        return null;
    }

    /**
     * When an update changes the country, validate the merged entry against the new country.
     *
     * Fields not in the request keep their stored values, so e.g. a US address
     * moved to Germany with no `state` is rejected if Germany needs one, and a
     * stored US state that isn't a German state is rejected rather than saved.
     *
     * @param array<string, mixed> $data     Request data (without address_id).
     * @param array<string, mixed> $existing Stored entry.
     * @return WP_Error|null
     */
    private function validate_country_change( array $data, array $existing ): ?WP_Error {
        if ( ! isset( $data['country'] ) || ! is_scalar( $data['country'] ) ) {
            return null;
        }
        $new_country = trim( (string) $data['country'] );
        if ( $new_country === (string) ( $existing['country'] ?? '' ) ) {
            return null;
        }

        $book   = WCABA_Address_Book::instance();
        $merged = array_merge( $existing, $data );

        foreach ( $book->get_required_fields( $new_country ) as $field ) {
            $value = $merged[ $field ] ?? '';
            if ( ! is_scalar( $value ) || '' === trim( (string) $value ) ) {
                return new WP_Error(
                    'wcaba_invalid_field',
                    /* translators: %s: field name */
                    sprintf( __( 'Field "%s" cannot be empty.', 'woocommerce-addressbook-autocomplete' ), $field ),
                    [ 'status' => 400 ]
                );
            }
        }

        // The stored state must belong to the new country (the request's own state, if any, was checked already).
        if ( ! isset( $data['state'] ) ) {
            $invalid = $book->validate_values( [ 'country' => $new_country, 'state' => $merged['state'] ?? '' ] );
            if ( null !== $invalid ) {
                return new WP_Error(
                    'wcaba_invalid_field',
                    /* translators: %s: field name */
                    sprintf( __( 'Field "%s" has an invalid value.', 'woocommerce-addressbook-autocomplete' ), $invalid ),
                    [ 'status' => 400 ]
                );
            }
        }

        return null;
    }

    /**
     * Schema validation for string fields (maxLength, email format).
     *
     * Empty strings pass: whether a field may be blank is decided per country by
     * validate_required_not_blank(), and an optional email is legitimately ''.
     * JSON numbers are accepted for string fields (e.g. a numeric postcode).
     *
     * @param mixed           $value
     * @param WP_REST_Request $request
     * @param string          $param
     * @return bool|WP_Error
     */
    public function validate_string_arg( $value, $request, $param ) {
        if ( '' === $value ) {
            return true;
        }
        if ( is_int( $value ) || is_float( $value ) ) {
            $value = (string) $value;
        }
        return rest_validate_request_arg( $value, $request, $param );
    }

    /**
     * Reject country/state values WooCommerce doesn't know about.
     *
     * Over-long values and malformed emails are rejected earlier by the schema
     * (see validate_string_arg()).
     *
     * @param array<string, mixed> $data     Extracted request data.
     * @param string|null          $existing Stored country on update (for a state-only change).
     * @return WP_Error|null
     */
    private function validate_country_state( array $data, ?string $existing = null ): ?WP_Error {
        $invalid = WCABA_Address_Book::instance()->validate_values( $data, $existing );
        if ( null === $invalid ) {
            return null;
        }
        return new WP_Error(
            'wcaba_invalid_field',
            /* translators: %s: field name */
            sprintf( __( 'Field "%s" has an invalid value.', 'woocommerce-addressbook-autocomplete' ), $invalid ),
            [ 'status' => 400 ]
        );
    }

    /**
     * Extract and return address field data from the request body.
     *
     * @param WP_REST_Request $request
     * @return array<string, mixed>
     */
    private function extract_entry_data( WP_REST_Request $request ): array {
        $fields = array_diff( WCABA_Address_Book::FIELDS, [ 'address_id' ] );
        $data   = [];

        foreach ( $fields as $field ) {
            if ( $request->has_param( $field ) ) {
                $data[ $field ] = $request->get_param( $field );
            }
        }

        return $data;
    }

    /**
     * WP_Error (429) when the current user is over the limit for a bucket, else null.
     *
     * @param string $bucket 'create' or 'modify'.
     * @param int    $limit  Allowed requests per hour.
     * @return WP_Error|null
     */
    private function rate_limit_error( string $bucket, int $limit ): ?WP_Error {
        if ( $this->check_rate_limit( $bucket, $limit ) ) {
            return null;
        }
        return new WP_Error(
            'wcaba_rate_limited',
            __( 'Too many requests. Please try again later.', 'woocommerce-addressbook-autocomplete' ),
            [ 'status' => 429 ]
        );
    }

    /**
     * Enforce a per-user, per-bucket hourly rate limit.
     *
     * With a persistent object cache the counter is incremented atomically
     * (wp_cache_incr), so concurrent requests can't all read the same count.
     * Without one it falls back to a transient counter, which has a small
     * read-then-write race; the 100-entry cap and ownership checks bound the
     * impact of that.
     *
     * Call this only after the request has passed validation so rejected
     * requests don't consume quota.
     *
     * @param string $bucket Counter name; 'create' keeps the original transient key.
     * @param int    $limit  Allowed requests per hour.
     * @return bool True if the request is within limits, false if exceeded.
     */
    private function check_rate_limit( string $bucket = 'create', int $limit = self::CREATE_LIMIT ): bool {
        $user_id = get_current_user_id();
        $key     = 'wcaba_' . $bucket . '_rate_' . $user_id;

        if ( function_exists( 'wp_using_ext_object_cache' ) && wp_using_ext_object_cache() ) {
            wp_cache_add( $key, 0, 'wcaba', HOUR_IN_SECONDS );
            $count = wp_cache_incr( $key, 1, 'wcaba' );
            if ( false !== $count ) {
                return (int) $count <= $limit;
            }
            // Cache backend refused the increment: fall through to the transient.
        }

        $count = (int) get_transient( $key );
        if ( $count >= $limit ) {
            return false;
        }

        set_transient( $key, $count + 1, HOUR_IN_SECONDS );
        return true;
    }

    /**
     * Build WP REST argument schema for entry fields.
     *
     * @param bool $require_core_fields Whether to mark core fields as required.
     * @return array<string, array<string, mixed>>
     */
    private function entry_schema_args( bool $require_core_fields = true ): array {
        $required_fields = $require_core_fields
            ? WCABA_Address_Book::ALWAYS_REQUIRED // postcode/phone depend on country; see validate_required_not_blank().
            : [];

        $args = [];

        foreach ( array_diff( WCABA_Address_Book::FIELDS, [ 'address_id' ] ) as $field ) {
            // A custom sanitize_callback makes WP skip its default schema validation, so
            // validate_callback is set explicitly: it enforces maxLength and email format.
            $arg = [
                'type'              => 'string',
                'sanitize_callback' => 'sanitize_text_field',
                'validate_callback' => [ $this, 'validate_string_arg' ],
            ];

            if ( isset( WCABA_Address_Book::MAX_LENGTHS[ $field ] ) ) {
                $arg['maxLength'] = WCABA_Address_Book::MAX_LENGTHS[ $field ];
            }

            if ( $field === 'email' ) {
                $arg['sanitize_callback'] = 'sanitize_email';
                $arg['format']            = 'email';
            }

            if ( in_array( $field, [ 'default_shipping', 'default_billing' ], true ) ) {
                $arg['type'] = 'integer';
                $arg['enum'] = [ 0, 1 ];
                // No custom sanitizer: core's default validation + sanitization apply.
                unset( $arg['sanitize_callback'], $arg['validate_callback'] );
            }

            if ( in_array( $field, $required_fields, true ) ) {
                $arg['required'] = true;
            }

            $args[ $field ] = $arg;
        }

        return $args;
    }
}
