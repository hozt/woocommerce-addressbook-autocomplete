/**
 * @jest-environment jsdom
 */
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';

// ---------------------------------------------------------------------------
// Mock @wordpress/data — must happen before importing the component.
// ---------------------------------------------------------------------------

const mockUpdateCustomerData  = jest.fn().mockResolvedValue( undefined );
const mockSetShippingAddress  = jest.fn();
const mockSetBillingAddress   = jest.fn();
const mockSetValidationErrors  = jest.fn();
const mockClearValidationError = jest.fn();

// What select('wc/store/cart').getCustomerData() returns. Mutable so a test can
// model WC already holding an address (e.g. a phone the customer typed).
// NOTE: the real store uses camelCase keys (shippingAddress / billingAddress); a
// snake_case mock here once hid a bug where the plugin never saw WC's address.
const MOCK_EMPTY_CUSTOMER_DATA = {
    shippingAddress: { address_1: '', city: '', postcode: '' },
    billingAddress:  { address_1: '', city: '', postcode: '' },
};
let mockCustomerData = MOCK_EMPTY_CUSTOMER_DATA;
// wc/store/checkout getUseShippingAsBilling(): the checkout's "Use same address for billing" box.
let mockUseShippingAsBilling = false;

jest.mock( '@wordpress/data', () => ( {
    dispatch: jest.fn( () => ( {
        updateCustomerData:    mockUpdateCustomerData,
        setShippingAddress:    mockSetShippingAddress,
        setBillingAddress:     mockSetBillingAddress,
        // wc/store/validation — stubs so the incompleteness-blocking effect
        // doesn't throw and can be asserted in the incomplete-address tests.
        setValidationErrors:   mockSetValidationErrors,
        clearValidationError:  mockClearValidationError,
    } ) ),
    select: jest.fn( () => ( {
        getCustomerData: jest.fn( () => mockCustomerData ),
        // wc/store/checkout — not in before_processing during unit tests.
        isCheckoutBeforeProcessing: jest.fn( () => false ),
        getUseShippingAsBilling:    jest.fn( () => mockUseShippingAsBilling ),
        hasFinishedResolution:      jest.fn( () => true ),
    } ) ),
    // subscribe returns a no-op unsubscribe function.
    subscribe: jest.fn( () => jest.fn() ),
} ) );

// AddressModal is a full-screen form; stub it out for unit tests.
// The Save button calls onSave with a fixture entry (id=99, default_shipping=1).
jest.mock( '../AddressModal', () =>
    function MockAddressModal( { onSave, onClose } ) {
        return (
            <div data-testid="address-modal">
                <button onClick={ onClose }>Close</button>
                <button
                    onClick={ () =>
                        onSave( {
                            address_id:       99,
                            first_name:       'New',
                            last_name:        'Person',
                            address_1:        '99 Oak Ave',
                            address_2:        '',
                            city:             'Newtown',
                            state:            'NY',
                            postcode:         '10001',
                            country:          'US',
                            phone:            '4105550199',
                            email:            '',
                            address_label:    '',
                            default_shipping: 1,
                            default_billing:  0,
                        } )
                    }
                >
                    Save
                </button>
            </div>
        );
    }
);

import AddressBookSelector from '../AddressBookSelector';
import { select, subscribe } from '@wordpress/data';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const makeEntry = ( id, overrides = {} ) => ( {
    address_id:       id,
    first_name:       'Jane',
    last_name:        'Smith',
    company:          '',
    address_1:        `${ id } Main St`,
    address_2:        '',
    city:             'Baltimore',
    state:            'MD',
    postcode:         '21201',
    country:          'US',
    phone:            '',
    email:            '',
    address_label:    '',
    default_shipping: 0,
    default_billing:  0,
    ...overrides,
} );

const BASE_PARAMS = {
    addresses:           [],
    default_shipping_id: null,
    default_billing_id:  null,
    rest_url:            '/wp-json/wc-address-book/v1/',
    nonce:               'abc123',
    has_google_places:   false,
    countries:           { US: 'United States' },
    states:              { US: { MD: 'Maryland' } },
    locale:              { US: { postcode: { required: true }, state: { required: true } } },
    base_country:        'US',
    i18n: {
        selectAddress:        'Saved addresses',
        addNew:               'Add new address',
        editAddress:          'Edit Address',
        editAddressAriaLabel: 'Edit this address',
        defaultShipping:      'Default shipping',
        defaultBilling:       'Default billing',
        errorApplying:        'Could not apply address.',
    },
};

// ---------------------------------------------------------------------------
// Helper — render the component with merged params.
// ---------------------------------------------------------------------------

function renderSelector( addressType = 'shipping', paramsOverride = {} ) {
    const params = { ...BASE_PARAMS, ...paramsOverride };
    return render(
        <AddressBookSelector addressType={ addressType } params={ params } />
    );
}

// Each card's select control is a native <button class="wcaba-card__select">
// (aria-pressed) whose accessible name is its visible text. These helpers return
// the select buttons of the cards whose name starts with the given first name.
const cardsByFirstName = ( name ) => {
    const found = screen.getAllByRole( 'button', { name: new RegExp( name ) } )
        .filter( ( b ) => b.classList.contains( 'wcaba-card__select' ) &&
            b.querySelector( '.wcaba-card__name' )?.textContent.startsWith( name ) );
    if ( ! found.length ) throw new Error( `No address card for ${ name }` );
    return found;
};

