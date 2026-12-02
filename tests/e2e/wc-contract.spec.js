// WooCommerce compatibility canary. The plugin leans on WooCommerce behaviour that
// no public API guarantees (hook order in the Store API checkout, request params,
// the thank-you hook, Subscriptions' registration rule). Run after every
// WooCommerce / Subscriptions / theme update: a failure names what moved.
// Read-only (tests/e2e/data.php wc-contract).
const { test, expect } = require( '@playwright/test' );
const { wp } = require( './helpers' );

test( 'WooCommerce still behaves the way the plugin relies on', () => {
    const checks = wp.wcContract();
    expect( checks.length ).toBeGreaterThan( 5 );
    const failed = checks.filter( ( c ) => ! c.ok ).map( ( c ) => `${ c.name }${ c.detail ? ` (${ c.detail })` : '' }` );
    expect( failed, `WooCommerce behaviour the plugin depends on has changed:\n  ${ failed.join( '\n  ' ) }` ).toEqual( [] );
} );
