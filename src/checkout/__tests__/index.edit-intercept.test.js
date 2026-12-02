/**
 * @jest-environment jsdom
 *
 * WC "Edit" button interception: we take over the click only when a saved card is
 * selected AND the selector claims the open-modal request; otherwise WC's own
 * Edit behaviour must be left intact.
 */
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock( '@wordpress/data', () => ( {
    dispatch: jest.fn( () => ( {
        setShippingAddress: jest.fn(), setBillingAddress: jest.fn(), updateCustomerData: jest.fn(),
        setValidationErrors: jest.fn(), clearValidationError: jest.fn(),
    } ) ),
    select: jest.fn( () => ( { getCustomerData: jest.fn( () => ( {} ) ), hasFinishedResolution: jest.fn( () => true ) } ) ),
    subscribe: jest.fn( () => () => {} ),
} ) );

Object.defineProperty( document, 'readyState', { configurable: true, get: () => 'loading' } );

// The address book is fetched over REST at startup (it is no longer printed into the page).
global.fetch = jest.fn( () => Promise.resolve( { ok: true, json: async () => [] } ) );

const DOM = `
  <div class="wp-block-woocommerce-checkout">
    <!-- As in real WC: the address block element is itself the checkout step. -->
    <div class="wp-block-woocommerce-checkout-shipping-address-block wc-block-components-checkout-step">
      <button class="wc-block-components-checkout-step__edit-button" id="ship-edit">Edit</button>
      <div class="wc-block-components-checkout-step__content"></div>
    </div>
    <div class="wc-block-components-checkout-step" id="foreign-step">
      <button class="wc-block-components-checkout-step__edit-button" id="foreign-edit">Edit</button>
    </div>
  </div>`;

describe( 'checkout Edit-button interception', () => {
    let opened;
    let claim;
    let reachedWc;
    const onOpen = ( e ) => {
        opened.push( e.detail.addressType );
        if ( claim ) e.preventDefault();
    };
    const wcHandler = () => { reachedWc.count++; };

    beforeAll( async () => {
        window.wcaba_checkout_params = {
            addresses: [], default_shipping_id: null, default_billing_id: null, has_google_places: false,
            rest_url: '/x/', nonce: 'n', countries: {}, states: {}, base_country: 'US', i18n: {},
        };
        document.body.innerHTML = DOM;
        await import( '../index' );
        await act( async () => { document.dispatchEvent( new Event( 'DOMContentLoaded' ) ); } );
    } );

    beforeEach( () => {
        opened = [];
        claim = true;
        reachedWc = { count: 0 };
        document.addEventListener( 'wcaba:open-modal', onOpen );
        // A bubble-phase listener standing in for WC's own Edit handler.
        document.querySelectorAll( '.wc-block-components-checkout-step__edit-button' )
            .forEach( ( b ) => b.addEventListener( 'click', wcHandler ) );
        select( 'shipping', null );
    } );

    afterEach( () => {
        document.removeEventListener( 'wcaba:open-modal', onOpen );
        document.querySelectorAll( '.wc-block-components-checkout-step__edit-button' )
            .forEach( ( b ) => b.removeEventListener( 'click', wcHandler ) );
    } );

    function select( addressType, selectedId ) {
        document.dispatchEvent( new CustomEvent( 'wcaba:selection-change', { detail: { addressType, selectedId } } ) );
    }
    const click = ( id ) => {
        const ev = new MouseEvent( 'click', { bubbles: true, cancelable: true } );
        document.getElementById( id ).dispatchEvent( ev );
        return ev;
    };

    it( 'opens our modal and suppresses WC when a card is selected and the selector claims it', () => {
        select( 'shipping', '7' );
        const ev = click( 'ship-edit' );
        expect( opened ).toEqual( [ 'shipping' ] );
        expect( ev.defaultPrevented ).toBe( true );
        expect( reachedWc.count ).toBe( 0 );
    } );

    it( 'leaves WC alone when no card is selected', () => {
        const ev = click( 'ship-edit' );
        expect( opened ).toEqual( [] );
        expect( ev.defaultPrevented ).toBe( false );
        expect( reachedWc.count ).toBe( 1 );
    } );

    it( 'leaves WC alone when nothing claims the open-modal request (stale selection)', () => {
        select( 'shipping', '7' );
        claim = false;
        const ev = click( 'ship-edit' );
        expect( opened ).toEqual( [ 'shipping' ] );
        expect( ev.defaultPrevented ).toBe( false );
        expect( reachedWc.count ).toBe( 1 );
    } );

    it( 'ignores Edit buttons in steps that are not ours', () => {
        select( 'shipping', '7' );
        const ev = click( 'foreign-edit' );
        expect( opened ).toEqual( [] );
        expect( ev.defaultPrevented ).toBe( false );
        expect( reachedWc.count ).toBe( 1 );
    } );

    it( 'stops intercepting after the card is deselected', () => {
        select( 'shipping', '7' );
        select( 'shipping', null );
        click( 'ship-edit' );
        expect( opened ).toEqual( [] );
        expect( reachedWc.count ).toBe( 1 );
    } );
} );
