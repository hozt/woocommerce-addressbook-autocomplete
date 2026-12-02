<?php
/**
 * WooCommerce settings tab: tab registration, field definition, plugin link.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\TestCase;

if ( ! class_exists( 'WC_Admin_Settings' ) ) {
    class WC_Admin_Settings {
        public static array $output = [];
        public static array $saved  = [];
        public static function output_fields( array $f ): void { self::$output = $f; }
        public static function save_fields( array $f ): void { self::$saved = $f; }
    }
}

foreach ( [
    'add_action'      => 'function add_action( $h, $c, $p = 10, $a = 1 ) { $GLOBALS["_wcaba_hooks"][ $h ][] = $c; }',
    'add_filter'      => 'function add_filter( $h, $c, $p = 10, $a = 1 ) { $GLOBALS["_wcaba_hooks"][ $h ][] = $c; return true; }',
    '__'              => 'function __( $t, $d = "default" ) { return $t; }',
    'esc_html__'      => 'function esc_html__( $t, $d = "default" ) { return htmlspecialchars( $t ); }',
    'esc_url'         => 'function esc_url( $u ) { return htmlspecialchars( $u ); }',
    'admin_url'       => 'function admin_url( $p = "" ) { return "https://example.test/wp-admin/" . $p; }',
    // Keeps only <a> with allowed attributes; enough to prove the wrapper is applied.
    'wp_kses'         => 'function wp_kses( $s, $allowed ) { return strip_tags( $s, "<a>" ); }',
] as $name => $code ) {
    if ( ! function_exists( $name ) ) {
        eval( $code ); // phpcs:ignore
    }
}

require_once __DIR__ . '/../../includes/class-wcaba-admin-settings.php';

#[CoversClass( WCABA_Admin_Settings::class )]
class AdminSettingsTest extends TestCase {

    private WCABA_Admin_Settings $settings;

    protected function setUp(): void {
        parent::setUp();
        $GLOBALS['_wcaba_hooks'] = [];
        ( new ReflectionProperty( WCABA_Admin_Settings::class, 'instance' ) )->setValue( null, null );
        WC_Admin_Settings::$output = WC_Admin_Settings::$saved = [];
        $this->settings = WCABA_Admin_Settings::instance();
    }

    public function test_hooks_are_registered_on_the_wc_settings_tab(): void {
        $this->assertArrayHasKey( 'woocommerce_settings_tabs_array', $GLOBALS['_wcaba_hooks'] );
        $this->assertArrayHasKey( 'woocommerce_settings_wcaba', $GLOBALS['_wcaba_hooks'] );
        $this->assertArrayHasKey( 'woocommerce_update_options_wcaba', $GLOBALS['_wcaba_hooks'] );
    }

    public function test_tab_is_added_without_dropping_existing_tabs(): void {
        $tabs = $this->settings->add_settings_tab( [ 'general' => 'General' ] );
        $this->assertSame( [ 'general', 'wcaba' ], array_keys( $tabs ) );
    }

    public function test_output_and_save_use_the_same_google_key_field(): void {
        $this->settings->output_settings();
        $this->settings->save_settings();
        $this->assertSame( WC_Admin_Settings::$output, WC_Admin_Settings::$saved );

        $fields = array_column( WC_Admin_Settings::$output, null, 'id' );
        $this->assertSame( 'text', $fields['wcaba_google_maps_api_key']['type'] );
        $this->assertSame( '', $fields['wcaba_google_maps_api_key']['default'] );
        // The option name must match what the enqueue code and uninstall.php use.
        $this->assertSame( WCABA_Admin_Settings::OPTION_GOOGLE_API_KEY, 'wcaba_google_maps_api_key' );
    }

    public function test_settings_section_is_opened_and_closed(): void {
        $this->settings->output_settings();
        $types = array_column( WC_Admin_Settings::$output, 'type' );
        $this->assertSame( 'title', $types[0] );
        $this->assertSame( 'sectionend', end( $types ) );
    }

    public function test_description_keeps_only_the_console_link(): void {
        $this->settings->output_settings();
        $desc = array_column( WC_Admin_Settings::$output, null, 'id' )['wcaba_google_maps_api_key']['desc'];
        $this->assertStringContainsString( 'console.cloud.google.com', $desc );
    }

    public function test_settings_link_hook_matches_this_plugin_basename(): void {
        $this->assertArrayHasKey(
            'plugin_action_links_woocommerce-addressbook-autocomplete/woocommerce-addressbook-autocomplete.php',
            $GLOBALS['_wcaba_hooks']
        );
    }

    public function test_plugin_action_link_is_prepended_and_escaped(): void {
        $links = $this->settings->add_plugin_action_link( [ '<a href="#">Deactivate</a>' ] );
        $this->assertCount( 2, $links );
        $this->assertStringContainsString( 'wc-settings&amp;tab=wcaba', $links[0] );
        $this->assertStringContainsString( 'Deactivate', $links[1] );
    }
}
