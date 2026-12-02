<?php
/**
 * Plugin Name: WooCommerce Addressbook Autocomplete
 * Description: Address book with Google Places autocomplete for WooCommerce checkout blocks.
 * Version: 1.0.9
 * Requires at least: 6.4
 * Requires PHP: 8.0
 * Requires Plugins: woocommerce
 * WC requires at least: 8.0
 * WC tested up to: 11.2
 * Text Domain: woocommerce-addressbook-autocomplete
 */

defined( 'ABSPATH' ) || exit;

define( 'WCABA_VERSION',     '1.0.9' );
define( 'WCABA_PLUGIN_PATH', plugin_dir_path( __FILE__ ) );
define( 'WCABA_PLUGIN_URL',  plugin_dir_url( __FILE__ ) );

// Declare WooCommerce compatibility
add_action( 'before_woocommerce_init', function () {
    if ( class_exists( '\Automattic\WooCommerce\Utilities\FeaturesUtil' ) ) {
        \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
        \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'cart_checkout_blocks', __FILE__, true );
    }
} );

// Bootstrap all classes
add_action( 'plugins_loaded', function () {
    if ( ! class_exists( 'WooCommerce' ) ) return;

    require_once WCABA_PLUGIN_PATH . 'includes/class-wcaba-address-book.php';
    require_once WCABA_PLUGIN_PATH . 'includes/class-wcaba-rest-api.php';
    require_once WCABA_PLUGIN_PATH . 'includes/class-wcaba-checkout-blocks.php';
    require_once WCABA_PLUGIN_PATH . 'includes/class-wcaba-guest-account-fallback.php';
    require_once WCABA_PLUGIN_PATH . 'includes/class-wcaba-my-account.php';
    require_once WCABA_PLUGIN_PATH . 'includes/class-wcaba-admin-settings.php';

    WCABA_Address_Book::instance();
    WCABA_REST_API::instance();
    WCABA_Checkout_Blocks::instance();
    WCABA_Guest_Account_Fallback::instance();
    WCABA_My_Account::instance();
    WCABA_Admin_Settings::instance();
}, 20 );

// Activation: register endpoint then flush rewrite rules
register_activation_hook( __FILE__, function () {
    require_once plugin_dir_path( __FILE__ ) . 'includes/class-wcaba-my-account.php';
    WCABA_My_Account::instance()->add_endpoint();
    flush_rewrite_rules();
} );

register_deactivation_hook( __FILE__, 'flush_rewrite_rules' );
