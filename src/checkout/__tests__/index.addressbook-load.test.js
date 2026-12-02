/**
 * @jest-environment jsdom
 *
 * CR-007: the saved addresses are fetched over REST at startup instead of being
 * printed into the page, and the selector mounts only after they arrive.
 */
jest.mock( '@wordpress/data', () => ( {
    dispatch: jest.fn( () => ( {
        setShippingAddress: jest.fn(), setBillingAddress: jest.fn(), updateCustomerData: jest.fn(),
        setValidationErrors: jest.fn(), clearValidationError: jest.fn(),
    } ) ),
    select: jest.fn( () => ( { getCustomerData: jest.fn( () => ( {} ) ), hasFinishedResolution: jest.fn( () => true ) } ) ),
    subscribe: jest.fn( () => () => {} ),
} ) );

const CHECKOUT = `
  <div class="wp-block-woocommerce-checkout">
    <div class="wp-block-woocommerce-checkout-billing-address-block wc-block-components-checkout-step">
      <div class="wc-block-components-checkout-step__content"></div></div>
    <div class="wp-block-woocommerce-checkout-shipping-address-block wc-block-components-checkout-step">
      <div class="wc-block-components-checkout-step__content"><input id="shipping-first_name" value="native"></div></div>
  </div>`;

const entry = ( id, over = {} ) => ( {
    address_id: id, first_name: `Name${ id }`, last_name: 'Smith', company: '', address_1: `${ id } Main St`, address_2: '',
    city: 'Baltimore', state: 'MD', postcode: '21201', country: 'US', phone: '5', email: '', address_label: '',
    default_shipping: 0, default_billing: 0, ...over,
} );

async function load( fetchImpl ) {
    jest.resetModules();
    Object.defineProperty( document, 'readyState', { configurable: true, get: () => 'complete' } );
    document.body.innerHTML = CHECKOUT;
    // Personal data must not be in the localized page params any more.
    window.wcaba_checkout_params = {
        has_google_places: false, rest_url: '/wp-json/wc-address-book/v1/', nonce: 'nonce-1',
        countries: { US: 'United States' }, states: { US: { MD: 'Maryland' } }, locale: {}, base_country: 'US', i18n: {},
    };
    global.fetch = fetchImpl;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const { act } = require( 'react' ); // eslint-disable-line global-require
    await act( async () => { require( '../index' ); } ); // eslint-disable-line global-require
    await act( async () => { await new Promise( ( r ) => setTimeout( r, 0 ) ); } );
    return act;
}

afterEach( () => {
    document.body.innerHTML = '';
    delete window.wcaba_checkout_params;
    jest.restoreAllMocks();
} );

