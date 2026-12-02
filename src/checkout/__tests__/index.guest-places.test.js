/**
 * @jest-environment jsdom
 *
 * Guest checkout Places script. This is the ONLY address autocomplete guests
 * get: a self-contained script printed inline by
 * WCABA_Checkout_Blocks::get_guest_places_script() (a PHP heredoc), so it has
 * no module to import. These tests execute the exact shipped bytes: the
 * heredoc is extracted from the PHP source and evaluated in jsdom.
 */

const fs = require( 'fs' );
const path = require( 'path' );

const php = fs.readFileSync(
    path.join( __dirname, '../../../includes/class-wcaba-checkout-blocks.php' ),
    'utf8'
);
// Matched by label, not position: the file holds more than one inline script (NR-019).
const heredoc = php.match( /<<<'PLACES_JS'\n([\s\S]*?)\nPLACES_JS;/ );
if ( ! heredoc ) {
    throw new Error(
        'guest Places heredoc markers changed — update this test to match get_guest_places_script()'
    );
}
const GUEST_SCRIPT = heredoc[ 1 ];

const CHECKOUT_DOM = `
<div class="wp-block-woocommerce-checkout">
  <div class="wp-block-woocommerce-checkout-billing-address-block">
    <input id="billing-address_1" />
  </div>
  <div class="wp-block-woocommerce-checkout-shipping-address-block">
    <input id="shipping-address_1" />
  </div>
</div>`;

const comp = ( long_name, short_name, ...types ) => ( { long_name, short_name, types } );

describe( 'guest checkout Places script', () => {
    let AutocompleteMock;
    let listeners;
    let placeResult;
    let setShippingAddress;
    let setBillingAddress;
    let updateCustomerData;
    let customerData;

    function boot( allowedCountries = [] ) {
        document.body.innerHTML = CHECKOUT_DOM;
        listeners = {};
        placeResult = {};
        AutocompleteMock = jest.fn( function ( input, opts ) {
            this.input = input;
            this.opts = opts;
            this.addListener = ( evt, cb ) => {
                listeners[ input.id ] = cb;
            };
            this.getPlace = () => placeResult;
        } );
        window.google = { maps: { places: { Autocomplete: AutocompleteMock } } };
        setShippingAddress = jest.fn();
        setBillingAddress = jest.fn();
        updateCustomerData = jest.fn();
        customerData = { shippingAddress: {}, billingAddress: {} };
        window.wp = {
            data: {
                dispatch: () => ( { setShippingAddress, setBillingAddress, updateCustomerData } ),
                select: () => ( { getCustomerData: () => customerData } ),
            },
        };
        // Indirect eval: runs the shipped script in global scope, with the
        // allowed-countries prelude PHP normally prints before the heredoc.
        // eslint-disable-next-line no-eval
        ( 0, eval )(
            `var WCABA_ALLOWED_COUNTRIES = ${ JSON.stringify( allowedCountries ) };\n` + GUEST_SCRIPT
        );
        // start() defers initial attach by 750ms.
        jest.advanceTimersByTime( 750 );
    }

    beforeEach( () => {
        jest.useFakeTimers();
    } );

    afterEach( () => {
        jest.useRealTimers();
        document.body.innerHTML = '';
        delete window.google;
        delete window.wp;
        delete global.WCABA_ALLOWED_COUNTRIES;
    } );

    it( 'attaches autocomplete to both address inputs', () => {
        boot();

        expect( AutocompleteMock ).toHaveBeenCalledTimes( 2 );
        expect( document.getElementById( 'billing-address_1' ).dataset.wcabaPlaces ).toBe( 'true' );
        expect( document.getElementById( 'shipping-address_1' ).dataset.wcabaPlaces ).toBe( 'true' );
    } );

    it( 'merges a Places selection onto the cart address and syncs it to the server', () => {
        boot();
        customerData = {
            shippingAddress: { first_name: 'Jane', last_name: 'Doe', address_1: 'old', city: 'Oldtown', phone: '123' },
            billingAddress: {},
        };
        placeResult = {
            address_components: [
                comp( '9', '9', 'street_number' ),
                comp( 'Oak Ave', 'Oak Ave', 'route' ),
                comp( 'Baltimore', 'Baltimore', 'locality' ),
                comp( 'Maryland', 'MD', 'administrative_area_level_1' ),
                comp( '21201', '21201', 'postal_code' ),
                comp( 'United States', 'US', 'country' ),
            ],
        };

        listeners[ 'shipping-address_1' ]();

        // Optimistic local update keeps what Places didn't return.
        expect( setShippingAddress ).toHaveBeenCalledWith(
            expect.objectContaining( {
                first_name: 'Jane',
                last_name:  'Doe',
                phone:      '123',
                address_1:  '9 Oak Ave',
                city:       'Baltimore',
                state:      'MD',
                postcode:   '21201',
                country:    'US',
            } )
        );
        // Server sync so shipping rates recalculate.
        expect( updateCustomerData ).toHaveBeenCalledWith( {
            shipping_address: expect.objectContaining( { address_1: '9 Oak Ave', city: 'Baltimore' } ),
        } );
        expect( setBillingAddress ).not.toHaveBeenCalled();
    } );

    it( 'never blanks cart values for components Google omits', () => {
        boot();
        customerData = {
            shippingAddress: { address_1: 'typed', city: 'Typed City', postcode: '99999' },
            billingAddress: {},
        };
        // Street + country only: no city, state or postcode components.
        placeResult = {
            address_components: [
                comp( '1', '1', 'street_number' ),
                comp( 'Main St', 'Main St', 'route' ),
                comp( 'United States', 'US', 'country' ),
            ],
        };

        listeners[ 'shipping-address_1' ]();

        expect( setShippingAddress ).toHaveBeenCalledWith(
            expect.objectContaining( {
                address_1: '1 Main St',
                city:      'Typed City',
                postcode:  '99999',
                country:   'US',
            } )
        );
    } );

    it( 'restricts suggestions to the allowed countries when set', () => {
        boot( [ 'US', 'CA' ] );

        expect( AutocompleteMock ).toHaveBeenCalledTimes( 2 );
        AutocompleteMock.mock.calls.forEach( ( [ , opts ] ) => {
            expect( opts.componentRestrictions ).toEqual( { country: [ 'US', 'CA' ] } );
        } );
    } );

    it( 'leaves suggestions unrestricted when no country list applies', () => {
        boot( [] );

        expect( AutocompleteMock ).toHaveBeenCalledTimes( 2 );
        AutocompleteMock.mock.calls.forEach( ( [ , opts ] ) => {
            expect( opts ).not.toHaveProperty( 'componentRestrictions' );
        } );
    } );
} );
