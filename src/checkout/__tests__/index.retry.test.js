/**
 * @jest-environment jsdom
 */

// CR-017: startObserver() must stop retrying when the checkout block never appears
// (e.g. the script is loaded on a page that has none).
jest.mock( '@wordpress/data', () => ( {
    dispatch: jest.fn( () => ( {} ) ),
    select: jest.fn( () => ( {} ) ),
    subscribe: jest.fn( () => () => {} ),
} ) );

describe( 'checkout index — bounded start retries', () => {
    beforeEach( () => {
        Object.defineProperty( document, 'readyState', { configurable: true, get: () => 'loading' } );
        jest.resetModules();
        jest.useFakeTimers();
        document.body.innerHTML = ''; // no .wp-block-woocommerce-checkout
        window.wcaba_checkout_params = { addresses: [], i18n: {}, countries: {}, states: {} };
    } );

    afterEach( () => jest.useRealTimers() );

    it( 'stops polling after the attempt cap', () => {
        require( '../index.js' );
        const spy = jest.spyOn( global, 'setTimeout' );
        document.dispatchEvent( new Event( 'DOMContentLoaded' ) );

        // Far longer than the ~10s cap.
        jest.advanceTimersByTime( 60000 );
        const retries = spy.mock.calls.filter( ( [ , ms ] ) => ms === 200 ).length;
        expect( retries ).toBe( 50 );

        spy.mockClear();
        jest.advanceTimersByTime( 60000 );
        expect( jest.getTimerCount() ).toBe( 0 );
        expect( spy.mock.calls.filter( ( [ , ms ] ) => ms === 200 ) ).toHaveLength( 0 );
    } );
} );
