<?php
/**
 * My Account "Address Book" tab.
 *
 * Adds a custom endpoint to WooCommerce My Account that lets users manage
 * their saved addresses and provides a PHP-rendered form interface.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

defined( 'ABSPATH' ) || exit;

class WCABA_My_Account {

    /**
     * Singleton instance.
     *
     * @var self|null
     */
    private static ?self $instance = null;

    /**
     * My Account endpoint slug.
     *
     * @var string
     */
    const ENDPOINT = 'address-book';

    /**
     * Input from a save that failed validation, kept ONLY for the rest of the
     * current request so the re-rendered form shows what the customer typed.
     *
     * Deliberately never persisted (no transient, option, session or cookie): it is
     * personal data, and storing it server-side would leave it in the database for
     * a while and, before CR-026/CR-029, was reachable by a forged request. This is
     * WooCommerce's own pattern for its address forms: on a validation error show the
     * notice and render the same response instead of redirecting.
     *
     * @var array{address_id: int, fields: array<string, mixed>}|null
     */
    private ?array $submitted_input = null;

    /**
     * Private constructor — use instance().
     */
    private function __construct() {
        add_action( 'init',                                          [ $this, 'add_endpoint' ] );
        add_filter( 'query_vars',                                    [ $this, 'add_query_vars' ] );
        add_filter( 'woocommerce_account_menu_items',                [ $this, 'add_menu_item' ] );
        add_action( 'woocommerce_account_' . self::ENDPOINT . '_endpoint', [ $this, 'render_content' ] );
        // Redirect WC's built-in "edit-address" endpoint to our address book so
        // bookmarks and third-party links to /my-account/edit-address/ don't land
        // on a WC inline form that bypasses the address book entirely. Done on
        // template_redirect, before any output, so the redirect header can still be sent.
        add_action( 'template_redirect',                             [ $this, 'maybe_redirect_legacy_address_page' ] );
        add_action( 'template_redirect',                             [ $this, 'handle_form_submission' ] );
        add_action( 'wp_enqueue_scripts',                            [ $this, 'enqueue_assets' ], 20 );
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
    // Endpoint & menu
    // -------------------------------------------------------------------------

    /**
     * Register the rewrite endpoint.
     */
    public function add_endpoint(): void {
        add_rewrite_endpoint( self::ENDPOINT, EP_ROOT | EP_PAGES );
    }

    /**
     * Register the endpoint query var.
     *
     * @param string[] $vars
     * @return string[]
     */
    public function add_query_vars( array $vars ): array {
        $vars[] = self::ENDPOINT;
        return $vars;
    }

    /**
     * Insert "Address Book" after the default "Addresses" menu item.
     *
     * @param array<string, string> $items
     * @return array<string, string>
     */
    public function add_menu_item( array $items ): array {
        // Remove the default WooCommerce "Addresses" item — our Address Book replaces it.
        unset( $items['edit-address'] );

        $new_items = [];
        $inserted  = false;

        // Insert "Address Book" after "orders".
        foreach ( $items as $key => $label ) {
            $new_items[ $key ] = $label;
            if ( 'orders' === $key && ! $inserted ) {
                $new_items[ self::ENDPOINT ] = __( 'Address Book', 'woocommerce-addressbook-autocomplete' );
                $inserted = true;
            }
        }

        if ( ! $inserted ) {
            $new_items[ self::ENDPOINT ] = __( 'Address Book', 'woocommerce-addressbook-autocomplete' );
        }

        return $new_items;
    }

    // -------------------------------------------------------------------------
    // Rendering
    // -------------------------------------------------------------------------

    /**
     * Forward /my-account/edit-address/ (and /billing/, /shipping/) to the address book.
     *
     * Runs on `template_redirect` so no output has started. Logged-out visitors
     * are left alone: they get WC's login form, and its own redirect flow.
     */
    public function maybe_redirect_legacy_address_page(): void {
        if ( is_user_logged_in() && is_wc_endpoint_url( 'edit-address' ) ) {
            $this->redirect_legacy_address_page();
        }
    }

    /**
     * Redirect to our address book.
     */
    public function redirect_legacy_address_page(): void {
        // 302 (not 301): permanent redirects are cached by browsers and would
        // keep pointing at /address-book/ even after the plugin is deactivated.
        wp_safe_redirect( wc_get_account_endpoint_url( self::ENDPOINT ), 302 );
        exit;
    }

    /**
     * Render the address book page content.
     */
    public function render_content(): void {
        $addresses = WCABA_Address_Book::instance()->get_entries();

        // Sort: default_shipping first, then default_billing, then the rest.
        uasort( $addresses, static function ( array $a, array $b ): int {
            $score_a = ( ! empty( $a['default_shipping'] ) ? 2 : 0 )
                     + ( ! empty( $a['default_billing'] )  ? 1 : 0 );
            $score_b = ( ! empty( $b['default_shipping'] ) ? 2 : 0 )
                     + ( ! empty( $b['default_billing'] )  ? 1 : 0 );
            return $score_b <=> $score_a;
        } );

        // Repopulate the form with the input of a save that just failed validation
        // (set earlier in THIS request by handle_form_submission(); never stored).
        $submitted = $this->submitted_input;
        // Defence in depth: the template mints an edit nonce for the submitted address
        // id, so it must only ever be an id this customer owns. Anything else is treated
        // as "add new".
        if ( is_array( $submitted ) ) {
            $submitted_id = (int) ( $submitted['address_id'] ?? 0 );
            if ( $submitted_id > 0 && ! isset( $addresses[ $submitted_id ] ) ) {
                $submitted['address_id'] = 0;
            }
        }

        wc_get_template(
            'myaccount/address-book.php',
            [
                'addresses' => $addresses,
                'submitted' => is_array( $submitted ) ? $submitted : null,
            ],
            '',
            WCABA_PLUGIN_PATH . 'templates/'
        );
    }

    /**
     * Remember a failed save's input for this request only (see $submitted_input).
     *
     * @param int                  $address_id 0 for a new address, the edited ID otherwise.
     * @param array<string, mixed> $fields     Sanitized submitted field values.
     */
    private function keep_input_for_rerender( int $address_id, array $fields ): void {
        $this->submitted_input = [ 'address_id' => $address_id, 'fields' => $fields ];
    }

    // -------------------------------------------------------------------------
    // Form handling
    // -------------------------------------------------------------------------

    /**
     * Process form submissions on the address book page.
     */
    public function handle_form_submission(): void {
        // Only act when our own form data is present.
        // Sanitize before comparing to avoid any bypasses from unsanitized values.
        $action     = sanitize_key( wp_unslash( $_POST['wcaba_action'] ?? '' ) );
        $has_save   = ( 'save_address'   === $action );
        $has_delete = ( 'delete_address' === $action );

        if ( ! $has_save && ! $has_delete ) {
            return;
        }

        if ( ! is_user_logged_in() ) {
            return;
        }

        // --- Save (add or update) ---
        if ( 'save_address' === $action ) {
            $address_id   = isset( $_POST['address_id'] ) ? (int) $_POST['address_id'] : 0;
            $nonce_action = $address_id > 0 ? 'wcaba_save_address_' . $address_id : 'wcaba_save_address';

            // Authenticate FIRST. Nothing derived from this request may be stored or
            // acted on before the nonce is verified: a forged cross-site POST used to
            // get its values kept here and echoed back into a pre-filled edit form
            // carrying a valid nonce (CR-026). So nothing is kept on this path; the
            // customer just retries from a fresh page.
            if ( ! isset( $_POST['_nonce'] ) || ! wp_verify_nonce( sanitize_text_field( wp_unslash( $_POST['_nonce'] ) ), $nonce_action ) ) {
                wc_add_notice( __( 'Security check failed. Please reload the page and try again.', 'woocommerce-addressbook-autocomplete' ), 'error' );
                wp_safe_redirect( wc_get_account_endpoint_url( self::ENDPOINT ) );
                exit;
            }

            $book = WCABA_Address_Book::instance();

            // Build raw data from POST (now authenticated; on a validation failure it is
            // re-rendered into the form for this response only, never stored).
            // Ignore array-valued input (field[]=x) rather than stringifying
            // it; sanitize_entry() applies the per-field sanitizer later.
            $raw = [];
            foreach ( WCABA_Address_Book::FIELDS as $field ) {
                if ( 'address_id' === $field ) continue;
                $raw[ $field ] = isset( $_POST[ $field ] ) && is_scalar( $_POST[ $field ] )
                    ? sanitize_text_field( wp_unslash( (string) $_POST[ $field ] ) )
                    : '';
            }

            // Server-side validation of required fields (postcode/phone depend on country and store settings).
            foreach ( $book->get_required_fields( trim( $raw['country'] ) ) as $req_field ) {
                if ( '' === trim( $raw[ $req_field ] ) ) {
                    $this->keep_input_for_rerender( $address_id, $raw );
                    wc_add_notice(
                        __( 'Please fill in all required fields.', 'woocommerce-addressbook-autocomplete' ),
                        'error'
                    );
                    return; // Re-render this response with the form filled in; no redirect, nothing stored.
                }
            }

            // A provided email must be a valid address (mirrors the REST
            // schema's format: email check; blank stays optional).
            if ( '' !== trim( $raw['email'] ) && ! is_email( $raw['email'] ) ) {
                $this->keep_input_for_rerender( $address_id, $raw );
                wc_add_notice( __( 'Please enter a valid email address.', 'woocommerce-addressbook-autocomplete' ), 'error' );
                return;
            }

            // Country/state must be values WooCommerce knows (state checked against
            // the submitted country).
            $existing_country = $address_id > 0 ? (string) ( $book->get_entries()[ $address_id ]['country'] ?? '' ) : '';
            if ( null !== $book->validate_values( $raw, $existing_country ) ) {
                $this->keep_input_for_rerender( $address_id, $raw );
                wc_add_notice( __( 'Please choose a valid country and state.', 'woocommerce-addressbook-autocomplete' ), 'error' );
                return;
            }

            if ( $address_id > 0 ) {
                $raw['address_id'] = $address_id;
                $result = $book->update_entry( $raw );
            } else {
                $result = $book->add_entry( $raw );
            }

            if ( false === $result ) {
                $this->keep_input_for_rerender( $address_id, $raw );
                wc_add_notice( __( 'Could not save address. Please try again.', 'woocommerce-addressbook-autocomplete' ), 'error' );
                return;
            }

            wc_add_notice( __( 'Address saved successfully.', 'woocommerce-addressbook-autocomplete' ), 'success' );

            wp_safe_redirect( wc_get_account_endpoint_url( self::ENDPOINT ) );
            exit;
        }

        // --- Delete ---
        if ( $has_delete ) {
            $id    = isset( $_POST['address_id'] ) ? (int) $_POST['address_id'] : 0;
            $nonce = sanitize_text_field( wp_unslash( $_POST['_nonce'] ?? '' ) );

            if ( ! $id || ! wp_verify_nonce( $nonce, 'wcaba_delete_' . $id ) ) {
                wc_add_notice( __( 'Security check failed.', 'woocommerce-addressbook-autocomplete' ), 'error' );
                wp_safe_redirect( wc_get_account_endpoint_url( self::ENDPOINT ) );
                exit;
            }

            // Verify this address belongs to the current user before deleting.
            $entries = WCABA_Address_Book::instance()->get_entries();
            if ( ! isset( $entries[ $id ] ) ) {
                wc_add_notice( __( 'Address not found.', 'woocommerce-addressbook-autocomplete' ), 'error' );
                wp_safe_redirect( wc_get_account_endpoint_url( self::ENDPOINT ) );
                exit;
            }

            $deleted = WCABA_Address_Book::instance()->delete_entry( $id );

            if ( $deleted ) {
                wc_add_notice( __( 'Address deleted.', 'woocommerce-addressbook-autocomplete' ), 'success' );
            } else {
                wc_add_notice( __( 'Could not delete address.', 'woocommerce-addressbook-autocomplete' ), 'error' );
            }

            wp_safe_redirect( wc_get_account_endpoint_url( self::ENDPOINT ) );
            exit;
        }
    }

    // -------------------------------------------------------------------------
    // Assets
    // -------------------------------------------------------------------------

    /**
     * Enqueue assets only on the address book My Account page.
     */
    public function enqueue_assets(): void {
        // is_wc_endpoint_url() can be unreliable during wp_enqueue_scripts;
        // add_rewrite_endpoint sets the query var to '' when the endpoint is active,
        // so we detect it via isset() on the global query vars.
        global $wp_query;
        $on_page = is_wc_endpoint_url( self::ENDPOINT )
            || ( is_account_page() && isset( $wp_query->query_vars[ self::ENDPOINT ] ) );

        if ( ! $on_page ) {
            return;
        }

        // Nothing to manage (and no point loading Google Maps, which is billed per
        // load) for logged-out visitors: WC shows the login form on this endpoint.
        if ( ! is_user_logged_in() ) {
            return;
        }

        // Per-user page with a REST nonce: never cache it.
        WCABA_Address_Book::prevent_page_caching();

        $google_api_key = get_option( 'wcaba_google_maps_api_key', '' );
        $has_google     = ! empty( $google_api_key );

        if ( $has_google ) {
            wp_enqueue_script(
                'wcaba-google-places',
                'https://maps.googleapis.com/maps/api/js?key=' . rawurlencode( $google_api_key ) . '&libraries=places&loading=async',
                [],
                null, // phpcs:ignore WordPress.WP.EnqueuedResourceParameters.MissingVersion
                true
            );
        }

        // My Account CSS.
        wp_enqueue_style(
            'wcaba-my-account',
            WCABA_PLUGIN_URL . 'assets/css/my-account.css',
            [],
            WCABA_VERSION
        );

        // Without a compiled build (`npm run build` not run yet) there is no
        // script to enqueue: skip it and its data rather than 404ing on
        // build/my-account.js. The static CSS above and the server-rendered
        // form keep working standalone.
        if ( ! file_exists( WCABA_PLUGIN_PATH . 'build/my-account.js' ) ) {
            return;
        }

        // My Account JS.
        $asset_file = WCABA_PLUGIN_PATH . 'build/my-account.asset.php';
        $asset      = file_exists( $asset_file )
            ? require $asset_file
            : [ 'dependencies' => [], 'version' => WCABA_VERSION ];

        wp_enqueue_script(
            'wcaba-my-account',
            WCABA_PLUGIN_URL . 'build/my-account.js',
            $asset['dependencies'],
            $asset['version'],
            true
        );

        $user_id      = get_current_user_id();
        $user         = get_userdata( $user_id );
        $user_defaults = [
            'first_name' => get_user_meta( $user_id, 'billing_first_name', true ) ?: ( $user->first_name ?? '' ),
            'last_name'  => get_user_meta( $user_id, 'billing_last_name',  true ) ?: ( $user->last_name  ?? '' ),
            'email'      => get_user_meta( $user_id, 'billing_email',      true ) ?: ( $user->user_email ?? '' ),
            'phone'      => get_user_meta( $user_id, 'billing_phone',      true ) ?: '',
        ];

        wp_localize_script(
            'wcaba-my-account',
            'wcaba_account_params',
            [
                'nonce'             => wp_create_nonce( 'wp_rest' ),
                'rest_url'          => rest_url( 'wc-address-book/v1/' ),
                'has_google_places' => $has_google,
                'user_defaults'     => $user_defaults,
                'locale'            => array_intersect_key(
                    WC()->countries->get_country_locale(),
                    WC()->countries->get_allowed_countries()
                ),
                'phone_required'    => 'required' === get_option( 'woocommerce_checkout_phone_field', 'required' ),
                // Match checkout: only countries the store sells to.
                'countries'         => WC()->countries->get_allowed_countries(),
                'states'            => array_intersect_key(
                    ( WC()->countries->get_states() ?: [] ),
                    WC()->countries->get_allowed_countries()
                ),
                'base_country'      => WC()->countries->get_base_country(),
                'i18n'              => [
                    'confirmDelete'  => __( 'Are you sure you want to delete this address?', 'woocommerce-addressbook-autocomplete' ),
                    'editAddress'    => __( 'Edit Address', 'woocommerce-addressbook-autocomplete' ),
                    'addAddress'     => __( 'Add New Address', 'woocommerce-addressbook-autocomplete' ),
                    'cancel'         => __( 'Cancel', 'woocommerce-addressbook-autocomplete' ),
                    'selectState'    => __( '— Select state —', 'woocommerce-addressbook-autocomplete' ),
                ],
            ]
        );
    }
}
