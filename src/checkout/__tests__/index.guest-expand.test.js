/**
 * @jest-environment jsdom
 *
 * Guest checkout "keep the address step expanded" script, printed inline by
 * WCABA_Checkout_Blocks::get_guest_expand_script() (a PHP heredoc). These tests
 * run the exact shipped bytes: the heredoc is extracted from the PHP source.
 */

const fs = require( 'fs' );
const path = require( 'path' );

const php = fs.readFileSync(
    path.join( __dirname, '../../../includes/class-wcaba-checkout-blocks.php' ),
    'utf8'
);
const heredoc = php.match( /<<<'EXPAND_JS'\n([\s\S]*?)\nEXPAND_JS;/ );
if ( ! heredoc ) {
    throw new Error( 'guest expand heredoc label changed — update this test to match get_guest_expand_script()' );
}
const EXPAND_SCRIPT = heredoc[ 1 ];

const EMPTY = { first_name: '', last_name: '', address_1: '', city: '', country: 'US' };
const FILLED = { first_name: 'Jane', last_name: 'Doe', address_1: '1 Main St', city: 'Baltimore', country: 'US' };

describe( 'guest checkout expand script', () => {
    let state;
    let subscribers;
    let setEditingShippingAddress;
    let setEditingBillingAddress;

    function notify() {
        subscribers.forEach( ( fn ) => fn() );
    }

    function boot( overrides = {} ) {
        state = {
            editingShipping: false,
            editingBilling: false,
            useShippingAsBilling: true,
            needsShipping: true,
            cartLoaded: true,
            shippingAddress: { ...EMPTY },
            billingAddress: { ...EMPTY },
            ...overrides,
        };
        subscribers = [];
        setEditingShippingAddress = jest.fn( ( v ) => {
            state.editingShipping = v;
            notify();
        } );
        setEditingBillingAddress = jest.fn( ( v ) => {
            state.editingBilling = v;
            notify();
        } );

        window.wp = {
            data: {
                select: ( store ) =>
                    store === 'wc/store/checkout'
                        ? {
                              getEditingShippingAddress: () => state.editingShipping,
                              getEditingBillingAddress: () => state.editingBilling,
                              getUseShippingAsBilling: () => state.useShippingAsBilling,
                          }
                        : {
                              getCustomerData: () => ( {
                                  shippingAddress: state.shippingAddress,
                                  billingAddress: state.billingAddress,
                              } ),
                              getNeedsShipping: () => state.needsShipping,
                              hasFinishedResolution: ( name ) => name === 'getCartData' && state.cartLoaded,
                          },
                dispatch: () => ( { setEditingShippingAddress, setEditingBillingAddress } ),
                subscribe: ( fn ) => subscribers.push( fn ),
            },
        };

        // eslint-disable-next-line no-eval
        ( 0, eval )( EXPAND_SCRIPT );
    }

    afterEach( () => {
        delete window.wp;
    } );

    it( 'reopens a collapsed shipping step whose address is empty', () => {
        boot();
        expect( setEditingShippingAddress ).toHaveBeenCalledTimes( 1 );
        expect( state.editingShipping ).toBe( true );
    } );

    // Regression found on the live site: before the cart loads, the customer
    // address is the store's empty default, and opening the step then left a
    // guest with a complete address looking at the form instead of the card.
    it( 'waits for the cart to load before judging the address', () => {
        boot( { cartLoaded: false, shippingAddress: { ...EMPTY } } );
        expect( setEditingShippingAddress ).not.toHaveBeenCalled();

        state.shippingAddress = { ...FILLED };
        state.cartLoaded = true;
        notify();
        expect( setEditingShippingAddress ).not.toHaveBeenCalled();
    } );

    it( 'acts once the cart has loaded with an empty address', () => {
        boot( { cartLoaded: false } );
        expect( setEditingShippingAddress ).not.toHaveBeenCalled();
        state.cartLoaded = true;
        notify();
        expect( setEditingShippingAddress ).toHaveBeenCalledWith( true );
    } );

    it( 'leaves a collapsed step alone when the address is filled', () => {
        boot( { shippingAddress: { ...FILLED } } );
        expect( setEditingShippingAddress ).not.toHaveBeenCalled();
    } );

    it( 'reopens the step again if it is collapsed later while still empty', () => {
        boot();
        state.editingShipping = false;
        notify();
        expect( setEditingShippingAddress ).toHaveBeenCalledTimes( 2 );
        expect( state.editingShipping ).toBe( true );
    } );

    it( 'does not loop: dispatching from the subscriber settles after one call', () => {
        boot();
        notify();
        notify();
        expect( setEditingShippingAddress ).toHaveBeenCalledTimes( 1 );
    } );

    it( 'leaves billing alone while it is copied from shipping', () => {
        boot();
        expect( setEditingBillingAddress ).not.toHaveBeenCalled();
    } );

    it( 'reopens a separate, empty billing step', () => {
        boot( { useShippingAsBilling: false } );
        expect( setEditingBillingAddress ).toHaveBeenCalledWith( true );
    } );

    // NR-022: gift-card-only carts have no shipping step; billing stands alone
    // even though useShippingAsBilling is still true.
    it( 'reopens billing when the cart needs no shipping', () => {
        boot( { needsShipping: false } );
        expect( setEditingBillingAddress ).toHaveBeenCalledWith( true );
    } );

    // Canary for WooCommerce updates: a renamed store function must switch the
    // script off with one console warning, never run it half-blind.
    it( 'switches off with a single warning when a WooCommerce store function is missing', () => {
        const warn = jest.spyOn( console, 'warn' ).mockImplementation( () => {} );
        const realSelect = () => window.wp.data.select;
        boot();
        setEditingShippingAddress.mockClear();
        const select = realSelect();
        window.wp.data.select = ( store ) => {
            const s = select( store );
            if ( store === 'wc/store/cart' ) {
                const { hasFinishedResolution, ...rest } = s; // eslint-disable-line no-unused-vars
                return rest;
            }
            return s;
        };
        state.editingShipping = false;
        notify();
        notify();
        expect( setEditingShippingAddress ).not.toHaveBeenCalled();
        expect( warn ).toHaveBeenCalledTimes( 1 );
        expect( warn.mock.calls[ 0 ][ 0 ] ).toContain( 'wc/store/cart.hasFinishedResolution' );
        warn.mockRestore();
    } );

    it( 'does nothing without wp.data', () => {
        delete window.wp;
        expect( () => ( 0, eval )( EXPAND_SCRIPT ) ).not.toThrow(); // eslint-disable-line no-eval
    } );
} );