const cardByFirstName = ( name ) => {
    const found = cardsByFirstName( name );
    if ( found.length !== 1 ) throw new Error( `${ found.length } address cards for ${ name }` );
    return found[ 0 ];
};

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach( () => {
    jest.useFakeTimers();
    mockCustomerData = MOCK_EMPTY_CUSTOMER_DATA;
    mockUseShippingAsBilling = false;
    mockUpdateCustomerData.mockClear();
    mockSetShippingAddress.mockClear();
    mockSetBillingAddress.mockClear();
    mockSetValidationErrors.mockClear();
    mockClearValidationError.mockClear();
} );

afterEach( () => {
    jest.useRealTimers();
} );

// ---------------------------------------------------------------------------
// Tests — empty state
// ---------------------------------------------------------------------------

describe( 'AddressBookSelector — empty state', () => {
    it( 'shows add-new button when there are no addresses', () => {
        renderSelector( 'shipping', { addresses: [] } );
        expect( screen.getByText( 'Add new address' ) ).toBeInTheDocument();
    } );

    it( 'opens the modal when Add new is clicked', () => {
        renderSelector( 'shipping', { addresses: [] } );
        fireEvent.click( screen.getByText( 'Add new address' ) );
        expect( screen.getByTestId( 'address-modal' ) ).toBeInTheDocument();
    } );
} );

// ---------------------------------------------------------------------------
// Tests — card rendering
// ---------------------------------------------------------------------------

describe( 'AddressBookSelector — card rendering', () => {
    it( 'renders a card for each address', () => {
        const addresses = [ makeEntry( 1 ), makeEntry( 2 ) ];
        renderSelector( 'shipping', { addresses } );
        // Both cards share first_name "Jane"; each gets a separate div[role=button].
        expect( cardsByFirstName( 'Jane' ) ).toHaveLength( 2 );
    } );

    it( 'marks the default address card as selected (aria-pressed)', () => {
        const addresses = [ makeEntry( 1 ), makeEntry( 2 ) ];
        renderSelector( 'shipping', { addresses, default_shipping_id: 1 } );
        const cards = cardsByFirstName( 'Jane' );
        expect( cards[ 0 ] ).toHaveAttribute( 'aria-pressed', 'true' );
        expect( cards[ 1 ] ).toHaveAttribute( 'aria-pressed', 'false' );
    } );

    it( 'shows "Default shipping" badge on the flagged card', () => {
        const addresses = [
            makeEntry( 1, { default_shipping: 1 } ),
            makeEntry( 2 ),
        ];
        renderSelector( 'shipping', { addresses } );
        expect( screen.getByText( 'Default shipping' ) ).toBeInTheDocument();
    } );
} );

// ---------------------------------------------------------------------------
// Tests — dispatching to WC cart
// ---------------------------------------------------------------------------

describe( 'AddressBookSelector — dispatching to WC cart', () => {
    it( 'dispatches the default address on mount and syncs it to the server', async () => {
        const addresses = [ makeEntry( 1, { default_shipping: 1 } ) ];
        renderSelector( 'shipping', { addresses, default_shipping_id: 1 } );

        // The subscribe-based initialiser fires tryApply() synchronously once
        // the wc/store/cart store is ready (hasFinishedResolution !== false).
        // In tests the mock store is always ready, so dispatch happens on mount.
        expect( mockSetShippingAddress ).toHaveBeenCalledWith(
            expect.objectContaining( {
                address_1: '1 Main St',
                city:      'Baltimore',
            } )
        );

        // The mock store reports no address hydrated, so the mount apply also
        // pushes the address to the server (immediate: true) — this is what
        // triggers WC's shipping-rate recalculation on load.
        await act( async () => {} );
        expect( mockUpdateCustomerData ).toHaveBeenCalledWith(
            expect.objectContaining( {
                shipping_address: expect.objectContaining( {
                    address_1: '1 Main St',
                } ),
            } )
        );
    } );

    it( 'dispatches the selected entry when a card is clicked', async () => {
        const addresses = [ makeEntry( 1 ), makeEntry( 2 ) ];
        renderSelector( 'shipping', { addresses, default_shipping_id: null } );

        await act( async () => { jest.advanceTimersByTime( 400 ); } );
        mockUpdateCustomerData.mockClear();
        mockSetShippingAddress.mockClear();

        const cards = cardsByFirstName( 'Jane' );
        await act( async () => {
            fireEvent.click( cards[ 1 ] );
        } );

        // Optimistic update fires synchronously on click.
        expect( mockSetShippingAddress ).toHaveBeenCalledWith(
            expect.objectContaining( { address_1: '2 Main St' } )
        );

        // Server sync is debounced 400 ms — advance timers to flush it.
        await act( async () => { jest.advanceTimersByTime( 400 ); } );

        expect( mockUpdateCustomerData ).toHaveBeenCalledWith(
            expect.objectContaining( {
                shipping_address: expect.objectContaining( {
                    address_1: '2 Main St',
                } ),
            } )
        );
    } );

    it( 'does not wipe the address when clicking the already-selected card', async () => {
        const addresses = [ makeEntry( 1 ) ];
        renderSelector( 'shipping', { addresses, default_shipping_id: 1 } );

        await act( async () => { jest.advanceTimersByTime( 400 ); } );
        mockUpdateCustomerData.mockClear();
        mockSetShippingAddress.mockClear();

        await act( async () => {
            fireEvent.click( cardByFirstName( 'Jane' ) );
        } );

        // Deselect only reveals the native form — it must NOT blank the address
        // fields (no setShippingAddress with blanks) and must NOT hit the server.
        expect( mockSetShippingAddress ).not.toHaveBeenCalled();
        expect( mockUpdateCustomerData ).not.toHaveBeenCalled();
    } );
} );

