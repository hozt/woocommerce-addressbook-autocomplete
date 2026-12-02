<?php
/**
 * uninstall.php must remove the plugin's own option and NOTHING belonging to
 * customers: the address book lives in user meta shared with Fluid Checkout Pro,
 * and deleting it would destroy saved addresses.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

use PHPUnit\Framework\TestCase;

foreach ( [
    'flush_rewrite_rules'  => 'function flush_rewrite_rules() { $GLOBALS["_wcaba_uninstall"]["flushed"] = true; }',
    'delete_option'        => 'function delete_option( $n ) { $GLOBALS["_wcaba_uninstall"]["options"][] = $n; return true; }',
    'delete_user_meta'     => 'function delete_user_meta( $u, $k, $v = "" ) { $GLOBALS["_wcaba_uninstall"]["forbidden"][] = "delete_user_meta:$k"; return true; }',
    'delete_metadata'      => 'function delete_metadata( $t, $o, $k ) { $GLOBALS["_wcaba_uninstall"]["forbidden"][] = "delete_metadata:$k"; return true; }',
    'delete_transient'     => 'function delete_transient( $k ) { $GLOBALS["_wcaba_uninstall"]["forbidden"][] = "delete_transient:$k"; return true; }',
] as $name => $code ) {
    if ( ! function_exists( $name ) ) {
        eval( $code ); // phpcs:ignore
    }
}

class UninstallTest extends TestCase {

    protected function setUp(): void {
        parent::setUp();
        $GLOBALS['_wcaba_uninstall'] = [ 'options' => [], 'forbidden' => [], 'flushed' => false ];
        if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
            define( 'WP_UNINSTALL_PLUGIN', 'woocommerce-addressbook-autocomplete/woocommerce-addressbook-autocomplete.php' );
        }
    }

    public function test_removes_only_the_google_api_key_option(): void {
        require __DIR__ . '/../../uninstall.php';
        $this->assertSame( [ 'wcaba_google_maps_api_key' ], $GLOBALS['_wcaba_uninstall']['options'] );
    }

    public function test_flushes_rewrite_rules_to_drop_the_endpoint(): void {
        require __DIR__ . '/../../uninstall.php';
        $this->assertTrue( $GLOBALS['_wcaba_uninstall']['flushed'] );
    }

    public function test_never_deletes_customer_address_book_data(): void {
        require __DIR__ . '/../../uninstall.php';
        $this->assertSame( [], $GLOBALS['_wcaba_uninstall']['forbidden'], 'uninstall must not touch user meta or transients' );

        // Belt and braces: the source must not even name the meta key in executable code.
        $code = preg_replace( '#/\*.*?\*/|//[^\n]*#s', '', file_get_contents( __DIR__ . '/../../uninstall.php' ) );
        $this->assertStringNotContainsString( '_fc_pro_address_book', (string) $code );
    }

    public function test_option_name_matches_the_one_the_plugin_reads(): void {
        require_once __DIR__ . '/../../includes/class-wcaba-admin-settings.php';
        $this->assertSame( WCABA_Admin_Settings::OPTION_GOOGLE_API_KEY, 'wcaba_google_maps_api_key' );
    }
}
