<?php
/**
 * Uninstall script for WooCommerce Addressbook Autocomplete.
 *
 * Only removes data when the plugin is deleted (not just deactivated).
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

// ------------------------------------------------------------------
// Remove plugin options.
// ------------------------------------------------------------------
delete_option( 'wcaba_google_maps_api_key' );

// ------------------------------------------------------------------
// Flush rewrite rules so the address-book My Account endpoint's rules
// don't linger after the plugin (and its endpoint registration) is gone.
// ------------------------------------------------------------------
flush_rewrite_rules();

// ------------------------------------------------------------------
// Address book user meta (_fc_pro_address_book) is intentionally NOT
// removed on uninstall: it belongs to the customer, is shared with
// Fluid Checkout Pro, and wiping it would destroy users' saved
// addresses. Reinstalling this plugin (or Fluid Checkout Pro) restores
// access to the data.
// ------------------------------------------------------------------