describe( 'AddressBookSelector — "Use same address for billing"', () => {
    const click2 = async () => {
        await act( async () => { fireEvent.click( cardsByFirstName( 'Jane' )[ 1 ] ); } );
        await act( async () => { jest.advanceTimersByTime( 400 ); } );
    };

    it( 'copies a chosen shipping address to billing, locally and in the server sync', async () => {
        mockUseShippingAsBilling = true;
        renderSelector( 'shipping', { addresses: [ makeEntry( 1 ), makeEntry( 2 ) ], default_shipping_id: null } );
        await act( async () => { jest.advanceTimersByTime( 400 ); } );
        mockSetShippingAddress.mockClear(); mockSetBillingAddress.mockClear(); mockUpdateCustomerData.mockClear();

        await click2();

        expect( mockSetShippingAddress ).toHaveBeenCalledWith( expect.objectContaining( { address_1: '2 Main St' } ) );
        expect( mockSetBillingAddress ).toHaveBeenCalledWith( expect.objectContaining( { address_1: '2 Main St' } ) );
        expect( mockUpdateCustomerData ).toHaveBeenCalledWith( expect.objectContaining( {
            shipping_address: expect.objectContaining( { address_1: '2 Main St' } ),
            billing_address:  expect.objectContaining( { address_1: '2 Main St' } ),
        } ) );
    } );

    it( 'does not touch billing when billing is its own address', async () => {
        mockUseShippingAsBilling = false;
        renderSelector( 'shipping', { addresses: [ makeEntry( 1 ), makeEntry( 2 ) ], default_shipping_id: null } );
        await act( async () => { jest.advanceTimersByTime( 400 ); } );
        mockSetBillingAddress.mockClear(); mockUpdateCustomerData.mockClear();

        await click2();

        expect( mockSetBillingAddress ).not.toHaveBeenCalled();
        const payload = mockUpdateCustomerData.mock.calls[ 0 ][ 0 ];
        expect( payload ).not.toHaveProperty( 'billing_address' );
    } );

    it( 'a billing selector never mirrors anything to shipping', async () => {
        mockUseShippingAsBilling = true;
        renderSelector( 'billing', { addresses: [ makeEntry( 1 ), makeEntry( 2 ) ], default_billing_id: null } );
        await act( async () => { jest.advanceTimersByTime( 400 ); } );
        mockSetShippingAddress.mockClear();

        await click2();

        expect( mockSetShippingAddress ).not.toHaveBeenCalled();
    } );
} );

describe( 'AddressBookSelector — WC already holds an address on load (CR-015)', () => {
    const wcHolds = ( over = {} ) => {
        mockCustomerData = {
            shippingAddress: { address_1: '2 Main St', city: 'Baltimore', postcode: '21201', country: 'US', ...over },
            billingAddress:  { address_1: '', city: '', postcode: '' },
        };
    };
    const pressed = () => screen.queryAllByRole( 'button', { pressed: true } );
    const accessibleText = ( el ) => el.textContent;

    it( 'selects the saved card that matches the address WC hydrated, and does not overwrite it', async () => {
        wcHolds();
        renderSelector( 'shipping', { addresses: [ makeEntry( 1 ), makeEntry( 2 ) ], default_shipping_id: 1 } );
        await act( async () => {} );

        expect( pressed() ).toHaveLength( 1 );
        expect( accessibleText( pressed()[ 0 ] ) ).toContain( '2 Main St' );
        expect( mockSetShippingAddress ).not.toHaveBeenCalled();
        expect( mockUpdateCustomerData ).not.toHaveBeenCalled();
    } );

    it( 'still understands the snake_case shape (older/other WooCommerce builds)', async () => {
        mockCustomerData = {
            shipping_address: { address_1: '2 Main St', city: 'Baltimore', postcode: '21201', country: 'US' },
            billing_address:  {},
        };
        renderSelector( 'shipping', { addresses: [ makeEntry( 1 ), makeEntry( 2 ) ], default_shipping_id: 1 } );
        await act( async () => {} );
        expect( accessibleText( pressed()[ 0 ] ) ).toContain( '2 Main St' );
        expect( mockSetShippingAddress ).not.toHaveBeenCalled();
    } );

    it( 'never overwrites an address WC already holds with the default (the camelCase-shape regression)', async () => {
        wcHolds( { address_1: '77 Elsewhere Rd' } );
        renderSelector( 'shipping', { addresses: [ makeEntry( 1 ) ], default_shipping_id: 1 } );
        await act( async () => { jest.advanceTimersByTime( 1000 ); } );
        expect( mockSetShippingAddress ).not.toHaveBeenCalled();
        expect( mockUpdateCustomerData ).not.toHaveBeenCalled();
    } );

    it( 'selects no card when WC holds an address that is not in the book, so the native form shows it', async () => {
        wcHolds( { address_1: '77 Elsewhere Rd' } );
        renderSelector( 'shipping', { addresses: [ makeEntry( 1 ) ], default_shipping_id: 1 } );
        await act( async () => {} );

        expect( pressed() ).toHaveLength( 0 );
        expect( mockSetShippingAddress ).not.toHaveBeenCalled();
    } );

    it( 'does not select a matching card that is incomplete', async () => {
        wcHolds( { address_1: '3 Main St' } );
        renderSelector( 'shipping', {
            addresses: [ makeEntry( 1 ), makeEntry( 3, { postcode: '21201', state: '' } ) ],
            default_shipping_id: 1,
        } );
        await act( async () => {} );

        expect( pressed() ).toHaveLength( 0 );
    } );
} );

