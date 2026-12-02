<?php
/**
 * Handles asset enqueueing for the WooCommerce checkout block.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

defined( 'ABSPATH' ) || exit;

class WCABA_Checkout_Blocks {

    /**
     * Singleton instance.
     *
     * @var self|null
     */
    private static ?self $instance = null;

    /**
     * Cached result of is_block_checkout_page() for the current request.
     *
     * @var bool|null
     */
    private static ?bool $is_block_checkout = null;

    /**
     * Private constructor — use instance().
     */
    private function __construct() {
        add_action( 'wp_enqueue_scripts', [ $this, 'enqueue_assets' ], 20 );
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
    // Asset enqueueing
    // -------------------------------------------------------------------------

    /**
     * Enqueue checkout block scripts and styles.
     *
     * Google Places autocomplete is available to all users (including guests).
     * The address book selector is only rendered for logged-in users.
     */
    public function enqueue_assets(): void {
        if ( ! $this->is_block_checkout_page() ) {
            return;
        }

        // Checkout is never cacheable: logged-in responses inline the user's address
        // book and a REST nonce, and guest ones carry session-specific state.
        WCABA_Address_Book::prevent_page_caching();

        $google_api_key = get_option( 'wcaba_google_maps_api_key', '' );
        $has_google     = ! empty( $google_api_key );

        // Enqueue Google Places API for all checkout visitors (including guests).
        if ( $has_google ) {
            wp_enqueue_script(
                'wcaba-google-places',
                'https://maps.googleapis.com/maps/api/js?key=' . rawurlencode( $google_api_key ) . '&libraries=places&loading=async',
                [],
                null, // phpcs:ignore WordPress.WP.EnqueuedResourceParameters.MissingVersion
                true
            );
        }

        // For guests: attach Places autocomplete inline if a Google key is configured.
        if ( ! is_user_logged_in() ) {
            // WC collapses an address step behind an "Edit" summary card whenever
            // it believes the address is complete, which can leave a guest facing
            // an empty card. Keep the form expanded while the address is unfilled.
            wp_register_script( 'wcaba-guest-expand', false, [ 'wp-data', 'wc-blocks-data-store' ], WCABA_VERSION, true );
            wp_enqueue_script( 'wcaba-guest-expand' );
            wp_add_inline_script( 'wcaba-guest-expand', $this->get_guest_expand_script() );

            if ( $has_google ) {
                wp_add_inline_script( 'wcaba-google-places', $this->get_guest_places_script() );
            }
            return;
        }

        // Without a compiled build (`npm run build` not run yet) there is no
        // script to enqueue: bail out rather than 404ing on build/checkout.js
        // and localizing data onto a missing handle. Google Places above keeps
        // working standalone.
        if ( ! file_exists( WCABA_PLUGIN_PATH . 'build/checkout.js' ) ) {
            return;
        }

        // Load JS asset file for dependency/version info.
        $asset_file = WCABA_PLUGIN_PATH . 'build/checkout.asset.php';
        $asset      = file_exists( $asset_file )
            ? require $asset_file
            : [ 'dependencies' => [ 'wp-element', 'wp-data', 'wc-blocks-data-store' ], 'version' => WCABA_VERSION ];

        wp_enqueue_script(
            'wcaba-checkout',
            WCABA_PLUGIN_URL . 'build/checkout.js',
            $asset['dependencies'],
            $asset['version'],
            true
        );

        // Inline stylesheet.
        $css_path = WCABA_PLUGIN_PATH . 'build/style-checkout.css';
        if ( file_exists( $css_path ) ) {
            wp_enqueue_style(
                'wcaba-checkout-style',
                WCABA_PLUGIN_URL . 'build/style-checkout.css',
                [],
                $asset['version']
            );
        }

        // Build localized data.
        //
        // The customer's saved addresses (names, phones, emails, street addresses)
        // are intentionally NOT included here: this HTML can end up in a page cache
        // if a host/CDN ignores our no-cache signals, and would then be served to
        // other visitors. checkout.js fetches them from GET /wc-address-book/v1/addresses,
        // which is sent `Cache-Control: no-store` and `Vary: Cookie`.
        wp_localize_script(
            'wcaba-checkout',
            'wcaba_checkout_params',
            [
                'rest_url'            => rest_url( 'wc-address-book/v1/' ),
                'nonce'               => wp_create_nonce( 'wp_rest' ),
                'has_google_places'   => $has_google,
                // Only countries the store actually sells to — the full list with
                // every country's states is a large inline payload on checkout.
                'countries'           => WC()->countries->get_allowed_countries(),
                'states'              => array_intersect_key(
                    ( WC()->countries->get_states() ?: [] ),
                    WC()->countries->get_allowed_countries()
                ),
                // Per-country field requirements (which fields are mandatory, e.g.
                // postcode/state) so the completeness check matches WC and never
                // blocks a valid address for a country that doesn't need them.
                'locale'              => array_intersect_key(
                    WC()->countries->get_country_locale(),
                    WC()->countries->get_allowed_countries()
                ),
                'phone_required'      => 'required' === get_option( 'woocommerce_checkout_phone_field', 'required' ),
                'base_country'        => WC()->countries->get_base_country(),
                'i18n'                => [
                    'billingAddressLabel'  => __( 'Billing address', 'woocommerce-addressbook-autocomplete' ),
                    'shippingAddressLabel' => __( 'Shipping address', 'woocommerce-addressbook-autocomplete' ),
                    'selectAddress'       => __( 'Select a saved address', 'woocommerce-addressbook-autocomplete' ),
                    'addNew'              => __( 'Add new address', 'woocommerce-addressbook-autocomplete' ),
                    'defaultShipping'     => __( 'Default shipping', 'woocommerce-addressbook-autocomplete' ),
                    'defaultBilling'      => __( 'Default billing', 'woocommerce-addressbook-autocomplete' ),
                    'selected'            => __( 'Selected', 'woocommerce-addressbook-autocomplete' ),
                    'loading'             => __( 'Applying address…', 'woocommerce-addressbook-autocomplete' ),
                    'errorApplying'       => __( 'Could not apply address. Please try again.', 'woocommerce-addressbook-autocomplete' ),
                    // Modal strings
                    'editAddress'         => __( 'Edit Address', 'woocommerce-addressbook-autocomplete' ),
                    'editAddressAriaLabel' => __( 'Edit this address', 'woocommerce-addressbook-autocomplete' ),
                    'close'               => __( 'Close', 'woocommerce-addressbook-autocomplete' ),
                    'save'                => __( 'Save Address', 'woocommerce-addressbook-autocomplete' ),
                    'saving'              => __( 'Saving…', 'woocommerce-addressbook-autocomplete' ),
                    'cancel'              => __( 'Cancel', 'woocommerce-addressbook-autocomplete' ),
                    'errorSaving'         => __( 'Could not save address. Please try again.', 'woocommerce-addressbook-autocomplete' ),
                    'addressLabel'        => __( 'Address Label', 'woocommerce-addressbook-autocomplete' ),
                    'addressLabelHint'    => __( 'e.g. Home, Work', 'woocommerce-addressbook-autocomplete' ),
                    'firstName'           => __( 'First Name', 'woocommerce-addressbook-autocomplete' ),
                    'lastName'            => __( 'Last Name', 'woocommerce-addressbook-autocomplete' ),
                    'company'             => __( 'Company', 'woocommerce-addressbook-autocomplete' ),
                    'address1'            => __( 'Street Address', 'woocommerce-addressbook-autocomplete' ),
                    'address2'            => __( 'Apartment, suite, etc.', 'woocommerce-addressbook-autocomplete' ),
                    'country'             => __( 'Country', 'woocommerce-addressbook-autocomplete' ),
                    'state'               => __( 'State / Province', 'woocommerce-addressbook-autocomplete' ),
                    'selectState'         => __( '— Select state —', 'woocommerce-addressbook-autocomplete' ),
                    'city'                => __( 'City', 'woocommerce-addressbook-autocomplete' ),
                    'postcode'            => __( 'Postcode / ZIP', 'woocommerce-addressbook-autocomplete' ),
                    'phone'               => __( 'Phone', 'woocommerce-addressbook-autocomplete' ),
                    'email'               => __( 'Email', 'woocommerce-addressbook-autocomplete' ),
                    'defaultShippingLabel'    => __( 'Use as default shipping address', 'woocommerce-addressbook-autocomplete' ),
                    'defaultBillingLabel'     => __( 'Use as default billing address', 'woocommerce-addressbook-autocomplete' ),
                    // Incomplete-address badge and blocker
                    'incomplete'              => __( 'Incomplete', 'woocommerce-addressbook-autocomplete' ),
                    'incompleteAddressError'  => __( 'Review this address before completing your order.', 'woocommerce-addressbook-autocomplete' ),
                ],
            ]
        );
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    /**
     * Inline JS for guests that keeps an unfilled address step expanded.
     *
     * WC collapses a step behind its "Edit" summary card when it believes the
     * address is complete; a guest can then face an empty card. Whenever the
     * address has no street or name, the step is switched back to editing.
     * Billing is checked on its own when it isn't copied from shipping, or when
     * the cart needs no shipping (e.g. gift cards: billing is the only step).
     *
     * Tested in src/checkout/__tests__/index.guest-expand.test.js, which runs
     * these exact bytes (heredoc label EXPAND_JS).
     *
     * @return string
     */
    private function get_guest_expand_script(): string {
        return <<<'EXPAND_JS'
(function () {
    if (!window.wp || !window.wp.data) return;
    var data = window.wp.data;

    // Every WooCommerce store function this relies on. If an update renames one,
    // stop and say so once in the console rather than guess (guessing without
    // hasFinishedResolution re-opened complete addresses: NR-027).
    var NEEDS = {
        'wc/store/checkout': ['getEditingShippingAddress', 'getEditingBillingAddress', 'getUseShippingAsBilling'],
        'wc/store/cart': ['getCustomerData', 'getNeedsShipping', 'hasFinishedResolution'],
        'wc/store/checkout#dispatch': ['setEditingShippingAddress', 'setEditingBillingAddress']
    };
    var warned = false;

    function missing(checkout, cart, dispatch) {
        var objs = { 'wc/store/checkout': checkout, 'wc/store/cart': cart, 'wc/store/checkout#dispatch': dispatch };
        var gone = [];
        Object.keys(NEEDS).forEach(function (store) {
            NEEDS[store].forEach(function (fn) {
                if (!objs[store] || typeof objs[store][fn] !== 'function') gone.push(store + '.' + fn);
            });
        });
        return gone;
    }

    function isFilled(a) {
        return !!(a && a.address_1 && (a.first_name || a.last_name));
    }

    function check() {
        var checkout = data.select('wc/store/checkout');
        var cart     = data.select('wc/store/cart');
        var dispatch = data.dispatch('wc/store/checkout');
        var gone     = missing(checkout, cart, dispatch);
        if (gone.length) {
            if (!warned) {
                warned = true;
                console.warn('[wcaba] WooCommerce checkout API changed; guest address expand is off. Missing: ' + gone.join(', '));
            }
            return;
        }
        // Until the cart has loaded, the customer address is the store's empty
        // default: acting then would open a step whose address is complete.
        if (!cart.hasFinishedResolution('getCartData')) return;

        var customer = cart.getCustomerData() || {};
        if (!checkout.getEditingShippingAddress() && !isFilled(customer.shippingAddress)) {
            dispatch.setEditingShippingAddress(true);
        }
        // Without shipping the billing step stands alone, even though
        // useShippingAsBilling may still be true (NR-022).
        var billingCopied = cart.getNeedsShipping() && checkout.getUseShippingAsBilling();
        if (!checkout.getEditingBillingAddress() && !billingCopied && !isFilled(customer.billingAddress)) {
            dispatch.setEditingBillingAddress(true);
        }
    }

    check();
    data.subscribe(check);
})();
EXPAND_JS;
    }

    /**
     * Minimal inline JS that attaches Google Places autocomplete to the
     * address_1 inputs for guest users (no React address book needed).
     *
     * Retries until the Maps API callback has fired (async loading) and until
     * the address inputs exist in the DOM.
     *
     * Tested in src/checkout/__tests__/index.guest-places.test.js, which runs
     * these exact bytes (heredoc label PLACES_JS).
     *
     * @return string
     */
    private function get_guest_places_script(): string {
        // Restrict autocomplete to the store's allowed countries (Google caps this
        // at 5); larger catalogs are left unrestricted rather than silently cutting
        // off valid delivery countries.
        $allowed_counts = count( WC()->countries->get_allowed_countries() );
        $allowed_js = ( $allowed_counts >= 1 && $allowed_counts <= 5 )
            ? 'var WCABA_ALLOWED_COUNTRIES = ' . wp_json_encode( array_keys( WC()->countries->get_allowed_countries() ) ) . ";\n"
            : 'var WCABA_ALLOWED_COUNTRIES = [];' . "\n";

        return $allowed_js . <<<'PLACES_JS'
(function () {
    var TYPES = ['billing', 'shipping'];

    function placesReady() {
        return !!(window.google && window.google.maps && window.google.maps.places);
    }

    function addressInput(addressType) {
        return document.querySelector(
            '.wp-block-woocommerce-checkout-' + addressType + '-address-block input[id$="address_1"]'
        );
    }

    function attach(addressType, attempt) {
        attempt = attempt || 0;

        if (!window.google || !window.google.maps || !window.google.maps.places) {
            if (attempt < 20) setTimeout(function () { attach(addressType, attempt + 1); }, 500);
            return;
        }

        var input = addressInput(addressType);
        if (!input) {
            if (attempt < 20) setTimeout(function () { attach(addressType, attempt + 1); }, 300);
            return;
        }
        if (input.dataset.wcabaPlaces) return;

        var ac;
        if (WCABA_ALLOWED_COUNTRIES.length >= 1) {
            ac = new window.google.maps.places.Autocomplete(input, {
                types: ['address'],
                fields: ['address_components'],
                componentRestrictions: { country: WCABA_ALLOWED_COUNTRIES },
            });
        } else {
            ac = new window.google.maps.places.Autocomplete(input, {
                types: ['address'],
                fields: ['address_components'],
            });
        }

        ac.addListener('place_changed', function () {
            try {
                var place = ac.getPlace();
                if (!place || !Array.isArray(place.address_components)) return;

                // Google files the city under different component types by country
                // and address shape — checking only 'locality' misses it often.
                var CITY_TYPES = ['locality', 'postal_town', 'sublocality', 'sublocality_level_1', 'administrative_area_level_3', 'administrative_area_level_2', 'neighborhood'];

                function first(type, short) {
                    var c = place.address_components.find(function (comp) {
                        return Array.isArray(comp.types) && comp.types.indexOf(type) !== -1;
                    });
                    return c ? (short ? c.short_name : c.long_name) || '' : '';
                }
                // Try each type in priority order so 'locality' wins over 'sublocality'.
                function firstOf(types, short) {
                    for (var i = 0; i < types.length; i++) {
                        var v = first(types[i], short);
                        if (v) return v;
                    }
                    return '';
                }

                var candidate = {
                    address_1: [first('street_number'), first('route')].filter(Boolean).join(' '),
                    city:      firstOf(CITY_TYPES),
                    state:     first('administrative_area_level_1', true),
                    postcode:  first('postal_code'),
                    country:   first('country', true)
                };

                // Only keep fields Google actually returned — an omitted component
                // must never blank a value the customer already typed.
                var addressData = {};
                Object.keys(candidate).forEach(function (k) {
                    if (candidate[k] !== '') addressData[k] = candidate[k];
                });
                if (!Object.keys(addressData).length) return;

                if (window.wp && window.wp.data) {
                    var storeDispatch = window.wp.data.dispatch('wc/store/cart');
                    var storeSelect   = window.wp.data.select('wc/store/cart');
                    if (storeDispatch) {
                        var key = addressType === 'billing' ? 'billing_address' : 'shipping_address';

                        // Merge onto the address WC currently holds so first/last
                        // name, phone, address_2 etc. are not dropped by the
                        // partial update.
                        var current = (storeSelect && storeSelect.getCustomerData && storeSelect.getCustomerData()) || {};
                        // The cart store returns camelCase keys (shippingAddress); keep the snake_case fallback.
                        var camel   = addressType === 'billing' ? 'billingAddress' : 'shippingAddress';
                        var merged  = Object.assign({}, current[camel] || current[key] || {}, addressData);

                        var setter = addressType === 'billing'
                            ? storeDispatch.setBillingAddress
                            : storeDispatch.setShippingAddress;
                        if (typeof setter === 'function') {
                            setter(merged);
                        }

                        // Server sync so shipping rates recalculate.
                        // Mirrors the logged-in path in AddressBookSelector.jsx.
                        if (typeof storeDispatch.updateCustomerData === 'function') {
                            var payload = {};
                            payload[key] = merged;
                            storeDispatch.updateCustomerData(payload);
                        }

                        return;
                    }
                }

                console.warn('[wcaba] wp.data store unavailable; Places selection could not be applied.');
            } catch (err) {
                console.error('[wcaba guest places]', err);
            }
        });

        input.dataset.wcabaPlaces = 'true';
    }

    function start() {
        setTimeout(function () {
            TYPES.forEach(function (t) { attach(t, 0); });

            // WC can replace the address_1 input; re-attach to the new element.
            // Only act when Maps is ready and an unflagged input exists, so no
            // retry timers are queued by the observer.
            var root = document.querySelector('.wp-block-woocommerce-checkout');
            if (root && window.MutationObserver) {
                new MutationObserver(function () {
                    if (!placesReady()) return;
                    TYPES.forEach(function (t) {
                        var el = addressInput(t);
                        if (el && !el.dataset.wcabaPlaces) attach(t, 0);
                    });
                }).observe(root, { childList: true, subtree: true });
            }
        }, 750);
    }

    // Also run when loaded after DOMContentLoaded (delayed/deferred by an optimiser).
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
PLACES_JS;
    }

    /**
     * Detect whether the current page contains the WooCommerce checkout block.
     *
     * Tries the WooCommerce blocks utility first; falls back to a string check
     * on post_content for environments where the utility is unavailable.
     *
     * @return bool
     */
    private function is_block_checkout_page(): bool {
        // Cache the result per request: the page never changes mid-request, and
        // this previously re-scanned post_content up to three times per load.
        if ( null !== self::$is_block_checkout ) {
            return self::$is_block_checkout;
        }

        // The thank-you and pay-for-order endpoints are served from the checkout
        // page (whose content contains the checkout block) but have no address
        // form: don't load Google Maps (billed per load), the address book or
        // its JS there.
        if ( function_exists( 'is_wc_endpoint_url' ) && ( is_wc_endpoint_url( 'order-received' ) || is_wc_endpoint_url( 'order-pay' ) ) ) {
            self::$is_block_checkout = false;
            return false;
        }

        if ( function_exists( 'wc_get_page_id' ) ) {
            $checkout_page_id = wc_get_page_id( 'checkout' );
            if ( $checkout_page_id && is_page( $checkout_page_id ) ) {
                $post = get_post( $checkout_page_id );
                if ( $post && str_contains( $post->post_content, 'wp:woocommerce/checkout' ) ) {
                    self::$is_block_checkout = true;
                    return true;
                }
            }
        }

        // Fallback: check the current global post.
        global $post;
        if ( $post instanceof WP_Post && str_contains( $post->post_content, 'wp:woocommerce/checkout' ) ) {
            self::$is_block_checkout = true;
            return true;
        }

        // Also support WC's is_checkout() in case of custom setups.
        if ( is_checkout() ) {
            $checkout_id = wc_get_page_id( 'checkout' );
            if ( $checkout_id ) {
                $checkout_post = get_post( $checkout_id );
                if ( $checkout_post && str_contains( $checkout_post->post_content, 'wp:woocommerce/checkout' ) ) {
                    self::$is_block_checkout = true;
                    return true;
                }
            }
        }

        self::$is_block_checkout = false;
        return false;
    }
}
