const { test, expect } = require( '@playwright/test' );
const {
    wp, state, loginContext, blockGoogle, openCheckout, cardsIn, cardIn, nativeAddress1, modal, wcSummary,
    addressInStore, fillModal, clickWhenSettled,
} = require( './helpers' );

test.describe( 'address book on the block checkout', () => {
    test.beforeEach( async ( { context } ) => {
        wp.reseed( state().userId );
        await loginContext( context );
    } );

    // Short local names used throughout the specs below.
    const card = ( page, text ) => cardIn( page, text );
    const cards = ( page ) => cardsIn( page );
    const shippingInStore = ( page ) => addressInStore( page, 'shipping' );

    test( 'lists the saved addresses, default first, with the default selected', async ( { page } ) => {
        await openCheckout( page );

        await expect( cards( page ) ).toHaveCount( 3 );
        await expect( cards( page ).nth( 0 ) ).toContainText( 'E2EHome' );
        await expect( cards( page ).nth( 0 ).locator( '.wcaba-card__select' ) ).toHaveAttribute( 'aria-pressed', 'true' );
        await expect( cards( page ).nth( 1 ).locator( '.wcaba-card__select' ) ).toHaveAttribute( 'aria-pressed', 'false' );
        await expect( card( page, 'E2ELegacy' ).locator( '.wcaba-card__incomplete-badge' ) ).toBeVisible();
        await expect( card( page, 'E2EWork' ).locator( '.wcaba-card__incomplete-badge' ) ).toHaveCount( 0 );
    } );

    test( 'collapses the native form while a card is selected', async ( { page } ) => {
        await openCheckout( page );
        await expect( cards( page ) ).toHaveCount( 3 );
        await expect( nativeAddress1( page ) ).toBeHidden();
    } );

    test( 'the selected default is what checkout holds', async ( { page } ) => {
        await openCheckout( page );
        await expect( cards( page ) ).toHaveCount( 3 );
        await expect.poll( async () => ( await shippingInStore( page ) ).address_1 ).toBe( '100 Home Rd' );
    } );

    test( 'selecting another card applies it to checkout', async ( { page } ) => {
        await openCheckout( page );
        await expect( cards( page ) ).toHaveCount( 3 );

        await card( page, 'E2EWork' ).locator( '.wcaba-card__name' ).click();

        await expect( card( page, 'E2EWork' ).locator( '.wcaba-card__select' ) ).toHaveAttribute( 'aria-pressed', 'true' );
        await expect( card( page, 'E2EHome' ).locator( '.wcaba-card__select' ) ).toHaveAttribute( 'aria-pressed', 'false' );
        await expect.poll( async () => ( await shippingInStore( page ) ).address_1 ).toBe( '200 Work Ave' );
        const after = await shippingInStore( page );
        expect( after ).toMatchObject( { first_name: 'Walt', last_name: 'E2EWork', city: 'Towson', postcode: '21204', state: 'MD', country: 'US' } );
    } );

    test( 'deselecting hands the address back to WooCommerce: summary visible, Edit opens the form, nothing wiped', async ( { page } ) => {
        await openCheckout( page );
        await expect( cards( page ) ).toHaveCount( 3 );
        await card( page, 'E2EWork' ).locator( '.wcaba-card__name' ).click();
        // While one of our cards is selected, WooCommerce's summary and form are out of the way.
        await expect( wcSummary( page ) ).toBeHidden();
        await expect( nativeAddress1( page ) ).toBeHidden();

        await card( page, 'E2EWork' ).locator( '.wcaba-card__name' ).click(); // click the selected card again
        await expect( card( page, 'E2EWork' ).locator( '.wcaba-card__select' ) ).toHaveAttribute( 'aria-pressed', 'false' );

        // Regression: this used to leave NOTHING to edit (summary hidden by CSS, form collapsed by WC).
        await expect( wcSummary( page ) ).toBeVisible();
        await expect( wcSummary( page ) ).toContainText( '200 Work Ave' );
        await clickWhenSettled( wcSummary( page ).getByRole( 'button', { name: /edit/i } ) );
        await expect( nativeAddress1( page ) ).toBeVisible();
        await expect( nativeAddress1( page ) ).toHaveValue( '200 Work Ave' );
        expect( ( await shippingInStore( page ) ).address_1 ).toBe( '200 Work Ave' );
    } );

    test( 'an incomplete address is flagged and can be repaired in the modal', async ( { page } ) => {
        await openCheckout( page );
        await expect( cards( page ) ).toHaveCount( 3 );

        await card( page, 'E2ELegacy' ).locator( '.wcaba-card__name' ).click();
        const banner = page.locator( '.wcaba-selector__incomplete-error' );
        await expect( banner ).toContainText( 'Review this address' );

        await banner.getByRole( 'button', { name: 'Edit Address' } ).click();
        await expect( modal( page ) ).toBeVisible();

        // State is required for the US: saving without one is refused client-side.
        await modal( page ).getByRole( 'button', { name: 'Save Address' } ).click();
        await expect( page.locator( '.wcaba-modal__error' ) ).toHaveText( 'State / Province is required.' );
        await expect( modal( page ) ).toBeVisible();

        await fillModal( page, { state: 'MD', postcode: '21401' } );
        await modal( page ).getByRole( 'button', { name: 'Save Address' } ).click();
        await expect( modal( page ) ).toBeHidden();

        await expect( card( page, 'E2ELegacy' ).locator( '.wcaba-card__incomplete-badge' ) ).toHaveCount( 0 );
        await expect( banner ).toHaveCount( 0 );

        const saved = wp.book( state().userId ).find( ( e ) => e.last_name === 'E2ELegacy' );
        expect( saved ).toMatchObject( { state: 'MD', postcode: '21401' } );
    } );

    test( 'editing a saved address in the modal persists it', async ( { page } ) => {
        await openCheckout( page );
        await expect( cards( page ) ).toHaveCount( 3 );

        await card( page, 'E2EWork' ).hover();
        await clickWhenSettled( card( page, 'E2EWork' ).locator( '.wcaba-card__edit-btn' ) );
        await expect( modal( page ) ).toBeVisible();
        await expect( page.locator( '#wcaba-modal-city' ) ).toHaveValue( 'Towson' );

        await fillModal( page, { city: 'Pikesville' } );
        await modal( page ).getByRole( 'button', { name: 'Save Address' } ).click();
        await expect( modal( page ) ).toBeHidden();
        await expect( card( page, 'E2EWork' ) ).toContainText( 'Pikesville' );

        expect( wp.book( state().userId ).find( ( e ) => e.last_name === 'E2EWork' ).city ).toBe( 'Pikesville' );

        await page.reload();
        await expect( card( page, 'E2EWork' ) ).toContainText( 'Pikesville' );
    } );

    test( 'a new address added in the modal is saved, selected and applied', async ( { page } ) => {
        await openCheckout( page );
        await expect( cards( page ) ).toHaveCount( 3 );

        await clickWhenSettled( page.locator( '#wcaba-shipping-mount .wcaba-selector__add-btn' ) );
        await fillModal( page, {
            first_name: 'Nora', last_name: 'E2ENew', address_1: '400 New Blvd', city: 'Columbia',
            state: 'MD', postcode: '21044', phone: '4105550123',
        } );
        await modal( page ).getByRole( 'button', { name: 'Save Address' } ).click();
        await expect( modal( page ) ).toBeHidden();

        await expect( cards( page ) ).toHaveCount( 4 );
        await expect( card( page, 'E2ENew' ).locator( '.wcaba-card__select' ) ).toHaveAttribute( 'aria-pressed', 'true' );
        await expect.poll( async () => ( await shippingInStore( page ) ).address_1 ).toBe( '400 New Blvd' );
        expect( wp.book( state().userId ) ).toHaveLength( 4 );
    } );

    test( 'the modal rejects an invalid state/country combination from the server too', async ( { page } ) => {
        await openCheckout( page );
        await expect( cards( page ) ).toHaveCount( 3 );

        // Bypass the form's own validation: ask the REST API directly, as the page does.
        const status = await page.evaluate( async () => {
            const p = window.wcaba_checkout_params;
            const res = await fetch( `${ p.rest_url }addresses`, {
                method: 'POST', credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': p.nonce },
                body: JSON.stringify( { first_name: 'A', last_name: 'B', address_1: '1', city: 'C', postcode: '1', phone: '1', country: 'US', state: 'ZZZ' } ),
            } );
            return res.status;
        } );
        expect( status ).toBe( 400 );
        expect( wp.book( state().userId ) ).toHaveLength( 3 );
    } );

    test( 'when WooCommerce holds a different address, no card is falsely shown as selected (CR-015)', async ( { page } ) => {
        wp.reseed( state().userId, { wcMismatch: true } );
        await openCheckout( page );

        await expect( cards( page ) ).toHaveCount( 3 );
        for ( let i = 0; i < 3; i++ ) {
            await expect( cards( page ).nth( i ).locator( '.wcaba-card__select' ) ).toHaveAttribute( 'aria-pressed', 'false' );
        }
        // WooCommerce's own summary of the address it holds is shown and editable.
        await expect( wcSummary( page ) ).toContainText( '999 Elsewhere St' );
        await clickWhenSettled( wcSummary( page ).getByRole( 'button', { name: /edit/i } ) );
        await expect( nativeAddress1( page ) ).toHaveValue( '999 Elsewhere St' );
        await expect.poll( async () => ( await shippingInStore( page ) ).address_1 ).toBe( '999 Elsewhere St' );
    } );

    test( 'the address book loads over REST, authenticated and uncached', async ( { page } ) => {
        const responsePromise = page.waitForResponse( ( r ) => /wc-address-book\/v1\/addresses/.test( r.url() ) && r.request().method() === 'GET' );
        await openCheckout( page );
        const res = await responsePromise;

        expect( res.status() ).toBe( 200 );
        expect( res.headers()[ 'cache-control' ] ).toContain( 'no-store' );
        expect( res.headers().vary ).toMatch( /cookie/i );
        expect( ( await res.json() ).map( ( e ) => e.last_name ).sort() ).toEqual( [ 'E2EHome', 'E2ELegacy', 'E2EWork' ] );
    } );

    test( 'the checkout HTML itself carries no saved addresses (CR-007)', async ( { page } ) => {
        const response = await openCheckout( page );
        const html = await response.text();

        expect( html ).toContain( 'wcaba_checkout_params' ); // our script data is there...
        // ...but not the customer's address book. (Home is excluded: WooCommerce itself
        // preloads the cart, which includes the default address it holds for the customer.)
        for ( const marker of [ 'E2EWork', '200 Work Ave', 'E2ELegacy', '300 Legacy Ln' ] ) {
            expect( html, `checkout HTML must not contain ${ marker }` ).not.toContain( marker );
        }
        expect( html ).not.toMatch( /"addresses"\s*:/ );
    } );

    test( 'if the address book cannot be loaded, WooCommerce\'s own form is left in charge', async ( { page } ) => {
        await page.route( /wc-address-book\/v1\/addresses/, ( route ) => route.abort() );
        const failed = page.waitForEvent( 'requestfailed', ( r ) => /wc-address-book/.test( r.url() ) );
        await openCheckout( page );
        await failed;

        await expect( page.locator( '.wcaba-selector' ) ).toHaveCount( 0 );
        // WooCommerce's own address summary (with Edit) is fully usable, since we are not hiding it.
        await expect( wcSummary( page ) ).toBeVisible();
        await expect( wcSummary( page ) ).toContainText( '100 Home Rd' );
        await clickWhenSettled( wcSummary( page ).getByRole( 'button', { name: /edit/i } ) );
        await expect( nativeAddress1( page ) ).toBeVisible();
        await expect( page.locator( '.wc-block-components-checkout-place-order-button' ) ).toBeVisible();
    } );

    test( 'guests see no address book and the checkout still works', async ( { browser } ) => {
        const guest = await browser.newContext( { ignoreHTTPSErrors: true } );
        await blockGoogle( guest );
        const page = await guest.newPage();
        const response = await openCheckout( page );

        await expect( page.locator( '#shipping-address_1, #billing-address_1' ).first() ).toBeVisible();
        await expect( page.locator( '.wcaba-selector' ) ).toHaveCount( 0 );
        const html = await response.text();
        expect( html ).not.toContain( 'E2E' );
        await guest.close();
    } );
} );