// ---------------------------------------------------------------------------
// Tests — modal save
// ---------------------------------------------------------------------------

describe( 'AddressBookSelector — modal save', () => {
    it( 'opens the edit modal when pencil button is clicked', () => {
        const addresses = [ makeEntry( 1 ) ];
        renderSelector( 'shipping', { addresses } );
        fireEvent.click( screen.getByRole( 'button', { name: 'Edit Address' } ) );
        expect( screen.getByTestId( 'address-modal' ) ).toBeInTheDocument();
    } );

    it( 'closes the modal when Cancel is clicked', () => {
        const addresses = [ makeEntry( 1 ) ];
        renderSelector( 'shipping', { addresses } );
        fireEvent.click( screen.getByRole( 'button', { name: 'Edit Address' } ) );
        fireEvent.click( screen.getByText( 'Close' ) );
        expect( screen.queryByTestId( 'address-modal' ) ).not.toBeInTheDocument();
    } );

    it( 'appends a new card when the modal saves a new address', async () => {
        const { container } = renderSelector( 'shipping', {
            addresses: [ makeEntry( 1 ) ],
        } );

        fireEvent.click( screen.getByText( 'Add new address' ) );
        await act( async () => {
            fireEvent.click( screen.getByText( 'Save' ) );
        } );

        // One original + one newly saved.
        expect( container.querySelectorAll( '.wcaba-card' ) ).toHaveLength( 2 );
        // The new card for "New Person" should be in the DOM.
        expect( cardByFirstName( 'New' ) ).toBeInTheDocument();
    } );

    it( 'clears sibling default_shipping when the saved entry claims it', async () => {
        const addresses = [
            makeEntry( 1, { default_shipping: 1 } ),
            makeEntry( 2 ),
        ];
        renderSelector( 'shipping', { addresses } );

        // Card 1 starts with the "Default shipping" badge.
        expect( screen.getAllByText( 'Default shipping' ) ).toHaveLength( 1 );

        // Save a NEW entry (id=99) via the mock modal — it has default_shipping=1.
        fireEvent.click( screen.getByText( 'Add new address' ) );
        await act( async () => {
            fireEvent.click( screen.getByText( 'Save' ) );
        } );

        // The badge should have moved to the new card only — still exactly 1 badge.
        expect( screen.getAllByText( 'Default shipping' ) ).toHaveLength( 1 );
        // Verify the badge is on the new "New Person" card, not on "Jane Smith" cards.
        const newCard = cardByFirstName( 'New' );
        expect( newCard ).toHaveTextContent( 'Default shipping' );
    } );
} );

// ---------------------------------------------------------------------------
// Tests — incomplete address handling (blocks submit, never on a valid address)
// ---------------------------------------------------------------------------