describe( 'checkout address book loading', () => {
    it( 'fetches the book once, authenticated, and mounts both selectors with it', async () => {
        const fetchImpl = jest.fn( () => Promise.resolve( { ok: true, json: async () => [ entry( 1 ), entry( 2, { default_shipping: 1 } ) ] } ) );
        await load( fetchImpl );

        expect( fetchImpl ).toHaveBeenCalledTimes( 1 );
        expect( fetchImpl.mock.calls[ 0 ][ 0 ] ).toBe( '/wp-json/wc-address-book/v1/addresses' );
        expect( fetchImpl.mock.calls[ 0 ][ 1 ].headers[ 'X-WP-Nonce' ] ).toBe( 'nonce-1' );

        expect( document.getElementById( 'wcaba-billing-mount' ) ).toBeTruthy();
        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeTruthy();
        const cards = document.querySelectorAll( '#wcaba-shipping-mount .wcaba-card__select' );
        expect( cards ).toHaveLength( 2 );
        // Default shipping (id 2) is listed first and is the selected card.
        expect( cards[ 0 ].textContent ).toContain( '2 Main St' );
        expect( cards[ 0 ].getAttribute( 'aria-pressed' ) ).toBe( 'true' );
    } );

    it( 'does not rely on addresses printed into the page params', async () => {
        const fetchImpl = jest.fn( () => Promise.resolve( { ok: true, json: async () => [ entry( 7 ) ] } ) );
        await load( fetchImpl );
        // A stale/injected inline copy is ignored: what is shown comes from REST.
        expect( document.querySelector( '#wcaba-shipping-mount .wcaba-card__select' ).textContent ).toContain( '7 Main St' );
    } );

    it( 'mounts the selector with an add button when the customer has no saved addresses', async () => {
        await load( jest.fn( () => Promise.resolve( { ok: true, json: async () => [] } ) ) );
        expect( document.querySelector( '#wcaba-shipping-mount .wcaba-selector__add-btn' ) ).toBeTruthy();
        expect( document.querySelectorAll( '.wcaba-card' ) ).toHaveLength( 0 );
    } );

    it( 'leaves the native form alone, without throwing, when the request fails', async () => {
        const warn = jest.spyOn( console, 'warn' ).mockImplementation( () => {} );
        await load( jest.fn( () => Promise.resolve( { ok: false, status: 500, json: async () => ( {} ) } ) ) );

        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeNull();
        expect( document.getElementById( 'wcaba-billing-mount' ) ).toBeNull();
        expect( document.getElementById( 'shipping-first_name' ).value ).toBe( 'native' );
        expect( warn ).toHaveBeenCalled();
    } );

    it( 'leaves the native form alone on a network error', async () => {
        jest.spyOn( console, 'warn' ).mockImplementation( () => {} );
        await load( jest.fn( () => Promise.reject( new Error( 'offline' ) ) ) );
        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeNull();
    } );

    it( 'retries a failed load on the next checkout re-render and mounts when it succeeds', async () => {
        jest.spyOn( console, 'warn' ).mockImplementation( () => {} );
        const fetchImpl = jest.fn()
            .mockImplementationOnce( () => Promise.resolve( { ok: false, status: 500, json: async () => ( {} ) } ) )
            .mockImplementation( () => Promise.resolve( { ok: true, json: async () => [ entry( 3 ) ] } ) );
        const act = await load( fetchImpl );
        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeNull();

        // A WC re-render (any DOM change under the checkout) triggers the retry.
        await act( async () => {
            document.querySelector( '.wp-block-woocommerce-checkout' ).appendChild( document.createElement( 'div' ) );
            await new Promise( ( r ) => setTimeout( r, 0 ) );
            await new Promise( ( r ) => setTimeout( r, 0 ) );
        } );

        expect( fetchImpl ).toHaveBeenCalledTimes( 2 );
        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeTruthy();
        expect( document.querySelector( '#wcaba-shipping-mount .wcaba-card__select' ).textContent ).toContain( '3 Main St' );
    } );

    it( 'gives up after repeated failures instead of refetching forever', async () => {
        const warn = jest.spyOn( console, 'warn' ).mockImplementation( () => {} );
        const fetchImpl = jest.fn( () => Promise.resolve( { ok: false, status: 500, json: async () => ( {} ) } ) );
        const act = await load( fetchImpl );

        // More re-renders than the retry budget allows.
        await act( async () => {
            for ( let i = 0; i < 8; i++ ) {
                document.querySelector( '.wp-block-woocommerce-checkout' ).appendChild( document.createElement( 'div' ) );
                await new Promise( ( r ) => setTimeout( r, 0 ) );
                await new Promise( ( r ) => setTimeout( r, 0 ) );
            }
        } );

        // Initial load + 4 retries, then silence: no mounts, no more requests.
        expect( fetchImpl ).toHaveBeenCalledTimes( 5 );
        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeNull();
        // First failure and final give-up are logged; intermediate retries stay quiet.
        expect( warn ).toHaveBeenCalledTimes( 2 );
    } );

    it( 'does not mount before the request has resolved', async () => {
        jest.resetModules();
        Object.defineProperty( document, 'readyState', { configurable: true, get: () => 'complete' } );
        document.body.innerHTML = CHECKOUT;
        window.wcaba_checkout_params = { has_google_places: false, rest_url: '/r/', nonce: 'n', countries: {}, states: {}, i18n: {} };
        let release;
        global.fetch = jest.fn( () => new Promise( ( resolve ) => { release = () => resolve( { ok: true, json: async () => [ entry( 1 ) ] } ); } ) );
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const { act } = require( 'react' ); // eslint-disable-line global-require
        await act( async () => { require( '../index' ); } ); // eslint-disable-line global-require

        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeNull(); // still pending
        await act( async () => { release(); await new Promise( ( r ) => setTimeout( r, 0 ) ); } );
        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeTruthy();
    } );
} );
