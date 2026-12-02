/**
 * @jest-environment jsdom
 *
 * CR-019: startup when the script is loaded after DOMContentLoaded, and Places
 * re-attachment when WooCommerce replaces the address_1 input in place.
 */
import '@testing-library/jest-dom';

jest.mock( '@wordpress/data', () => ( {
    dispatch: jest.fn( () => ( {
        setShippingAddress: jest.fn(), setBillingAddress: jest.fn(), updateCustomerData: jest.fn(),
        setValidationErrors: jest.fn(), clearValidationError: jest.fn(),
    } ) ),
    select: jest.fn( () => ( { getCustomerData: jest.fn( () => ( {} ) ), hasFinishedResolution: jest.fn( () => true ) } ) ),
    subscribe: jest.fn( () => () => {} ),
} ) );

const AutocompleteMock = jest.fn( function () {
    this.addListener = () => {};
    this.getPlace = () => ( {} );
} );

const CHECKOUT = `
    <div class="wp-block-woocommerce-checkout">
      <div class="wp-block-woocommerce-checkout-billing-address-block">
        <div class="wc-block-components-checkout-step"><div class="wc-block-components-checkout-step__content"></div></div>
      </div>
      <div class="wp-block-woocommerce-checkout-shipping-address-block">
        <div class="wc-block-components-checkout-step"><div class="wc-block-components-checkout-step__content">
          <input id="shipping-address_1" />
        </div></div>
      </div>
    </div>`;

// jest.resetModules() gives index.js its own React; `act` must come from the same
// module registry or React warns about updates outside act().
const loadModule = async ( { readyState, google } ) => {
    jest.resetModules();
    Object.defineProperty( document, 'readyState', { configurable: true, get: () => readyState } );
    window.wcaba_checkout_params = {
        addresses: [], default_shipping_id: null, default_billing_id: null, has_google_places: !! google,
        rest_url: '/x/', nonce: 'n', countries: { US: 'United States' }, states: {}, base_country: 'US', i18n: {},
    };
    if ( google ) {
        window.google = { maps: { places: { Autocomplete: AutocompleteMock } } };
    }
    document.body.innerHTML = CHECKOUT;
    global.fetch = jest.fn( () => Promise.resolve( { ok: true, json: async () => [] } ) );
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    // eslint-disable-next-line global-require
    const { act } = require( 'react' );
    await act( async () => { require( '../index' ); } ); // eslint-disable-line global-require
    return act;
};

afterEach( () => {
    document.body.innerHTML = '';
    delete window.google;
    delete window.wcaba_checkout_params;
    AutocompleteMock.mockClear();
} );

describe( 'checkout index — startup timing', () => {
    it( 'starts immediately when the DOM is already parsed (no DOMContentLoaded will ever fire)', async () => {
        await loadModule( { readyState: 'complete' } );
        expect( document.getElementById( 'wcaba-billing-mount' ) ).toBeTruthy();
        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeTruthy();
    } );

    it( 'waits for DOMContentLoaded while the document is still loading', async () => {
        const act = await loadModule( { readyState: 'loading' } );
        expect( document.getElementById( 'wcaba-billing-mount' ) ).toBeNull();

        await act( async () => { document.dispatchEvent( new Event( 'DOMContentLoaded' ) ); } );
        expect( document.getElementById( 'wcaba-billing-mount' ) ).toBeTruthy();
    } );
} );

describe( 'checkout index — Places survives WC replacing the input', () => {
    it( 're-attaches autocomplete to a replacement address_1 input while the mount stays', async () => {
        const act = await loadModule( { readyState: 'complete', google: true } );
        expect( AutocompleteMock ).toHaveBeenCalledTimes( 1 );
        expect( document.getElementById( 'shipping-address_1' ).dataset.wcabaPlaces ).toBe( 'true' );

        // WC swaps the input for a fresh element; our mount div is untouched.
        await act( async () => {
            const old = document.getElementById( 'shipping-address_1' );
            const fresh = document.createElement( 'input' );
            fresh.id = 'shipping-address_1';
            old.replaceWith( fresh );
        } );

        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeTruthy();
        expect( AutocompleteMock ).toHaveBeenCalledTimes( 2 );
        expect( document.getElementById( 'shipping-address_1' ).dataset.wcabaPlaces ).toBe( 'true' );
    } );

    it( 'does not attach twice when unrelated DOM changes happen', async () => {
        const act = await loadModule( { readyState: 'complete', google: true } );
        await act( async () => {
            document.querySelector( '.wp-block-woocommerce-checkout' ).appendChild( document.createElement( 'div' ) );
        } );
        expect( AutocompleteMock ).toHaveBeenCalledTimes( 1 );
    } );
} );
