// End-to-end ORDERS on the block checkout, paid with Stripe TEST cards.
//
// Safety: every test refuses to run unless the site's Stripe gateway is enabled in
// test mode with pk_test/sk_test keys. Orders (including the "failed" ones declines
// leave behind) are deleted after each test. Order emails go to Local's Mailpit.
const { test, expect } = require( '@playwright/test' );
const {
    wp, state, loginContext, blockGoogle, openCheckout, cardsIn, cardIn, modal, addressInStore, fillModal,
    CARDS, assertStripeTestMode, fillCard, answer3DSChallenge, placeOrderButton, errorNotice,
    placeOrderAndWaitForSuccess, paidOrders, clickWhenSettled, useSeparateBillingAddress,
} = require( './helpers' );

const GUEST_EMAIL = 'e2e-guest@example.test';
const HOME = { first_name: 'Ella', last_name: 'E2EHome', address_1: '100 Home Rd', city: 'Baltimore', state: 'MD', postcode: '21201' };
const WORK = { first_name: 'Walt', last_name: 'E2EWork', address_1: '200 Work Ave', city: 'Towson', state: 'MD', postcode: '21204' };

test.describe( 'orders paid with Stripe test cards', () => {
    test.setTimeout( 180_000 );

    test.beforeAll( () => assertStripeTestMode() );

    test.beforeEach( async ( { context } ) => {
        assertStripeTestMode(); // checked again right before money-shaped actions
        wp.reseed( state().userId );
        wp.cleanupOrders( state().userId, GUEST_EMAIL );
        await loginContext( context );
    } );

    test.afterEach( () => {
        wp.cleanupOrders( state().userId, GUEST_EMAIL );
    } );

    const ordersNow = () => wp.orders( state().userId, GUEST_EMAIL );
    const orderTotalShown = ( page ) =>
        page.locator( '.wc-block-components-totals-footer-item .wc-block-components-totals-item__value' ).first().innerText();

    async function readyToPay( page ) {
        await openCheckout( page );
        await expect( cardsIn( page ) ).toHaveCount( 3 );
        await expect.poll( async () => ( await addressInStore( page ) ).address_1 ).toBeTruthy();
        // Shipping rates must have loaded before the order can be placed.
        await expect( page.locator( '.wc-block-components-shipping-rates-control input[type="radio"]:checked' ) ).toHaveCount( 1 );
    }

    // -----------------------------------------------------------------------
    // Successful payments
    // -----------------------------------------------------------------------

    test( 'pays with 4242 and places the order with the default saved address', async ( { page } ) => {
        await readyToPay( page );
        const shownTotal = await orderTotalShown( page );
        await fillCard( page, CARDS.success );
        const orderId = await placeOrderAndWaitForSuccess( page );

        await expect( page.locator( 'body' ) ).toContainText( /thank you|order has been received/i );
        await expect( page.locator( 'body' ) ).toContainText( String( orderId ) );

        const [ order ] = ordersNow();
        expect( order ).toMatchObject( {
            id: orderId, status: 'processing', payment_method: 'stripe', customer_id: state().userId,
            has_transaction_id: true, stripe_intent: true, currency: 'USD',
        } );
        expect( order.items ).toEqual( [ state().productId ] );
        expect( order.shipping ).toMatchObject( HOME );
        expect( order.billing ).toMatchObject( { first_name: 'Ella', address_1: '100 Home Rd', email: 'e2e@example.test' } );
        // What the customer saw is what they were charged.
        expect( shownTotal.replace( /[^0-9.]/g, '' ) ).toBe( Number( order.total ).toFixed( 2 ) );
        expect( order.notes.join( ' | ' ) ).toMatch( /Stripe charge complete/ );
        // The address book is not touched by ordering.
        expect( wp.book( state().userId ) ).toHaveLength( 3 );
    } );

    test( 'a different saved address is what the order ships to, and is preselected next time', async ( { page } ) => {
        await readyToPay( page );
        await cardIn( page, 'E2EWork' ).locator( '.wcaba-card__name' ).click();
        await expect.poll( async () => ( await addressInStore( page ) ).address_1 ).toBe( '200 Work Ave' );

        await fillCard( page, CARDS.success );
        await placeOrderAndWaitForSuccess( page );

        const [ order ] = paidOrders( ordersNow() );
        expect( order.shipping ).toMatchObject( WORK );
        expect( order.billing.address_1 ).toBe( '200 Work Ave' ); // "same address for billing"

        // WooCommerce remembers the address used; the plugin must show THAT card as selected
        // rather than snapping back to the book's default (Home).
        await openCheckout( page );
        await expect( cardsIn( page ) ).toHaveCount( 3 );
        await expect( cardIn( page, 'E2EWork' ).locator( '.wcaba-card__select' ) ).toHaveAttribute( 'aria-pressed', 'true' );
        await expect( cardIn( page, 'E2EHome' ).locator( '.wcaba-card__select' ) ).toHaveAttribute( 'aria-pressed', 'false' );
        expect( ( await addressInStore( page ) ).address_1 ).toBe( '200 Work Ave' );
    } );

    test( 'separate billing: ships to Home, bills to Work', async ( { page } ) => {
        await readyToPay( page );
        await useSeparateBillingAddress( page );
        await expect( cardsIn( page, 'billing' ) ).toHaveCount( 3 );

        await cardIn( page, 'E2EWork', 'billing' ).locator( '.wcaba-card__name' ).click();
        await expect.poll( async () => ( await addressInStore( page, 'billing' ) ).address_1 ).toBe( '200 Work Ave' );
        expect( ( await addressInStore( page, 'shipping' ) ).address_1 ).toBe( '100 Home Rd' );

        await fillCard( page, CARDS.success );
        await placeOrderAndWaitForSuccess( page );

        const [ order ] = paidOrders( ordersNow() );
        expect( order.shipping ).toMatchObject( HOME );
        expect( order.billing ).toMatchObject( { first_name: 'Walt', last_name: 'E2EWork', address_1: '200 Work Ave' } );
    } );

    test( 'an address added in the modal is saved to the book and used for the order', async ( { page } ) => {
        await readyToPay( page );
        await clickWhenSettled( page.locator( '#wcaba-shipping-mount .wcaba-selector__add-btn' ) );
        await fillModal( page, {
            first_name: 'Nora', last_name: 'E2ENew', address_1: '400 New Blvd', city: 'Columbia',
            state: 'MD', postcode: '21044', phone: '4105550123',
        } );
        await modal( page ).getByRole( 'button', { name: 'Save Address' } ).click();
        await expect( modal( page ) ).toBeHidden();
        await expect.poll( async () => ( await addressInStore( page ) ).address_1 ).toBe( '400 New Blvd' );

        await fillCard( page, CARDS.success );
        await placeOrderAndWaitForSuccess( page );

        const [ order ] = paidOrders( ordersNow() );
        expect( order.shipping ).toMatchObject( { first_name: 'Nora', last_name: 'E2ENew', address_1: '400 New Blvd', city: 'Columbia', postcode: '21044' } );
        expect( wp.book( state().userId ).map( ( e ) => e.last_name ) ).toContain( 'E2ENew' );
    } );

    // -----------------------------------------------------------------------
    // The plugin must stop an incomplete address from becoming an order
    // -----------------------------------------------------------------------

    test( 'an incomplete saved address cannot be ordered to', async ( { page } ) => {
        await readyToPay( page );
        await cardIn( page, 'E2ELegacy' ).locator( '.wcaba-card__name' ).click();
        await expect( page.locator( '.wcaba-selector__incomplete-error' ) ).toBeVisible();

        await fillCard( page, CARDS.success );
        await clickWhenSettled( placeOrderButton( page ) );
        await page.waitForTimeout( 6000 );

        expect( page.url() ).toContain( '/checkout/' );
        expect( page.url() ).not.toContain( 'order-received' );
        expect( ordersNow() ).toEqual( [] ); // no order of any status was even created
        // ...and after repairing the address, the same checkout can complete.
        await clickWhenSettled( page.locator( '.wcaba-selector__incomplete-error' ).getByRole( 'button', { name: 'Edit Address' } ) );
        await expect( modal( page ) ).toBeVisible();
        await expect( page.locator( '#wcaba-modal-state' ) ).toBeVisible();
        await fillModal( page, { state: 'MD', postcode: '21401' } );
        await modal( page ).getByRole( 'button', { name: 'Save Address' } ).click();
        await expect( modal( page ) ).toBeHidden();
        await expect( page.locator( '.wcaba-selector__incomplete-error' ) ).toHaveCount( 0 );
        await expect.poll( async () => ( await addressInStore( page ) ).postcode ).toBe( '21401' );

        await fillCard( page, CARDS.success );
        await placeOrderAndWaitForSuccess( page );
        expect( paidOrders( ordersNow() )[ 0 ].shipping ).toMatchObject( { last_name: 'E2ELegacy', address_1: '300 Legacy Ln', state: 'MD', postcode: '21401' } );
    } );

    // -----------------------------------------------------------------------
    // Declines and errors
    // -----------------------------------------------------------------------

    for ( const name of [ 'declined', 'insufficientFunds', 'incorrectCvc', 'expired', 'processingError' ] ) {
        test( `card "${ name }" is refused: clear message, no paid order, nothing lost`, async ( { page } ) => {
            await readyToPay( page );
            await fillCard( page, CARDS[ name ] );
            await clickWhenSettled( placeOrderButton( page ) );

            await expect( errorNotice( page ) ).toContainText( CARDS[ name ].message, { timeout: 60_000 } );
            expect( page.url() ).toContain( '/checkout/' );
            expect( page.url() ).not.toContain( 'order-received' );

            // WooCommerce keeps a "failed" order for the attempt, but nothing was paid.
            const orders = ordersNow();
            expect( paidOrders( orders ) ).toEqual( [] );
            expect( orders.every( ( o ) => [ 'failed', 'pending', 'checkout-draft' ].includes( o.status ) ) ).toBe( true );

            // The customer's saved addresses and selection are intact and they can try again.
            expect( wp.book( state().userId ) ).toHaveLength( 3 );
            await expect( cardIn( page, 'E2EHome' ).locator( '.wcaba-card__select' ) ).toHaveAttribute( 'aria-pressed', 'true' );
            await expect( placeOrderButton( page ) ).toBeEnabled();
        } );
    }

    test( 'after a decline the customer can pay with a good card on the same page', async ( { page } ) => {
        await readyToPay( page );
        await fillCard( page, CARDS.declined );
        await clickWhenSettled( placeOrderButton( page ) );
        await expect( errorNotice( page ) ).toContainText( CARDS.declined.message, { timeout: 60_000 } );

        await fillCard( page, CARDS.success );
        const orderId = await placeOrderAndWaitForSuccess( page );

        const paid = paidOrders( ordersNow() );
        expect( paid ).toHaveLength( 1 );
        expect( paid[ 0 ] ).toMatchObject( { id: orderId, status: 'processing', stripe_intent: true } );
        expect( paid[ 0 ].shipping ).toMatchObject( HOME );
    } );

    // -----------------------------------------------------------------------
    // 3-D Secure
    // -----------------------------------------------------------------------

    test( '3-D Secure card: completing the challenge places the order', async ( { page } ) => {
        await readyToPay( page );
        await fillCard( page, CARDS.threeDSecure );
        await clickWhenSettled( placeOrderButton( page ) );
        await answer3DSChallenge( page, 'complete' );
        await page.waitForURL( /\/checkout\/order-received\/\d+\//, { timeout: 90_000 } );

        const paid = paidOrders( ordersNow() );
        expect( paid ).toHaveLength( 1 );
        expect( paid[ 0 ] ).toMatchObject( { status: 'processing', payment_method: 'stripe', stripe_intent: true } );
        expect( paid[ 0 ].shipping ).toMatchObject( HOME );
    } );

    test( '3-D Secure card: failing the challenge does not place a paid order', async ( { page } ) => {
        await readyToPay( page );
        await fillCard( page, CARDS.threeDSecure );
        await clickWhenSettled( placeOrderButton( page ) );
        await answer3DSChallenge( page, 'fail' );

        await expect( errorNotice( page ) ).toBeVisible( { timeout: 60_000 } );
        expect( page.url() ).not.toContain( 'order-received' );
        expect( paidOrders( ordersNow() ) ).toEqual( [] );
        await expect( placeOrderButton( page ) ).toBeEnabled();
    } );

    // -----------------------------------------------------------------------
    // Guests (no address book) can still buy
    // -----------------------------------------------------------------------

    test( 'a guest completes an order by typing an address', async ( { browser } ) => {
        const guest = await browser.newContext( { ignoreHTTPSErrors: true, baseURL: process.env.E2E_BASE_URL || 'https://baltcoffee.local' } );
        await blockGoogle( guest );
        const page = await guest.newPage();
        await openCheckout( page );
        await expect( page.locator( '.wcaba-selector' ) ).toHaveCount( 0 );
        await expect( page.locator( '.wc-block-checkout__create-account input[type="checkbox"]' ) ).not.toBeChecked();

        await page.locator( '#email' ).fill( GUEST_EMAIL );
        await page.locator( '#shipping-first_name' ).fill( 'Gus' );
        await page.locator( '#shipping-last_name' ).fill( 'E2EGuest' );
        await page.locator( '#shipping-address_1' ).fill( '500 Guest Way' );
        await page.locator( '#shipping-city' ).fill( 'Baltimore' );
        await page.locator( '#shipping-state' ).selectOption( 'MD' );
        await page.locator( '#shipping-postcode' ).fill( '21201' );
        await page.locator( '#shipping-phone' ).fill( '4105550199' );
        await expect( page.locator( '.wc-block-components-shipping-rates-control input[type="radio"]:checked' ) ).toHaveCount( 1 );

        await fillCard( page, CARDS.success );
        await placeOrderAndWaitForSuccess( page );

        const guestOrder = paidOrders( ordersNow() ).find( ( o ) => o.billing.email === GUEST_EMAIL );
        expect( guestOrder ).toBeTruthy();
        expect( guestOrder ).toMatchObject( { status: 'processing', payment_method: 'stripe', stripe_intent: true } );
        // "Create an account" is opt-in (the theme no longer pre-ticks it), so an
        // untouched guest checkout stays a guest order.
        expect( guestOrder.customer_id ).toBe( 0 );
        expect( guestOrder.shipping ).toMatchObject( { first_name: 'Gus', last_name: 'E2EGuest', address_1: '500 Guest Way', postcode: '21201' } );
        await guest.close();
    } );
} );