describe( 'AddressBookSelector — incomplete address handling', () => {
    let parent;

    beforeEach( () => {
        parent = document.createElement( 'div' );
        const mount = document.createElement( 'div' );
        mount.id = 'wcaba-shipping-mount';
        parent.appendChild( mount );
        document.body.appendChild( parent );
    } );

    afterEach( () => {
        parent.remove();
        mockSetValidationErrors.mockClear();
        mockClearValidationError.mockClear();
    } );

    it( 'does not block a complete address (collapsed form, no warning)', () => {
        const addresses = [ makeEntry( 11, { phone: '4105550111' } ) ];
        renderSelector( 'shipping', { addresses, default_shipping_id: 11 } );

        expect( parent ).toHaveClass( 'wcaba-form-hidden' );
        expect( screen.queryByText( /Review this address/i ) ).not.toBeInTheDocument();
        expect( mockSetValidationErrors ).not.toHaveBeenCalled();
    } );

    it( 'does not block a card that only lacks a phone number', () => {
        // phone is enforced by the checkout field settings, not the plugin — a
        // phone-less address must not be flagged incomplete / blocked here.
        const addresses = [ makeEntry( 15, { phone: '' } ) ];
        renderSelector( 'shipping', { addresses, default_shipping_id: 15 } );

        expect( screen.queryByText( /Review this address/i ) ).not.toBeInTheDocument();
        expect( mockSetValidationErrors ).not.toHaveBeenCalled();
    } );

    it( 'blocks submit and warns once an incomplete card is selected', () => {
        // US requires a state — omit it so the card is genuinely incomplete.
        // An incomplete card is no longer auto-selected, so the customer picks it.
        const addresses = [ makeEntry( 12, { state: '', phone: '4105550111' } ) ];
        renderSelector( 'shipping', { addresses, default_shipping_id: null } );

        expect( mockSetValidationErrors ).not.toHaveBeenCalled();
        fireEvent.click( cardByFirstName( 'Jane' ) );

        expect( screen.getByText( /Review this address/i ) ).toBeInTheDocument();
        expect( mockSetValidationErrors ).toHaveBeenCalledWith(
            expect.objectContaining( { 'wcaba-shipping-incomplete': expect.anything() } )
        );
    } );

    it( 'does not auto-select an explicit account default that is incomplete', () => {
        const addresses = [ makeEntry( 40, { state: '', phone: '4105550140' } ) ];
        renderSelector( 'shipping', { addresses, default_shipping_id: 40 } );

        expect( cardByFirstName( 'Jane' ) ).toHaveAttribute( 'aria-pressed', 'false' );
        expect( parent ).not.toHaveClass( 'wcaba-form-hidden' );
        expect( mockSetValidationErrors ).not.toHaveBeenCalled();
    } );

    it( 'falls back to the first complete address when the explicit default is incomplete', () => {
        const addresses = [
            makeEntry( 41, { state: '', phone: '4105550141' } ), // the flagged (incomplete) default
            makeEntry( 42 ),                                      // complete
        ];
        renderSelector( 'shipping', { addresses, default_shipping_id: 41 } );

        const cards = cardsByFirstName( 'Jane' );
        expect( cards[ 0 ] ).toHaveAttribute( 'aria-pressed', 'false' );
        expect( cards[ 1 ] ).toHaveAttribute( 'aria-pressed', 'true' );
        expect( mockSetValidationErrors ).not.toHaveBeenCalled();
    } );

    it( 'does not block a country that defines no states when state is empty', () => {
        // 'DE' is not in params.states, so a missing state is not a gap.
        const addresses = [ makeEntry( 13, { country: 'DE', state: '', phone: '4105550111' } ) ];
        renderSelector( 'shipping', { addresses, default_shipping_id: 13 } );

        expect( screen.queryByText( /Review this address/i ) ).not.toBeInTheDocument();
        expect( mockSetValidationErrors ).not.toHaveBeenCalled();
    } );

    it( 'does not block a country that does not require a postcode', () => {
        // IE declares postcode (and state) as not required in the locale, and has
        // no state list — so a postcode-less address must not be flagged incomplete.
        const addresses = [ makeEntry( 16, { country: 'IE', postcode: '', phone: '4105550111' } ) ];
        renderSelector( 'shipping', {
            addresses,
            default_shipping_id: 16,
            states:  { US: { MD: 'Maryland' } },
            locale:  {
                US: { postcode: { required: true },  state: { required: true } },
                IE: { postcode: { required: false }, state: { required: false } },
            },
        } );

        expect( screen.queryByText( /Review this address/i ) ).not.toBeInTheDocument();
        expect( mockSetValidationErrors ).not.toHaveBeenCalled();
    } );

    it( 'clears the block once the address is fixed via the modal', async () => {
        const addresses = [ makeEntry( 14, { state: '', phone: '4105550111' } ) ];
        renderSelector( 'shipping', { addresses, default_shipping_id: null } );

        fireEvent.click( cardByFirstName( 'Jane' ) );
        expect( mockSetValidationErrors ).toHaveBeenCalled();

        mockSetValidationErrors.mockClear();
        mockClearValidationError.mockClear();

        // The mock modal Save returns a complete entry (id 99, state NY).
        fireEvent.click( screen.getAllByText( 'Edit Address' )[ 0 ] );
        await act( async () => {
            fireEvent.click( screen.getByText( 'Save' ) );
        } );

        expect( mockClearValidationError ).toHaveBeenCalledWith( 'wcaba-shipping-incomplete' );
    } );

    it( 'auto-selects the first complete address, skipping an incomplete earlier one', () => {
        // No explicit default → fallback selection. The first entry is missing
        // its state (incomplete for US); the second is complete and should win,
        // so the customer is never dropped onto a soft-locked checkout.
        const addresses = [
            makeEntry( 30, { state: '' } ),
            makeEntry( 31 ),
        ];
        renderSelector( 'shipping', { addresses, default_shipping_id: null } );

        const cards = cardsByFirstName( 'Jane' );
        expect( cards[ 0 ] ).toHaveAttribute( 'aria-pressed', 'false' );
        expect( cards[ 1 ] ).toHaveAttribute( 'aria-pressed', 'true' );
        expect( mockSetValidationErrors ).not.toHaveBeenCalled();
    } );

    it( 'selects nothing (native form stays visible) when no saved address is complete', () => {
        const addresses = [
            makeEntry( 32, { state: '' } ),
            makeEntry( 33, { city: '' } ),
        ];
        renderSelector( 'shipping', { addresses, default_shipping_id: null } );

        cardsByFirstName( 'Jane' ).forEach( ( card ) =>
            expect( card ).toHaveAttribute( 'aria-pressed', 'false' )
        );
        expect( parent ).not.toHaveClass( 'wcaba-form-hidden' );
        expect( mockSetValidationErrors ).not.toHaveBeenCalled();
    } );
} );

// ---------------------------------------------------------------------------
// Tests — events (selection-change, Places, sibling save, deselect)
// ---------------------------------------------------------------------------

