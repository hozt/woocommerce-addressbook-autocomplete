<?php
/**
 * Declares constants the plugin defines at runtime (in the main plugin file via
 * define()), which static analysis cannot discover. Used only by PHPStan.
 */

define( 'WCABA_VERSION', '0.0.0' );
define( 'WCABA_PLUGIN_PATH', __DIR__ . '/' );
define( 'WCABA_PLUGIN_URL', 'https://example.invalid/wp-content/plugins/woocommerce-addressbook-autocomplete/' );
