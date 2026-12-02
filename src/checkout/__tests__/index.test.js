/**
 * @jest-environment jsdom
 */
import React from 'react';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';

// The rendered AddressBookSelector pulls from @wordpress/data; stub it.
jest.mock( '@wordpress/data', () => ( {
    dispatch: jest.fn( () => ( {
        setShippingAddress:   jest.fn(),
        setBillingAddress:    jest.fn(),
        updateCustomerData:   jest.fn(),
        setValidationErrors:  jest.fn(),
        clearValidationError: jest.fn(),
    } ) ),
    select: jest.fn( () => ( {
        getCustomerData:         jest.fn( () => ( {} ) ),
        hasFinishedResolution:   jest.fn( () => true ),
    } ) ),
    subscribe: jest.fn( () => () => {} ),
} ) );

// Pretend the document is still parsing so index.js waits for DOMContentLoaded
// (jsdom reports 'complete', which would make the module start at import time).
Object.defineProperty( document, 'readyState', { configurable: true, get: () => 'loading' } );

// The address book is fetched over REST at startup (it is no longer printed into the page).
global.fetch = jest.fn( () => Promise.resolve( { ok: true, json: async () => [] } ) );

function buildCheckoutDom() {
    const container = document.createElement( 'div' );
    container.className = 'wp-block-woocommerce-checkout';
    container.innerHTML = `
        <div class="wp-block-woocommerce-checkout-billing-address-block">
            <div class="wc-block-components-checkout-step">
                <div class="wc-block-components-checkout-step__content"></div>
            </div>
        </div>
        <div class="wp-block-woocommerce-checkout-shipping-address-block">
            <div class="wc-block-components-checkout-step">
                <div class="wc-block-components-checkout-step__content"></div>
            </div>
        </div>
    `;
    document.body.appendChild( container );
    return container;
}

describe( 'checkout index — mounting', () => {
    let container;

    beforeEach( () => {
        window.wcaba_checkout_params = {
            addresses:           [],
            default_shipping_id: null,
            default_billing_id:  null,
            has_google_places:   false,
            rest_url:            '/wp-json/wc-address-book/v1/',
            nonce:               'x',
            countries:           {},
            states:              {},
            base_country:        'US',
            i18n:                {},
        };
    } );

    afterEach( () => {
        container?.remove();
        delete window.wcaba_checkout_params;
        // Module-level handlers/observers persist, so clean the leftover mounts.
        document.querySelectorAll( '[id^="wcaba-"]-mount, [id*="-mount"]' ).forEach( ( el ) => el.remove() );
    } );

    const boot = async () => {
        await import( '../index' );
        await act( async () => {
            document.dispatchEvent( new Event( 'DOMContentLoaded' ) );
        } );
    };

    it( 'mounts the selector into both billing and shipping steps', async () => {
        container = buildCheckoutDom();
        await boot();

        expect( document.getElementById( 'wcaba-billing-mount' ) ).toBeTruthy();
        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeTruthy();
        expect( document.querySelectorAll( '.wcaba-selector' ) ).toHaveLength( 2 );
    } );

    it( 're-mounts a selector after WooCommerce discards it (self-healing)', async () => {
        container = buildCheckoutDom();
        await boot();

        const billingMount = document.getElementById( 'wcaba-billing-mount' );
        expect( billingMount ).toBeTruthy();

        // WC re-render discards the mount div and rebuilds the step's inner content.
        await act( async () => {
            billingMount.remove();
            const content = document.querySelector(
                '.wp-block-woocommerce-checkout-billing-address-block .wc-block-components-checkout-step__content'
            );
            content.innerHTML = '<div class="wc-field"></div>';
        } );

        // Any subsequent DOM change makes the observer re-assert the missing mount.
        await act( async () => {
            const el = document.createElement( 'div' );
            document.querySelector( '.wp-block-woocommerce-checkout' ).appendChild( el );
        } );

        expect( document.getElementById( 'wcaba-billing-mount' ) ).toBeTruthy();
    } );
} );

// ---------------------------------------------------------------------------
// Tests — self-healing for the shipping step
// ---------------------------------------------------------------------------

describe( 'checkout index — shipping self-heal', () => {
    let container;

    beforeEach( () => {
        window.wcaba_checkout_params = {
            addresses:           [],
            default_shipping_id: null,
            default_billing_id:  null,
            has_google_places:   false,
            rest_url:            '/wp-json/wc-address-book/v1/',
            nonce:               'x',
            countries:           {},
            states:              {},
            base_country:        'US',
            i18n:                {},
        };
    } );

    afterEach( () => {
        container?.remove();
        delete window.wcaba_checkout_params;
        document.querySelectorAll( '[id$="-mount"]' ).forEach( ( el ) => el.remove() );
    } );

    const boot = async () => {
        // The module is already cached from the first describe block's import.
        // DOMContentLoaded triggers startObserver(), which mounts the selectors.
        await act( async () => {
            document.dispatchEvent( new Event( 'DOMContentLoaded' ) );
        } );
    };

    it( 're-mounts the shipping selector after WooCommerce discards it (self-healing)', async () => {
        container = buildCheckoutDom();
        await boot();

        const shippingMount = document.getElementById( 'wcaba-shipping-mount' );
        expect( shippingMount ).toBeTruthy();

        // Simulate WC rebuilding the shipping step's inner content.
        await act( async () => {
            shippingMount.remove();
            const content = document.querySelector(
                '.wp-block-woocommerce-checkout-shipping-address-block .wc-block-components-checkout-step__content'
            );
            content.innerHTML = '<div class="wc-field"></div>';
        } );

        // Any subsequent DOM mutation wakes the observer.
        await act( async () => {
            const el = document.createElement( 'div' );
            document.querySelector( '.wp-block-woocommerce-checkout' ).appendChild( el );
        } );

        expect( document.getElementById( 'wcaba-shipping-mount' ) ).toBeTruthy();
    } );
} );