describe( 'AddressBookSelector — event wiring', () => {
    it( 'emits a selection-change event with the selected address id', () => {
        const handler = jest.fn();
        document.addEventListener( 'wcaba:selection-change', handler );
        try {
            const addresses = [ makeEntry( 1, { default_shipping: 1 } ) ];
            renderSelector( 'shipping', { addresses, default_shipping_id: 1 } );

            expect( handler ).toHaveBeenCalledWith(
                expect.objectContaining( {
                    detail: expect.objectContaining( { addressType: 'shipping', selectedId: '1' } ),
                } )
            );
        } finally {
            document.removeEventListener( 'wcaba:selection-change', handler );
        }
    } );

    it( 'applies a Google Places selection through the same store actions', async () => {
        const addresses = [ makeEntry( 1 ) ];
        renderSelector( 'shipping', { addresses } );

        mockSetShippingAddress.mockClear();
        mockUpdateCustomerData.mockClear();

        await act( async () => {
            document.dispatchEvent( new CustomEvent( 'wcaba:places-address', {
                detail: {
                    addressType: 'shipping',
                    addressData: { address_1: '9 Oak Ave', city: 'Baltimore', state: 'MD', postcode: '21201', country: 'US' },
                },
            } ) );
            await Promise.resolve();
        } );

        // Optimistic update is synchronous; the server sync is immediate (serialised).
        expect( mockSetShippingAddress ).toHaveBeenCalledWith(
            expect.objectContaining( { address_1: '9 Oak Ave' } )
        );
        expect( mockUpdateCustomerData ).toHaveBeenCalled();
    } );

    it( 'merges a Places selection onto the address WC already holds (keeps phone / name)', async () => {
        mockCustomerData = {
            shippingAddress: {
                first_name: 'Ada', last_name: 'Lovelace',
                address_1: '', city: 'Baltimore', postcode: '', phone: '4105550123',
            },
            billingAddress: {},
        };

        renderSelector( 'shipping', { addresses: [ makeEntry( 1 ) ] } );
        mockSetShippingAddress.mockClear();
        mockUpdateCustomerData.mockClear();

        await act( async () => {
            document.dispatchEvent( new CustomEvent( 'wcaba:places-address', {
                detail: {
                    addressType: 'shipping',
                    // Partial: Google returned only street + state + country.
                    addressData: { address_1: '9 Oak Ave', state: 'MD', country: 'US' },
                },
            } ) );
            await Promise.resolve();
        } );

        const expected = expect.objectContaining( {
            first_name: 'Ada',
            last_name:  'Lovelace',
            phone:      '4105550123',
            city:       'Baltimore',
            address_1:  '9 Oak Ave',
            state:      'MD',
            country:    'US',
        } );
        expect( mockSetShippingAddress ).toHaveBeenCalledWith( expected );
        expect( mockUpdateCustomerData ).toHaveBeenCalledWith( { shipping_address: expected } );
    } );

    it( 'adds an address saved by the sibling selectors', async () => {
        const addresses = [ makeEntry( 1 ) ];
        renderSelector( 'shipping', { addresses } );

        const saved = makeEntry( 99, { first_name: 'Sam', last_name: 'Doe', default_shipping: 0, default_billing: 0 } );
        await act( async () => {
            document.dispatchEvent( new CustomEvent( 'wcaba:address-saved', {
                detail: { saved, sourceType: 'billing' },
            } ) );
        } );

        expect( cardByFirstName( 'Sam' ) ).toBeInTheDocument();
        expect( document.querySelectorAll( '.wcaba-card' ) ).toHaveLength( 2 );
    } );

    it( 'clears the validation block when the incomplete card is deselected', async () => {
        const addresses = [ makeEntry( 20, { state: '', phone: '4105550100' } ) ]; // US state required
        renderSelector( 'shipping', { addresses, default_shipping_id: null } );

        await act( async () => { fireEvent.click( cardByFirstName( 'Jane' ) ); } );
        expect( mockSetValidationErrors ).toHaveBeenCalled();

        mockClearValidationError.mockClear();
        await act( async () => {
            fireEvent.click( cardByFirstName( 'Jane' ) );
        } );

        expect( mockClearValidationError ).toHaveBeenCalledWith( 'wcaba-shipping-incomplete' );
    } );
} );

// ---------------------------------------------------------------------------
// Tests — billing address type dispatches correctly
// ---------------------------------------------------------------------------

describe( 'AddressBookSelector — billing dispatch', () => {
    it( 'dispatches to setBillingAddress (not setShippingAddress) when a billing card is clicked', async () => {
        const addresses = [ makeEntry( 1 ) ];
        // Render as billing with no default so the initial-apply effect is skipped.
        renderSelector( 'billing', { addresses, default_billing_id: null } );

        // Settle any mount effects and debounce timers.
        await act( async () => { jest.advanceTimersByTime( 400 ); } );
        mockSetBillingAddress.mockClear();
        mockSetShippingAddress.mockClear();
        mockUpdateCustomerData.mockClear();

        // Click the first (and only) card.
        await act( async () => {
            fireEvent.click( cardByFirstName( 'Jane' ) );
        } );

        // Step 1 — optimistic local update fires synchronously.
        expect( mockSetBillingAddress ).toHaveBeenCalledWith(
            expect.objectContaining( { address_1: '1 Main St', city: 'Baltimore' } )
        );
        expect( mockSetShippingAddress ).not.toHaveBeenCalled();

        // Step 2 — server sync after 400 ms debounce.
        await act( async () => { jest.advanceTimersByTime( 400 ); } );
        expect( mockUpdateCustomerData ).toHaveBeenCalledWith(
            expect.objectContaining( {
                billing_address: expect.objectContaining( { address_1: '1 Main St' } ),
            } )
        );
    } );
} );

