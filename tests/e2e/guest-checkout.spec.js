// Guest (logged-out) block checkout: the address step must never be left as an
// empty "Edit" card, and must not be opened when the address is complete.
// No orders are placed here.
const { test, expect } = require( '@playwright/test' );
const { state, blockGoogle, wcSummary } = require( './helpers' );

const BASE = process.env.E2E_BASE_URL || 'https://baltcoffee.local';
const COMPLETE = { first_name: 'Gia', last_name: 'E2EGuest', address_1: '600 Guest Ct', city: 'Baltimore', state: 'MD', postcode: '21201', country: 'US', phone: '4105550177' };
const API_WARNING = '[wcaba] WooCommerce checkout API changed';

async function guestPage( browser ) {
    const context = await browser.newContext( { ignoreHTTPSErrors: true, baseURL: BASE } );
    await blockGoogle( context );
    const page = await context.newPage();
    const warnings = [];
    page.on( 'console', ( m ) => m.type() === 'warning' && warnings.push( m.text() ) );
    return { context, page, warnings };
}

/** Store API call from inside the page, so it shares the guest session cookie. */
const storeApi = ( page, path, body ) => page.evaluate( async ( [ path, body ] ) => {
    const nonce = ( await fetch( '/wp-json/wc/store/v1/cart' ) ).headers.get( 'Nonce' );
    const r = await fetch( path, { method: 'POST', headers: { 'Content-Type': 'application/json', Nonce: nonce }, body: JSON.stringify( body ) } );
    return r.status;
}, [ path, body ] );

async function openGuestCheckout( page, productId ) {
    await page.goto( `/?add-to-cart=${ productId }` );
    await page.goto( '/checkout/' );
    await page.locator( '.wp-block-woocommerce-checkout' ).waitFor();
    // The plugin's script only acts once WooCommerce has loaded the cart.
    await page.waitForFunction( () => window.wp?.data?.select( 'wc/store/cart' )?.hasFinishedResolution?.( 'getCartData' ) );
}

const editing = ( page, type ) => page.evaluate(
    ( t ) => window.wp.data.select( 'wc/store/checkout' )[ t === 'billing' ? 'getEditingBillingAddress' : 'getEditingShippingAddress' ](),
    type
);
const collapse = ( page, type ) => page.evaluate(
    ( t ) => window.wp.data.dispatch( 'wc/store/checkout' )[ t === 'billing' ? 'setEditingBillingAddress' : 'setEditingShippingAddress' ]( false ),
    type
);

test.describe( 'guest checkout address step', () => {
    test( 'a new guest sees the address form, with the country preset and no state', async ( { browser } ) => {
        const { context, page, warnings } = await guestPage( browser );
        await openGuestCheckout( page, state().productId );

        await expect( page.locator( '#shipping-address_1' ) ).toBeVisible();
        await expect( wcSummary( page ) ).toBeHidden();
        // Theme: default customer location keeps the country but no state.
        await expect( page.locator( '#shipping-country' ) ).toHaveValue( 'US' );
        await expect( page.locator( '#shipping-state' ) ).toHaveValue( '' );
        expect( warnings.filter( ( w ) => w.includes( API_WARNING ) ) ).toEqual( [] );
        await context.close();
    } );

    test( 'an empty address step that gets collapsed is reopened', async ( { browser } ) => {
        const { context, page } = await guestPage( browser );
        await openGuestCheckout( page, state().productId );

        await collapse( page, 'shipping' );
        await expect.poll( () => editing( page, 'shipping' ) ).toBe( true );
        await expect( page.locator( '#shipping-address_1' ) ).toBeVisible();
        await context.close();
    } );

    // NR-027: the script used to open this step before the cart had loaded.
    test( 'a guest whose address is complete gets WooCommerce\'s summary card, not the form', async ( { browser } ) => {
        const { context, page } = await guestPage( browser );
        await page.goto( `/?add-to-cart=${ state().productId }` );
        expect( await storeApi( page, '/wp-json/wc/store/v1/cart/update-customer', {
            shipping_address: COMPLETE, billing_address: { ...COMPLETE, email: 'e2e-guest-card@example.test' },
        } ) ).toBe( 200 );

        await openGuestCheckout( page, state().productId );
        await expect( wcSummary( page ) ).toBeVisible();
        await expect( wcSummary( page ) ).toContainText( '600 Guest Ct' );
        await expect( page.locator( '#shipping-address_1' ) ).toBeHidden();
        expect( await editing( page, 'shipping' ) ).toBe( false );
        await context.close();
    } );

    // NR-022: without shipping, billing is the only address step.
    test( 'a cart that needs no shipping shows the billing form and keeps it open', async ( { browser } ) => {
        const { context, page } = await guestPage( browser );
        await openGuestCheckout( page, state().virtualProductId );

        expect( await page.evaluate( () => window.wp.data.select( 'wc/store/cart' ).getNeedsShipping() ) ).toBe( false );
        await expect( page.locator( '#billing-address_1' ) ).toBeVisible();

        await collapse( page, 'billing' );
        await expect.poll( () => editing( page, 'billing' ) ).toBe( true );
        await expect( page.locator( '#billing-address_1' ) ).toBeVisible();
        await context.close();
    } );

    // Canary for WooCommerce updates: everything the inline script calls must exist.
    test( 'the WooCommerce checkout store still offers what the guest script needs', async ( { browser } ) => {
        const { context, page, warnings } = await guestPage( browser );
        await openGuestCheckout( page, state().productId );

        const missing = await page.evaluate( () => {
            const d = window.wp.data;
            const need = {
                'select wc/store/checkout': [ d.select( 'wc/store/checkout' ), [ 'getEditingShippingAddress', 'getEditingBillingAddress', 'getUseShippingAsBilling' ] ],
                'select wc/store/cart': [ d.select( 'wc/store/cart' ), [ 'getCustomerData', 'getNeedsShipping', 'hasFinishedResolution' ] ],
                'dispatch wc/store/checkout': [ d.dispatch( 'wc/store/checkout' ), [ 'setEditingShippingAddress', 'setEditingBillingAddress' ] ],
            };
            return Object.entries( need ).flatMap( ( [ store, [ obj, fns ] ] ) =>
                fns.filter( ( fn ) => ! obj || typeof obj[ fn ] !== 'function' ).map( ( fn ) => `${ store }.${ fn }` ) );
        } );
        expect( missing ).toEqual( [] );
        expect( await page.locator( '#wcaba-guest-expand-js-after' ).count() ).toBe( 1 );
        expect( warnings.filter( ( w ) => w.includes( API_WARNING ) ) ).toEqual( [] );
        await context.close();
    } );
} );
