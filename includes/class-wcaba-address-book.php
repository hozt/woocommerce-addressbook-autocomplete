<?php
/**
 * Core address book data handler.
 *
 * Manages reading, writing, and sanitizing address entries stored in user meta
 * under the key `_fc_pro_address_book`, which is compatible with Fluid Addressbook.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

defined( 'ABSPATH' ) || exit;

class WCABA_Address_Book {

    /**
     * Singleton instance.
     *
     * @var self|null
     */
    private static ?self $instance = null;

    /**
     * User meta key used to store address book entries.
     *
     * @var string
     */
    const META_KEY = '_fc_pro_address_book';

    /**
     * Ordered list of every field stored per entry.
     *
     * @var string[]
     */
    const FIELDS = [
        'address_id',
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
        'email',
        'address_label',
        'default_shipping',
        'default_billing',
    ];

    /**
     * Fields that are required for every address regardless of country.
     *
     * @var string[]
     */
    const ALWAYS_REQUIRED = [ 'first_name', 'last_name', 'address_1', 'city', 'country' ];

    /**
     * Maximum stored length (characters) per field. Enforced by sanitize_entry()
     * (truncation) and the REST schema (rejection) so a customer cannot bloat
     * their own usermeta row.
     *
     * @var array<string, int>
     */
    const MAX_LENGTHS = [
        'first_name'    => 100,
        'last_name'     => 100,
        'company'       => 100,
        'address_1'     => 150,
        'address_2'     => 150,
        'city'          => 100,
        'state'         => 50,
        'postcode'      => 20,
        'country'       => 2,
        'phone'         => 30,
        'email'         => 100,
        'address_label' => 50,
    ];

    /**
     * Private constructor — use instance().
     */
    private function __construct() {}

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
    // Public API
    // -------------------------------------------------------------------------

    /**
     * Retrieve all address entries for a user, normalised so that every entry
     * has its `address_id` field populated from the outer array key.
     *
     * @param int|null $user_id WordPress user ID; defaults to current user.
     * @return array<int, array<string, mixed>> Keyed by address_id.
     */
    public function get_entries( ?int $user_id = null ): array {
        $user_id = $user_id ?? get_current_user_id();
        if ( ! $user_id ) {
            return [];
        }

        $raw = get_user_meta( $user_id, self::META_KEY, true );
        if ( ! is_array( $raw ) ) {
            return [];
        }

        $entries = [];
        foreach ( $raw as $key => $entry ) {
            if ( ! is_array( $entry ) ) {
                continue;
            }
            // Backfill address_id from outer key if missing or mismatched.
            $entry['address_id'] = (int) ( $entry['address_id'] ?? $key );
            $entries[ (int) $key ] = $this->normalize_entry( $entry );
        }

        return $entries;
    }

    /**
     * Add a new address entry for the user.
     *
     * @param array<string, mixed> $data    Field data (without address_id).
     * @param int|null             $user_id WordPress user ID; defaults to current user.
     * @return array<string, mixed>|false The saved entry on success, false on failure.
     */
    public function add_entry( array $data, ?int $user_id = null ): array|false {
        $user_id = $user_id ?? get_current_user_id();
        if ( ! $user_id ) {
            return false;
        }

        return $this->write_and_sync( $user_id, function ( array $entries ) use ( $data ): array {
            if ( count( $entries ) >= $this->get_limit() ) {
                return [ null, false ];
            }

            $attempts = 0;
            do {
                $id = wp_rand( 10000, 99999 );
                if ( ++$attempts > 100 ) {
                    return [ null, false ]; // ID space exhausted
                }
            } while ( isset( $entries[ $id ] ) );

            $data['address_id'] = $id;
            $entry   = $this->sanitize_entry( $data );
            $entries = $this->clear_conflicting_defaults( $entries, $entry, null );
            $entries[ $id ] = $entry;

            return [ $entries, $entry ];
        } );
    }

    /**
     * Update an existing address entry.
     *
     * @param array<string, mixed> $data    Must contain `address_id`.
     * @param int|null             $user_id WordPress user ID; defaults to current user.
     * @return array<string, mixed>|false The updated entry on success, false on failure.
     */
    public function update_entry( array $data, ?int $user_id = null ): array|false {
        $user_id = $user_id ?? get_current_user_id();
        if ( ! $user_id || empty( $data['address_id'] ) ) {
            return false;
        }

        return $this->write_and_sync( $user_id, function ( array $entries ) use ( $data ): array {
            $id = (int) $data['address_id'];
            if ( ! isset( $entries[ $id ] ) ) {
                return [ null, false ]; // null entries = skip write
            }

            $entry   = $this->sanitize_entry( array_merge( $entries[ $id ], $data ) );
            $entries = $this->clear_conflicting_defaults( $entries, $entry, $id );
            $entries[ $id ] = $entry;

            return [ $entries, $entry ];
        } );
    }

    /**
     * Delete an address entry.
     *
     * @param int      $address_id The address_id to remove.
     * @param int|null $user_id    WordPress user ID; defaults to current user.
     * @return bool True on success, false if entry was not found.
     */
    public function delete_entry( int $address_id, ?int $user_id = null ): bool {
        $user_id = $user_id ?? get_current_user_id();
        if ( ! $user_id ) {
            return false;
        }

        return $this->write_and_sync( $user_id, function ( array $entries ) use ( $address_id ): array {
            if ( ! isset( $entries[ $address_id ] ) ) {
                return [ null, false ];
            }
            unset( $entries[ $address_id ] );
            return [ $entries, true ];
        } );
    }

    /**
     * Return the address_id of the default address for a given type.
     *
     * @param string   $type    'shipping' or 'billing'.
     * @param int|null $user_id WordPress user ID; defaults to current user.
     * @return int|null address_id or null if no default is set.
     */
    public function get_default_id( string $type, ?int $user_id = null ): ?int {
        $user_id = $user_id ?? get_current_user_id();
        $entries = $this->get_entries( $user_id );
        $field   = "default_{$type}";

        foreach ( $entries as $entry ) {
            if ( ! empty( $entry[ $field ] ) ) {
                return (int) $entry['address_id'];
            }
        }

        return null;
    }

    /**
     * Maximum number of saved addresses per user.
     */
    public function get_limit(): int {
        /**
         * Maximum number of saved addresses per user.
         *
         * @param int $limit Default 100.
         */
        return (int) apply_filters( 'wcaba_address_book_limit', 100 );
    }

    /**
     * Fields that must be non-empty for an address in the given country.
     *
     * Mirrors WooCommerce: postcode is required unless the country's locale says
     * otherwise (or hides it), and phone follows the store's checkout phone
     * setting ('required' by default).
     *
     * @param string      $country       ISO country code ('' when unknown).
     * @param array<string, array<string, array<string, mixed>>>|null $locale Country locale map; defaults to WC's.
     * @param string|null $phone_setting 'required'|'optional'|'hidden'; defaults to the WC option.
     * @param array<string, string>|null $states State map for $country; defaults to WC's.
     * @return string[]
     */
    public function get_required_fields( string $country, ?array $locale = null, ?string $phone_setting = null, ?array $states = null ): array {
        if ( null === $locale ) {
            $locale = function_exists( 'WC' ) && WC()->countries ? WC()->countries->get_country_locale() : [];
        }
        if ( null === $phone_setting ) {
            $phone_setting = (string) get_option( 'woocommerce_checkout_phone_field', 'required' );
        }

        if ( null === $states ) {
            // get_states() returns false (not []) for countries without a state list; `(array) false` would be [false].
            $states = function_exists( 'WC' ) && WC()->countries ? ( WC()->countries->get_states( $country ) ?: [] ) : [];
        }

        $required = self::ALWAYS_REQUIRED;

        $postcode = $locale[ $country ]['postcode'] ?? [];
        if ( ( $postcode['required'] ?? true ) && empty( $postcode['hidden'] ) ) {
            $required[] = 'postcode';
        }

        // State: the locale decides when it says so, otherwise it is required
        // exactly when the country defines subdivisions. Mirrors isIncomplete()
        // in AddressBookSelector.jsx so an address that saves never shows as
        // "Incomplete" at checkout.
        $state_loc = $locale[ $country ]['state'] ?? [];
        $state_req = isset( $state_loc['required'] ) && is_bool( $state_loc['required'] )
            ? $state_loc['required']
            : ! empty( $states );
        if ( $state_req && empty( $state_loc['hidden'] ) ) {
            $required[] = 'state';
        }

        if ( 'required' === $phone_setting ) {
            $required[] = 'phone';
        }

        return $required;
    }

    /**
     * Validate country and state values against WooCommerce's lists.
     *
     * Blank values are not an error here (required-ness is get_required_fields()'s
     * job). Only fields present in $data are checked.
     *
     * @param array<string, mixed> $data      Raw entry data (may be partial).
     * @param string|null          $country   Country to check state against when
     *                                        $data has no country (update case).
     * @param array<string, string>|null $countries Valid country map; defaults to WC's.
     * @param array<string, string>|null $states State map for the effective country; defaults to WC's.
     * @return string|null Name of the first invalid field, or null when valid.
     */
    public function validate_values( array $data, ?string $country = null, ?array $countries = null, ?array $states = null ): ?string {
        $has_wc = function_exists( 'WC' ) && WC()->countries;

        $new_country = isset( $data['country'] ) && is_scalar( $data['country'] ) ? trim( (string) $data['country'] ) : null;
        if ( null !== $new_country && '' !== $new_country ) {
            if ( null === $countries ) {
                $countries = $has_wc ? (array) WC()->countries->get_countries() : [];
            }
            // No country list available (WC not loaded): nothing to check against.
            if ( ! empty( $countries ) && ! isset( $countries[ $new_country ] ) ) {
                return 'country';
            }
        }

        $state = isset( $data['state'] ) && is_scalar( $data['state'] ) ? trim( (string) $data['state'] ) : '';
        if ( '' !== $state ) {
            $effective = $new_country ?? $country ?? '';
            if ( null === $states ) {
                $states = $has_wc ? ( WC()->countries->get_states( $effective ) ?: [] ) : [];
            }
            // Countries without a state list accept free text.
            if ( ! empty( $states ) && ! isset( $states[ $state ] ) ) {
                return 'state';
            }
        }

        return null;
    }

    /**
     * Keep WooCommerce's own customer addresses in step with the default addresses.
     *
     * WooCommerce pre-fills checkout, the admin "load address" buttons, emails and
     * other plugins from the customer's `billing_*` / `shipping_*` meta. Without
     * this, a default chosen in the address book is ignored for any customer who
     * has ordered before (checkout hydrates the older meta instead).
     *
     * Rules: only a type that has a default address is written; nothing is ever
     * blanked (deleting a default leaves WC's meta as it was); phone and email are
     * only copied when non-empty so an optional field can't erase WC's value.
     * Opt out with the `wcaba_sync_wc_customer` filter. Failures are swallowed:
     * the address book save has already succeeded and must not be reported failed.
     *
     * @param int $user_id User whose address book just changed.
     */
    public function sync_wc_customer_defaults( int $user_id ): void {
        if ( ! class_exists( 'WC_Customer' ) || ! apply_filters( 'wcaba_sync_wc_customer', true, $user_id ) ) {
            return;
        }

        try {
            $entries  = $this->get_entries( $user_id );
            $props    = [];
            $optional = [ 'phone', 'email' ];

            foreach ( [ 'billing', 'shipping' ] as $type ) {
                $default_id = $this->get_default_id( $type, $user_id );
                if ( null === $default_id || ! isset( $entries[ $default_id ] ) ) {
                    continue;
                }
                $entry = $entries[ $default_id ];

                foreach ( [ 'first_name', 'last_name', 'company', 'address_1', 'address_2', 'city', 'state', 'postcode', 'country', 'phone', 'email' ] as $field ) {
                    // WC has no shipping email.
                    if ( 'shipping' === $type && 'email' === $field ) {
                        continue;
                    }
                    if ( in_array( $field, $optional, true ) && '' === (string) $entry[ $field ] ) {
                        continue;
                    }
                    $props[ "{$type}_{$field}" ] = (string) $entry[ $field ];
                }
            }

            if ( $props ) {
                $customer = new WC_Customer( $user_id );
                $customer->set_props( $props );
                $customer->save(); // Only changed props are written.
            }
        } catch ( \Throwable $e ) {
            // Never let a sync problem fail (or white-screen) an address book save.
            if ( function_exists( 'wc_get_logger' ) ) {
                wc_get_logger()->warning( 'WCABA: could not sync WC customer addresses: ' . $e->getMessage(), [ 'source' => 'wcaba' ] );
            }
        }
    }

    /**
     * Run a locked read-modify-write and, if it succeeded, sync WC's customer addresses.
     *
     * @param int      $user_id User to write for.
     * @param callable $mutate  See locked_rw().
     * @return mixed Whatever locked_rw() returned.
     */
    private function write_and_sync( int $user_id, callable $mutate ): mixed {
        $result = $this->locked_rw( $user_id, $mutate );
        // locked_rw() returns false on lock/write failure or "nothing to do".
        if ( false !== $result ) {
            $this->sync_wc_customer_defaults( $user_id );
        }
        return $result;
    }

    /**
     * Tell page caches (host/CDN/plugins) not to store the current response.
     *
     * Used on pages that inline a user's saved addresses and REST nonce.
     */
    public static function prevent_page_caching(): void {
        foreach ( [ 'DONOTCACHEPAGE', 'DONOTCACHEOBJECT', 'DONOTCACHEDB' ] as $const ) {
            if ( ! defined( $const ) ) {
                define( $const, true );
            }
        }
        if ( ! headers_sent() ) {
            nocache_headers();
        }
    }

    // -------------------------------------------------------------------------
    // Internal helpers
    // -------------------------------------------------------------------------

    /**
     * Sanitize a raw entry array, enforcing the exact field set.
     *
     * @param array<string, mixed> $data Raw entry data.
     * @return array<string, mixed> Sanitized entry keyed by self::FIELDS.
     */
    public function sanitize_entry( array $data ): array {
        $entry = [];

        foreach ( self::FIELDS as $field ) {
            $value = $data[ $field ] ?? '';

            // Non-scalar input (e.g. field[]=x) would stringify to "Array".
            if ( ! is_scalar( $value ) ) {
                $value = '';
            }

            switch ( $field ) {
                case 'address_id':
                    $entry[ $field ] = (int) $value;
                    break;

                case 'email':
                    $entry[ $field ] = mb_substr( sanitize_email( (string) $value ), 0, self::MAX_LENGTHS['email'] );
                    break;

                case 'default_shipping':
                case 'default_billing':
                    $entry[ $field ] = $value ? 1 : 0;
                    break;

                default:
                    $entry[ $field ] = mb_substr(
                        sanitize_text_field( (string) $value ),
                        0,
                        self::MAX_LENGTHS[ $field ]
                    );
                    break;
            }
        }

        return $entry;
    }

    /**
     * Fill in any missing fields with empty/default values.
     *
     * @param array<string, mixed> $entry Raw entry.
     * @return array<string, mixed> Entry with all fields present.
     */
    private function normalize_entry( array $entry ): array {
        foreach ( self::FIELDS as $field ) {
            if ( ! array_key_exists( $field, $entry ) ) {
                $entry[ $field ] = in_array( $field, [ 'default_shipping', 'default_billing' ], true ) ? 0 : '';
            }
        }
        return $entry;
    }

    /**
     * When an entry enables a default flag, unset that flag on all other entries.
     *
     * @param array<int, array<string, mixed>> $entries     All entries.
     * @param array<string, mixed>             $new_entry   The entry being saved.
     * @param int|null                         $skip_id     address_id to skip (the new entry itself).
     * @return array<int, array<string, mixed>> Updated entries.
     */
    private function clear_conflicting_defaults(
        array $entries,
        array $new_entry,
        ?int  $skip_id
    ): array {
        foreach ( [ 'default_shipping', 'default_billing' ] as $flag ) {
            if ( empty( $new_entry[ $flag ] ) ) {
                continue;
            }
            foreach ( $entries as $id => &$entry ) {
                if ( $skip_id !== null && $id === $skip_id ) {
                    continue;
                }
                $entry[ $flag ] = 0;
            }
            unset( $entry );
        }
        return $entries;
    }

    /**
     * Execute a read-modify-write inside a DB transaction with a row lock.
     *
     * Prevents lost-update races when concurrent tabs, REST calls, or other
     * plugins (e.g. Fluid Checkout Pro) read and write `_fc_pro_address_book`
     * at the same time.
     *
     * A MySQL advisory lock (GET_LOCK) is acquired first so that concurrent
     * first-inserts — which have no existing row for SELECT…FOR UPDATE to
     * latch onto — are also serialised correctly.
     *
     * The callable receives the current entries array and must return:
     *   [ array|null $new_entries, mixed $return_value ]
     * Returning null for $new_entries skips the write (entry not found, etc.).
     *
     * @param int      $user_id User to lock for.
     * @param callable $mutate  fn( array $entries ): array{ 0: array|null, 1: mixed }
     * @return mixed Whatever the callable put in position 1, or false on lock/write failure.
     */
    private function locked_rw( int $user_id, callable $mutate ): mixed {
        global $wpdb;

        // Direct queries are deliberate here: GET_LOCK / START TRANSACTION / SELECT ...
        // FOR UPDATE must bypass the object cache and run on this connection to make
        // the read-modify-write atomic. The actual write goes through the meta API.
        // phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

        // Advisory lock serialises concurrent writes for this user even when no
        // meta row exists yet (SELECT … FOR UPDATE is a no-op on a missing row).
        $lock_name = 'wcaba_addrbook_' . $user_id;
        $acquired  = '1' === (string) $wpdb->get_var(
            $wpdb->prepare( 'SELECT GET_LOCK(%s, 5)', $lock_name )
        );
        if ( ! $acquired ) {
            return false;
        }

        $committed = false;

        try {
            $wpdb->query( 'START TRANSACTION' );

            // Read the current value straight from the DB (bypassing the object
            // cache) and take a row lock on it. If duplicate rows exist, use the
            // lowest umeta_id: that is the one get_user_meta() returns, and the
            // only one we write to (the advisory lock covers the no-row case).
            $row = $wpdb->get_row( $wpdb->prepare(
                "SELECT umeta_id, meta_value FROM {$wpdb->usermeta}
                  WHERE user_id = %d AND meta_key = %s
                  ORDER BY umeta_id ASC LIMIT 1
                  FOR UPDATE",
                $user_id,
                self::META_KEY
            ) );
            $meta_id    = $row ? (int) $row->umeta_id : 0;
            $serialized = $row ? $row->meta_value : null;

            // Unserialize with allowed_classes disabled: the row should only
            // ever contain arrays, and this blocks PHP object injection if a
            // crafted serialized object ever lands in the meta value.
            $raw = [];
            if ( is_string( $serialized ) && '' !== trim( $serialized ) ) {
                $raw = is_serialized( $serialized )
                    ? unserialize( trim( $serialized ), [ 'allowed_classes' => false ] ) // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_unserialize
                    : false;
                if ( ! is_array( $raw ) ) {
                    // Corrupt or foreign value: refuse to overwrite it rather than
                    // silently replacing the customer's data with an empty book.
                    return false;
                }
            }
            $entries = [];
            foreach ( $raw as $key => $entry ) {
                if ( is_array( $entry ) ) {
                    $entry['address_id']   = (int) ( $entry['address_id'] ?? $key );
                    $entries[ (int) $key ] = $this->normalize_entry( $entry );
                }
            }

            // Run the caller's mutation.
            [ $new_entries, $return_value ] = $mutate( $entries );

            // Write back only when the mutation produced a new state.
            //
            // Written through the meta API (not raw $wpdb) so
            // added_/updated_user_meta hooks fire for anything listening (Fluid
            // Checkout, sync plugins) and core manages its own caches. We are
            // still inside our transaction and advisory lock on the same
            // connection, so the write stays atomic with the read above.
            if ( $new_entries !== null ) {
                if ( $meta_id > 0 ) {
                    // update_metadata_by_mid() returns false when nothing changed,
                    // which is success for us, so skip identical values up front.
                    // It does not unslash, so the array is passed as-is.
                    $ok = maybe_serialize( $new_entries ) === $serialized
                        || true === update_metadata_by_mid( 'user', $meta_id, $new_entries );
                } else {
                    // add_user_meta() unslashes its value (core quirk): pre-slash it.
                    $ok = (bool) add_user_meta( $user_id, self::META_KEY, wp_slash( $new_entries ), true );
                }

                if ( ! $ok ) {
                    // Write failed; the finally block will ROLLBACK.
                    return false;
                }
            }

            $wpdb->query( 'COMMIT' );
            $committed = true;

            return $return_value;

        } finally {
            if ( ! $committed ) {
                $wpdb->query( 'ROLLBACK' );
            }
            $wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $lock_name ) );
            // Bust the WP object cache so the next get_user_meta() sees the new value.
            wp_cache_delete( $user_id, 'user_meta' );
            clean_user_cache( $user_id );
        }
        // phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
    }
}