// ---------------------------------------------------------------------------
// Tests — keyboard navigation
// ---------------------------------------------------------------------------

describe( 'AddressBookSelector — keyboard navigation', () => {
    // Selecting is a native <button>, so Enter and Space work through the browser
    // itself (no custom key handling to get wrong); the e2e a11y spec presses them.
    it( 'each card is selected with a native button', () => {
        renderSelector( 'shipping', { addresses: [ makeEntry( 1 ), makeEntry( 2 ) ], default_shipping_id: null } );
        for ( const button of cardsByFirstName( 'Jane' ) ) {
            expect( button.tagName ).toBe( 'BUTTON' );
            expect( button ).toHaveAttribute( 'type', 'button' );
            expect( button ).not.toHaveAttribute( 'tabindex' );
        }
    } );

    it( 'activating a card dispatches the address and marks it pressed', async () => {
        const addresses = [ makeEntry( 1 ), makeEntry( 2 ) ];
        renderSelector( 'shipping', { addresses, default_shipping_id: null } );

        await act( async () => { jest.advanceTimersByTime( 400 ); } );
        mockSetShippingAddress.mockClear();
        mockUpdateCustomerData.mockClear();

        // cards[0] (entry 1) is auto-selected for shipping; use the unselected cards[1].
        const cards = cardsByFirstName( 'Jane' );
        await act( async () => {
            fireEvent.click( cards[ 1 ] );
        } );

        expect( mockSetShippingAddress ).toHaveBeenCalledTimes( 1 );
        expect( mockSetShippingAddress ).toHaveBeenCalledWith(
            expect.objectContaining( { address_1: '2 Main St' } )
        );
        expect( cards[ 1 ] ).toHaveAttribute( 'aria-pressed', 'true' );
    } );

    it( 'a click on the card outside its button selects it too', async () => {
        renderSelector( 'shipping', { addresses: [ makeEntry( 1 ), makeEntry( 2 ) ], default_shipping_id: null } );
        await act( async () => { jest.advanceTimersByTime( 400 ); } );
        mockSetShippingAddress.mockClear();

        const second = cardsByFirstName( 'Jane' )[ 1 ];
        await act( async () => {
            fireEvent.click( second.closest( '.wcaba-card' ) );
        } );
        expect( mockSetShippingAddress ).toHaveBeenCalledWith( expect.objectContaining( { address_1: '2 Main St' } ) );
    } );

    it( 'edit buttons are reachable and never nested inside the select button', () => {
        renderSelector( 'shipping', { addresses: [ makeEntry( 1 ), makeEntry( 2 ) ], default_shipping_id: 1 } );
        for ( const select of document.querySelectorAll( '.wcaba-card__select' ) ) {
            expect( select.querySelector( 'button, a, input, [tabindex]' ) ).toBeNull();
        }
        const edits = document.querySelectorAll( '.wcaba-card__edit-btn, .wcaba-card__edit-inline' );
        expect( edits.length ).toBeGreaterThan( 0 );
        edits.forEach( ( b ) => expect( b ).not.toHaveAttribute( 'tabindex', '-1' ) );
    } );

    it( 'the pencil names the address it edits', () => {
        renderSelector( 'shipping', { addresses: [ makeEntry( 1 ), makeEntry( 2 ) ], default_shipping_id: 1 } );
        const pencil = document.querySelector( '.wcaba-card__edit-btn' );
        expect( pencil.getAttribute( 'aria-label' ) ).toMatch( /^Edit this address: Jane .*2 Main St/ );
    } );
} );

describe( 'AddressBookSelector — incomplete badge accessibility', () => {
    it( 'the incomplete state is part of the card\'s accessible name, which is its visible text', () => {
        renderSelector( 'shipping', {
            addresses: [ makeEntry( 1 ), makeEntry( 2, { first_name: 'Bob', city: '' } ) ],
        } );

        const incomplete = cardByFirstName( 'Bob' );
        expect( screen.getByRole( 'button', { name: /Incomplete.*Bob/ } ) ).toBe( incomplete );
        expect( incomplete ).not.toHaveAttribute( 'aria-label' );

        const complete = cardByFirstName( 'Jane' );
        expect( complete.textContent ).not.toContain( 'Incomplete' );
    } );

    it( 'does not put aria-label on the badge span itself (ignored without a role)', () => {
        renderSelector( 'shipping', {
            addresses: [ makeEntry( 1, { first_name: 'Bob', city: '' } ) ],
        } );
        expect( document.querySelector( '.wcaba-card__incomplete-badge' ).hasAttribute( 'aria-label' ) ).toBe( false );
    } );
} );

