/**
 * @jest-environment jsdom
 *
 * Google Places wiring in src/checkout/index.js. Kept in its own file so the
 * module loads once with has_google_places enabled and a fake Maps API, without
 * disturbing the mount/self-heal tests in index.test.js.
 */
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';

// AddressBookSelector (imported transitively by ../index) pulls @wordpress/data.
jest.mock( '@wordpress/data', () => ( {
    dispatch: jest.fn( () => ( {
        setShippingAddress:   jest.fn(),
        setBillingAddress:    jest.fn(),
        updateCustomerData:   jest.fn(),
        setValidationErrors:  jest.fn(),
        clearValidationError: jest.fn(),
    } ) ),
    select: jest.fn( () => ( {
        getCustomerData:       jest.fn( () => ( {} ) ),
        hasFinishedResolution: jest.fn( () => true ),
    } ) ),
    subscribe: jest.fn( () => () => {} ),
} ) );

// Fake google.maps.places.Autocomplete — captures the place_changed callback and
// returns whatever getPlaceImpl() yields.
let placeChangedCb;
let getPlaceImpl;
const AutocompleteMock = jest.fn( function ( input, opts ) {
    this.input = input;
    this.opts  = opts;
    this.addListener = ( evt, cb ) => {
        if ( evt === 'place_changed' ) {
            placeChangedCb = cb;
        }
    };
    this.getPlace = () => getPlaceImpl();
} );

const SHIPPING_DOM = `
    <div class="wp-block-woocommerce-checkout">
      <div class="wp-block-woocommerce-checkout-shipping-address-block">
        <div class="wc-block-components-checkout-step">
          <div class="wc-block-components-checkout-step__content">
            <input id="shipping-address_1" />
          </div>
        </div>
      </div>
    </div>`;

const component = ( long_name, types, short_name = long_name ) => ( { long_name, short_name, types } );

// index.js captures `window.wcaba_checkout_params` at import time, so set it
// before requiring the module (import statements hoist above assignments).
let initPlacesForType;
beforeAll( () => {
    // Don't auto-start the mount observer at import; these tests drive initPlacesForType directly.
    Object.defineProperty( document, 'readyState', { configurable: true, get: () => 'loading' } );
    window.wcaba_checkout_params = {
        addresses:           [],
        default_shipping_id: null,
        default_billing_id:  null,
        has_google_places:   true,
        rest_url:            '/wp-json/wc-address-book/v1/',
        nonce:               'x',
        countries:           { US: 'United States' },
        states:              {},
        base_country:        'US',
        i18n:                {},
    };
    // eslint-disable-next-line global-require
    ( { initPlacesForType } = require( '../index' ) );
} );

describe( 'checkout index — Google Places wiring', () => {
    let received;

    function collect( e ) {
        received.push( e.detail );
    }

    beforeEach( () => {
        placeChangedCb = null;
        getPlaceImpl   = () => ( {} );
        AutocompleteMock.mockClear();
        window.google  = { maps: { places: { Autocomplete: AutocompleteMock } } };
        window.wcaba_checkout_params.has_google_places = true;
        document.body.innerHTML = SHIPPING_DOM;
        received = [];
        document.addEventListener( 'wcaba:places-address', collect );
    } );

    afterEach( () => {
        document.removeEventListener( 'wcaba:places-address', collect );
        document.body.innerHTML = '';
        delete window.google;
    } );

    it( 'dispatches wcaba:places-address with only the fields Google returned', () => {
        initPlacesForType( 'shipping' );
        expect( AutocompleteMock ).toHaveBeenCalledTimes( 1 );
        expect( typeof placeChangedCb ).toBe( 'function' );

        // Google returned street + state + country but no city component.
        getPlaceImpl = () => ( {
            address_components: [
                component( '9', [ 'street_number' ] ),
                component( 'Oak Ave', [ 'route' ] ),
                component( 'Maryland', [ 'administrative_area_level_1' ], 'MD' ),
                component( 'United States', [ 'country' ], 'US' ),
            ],
        } );
        act( () => placeChangedCb() );

        expect( received ).toEqual( [ {
            addressType: 'shipping',
            addressData: { address_1: '9 Oak Ave', state: 'MD', country: 'US' },
        } ] );
        // No empty city key that would blank a typed value downstream.
        expect( received[ 0 ].addressData ).not.toHaveProperty( 'city' );
    } );

    it( 'does not dispatch when the place has no usable components', () => {
        initPlacesForType( 'shipping' );
        getPlaceImpl = () => ( { address_components: [] } );
        act( () => placeChangedCb() );
        expect( received ).toEqual( [] );
    } );

    it( 'does not re-attach Places to an input it already wired', () => {
        initPlacesForType( 'shipping' );
        initPlacesForType( 'shipping' );
        expect( AutocompleteMock ).toHaveBeenCalledTimes( 1 );
    } );

    it( 'no-ops when has_google_places is off', () => {
        window.wcaba_checkout_params.has_google_places = false;
        document.body.innerHTML = SHIPPING_DOM;
        initPlacesForType( 'shipping' );
        expect( AutocompleteMock ).not.toHaveBeenCalled();
    } );

    it( 'attaches when the Maps script arrives inside the retry window', () => {
        delete window.google;
        jest.useFakeTimers();
        try {
            initPlacesForType( 'shipping' );
            expect( AutocompleteMock ).not.toHaveBeenCalled();

            // Maps arrives 3s in — inside the 10s retry window.
            jest.advanceTimersByTime( 3000 );
            window.google = { maps: { places: { Autocomplete: AutocompleteMock } } };
            jest.advanceTimersByTime( 500 );

            expect( AutocompleteMock ).toHaveBeenCalledTimes( 1 );
            expect( document.querySelector( '#shipping-address_1' ).dataset.wcabaPlaces ).toBe( 'true' );
        } finally {
            jest.useRealTimers();
        }
    } );
} );
