// Guest ticks "Create an account" with an email that already has an account:
// the order must go through as a guest (not linked to that account), with a
// thank-you notice and an order note, unless an account is required (subscriptions).
//
// Real orders paid with Stripe TEST cards. Refuses to run unless Stripe is in test
// mode with test keys. Every order and every account created here is deleted.
const { test, expect } = require( '@playwright/test' );
const {
    wp, state, blockGoogle, clickWhenSettled, CARDS, assertStripeTestMode, fillCard,
    placeOrderButton, errorNotice, placeOrderAndWaitForSuccess, paidOrders, mailpit,
} = require( './helpers' );

const BASE = process.env.E2E_BASE_URL || 'https://baltcoffee.local';
const ADDRESS = { first_name: 'Ava', last_name: 'E2EFallback', address_1: '700 Fallback Rd', city: 'Baltimore', state: 'MD', postcode: '21201', phone: '4105550166' };
const NOTICE = '.wcaba-existing-account-notice';

test.describe( 'guest "Create an account" with an existing email', () => {
    test.setTimeout( 180_000 );

    let existing;          // throwaway account whose email the guest uses
    const extraEmails = []; // other @example.test emails a test used

    test.beforeAll( () => assertStripeTestMode() );

    let hasMail = false;   // Local's Mailpit reachable: check the emails too

    test.beforeEach( async () => {
        assertStripeTestMode();
        existing = wp.existingAccount();
        hasMail = await mailpit.available();
        if ( hasMail ) await mailpit.clear( existing.email );
    } );

    test.afterEach( async () => {
        // Orders by billing email, plus the account with that email (only @example.test).
        const emails = [ existing.email, ...extraEmails.splice( 0 ) ];
        for ( const email of emails ) {
            wp.cleanupOrders( 0, email );
        }
        if ( hasMail ) await mailpit.clear( ...emails );
    } );

    /** Wait until the order confirmation reaches this address, then return every subject sent to it. */
    async function mailTo( email ) {
        await expect.poll( async () => ( await mailpit.subjectsTo( email ) ).some( ( s ) => /order has been received/i.test( s ) ), { timeout: 30_000 } ).toBe( true );
        await new Promise( ( r ) => setTimeout( r, 2000 ) ); // let any account email land too
        return mailpit.subjectsTo( email );
    }

    async function guestCheckout( browser, addToCartQuery ) {
        const context = await browser.newContext( { ignoreHTTPSErrors: true, baseURL: BASE } );
        await blockGoogle( context );
        const page = await context.newPage();
        await page.goto( `/?${ addToCartQuery }` );
        await page.goto( '/checkout/' );
        await page.locator( '.wp-block-woocommerce-checkout' ).waitFor();
        return { context, page };
    }

    async function fillGuest( page, email ) {
        await page.locator( '#email' ).fill( email );
        for ( const [ key, value ] of Object.entries( ADDRESS ) ) {
            const field = page.locator( `#shipping-${ key }` );
            if ( key === 'state' ) {
                await field.selectOption( value );
            } else {
                await field.fill( value );
            }
        }
        // A rate must be chosen before ordering. Subscription carts show two pickers
        // (first delivery + recurring), so at least one, not exactly one.
        await expect.poll( () => page.locator( '.wc-block-components-shipping-rates-control input[type="radio"]:checked' ).count() ).toBeGreaterThan( 0 );
    }

    /** The checkbox is a styled input that re-renders while checkout hydrates: click its label until it sticks. */
    async function setCreateAccount( page, wanted ) {
        const box = page.locator( '.wc-block-checkout__create-account input[type="checkbox"]' );
        for ( let attempt = 0; attempt < 6; attempt++ ) {
            if ( ( await box.isChecked() ) === wanted ) return;
            await clickWhenSettled( page.locator( '.wc-block-checkout__create-account label' ) );
            await page.waitForTimeout( 500 );
        }
        expect( await box.isChecked() ).toBe( wanted );
    }

    const ordersFor = ( email ) => wp.orders( 0, email );

    test( 'places the order as a guest, not linked to the existing account, and says so', async ( { browser } ) => {
        const before = wp.inspect( existing.userId );
        const { context, page } = await guestCheckout( browser, `add-to-cart=${ state().productId }` );
        await fillGuest( page, existing.email );
        await setCreateAccount( page, true );
        await fillCard( page, CARDS.success );
        const orderId = await placeOrderAndWaitForSuccess( page );

        // Thank-you page tells the customer they already have an account.
        await expect( page.locator( NOTICE ) ).toBeVisible();
        await expect( page.locator( NOTICE ) ).toContainText( /already have an account/i );
        await expect( page.locator( `${ NOTICE } a` ) ).toHaveAttribute( 'href', /my-account/ );

        const [ order ] = paidOrders( ordersFor( existing.email ) );
        expect( order ).toMatchObject( { id: orderId, status: 'processing', customer_id: 0, existing_account_flag: 'yes' } );
        expect( order.shipping ).toMatchObject( { last_name: 'E2EFallback', address_1: '700 Fallback Rd' } );
        expect( order.notes.join( ' | ' ) ).toMatch( /already exists for this email address/ );
        expect( order.notes.filter( ( n ) => /already exists/.test( n ) ) ).toHaveLength( 1 );

        // The existing account is untouched: no order on it, addresses unchanged.
        expect( wp.orders( existing.userId ) ).toEqual( [] );
        expect( wp.inspect( existing.userId ) ).toMatchObject( {
            meta_shipping_address_1: before.meta_shipping_address_1,
            meta_billing_address_1: before.meta_billing_address_1,
        } );

        // Emails: the usual guest confirmation, and no "account created" / password email.
        if ( hasMail ) {
            const subjects = await mailTo( existing.email );
            expect( subjects.filter( ( s ) => /order has been received/i.test( s ) ) ).toHaveLength( 1 );
            expect( subjects.filter( ( s ) => /account|password/i.test( s ) ) ).toEqual( [] );
        }
        await context.close();
    } );

    test( 'a subscription still needs an account: the order is stopped, nothing is charged', async ( { browser } ) => {
        const sub = state().subscription;
        test.skip( ! sub, 'no purchasable subscription product on this site' );
        const attrs = Object.entries( sub.attributes || {} ).map( ( [ k, v ] ) => `&${ k }=${ encodeURIComponent( v ) }` ).join( '' );
        const query = sub.variationId
            ? `add-to-cart=${ sub.productId }&variation_id=${ sub.variationId }${ attrs }`
            : `add-to-cart=${ sub.productId }`;

        const { context, page } = await guestCheckout( browser, query );
        await fillGuest( page, existing.email );
        // Subscriptions hide the checkbox and always create an account.
        await fillCard( page, CARDS.success );
        await clickWhenSettled( placeOrderButton( page ) );

        await expect( errorNotice( page ) ).toContainText( /already exists/i, { timeout: 60_000 } );
        expect( page.url() ).not.toContain( 'order-received' );
        expect( paidOrders( ordersFor( existing.email ) ) ).toEqual( [] );
        expect( wp.orders( existing.userId ) ).toEqual( [] );
        await context.close();
    } );

    // NR-021: WooCommerce reuses the draft order after a decline; the flag from the
    // first attempt must not survive an attempt with a different email.
    test( 'after a decline, switching to a new email (box unticked) shows no account notice', async ( { browser } ) => {
        const fresh = `e2e-guest-new-${ Date.now() }@example.test`;
        extraEmails.push( fresh );
        const { context, page } = await guestCheckout( browser, `add-to-cart=${ state().productId }` );
        await fillGuest( page, existing.email );
        await setCreateAccount( page, true );
        await fillCard( page, CARDS.declined );
        await clickWhenSettled( placeOrderButton( page ) );
        await expect( errorNotice( page ) ).toContainText( CARDS.declined.message, { timeout: 60_000 } );

        await page.locator( '#email' ).fill( fresh );
        await setCreateAccount( page, false );
        await fillCard( page, CARDS.success );
        await placeOrderAndWaitForSuccess( page );

        await expect( page.locator( NOTICE ) ).toHaveCount( 0 );
        const [ order ] = paidOrders( ordersFor( fresh ) );
        expect( order ).toBeTruthy();
        expect( order.existing_account_flag ).toBe( '' );
        if ( hasMail ) {
            expect( ( await mailTo( fresh ) ).filter( ( s ) => /account/i.test( s ) ) ).toEqual( [] );
        }
        await context.close();
    } );

    test( 'a new email with the box ticked still creates the account', async ( { browser } ) => {
        const fresh = `e2e-guest-signup-${ Date.now() }@example.test`;
        extraEmails.push( fresh );
        const { context, page } = await guestCheckout( browser, `add-to-cart=${ state().productId }` );
        await fillGuest( page, fresh );
        await setCreateAccount( page, true );
        await fillCard( page, CARDS.success );
        await placeOrderAndWaitForSuccess( page );

        await expect( page.locator( NOTICE ) ).toHaveCount( 0 );
        const [ order ] = paidOrders( ordersFor( fresh ) );
        expect( order.customer_id ).toBeGreaterThan( 0 );
        expect( order.customer_id ).not.toBe( existing.userId );
        expect( order.existing_account_flag ).toBe( '' );
        if ( hasMail ) {
            expect( ( await mailTo( fresh ) ).some( ( s ) => /account has been created/i.test( s ) ) ).toBe( true );
        }
        await context.close();
    } );
} );