describe( 'AddressBookSelector — unmount during debounce', () => {
    it( 'does not fire a pending debounced sync after unmount', async () => {
        const { unmount } = renderSelector( 'shipping', {
            addresses: [ makeEntry( 1 ), makeEntry( 2 ) ],
            default_shipping_id: null,
        } );

        await act( async () => { jest.advanceTimersByTime( 400 ); } );
        mockUpdateCustomerData.mockClear();

        // Select a card: the server sync is debounced 400ms.
        await act( async () => {
            fireEvent.click( cardsByFirstName( 'Jane' )[ 1 ] );
        } );

        // Unmount (WC discards our mount div) before the debounce elapses.
        unmount();
        await act( async () => { jest.advanceTimersByTime( 1000 ); } );

        expect( mockUpdateCustomerData ).not.toHaveBeenCalled();
    } );
} );

describe( 'AddressBookSelector — WC Edit button interception', () => {
    const openModalEvent = ( addressType ) =>
        new CustomEvent( 'wcaba:open-modal', { detail: { addressType }, cancelable: true } );

    it( 'opens the edit modal for the selected card and claims the event', () => {
        renderSelector( 'shipping', {
            addresses: [ makeEntry( 1 ), makeEntry( 2 ) ],
            default_shipping_id: 2,
        } );

        let handled;
        act( () => {
            // dispatchEvent returns false when a cancelable event is prevented.
            handled = document.dispatchEvent( openModalEvent( 'shipping' ) );
        } );

        expect( handled ).toBe( false );
        expect( screen.getByTestId( 'address-modal' ) ).toBeInTheDocument();
    } );

    it( 'ignores the event for the other address type and when nothing is selected', () => {
        // Billing with no default stays unselected.
        renderSelector( 'billing', { addresses: [ makeEntry( 1 ) ], default_billing_id: null } );

        expect( document.dispatchEvent( openModalEvent( 'shipping' ) ) ).toBe( true );
        expect( document.dispatchEvent( openModalEvent( 'billing' ) ) ).toBe( true );
        expect( screen.queryByTestId( 'address-modal' ) ).not.toBeInTheDocument();
    } );
} );

describe( 'AddressBookSelector — deferred mount apply', () => {
    it( 'waits for the cart store to resolve before applying the default', async () => {
        const origSelect = select.getMockImplementation();
        const origSubscribe = subscribe.getMockImplementation();
        let cartReady = false;
        let captured = null;
        select.mockImplementation( () => ( {
            getCustomerData: () => MOCK_EMPTY_CUSTOMER_DATA,
            isCheckoutBeforeProcessing: () => false,
            getUseShippingAsBilling: () => false,
            hasFinishedResolution: () => cartReady,
        } ) );
        subscribe.mockImplementation( ( fn ) => {
            captured = fn;
            return jest.fn();
        } );
        subscribe.mockClear();
        try {
            renderSelector( 'shipping', {
                addresses: [ makeEntry( 1, { default_shipping: 1 } ) ],
                default_shipping_id: 1,
            } );

            expect( subscribe ).toHaveBeenCalled();
            expect( mockSetShippingAddress ).not.toHaveBeenCalled();

            cartReady = true;
            await act( async () => { captured(); } );

            expect( mockSetShippingAddress ).toHaveBeenCalledWith(
                expect.objectContaining( { address_1: '1 Main St' } )
            );
        } finally {
            select.mockImplementation( origSelect );
            subscribe.mockImplementation( origSubscribe );
        }
    } );
} );

describe( 'AddressBookSelector — remount state restore', () => {
    it( 'keeps the customer selection when WC discards and restores the mount', async () => {
        const addresses = [ makeEntry( 1 ), makeEntry( 2 ) ];
        const first = renderSelector( 'shipping', { addresses, default_shipping_id: null } );

        // Shipping auto-selects the first complete card; pick the second.
        await act( async () => {
            fireEvent.click( cardsByFirstName( 'Jane' )[ 1 ] );
        } );
        first.unmount();

        // Same addresses array reference, as after a WC in-place re-render.
        renderSelector( 'shipping', { addresses, default_shipping_id: null } );

        const cards = cardsByFirstName( 'Jane' );
        expect( cards[ 0 ] ).toHaveAttribute( 'aria-pressed', 'false' );
        expect( cards[ 1 ] ).toHaveAttribute( 'aria-pressed', 'true' );
    } );
} );

describe( 'AddressBookSelector — unselected card edit button', () => {
    it( 'opens the edit modal without selecting the card', () => {
        const { container } = renderSelector( 'shipping', {
            addresses: [ makeEntry( 1 ), makeEntry( 2 ) ],
            default_shipping_id: null,
        } );

        // Card 1 is auto-selected; card 2 shows the hover pencil.
        fireEvent.click( container.querySelectorAll( '.wcaba-card__edit-btn' )[ 0 ] );

        expect( screen.getByTestId( 'address-modal' ) ).toBeInTheDocument();
        const cards = cardsByFirstName( 'Jane' );
        expect( cards[ 1 ] ).toHaveAttribute( 'aria-pressed', 'false' );
    } );
} );

describe( 'AddressBookSelector — postcode incompleteness', () => {
    it( 'flags a card missing only its postcode as incomplete', () => {
        renderSelector( 'shipping', {
            addresses: [ makeEntry( 1, { postcode: '' } ) ],
            default_shipping_id: null,
        } );
        expect( document.querySelector( '.wcaba-card__incomplete-badge' ) ).toBeInTheDocument();
    } );
} );
