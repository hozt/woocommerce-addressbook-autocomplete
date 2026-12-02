<?php
/**
 * Admin settings — WooCommerce Settings tab integration.
 *
 * Adds an "Address Book" tab to WooCommerce → Settings rather than a
 * standalone WooCommerce submenu page.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

defined( 'ABSPATH' ) || exit;

class WCABA_Admin_Settings {

    /**
     * Singleton instance.
     *
     * @var self|null
     */
    private static ?self $instance = null;

    /**
     * Option name for the Google Maps API key.
     *
     * @var string
     */
    const OPTION_GOOGLE_API_KEY = 'wcaba_google_maps_api_key';

    /**
     * WooCommerce settings tab ID.
     *
     * @var string
     */
    const TAB_ID = 'wcaba';

    /**
     * Private constructor — use instance().
     */
    private function __construct() {
        // Register the tab in WooCommerce → Settings.
        add_filter( 'woocommerce_settings_tabs_array',       [ $this, 'add_settings_tab' ], 50 );
        add_action( 'woocommerce_settings_' . self::TAB_ID,  [ $this, 'output_settings'  ] );
        add_action( 'woocommerce_update_options_' . self::TAB_ID, [ $this, 'save_settings' ] );

        // Add a "Settings" link on the Plugins list page. The hook derives the
        // plugin directory at runtime so renaming the plugin folder doesn't
        // silently drop the link.
        add_filter( 'plugin_action_links_' . basename( dirname( __DIR__ ) ) . '/woocommerce-addressbook-autocomplete.php', [ $this, 'add_plugin_action_link' ] );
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
    // WooCommerce Settings tab
    // -------------------------------------------------------------------------

    /**
     * Append our tab to the WooCommerce Settings tab list.
     *
     * @param array<string, string> $tabs
     * @return array<string, string>
     */
    public function add_settings_tab( array $tabs ): array {
        $tabs[ self::TAB_ID ] = __( 'Address Book', 'woocommerce-addressbook-autocomplete' );
        return $tabs;
    }

    /**
     * Output the settings fields for our tab.
     */
    public function output_settings(): void {
        WC_Admin_Settings::output_fields( $this->get_settings() );
    }

    /**
     * Save the settings fields for our tab.
     */
    public function save_settings(): void {
        WC_Admin_Settings::save_fields( $this->get_settings() );
    }

    /**
     * Build the WooCommerce-format settings array.
     *
     * @return array<int, array<string, mixed>>
     */
    private function get_settings(): array {
        return [
            [
                'title' => __( 'Address Book', 'woocommerce-addressbook-autocomplete' ),
                'type'  => 'title',
                'desc'  => __( 'Configure the WooCommerce Addressbook Autocomplete plugin.', 'woocommerce-addressbook-autocomplete' ),
                'id'    => 'wcaba_section_start',
            ],
            [
                'title'    => __( 'Google Maps API Key', 'woocommerce-addressbook-autocomplete' ),
                'desc'     => wp_kses(
                    sprintf(
                        /* translators: %s: Google Cloud Console URL */
                        __( 'Enter your Google Maps JavaScript API key with the Places library enabled. Get one at %s. Important: restrict the key to your site\'s domain under "Application restrictions → HTTP referrers" in the Google Cloud Console to prevent unauthorized use.', 'woocommerce-addressbook-autocomplete' ),
                        '<a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">Google Cloud Console</a>'
                    ),
                    [ 'a' => [ 'href' => [], 'target' => [], 'rel' => [] ] ]
                ),
                'desc_tip' => __( 'Leave blank to disable address autocomplete.', 'woocommerce-addressbook-autocomplete' ),
                'id'       => self::OPTION_GOOGLE_API_KEY,
                'type'     => 'text',
                'default'  => '',
                'css'      => 'min-width:350px;',
            ],
            [
                'type' => 'sectionend',
                'id'   => 'wcaba_section_end',
            ],
        ];
    }

    // -------------------------------------------------------------------------
    // Plugin action link
    // -------------------------------------------------------------------------

    /**
     * Add a "Settings" link to the plugin row on the Plugins page.
     *
     * @param string[] $links
     * @return string[]
     */
    public function add_plugin_action_link( array $links ): array {
        $settings_link = '<a href="' . esc_url( admin_url( 'admin.php?page=wc-settings&tab=' . self::TAB_ID ) ) . '">'
            . esc_html__( 'Settings', 'woocommerce-addressbook-autocomplete' )
            . '</a>';
        array_unshift( $links, $settings_link );
        return $links;
    }
}
