// End-to-end: the My Account "Address Book" page (server-rendered list + add/edit form,
// POST handler, delete with confirmation) and the legacy edit-address redirect.
const { test, expect } = require( '@playwright/test' );
const { wp, state, loginContext, blockGoogle } = require( './helpers' );

const BOOK_URL = '/my-account/address-book/';

test.describe( 'My Account address book', () => {
    // Ids of the addresses seeded for THIS test (reseeding generates new random ids).
    let seeded;

    test.beforeEach( async ( { context } ) => {
        seeded = wp.reseed( state().userId ).ids;
        await loginContext( context );
    } );

    const cardEls = ( page ) => page.locator( '.wcaba-account-card' );
    const cardFor = ( page, text ) => page.locator( '.wcaba-account-card', { hasText: text } );
    const field = ( page, name ) => page.locator( `#wcaba-field-${ name }` );
    const notice = ( page ) => page.locator( '.woocommerce-message, .woocommerce-error, .woocommerce-notices-wrapper li' ).first();
    const save = ( page ) => page.locator( '#wcaba-address-form button[type="submit"]' );

    async function fillForm( page, values ) {
        for ( const [ name, value ] of Object.entries( values ) ) {
            const el = field( page, name );
            if ( await el.evaluate( ( n ) => n.tagName === 'SELECT' ) ) {
                await el.selectOption( value );
            } else {
                await el.fill( value );
            }
        }
    }

    async function openAddForm( page ) {
        await page.locator( '#wcaba-add-new-btn' ).click();
        await expect( page.locator( '#wcaba-form-wrapper' ) ).toBeVisible();
    }

    test( 'lists every saved address with its default flags', async ( { page } ) => {
        await page.goto( BOOK_URL );
        await expect( cardEls( page ) ).toHaveCount( 3 );
        // Default shipping first, as on checkout.
        await expect( cardEls( page ).first() ).toContainText( 'E2EHome' );
        await expect( cardEls( page ).first() ).toContainText( /default shipping/i );
        await expect( cardEls( page ).first() ).toContainText( /default billing/i );
        await expect( cardFor( page, 'E2EWork' ) ).not.toContainText( /default/i );
        await expect( cardFor( page, 'E2EWork' ).locator( 'a[href^="tel:"]' ) ).toHaveText( '4105550100' );
    } );

    test( 'the account menu offers Address Book instead of WooCommerce\'s Addresses', async ( { page } ) => {
        await page.goto( '/my-account/' );
        const nav = page.locator( '.woocommerce-MyAccount-navigation' );
        await expect( nav.getByRole( 'link', { name: 'Address Book' } ) ).toBeVisible();
        await expect( nav.getByRole( 'link', { name: /^Addresses$/ } ) ).toHaveCount( 0 );
    } );

    test( 'old edit-address links are forwarded to the address book (302)', async ( { page } ) => {
        for ( const path of [ '/my-account/edit-address/', '/my-account/edit-address/shipping/', '/my-account/edit-address/billing/' ] ) {
            const response = await page.request.get( path, { maxRedirects: 0 } );
            expect( response.status(), path ).toBe( 302 );
            expect( response.headers().location, path ).toContain( BOOK_URL );
        }
    } );

    test( 'adds an address through the form', async ( { page } ) => {
        await page.goto( BOOK_URL );
        await openAddForm( page );
        // Name/email/phone are prefilled from the account.
        await expect( field( page, 'email' ) ).not.toHaveValue( '' );

        await fillForm( page, {
            address_label: 'Cabin', first_name: 'Cam', last_name: 'E2ECabin', address_1: '600 Cabin Ln',
            city: 'Frederick', state: 'MD', postcode: '21701', phone: '4105550166',
        } );
        await save( page ).click();

        await expect( notice( page ) ).toContainText( /saved successfully/i );
        await expect( cardEls( page ) ).toHaveCount( 4 );
        await expect( cardFor( page, 'E2ECabin' ) ).toContainText( '600 Cabin Ln' );
        expect( wp.book( state().userId ) ).toHaveLength( 4 );
    } );

    test( 'refuses an incomplete form in the browser before anything is sent', async ( { page } ) => {
        await page.goto( BOOK_URL );
        await openAddForm( page );
        await fillForm( page, { first_name: 'Only', last_name: 'Partial' } );

        let requests = 0;
        // Match the literal endpoint path: the store's gtag beacons POST to
        // google.com with the page URL embedded (encoded) in the query string,
        // so a bare 'address-book' substring would count those too.
        page.on( 'request', ( r ) => { if ( r.method() === 'POST' && r.url().includes( '/my-account/address-book/' ) ) requests++; } );
        await save( page ).click();

        expect( await field( page, 'address_1' ).evaluate( ( el ) => el.validationMessage ) ).toBe( 'Street Address is required.' );
        expect( requests ).toBe( 0 );
        expect( wp.book( state().userId ) ).toHaveLength( 3 );
    } );

    test( 'state is a dropdown where the country has states, and optional where it has none', async ( { page } ) => {
        await page.goto( BOOK_URL );
        await openAddForm( page );

        await expect( field( page, 'state' ) ).toHaveJSProperty( 'tagName', 'SELECT' );
        await expect( field( page, 'state' ) ).toHaveJSProperty( 'required', true );

        await field( page, 'country' ).selectOption( 'AS' ); // American Samoa: no state list on this store
        await expect( field( page, 'state' ) ).toHaveJSProperty( 'tagName', 'INPUT' );
        await expect( field( page, 'state' ) ).toHaveJSProperty( 'required', false );

        await fillForm( page, { first_name: 'Sam', last_name: 'E2EAS', address_1: '1 Beach Rd', city: 'Pago Pago', postcode: '96799', phone: '6845550100' } );
        await save( page ).click();
        await expect( notice( page ) ).toContainText( /saved successfully/i );
        expect( wp.book( state().userId ).find( ( e ) => e.last_name === 'E2EAS' ).country ).toBe( 'AS' );
    } );

    test( 'edits an address: the form is pre-filled and the change persists', async ( { page } ) => {
        await page.goto( BOOK_URL );
        await cardFor( page, 'E2EWork' ).getByRole( 'button', { name: /edit/i } ).click();

        await expect( page.locator( '#wcaba-form-heading' ) ).toHaveText( /edit address/i );
        await expect( field( page, 'address_1' ) ).toHaveValue( '200 Work Ave' );
        await expect( field( page, 'state' ) ).toHaveValue( 'MD' );

        await field( page, 'city' ).fill( 'Pikesville' );
        await save( page ).click();

        await expect( notice( page ) ).toContainText( /saved successfully/i );
        await expect( cardFor( page, 'E2EWork' ) ).toContainText( 'Pikesville' );
        await expect( cardEls( page ) ).toHaveCount( 3 ); // updated in place, not duplicated
        expect( wp.book( state().userId ).find( ( e ) => e.last_name === 'E2EWork' ).city ).toBe( 'Pikesville' );
    } );

    test( 'making an address the default clears the previous default', async ( { page } ) => {
        await page.goto( BOOK_URL );
        await cardFor( page, 'E2EWork' ).getByRole( 'button', { name: /edit/i } ).click();
        await field( page, 'default_shipping' ).check();
        await save( page ).click();
        await expect( notice( page ) ).toContainText( /saved successfully/i );

        await expect( cardEls( page ).first() ).toContainText( 'E2EWork' ); // defaults sort first
        await expect( cardFor( page, 'E2EHome' ) ).not.toContainText( /default shipping/i );
        await expect( cardFor( page, 'E2EHome' ) ).toContainText( /default billing/i ); // untouched
        const book = wp.book( state().userId );
        expect( book.filter( ( e ) => e.default_shipping ) ).toHaveLength( 1 );
    } );

    test( 'delete asks for confirmation: cancel keeps it, OK removes it', async ( { page } ) => {
        await page.goto( BOOK_URL );

        page.once( 'dialog', ( d ) => d.dismiss() );
        await cardFor( page, 'E2ELegacy' ).getByRole( 'button', { name: /delete/i } ).click();
        await expect( cardEls( page ) ).toHaveCount( 3 );
        expect( wp.book( state().userId ) ).toHaveLength( 3 );

        page.once( 'dialog', ( d ) => { expect( d.message() ).toMatch( /delete this address/i ); d.accept(); } );
        await cardFor( page, 'E2ELegacy' ).getByRole( 'button', { name: /delete/i } ).click();
        await expect( notice( page ) ).toContainText( /deleted/i );
        await expect( cardEls( page ) ).toHaveCount( 2 );
        expect( wp.book( state().userId ).map( ( e ) => e.last_name ) ).not.toContain( 'E2ELegacy' );
    } );

    // CR-029: a save that fails server-side validation keeps what the customer typed, but only
    // in that one response: nothing is stored on the server.
    test( 'a failed save re-opens the form with the typed values and stores nothing', async ( { page } ) => {
        await page.goto( BOOK_URL );
        await openAddForm( page );
        await fillForm( page, {
            first_name: 'Pat', last_name: 'E2EKept', address_1: '7 Typed St', city: 'Baltimore',
            state: 'MD', postcode: '21201', phone: '4105550177', email: 'not-an-email',
        } );
        await save( page ).click();

        await expect( notice( page ) ).toContainText( /valid email/i );
        await expect( page.locator( '#wcaba-form-wrapper' ) ).toBeVisible();
        await expect( field( page, 'first_name' ) ).toHaveValue( 'Pat' );
        await expect( field( page, 'last_name' ) ).toHaveValue( 'E2EKept' );
        await expect( field( page, 'address_1' ) ).toHaveValue( '7 Typed St' );
        await expect( field( page, 'state' ) ).toHaveValue( 'MD' );
        await expect( field( page, 'email' ) ).toHaveValue( 'not-an-email' );

        // Nothing saved, and no copy of the input kept in the database.
        expect( wp.book( state().userId ) ).toHaveLength( 3 );
        expect( wp.persistedFormRows() ).toBe( 0 );

        // Fixing the email and resubmitting succeeds from the re-rendered form.
        await field( page, 'email' ).fill( 'pat@example.test' );
        await save( page ).click();
        await expect( notice( page ) ).toContainText( /saved successfully/i );
        await expect( cardEls( page ) ).toHaveCount( 4 );

        // A fresh load afterwards shows a clean, closed form: nothing was remembered.
        await page.goto( BOOK_URL );
        await expect( page.locator( '#wcaba-form-wrapper' ) ).toBeHidden();
        expect( wp.persistedFormRows() ).toBe( 0 );
    } );

    test( 'abandoning a failed save leaves no trace for the next visit', async ( { page } ) => {
        await page.goto( BOOK_URL );
        await openAddForm( page );
        await fillForm( page, { first_name: 'Quit', last_name: 'E2EAbandon', address_1: '1 Gone St', city: 'X', state: 'MD', postcode: '1', phone: '1', email: 'bad' } );
        await save( page ).click();
        await expect( notice( page ) ).toContainText( /valid email/i );

        await page.goto( BOOK_URL ); // walk away and come back
        await expect( page.locator( '#wcaba-form-wrapper' ) ).toBeHidden();
        expect( await page.content() ).not.toContain( 'E2EAbandon' );
        expect( wp.persistedFormRows() ).toBe( 0 );
    } );

    // CR-026: a forged cross-site POST (valid login cookie, no valid nonce) must change
    // nothing and must not plant anything in the customer's edit form.
    test( 'a forged save without a valid nonce is refused and plants nothing in the form', async ( { page, context } ) => {
        const homeId = seeded.home;
        const forged = {
            wcaba_action: 'save_address', address_id: String( homeId ),
            first_name: 'Mallory', last_name: 'Attacker', address_1: '1 Evil Way', city: 'Nowhere',
            country: 'US', state: 'MD', postcode: '00000', phone: '555',
        };
        for ( const nonce of [ undefined, 'forged', '' ] ) {
            const response = await context.request.post( BOOK_URL, {
                form: nonce === undefined ? forged : { ...forged, _nonce: nonce },
                headers: { Origin: 'https://evil.example', Referer: 'https://evil.example/x' },
                maxRedirects: 0,
            } );
            // Post/redirect/get: no page is rendered in response to the forged POST.
            expect( response.status(), `nonce=${ nonce }` ).toBe( 302 );
            expect( response.headers().location ).toContain( BOOK_URL );
            expect( await response.text() ).not.toContain( 'Mallory' );
        }

        // The customer's own address is untouched and the page offers no pre-filled form.
        expect( wp.book( state().userId ).find( ( e ) => e.address_id === homeId ).address_1 ).toBe( '100 Home Rd' );
        const html = await ( await context.request.get( BOOK_URL ) ).text();
        expect( html ).not.toContain( 'Mallory' );
        expect( html ).not.toContain( 'data-submitted' );

        // What the customer sees after one more forged request: the refusal, and a closed form.
        // (WooCommerce notices are one-shot, so this must be the last request before the page load.)
        await context.request.post( BOOK_URL, { form: forged, maxRedirects: 0 } );
        await page.goto( BOOK_URL );
        await expect( page.locator( '.woocommerce-error, .woocommerce-message' ).first() ).toContainText( /security check failed/i );
        await expect( page.locator( '#wcaba-form-wrapper' ) ).toBeHidden();
        await expect( page.locator( '#wcaba-address-form [name="first_name"]' ) ).toHaveValue( '' );
    } );

    test( 'a visitor who is not logged in gets the login form, not any address data', async ( { browser } ) => {
        const guest = await browser.newContext( { ignoreHTTPSErrors: true, baseURL: process.env.E2E_BASE_URL || 'https://baltcoffee.local' } );
        await blockGoogle( guest );
        const page = await guest.newPage();
        const response = await page.goto( BOOK_URL );

        await expect( page.locator( 'form.woocommerce-form-login, form.login' ).first() ).toBeVisible();
        const html = await response.text();
        expect( html ).not.toContain( 'E2E' );
        expect( html ).not.toContain( 'wcaba_account_params' ); // no scripts/nonces for logged-out visitors
        expect( html ).not.toContain( 'maps.googleapis.com' );
        await guest.close();
    } );
} );
