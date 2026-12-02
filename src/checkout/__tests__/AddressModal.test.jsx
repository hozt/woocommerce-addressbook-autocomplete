/**
 * @jest-environment jsdom
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';

import AddressModal from '../AddressModal';

const PARAMS = {
    rest_url:          '/wp-json/wc-address-book/v1/',
    nonce:             'abc123',
    has_google_places: false,
    countries:         { US: 'United States', CA: 'Canada' },
    states:            { US: { MD: 'Maryland', NY: 'New York' } },
    base_country:      'US',
    i18n: {
        firstName:       'First Name',
        lastName:        'Last Name',
        company:         'Company',
        address1:        'Street Address',
        address2:        'Apartment, suite, etc.',
        country:         'Country',
        state:           'State / Province',
        city:            'City',
        postcode:        'Postcode / ZIP',
        phone:           'Phone',
        email:           'Email',
        selectState:     '— Select state —',
        save:            'Save Address',
        cancel:          'Cancel',
        editAddress:     'Edit Address',
        defaultShippingLabel: 'Use as default shipping address',
        defaultBillingLabel:  'Use as default billing address',
    },
};

const COMPLETE = {
    first_name: 'Jane',
    last_name:  'Smith',
    address_1:  '123 Main St',
    city:       'Baltimore',
    state:      'MD',
    postcode:   '21201',
    country:    'US',
    phone:      '4105550100',
};

function fillField( label, value ) {
    fireEvent.change( screen.getByLabelText( new RegExp( label, 'i' ) ), { target: { value } } );
}

function fillCompleteForm( overrides = {} ) {
    const data = { ...COMPLETE, ...overrides };
    fillField( 'First Name', data.first_name );
    fillField( 'Last Name', data.last_name );
    fillField( 'Street Address', data.address_1 );
    fillField( 'City', data.city );
    fillField( 'Postcode', data.postcode );
    fireEvent.change( screen.getByLabelText( /Country/i ), { target: { value: data.country } } );
    fireEvent.change( screen.getByLabelText( /State/i ), { target: { value: data.state } } );
    if ( data.phone ) fillField( 'Phone', data.phone );
}

describe( 'AddressModal', () => {
    const onSave  = jest.fn();
    const onClose = jest.fn();

    let fetchMock;

    beforeEach( () => {
        onSave.mockClear();
        onClose.mockClear();
        fetchMock = jest.fn();
        global.fetch = fetchMock;
        // The component logs save errors via console.error; silence it so the
        // @wordpress/jest-console plugin doesn't fail those deliberate cases.
        jest.spyOn( console, 'error' ).mockImplementation( () => {} );
    } );

    afterEach( () => {
        delete global.fetch;
        jest.restoreAllMocks();
    } );

    const renderModal = ( mode = 'add', entry = null, addressType = 'shipping' ) =>
        render( <AddressModal mode={ mode } entry={ entry } addressType={ addressType } params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );

    // -----------------------------------------------------------------------
    // Required-field validation
    // -----------------------------------------------------------------------

    it( 'blocks submit and focuses the first empty required field', () => {
        renderModal();
        fireEvent.click( screen.getByText( 'Save Address' ) );

        expect( onSave ).not.toHaveBeenCalled();
        expect( screen.getByText( 'First Name is required.' ) ).toBeInTheDocument();
        expect( document.activeElement ).toBe( screen.getByLabelText( /First Name/i ) );
    } );

    it( 'requires a phone number', () => {
        renderModal();
        const data = { ...COMPLETE, phone: '' };
        fillField( 'First Name', data.first_name );
        fillField( 'Last Name', data.last_name );
        fillField( 'Street Address', data.address_1 );
        fillField( 'City', data.city );
        fillField( 'Postcode', data.postcode );
        fireEvent.change( screen.getByLabelText( /Country/i ), { target: { value: data.country } } );
        fireEvent.change( screen.getByLabelText( /State/i ), { target: { value: data.state } } );

        fireEvent.click( screen.getByText( 'Save Address' ) );

        expect( onSave ).not.toHaveBeenCalled();
        expect( screen.getByText( 'Phone is required.' ) ).toBeInTheDocument();
    } );

    describe( 'country/store-dependent required fields', () => {
        const renderWith = ( extra ) =>
            render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ { ...PARAMS, ...extra } } onSave={ onSave } onClose={ onClose } /> );

        it( 'requires a state when the country has subdivisions (CR-012)', () => {
            renderWith();
            fillCompleteForm( { state: '' } );
            fireEvent.click( screen.getByText( 'Save Address' ) );
            expect( screen.getByText( 'State / Province is required.' ) ).toBeInTheDocument();
            expect( fetchMock ).not.toHaveBeenCalled();
        } );

        it( 'does not require a state for a country without subdivisions or when the locale says optional', async () => {
            fetchMock.mockResolvedValueOnce( { ok: true, json: async () => ( { address_id: 1 } ) } );
            renderWith();
            fillCompleteForm( { country: 'CA', state: '' } );
            fireEvent.click( screen.getByText( 'Save Address' ) );
            await waitFor( () => expect( onSave ).toHaveBeenCalled() );
        } );

        it( 'does not require a postcode when the country locale says it is optional', async () => {
            fetchMock.mockResolvedValueOnce( { ok: true, json: async () => ( { address_id: 1 } ) } );
            renderWith( { locale: { US: { postcode: { required: false } } } } );
            fillCompleteForm( { postcode: '' } );

            fireEvent.click( screen.getByText( 'Save Address' ) );
            await waitFor( () => expect( onSave ).toHaveBeenCalled() );
            expect( screen.queryByText( 'Postcode / ZIP is required.' ) ).not.toBeInTheDocument();
        } );

        it( 'does not require a postcode when the locale hides it', async () => {
            fetchMock.mockResolvedValueOnce( { ok: true, json: async () => ( { address_id: 1 } ) } );
            renderWith( { locale: { US: { postcode: { hidden: true } } } } );
            fillCompleteForm( { postcode: '' } );

            fireEvent.click( screen.getByText( 'Save Address' ) );
            await waitFor( () => expect( onSave ).toHaveBeenCalled() );
        } );

        it( 'does not require a phone when the store makes it optional', async () => {
            fetchMock.mockResolvedValueOnce( { ok: true, json: async () => ( { address_id: 1 } ) } );
            renderWith( { phone_required: false } );
            fillCompleteForm( { phone: '' } );

            fireEvent.click( screen.getByText( 'Save Address' ) );
            await waitFor( () => expect( onSave ).toHaveBeenCalled() );
        } );

        it( 'treats the localized strings "" and "1" as optional / required phone', async () => {
            // wp_localize_script delivers top-level booleans as strings.
            fetchMock.mockResolvedValue( { ok: true, json: async () => ( { address_id: 1 } ) } );
            const { unmount } = renderWith( { phone_required: '' } );
            fillCompleteForm( { phone: '' } );
            fireEvent.click( screen.getByText( 'Save Address' ) );
            await waitFor( () => expect( onSave ).toHaveBeenCalled() );
            unmount();
            onSave.mockClear();

            renderWith( { phone_required: '1' } );
            fillCompleteForm( { phone: '' } );
            fireEvent.click( screen.getByText( 'Save Address' ) );
            expect( onSave ).not.toHaveBeenCalled();
            expect( screen.getByText( 'Phone is required.' ) ).toBeInTheDocument();
        } );

        it( 'still requires a postcode when the locale is silent', () => {
            renderWith( { locale: {} } );
            fillCompleteForm( { postcode: '' } );

            fireEvent.click( screen.getByText( 'Save Address' ) );
            expect( onSave ).not.toHaveBeenCalled();
            expect( screen.getByText( 'Postcode / ZIP is required.' ) ).toBeInTheDocument();
        } );
    } );

    // -----------------------------------------------------------------------
    // Successful save (ADD / EDIT)
    // -----------------------------------------------------------------------

    it( 'POSTs a new address and calls onSave', async () => {
        fetchMock.mockResolvedValueOnce( {
            ok:   true,
            json: async () => ( { address_id: 99, first_name: 'Jane' } ),
        } );
        renderModal();
        fillCompleteForm();

        fireEvent.click( screen.getByText( 'Save Address' ) );
        await waitFor( () => expect( onSave ).toHaveBeenCalled() );

        expect( fetchMock ).toHaveBeenCalledTimes( 1 );
        const [ url, opts ] = fetchMock.mock.calls[ 0 ];
        expect( url ).toBe( '/wp-json/wc-address-book/v1/addresses' );
        expect( opts.method ).toBe( 'POST' );
        expect( opts.headers ).toEqual( expect.objectContaining( { 'X-WP-Nonce': 'abc123' } ) );
        expect( JSON.parse( opts.body ) ).toEqual( expect.objectContaining( {
            first_name: 'Jane',
            address_1:  '123 Main St',
            country:    'US',
            phone:      '4105550100',
            default_shipping: 0,
            default_billing:  0,
        } ) );
    } );

    it( 'PUTs to the address endpoint when editing', async () => {
        fetchMock.mockResolvedValueOnce( {
            ok:   true,
            json: async () => ( { address_id: 7, first_name: 'Jane' } ),
        } );
        renderModal( 'edit', { address_id: 7, ...COMPLETE } );

        fireEvent.click( screen.getByText( 'Save Address' ) );
        await waitFor( () => expect( onSave ).toHaveBeenCalled() );

        expect( fetchMock ).toHaveBeenCalledTimes( 1 );
        expect( fetchMock.mock.calls[ 0 ][ 0 ] ).toBe( '/wp-json/wc-address-book/v1/addresses/7' );
        expect( fetchMock.mock.calls[ 0 ][ 1 ].method ).toBe( 'PUT' );
    } );

    // -----------------------------------------------------------------------
    // Failure handling
    // -----------------------------------------------------------------------

    it( 'surfaces a server error and does not call onSave', async () => {
        fetchMock.mockResolvedValueOnce( { ok: false, text: async () => 'Server rejected.' } );
        renderModal();
        fillCompleteForm();

        fireEvent.click( screen.getByText( 'Save Address' ) );
        await waitFor( () => expect( screen.getByText( /Server rejected/i ) ).toBeInTheDocument() );

        expect( onSave ).not.toHaveBeenCalled();
    } );

    // -----------------------------------------------------------------------
    // Country → state select behaviour
    // -----------------------------------------------------------------------

    it( 'rebuilds the state select when the country changes', () => {
        renderModal();
        expect( screen.getByRole( 'combobox', { name: /State/i } ).options.length ).toBe( 3 );

        // Pick a country with no states -> state becomes a free-text input.
        fireEvent.change( screen.getByLabelText( /Country/i ), { target: { value: 'CA' } } );
        expect( screen.queryByRole( 'combobox', { name: /State/i } ) ).not.toBeInTheDocument();
        expect( screen.getByRole( 'textbox', { name: /State/i } ) ).toBeInTheDocument();
    } );
} );

// ---------------------------------------------------------------------------
// Cancel / close behaviours
// ---------------------------------------------------------------------------

describe( 'AddressModal — Cancel / close', () => {
    const onSave  = jest.fn();
    const onClose = jest.fn();

    beforeEach( () => {
        onSave.mockClear();
        onClose.mockClear();
        jest.spyOn( console, 'error' ).mockImplementation( () => {} );
    } );

    afterEach( () => {
        jest.restoreAllMocks();
    } );

    it( 'calls onClose when the Cancel button is clicked without calling onSave', () => {
        render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        fireEvent.click( screen.getByText( 'Cancel' ) );
        expect( onClose ).toHaveBeenCalledTimes( 1 );
        expect( onSave  ).not.toHaveBeenCalled();
    } );

    it( 'calls onClose when the Escape key is pressed', () => {
        render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        fireEvent.keyDown( document, { key: 'Escape' } );
        expect( onClose ).toHaveBeenCalledTimes( 1 );
    } );

    it( 'moves focus into the dialog, and back to the button that opened it on close', () => {
        const opener = document.createElement( 'button' );
        opener.textContent = 'Add new address';
        document.body.appendChild( opener );
        opener.focus();

        const { unmount } = render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        expect( document.activeElement.closest( '.wcaba-modal' ) ).not.toBeNull();

        unmount();
        expect( document.activeElement ).toBe( opener );
        opener.remove();
    } );

    it( 'does not try to focus an opener that has left the page', () => {
        const opener = document.createElement( 'button' );
        document.body.appendChild( opener );
        opener.focus();
        const focus = jest.spyOn( opener, 'focus' );

        const { unmount } = render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        opener.remove();
        unmount();
        expect( focus ).not.toHaveBeenCalled();
    } );
} );

// ---------------------------------------------------------------------------
// Edit mode — pre-population
// ---------------------------------------------------------------------------

describe( 'AddressModal — edit mode pre-population', () => {
    const onSave  = jest.fn();
    const onClose = jest.fn();

    beforeEach( () => {
        onSave.mockClear();
        onClose.mockClear();
        jest.spyOn( console, 'error' ).mockImplementation( () => {} );
        global.fetch = jest.fn();
    } );

    afterEach( () => {
        delete global.fetch;
        jest.restoreAllMocks();
    } );

    it( 'pre-populates text fields from the entry', () => {
        render( <AddressModal mode="edit" entry={ { address_id: 7, ...COMPLETE } } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );

        expect( screen.getByLabelText( /First Name/i ).value    ).toBe( 'Jane'        );
        expect( screen.getByLabelText( /Last Name/i  ).value    ).toBe( 'Smith'       );
        expect( screen.getByLabelText( /Street Address/i ).value).toBe( '123 Main St' );
        expect( screen.getByLabelText( /City/i       ).value    ).toBe( 'Baltimore'   );
        expect( screen.getByLabelText( /Postcode/i   ).value    ).toBe( '21201'       );
        expect( screen.getByLabelText( /Phone/i      ).value    ).toBe( '4105550100'  );
    } );

    it( 'pre-checks the default_shipping checkbox when the entry has it set', () => {
        render( <AddressModal mode="edit" entry={ { address_id: 8, ...COMPLETE, default_shipping: 1 } } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        expect( screen.getByLabelText( /default shipping address/i ) ).toBeChecked();
    } );

    it( 'leaves default_shipping unchecked when the entry does not have it set', () => {
        render( <AddressModal mode="edit" entry={ { address_id: 9, ...COMPLETE, default_shipping: 0 } } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        expect( screen.getByLabelText( /default shipping address/i ) ).not.toBeChecked();
    } );
} );

// ---------------------------------------------------------------------------
// Optional fields and address type differences
// ---------------------------------------------------------------------------

describe( 'AddressModal — optional fields and address type', () => {
    const onSave  = jest.fn();
    const onClose = jest.fn();

    beforeEach( () => {
        onSave.mockClear();
        onClose.mockClear();
        jest.spyOn( console, 'error' ).mockImplementation( () => {} );
    } );

    afterEach( () => {
        delete global.fetch;
        jest.restoreAllMocks();
    } );

    it( 'allows submit without address_label and company (both optional)', async () => {
        global.fetch = jest.fn().mockResolvedValueOnce( {
            ok: true, json: async () => ( { address_id: 1, ...COMPLETE } ),
        } );
        render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        fillCompleteForm(); // does not fill address_label or company
        fireEvent.click( screen.getByText( 'Save Address' ) );
        await waitFor( () => expect( onSave ).toHaveBeenCalled() );
    } );

    it( 'does not render an email field for shipping address type', () => {
        render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        expect( screen.queryByLabelText( /^Email/i ) ).not.toBeInTheDocument();
    } );

    it( 'renders an email field for billing address type', () => {
        render( <AddressModal mode="add" entry={ null } addressType="billing" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        expect( screen.getByLabelText( /^Email/i ) ).toBeInTheDocument();
    } );
} );

// ---------------------------------------------------------------------------
// Loading state and network errors
// ---------------------------------------------------------------------------

describe( 'AddressModal — loading state and network errors', () => {
    const onSave  = jest.fn();
    const onClose = jest.fn();

    beforeEach( () => {
        onSave.mockClear();
        onClose.mockClear();
        jest.spyOn( console, 'error' ).mockImplementation( () => {} );
    } );

    afterEach( () => {
        delete global.fetch;
        jest.restoreAllMocks();
    } );

    it( 'shows "Saving…" text and disables the submit button while the request is in flight', async () => {
        let resolveFetch;
        global.fetch = jest.fn().mockReturnValue(
            new Promise( ( resolve ) => { resolveFetch = resolve; } )
        );
        render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        fillCompleteForm();

        fireEvent.click( screen.getByText( 'Save Address' ) );

        // setSaving(true) fires synchronously before the first await inside handleSubmit.
        await waitFor( () => expect( screen.getByText( 'Saving\u2026' ) ).toBeInTheDocument() );
        expect( screen.getByText( 'Saving\u2026' ).closest( 'button' ) ).toBeDisabled();

        // Resolve the fetch so the promise chain cleans up.
        resolveFetch( { ok: true, json: async () => ( { address_id: 1 } ) } );
        await waitFor( () => expect( onSave ).toHaveBeenCalled() );
    } );

    it( 'surfaces the server error message and re-enables the button after failure', async () => {
        global.fetch = jest.fn().mockResolvedValueOnce( {
            ok: false, text: async () => '{"message":"Address limit reached."}',
        } );
        render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        fillCompleteForm();

        fireEvent.click( screen.getByText( 'Save Address' ) );
        await waitFor( () =>
            expect( screen.getByText( /Address limit reached/i ) ).toBeInTheDocument()
        );

        expect( onSave ).not.toHaveBeenCalled();
        // Button must be re-enabled so the user can retry.
        expect( screen.getByText( 'Save Address' ) ).not.toBeDisabled();
    } );

    it( 'surfaces the error message when fetch rejects (network failure)', async () => {
        global.fetch = jest.fn().mockRejectedValueOnce( new Error( 'Network error' ) );
        render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        fillCompleteForm();

        fireEvent.click( screen.getByText( 'Save Address' ) );
        await waitFor( () =>
            expect( screen.getByText( /Network error/i ) ).toBeInTheDocument()
        );

        expect( onSave ).not.toHaveBeenCalled();
    } );

    it( 'shows an error when a successful response carries no address', async () => {
        global.fetch = jest.fn().mockResolvedValueOnce( {
            ok: true, json: async () => ( { unexpected: true } ),
        } );
        render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );
        fillCompleteForm();

        fireEvent.click( screen.getByText( 'Save Address' ) );
        await waitFor( () =>
            expect( screen.getByText( /Unexpected response from server/i ) ).toBeInTheDocument()
        );

        expect( onSave ).not.toHaveBeenCalled();
    } );
} );

// ---------------------------------------------------------------------------
// Google Places autocomplete
// ---------------------------------------------------------------------------

describe( 'AddressModal — Google Places autocomplete', () => {
    const onSave  = jest.fn();
    const onClose = jest.fn();
    const PLACES_PARAMS = { ...PARAMS, has_google_places: true };

    let placeChangedCb;
    let getPlaceImpl;
    let AutocompleteMock;

    const cmp = ( long_name, types, short_name = long_name ) => ( { long_name, short_name, types } );

    beforeEach( () => {
        onSave.mockClear();
        onClose.mockClear();
        jest.spyOn( console, 'error' ).mockImplementation( () => {} );

        placeChangedCb = null;
        getPlaceImpl   = () => ( {} );
        AutocompleteMock = jest.fn( function () {
            this.addListener = ( evt, cb ) => {
                if ( evt === 'place_changed' ) {
                    placeChangedCb = cb;
                }
            };
            this.getPlace = () => getPlaceImpl();
        } );
        window.google = { maps: { places: { Autocomplete: AutocompleteMock } } };
    } );

    afterEach( () => {
        delete window.google;
        jest.restoreAllMocks();
    } );

    const renderModal = () =>
        render(
            <AddressModal
                mode="add"
                entry={ null }
                addressType="shipping"
                params={ PLACES_PARAMS }
                onSave={ onSave }
                onClose={ onClose }
            />
        );

    it( 'keeps a typed city when the Places result has no locality component', () => {
        renderModal();
        expect( AutocompleteMock ).toHaveBeenCalledTimes( 1 );

        fireEvent.change( screen.getByLabelText( /City/i ), { target: { value: 'Baltimore' } } );
        fireEvent.change( screen.getByLabelText( /Street Address/i ), { target: { value: '1 Old St' } } );

        getPlaceImpl = () => ( {
            address_components: [
                cmp( '9', [ 'street_number' ] ),
                cmp( 'Oak Ave', [ 'route' ] ),
                cmp( 'Maryland', [ 'administrative_area_level_1' ], 'MD' ),
                cmp( 'United States', [ 'country' ], 'US' ),
            ],
        } );
        act( () => placeChangedCb() );

        expect( screen.getByLabelText( /Street Address/i ).value ).toBe( '9 Oak Ave' );
        expect( screen.getByLabelText( /City/i ).value ).toBe( 'Baltimore' ); // preserved, not blanked
        expect( screen.getByLabelText( /State/i ).value ).toBe( 'MD' );
    } );

    it( 'fills city and postcode when the Places result includes them', () => {
        renderModal();
        fireEvent.change( screen.getByLabelText( /City/i ), { target: { value: 'Wrongtown' } } );

        getPlaceImpl = () => ( {
            address_components: [
                cmp( '9', [ 'street_number' ] ),
                cmp( 'Oak Ave', [ 'route' ] ),
                cmp( 'Baltimore', [ 'locality' ] ),
                cmp( 'Maryland', [ 'administrative_area_level_1' ], 'MD' ),
                cmp( '21201', [ 'postal_code' ] ),
                cmp( 'United States', [ 'country' ], 'US' ),
            ],
        } );
        act( () => placeChangedCb() );

        expect( screen.getByLabelText( /City/i ).value ).toBe( 'Baltimore' );
        expect( screen.getByLabelText( /Postcode/i ).value ).toBe( '21201' );
    } );

    it( 'attaches when the Maps script arrives after the modal opened', () => {
        delete window.google;
        jest.useFakeTimers();
        try {
            renderModal();
            expect( AutocompleteMock ).not.toHaveBeenCalled();

            // Maps arrives 3s in — inside the 10s retry window.
            act( () => { jest.advanceTimersByTime( 3000 ); } );
            window.google = { maps: { places: { Autocomplete: AutocompleteMock } } };
            act( () => { jest.advanceTimersByTime( 500 ); } );

            expect( AutocompleteMock ).toHaveBeenCalledTimes( 1 );
        } finally {
            jest.useRealTimers();
        }
    } );

    it( 'ignores a place with no address components without wiping the form', () => {
        renderModal();
        fireEvent.change( screen.getByLabelText( /City/i ), { target: { value: 'Baltimore' } } );

        getPlaceImpl = () => ( {} );
        act( () => placeChangedCb() );

        expect( screen.getByLabelText( /City/i ).value ).toBe( 'Baltimore' );
    } );

    it( 'drops a stale state when the Places result moves to another country without one', () => {
        renderModal();
        fireEvent.change( screen.getByLabelText( /State/i ), { target: { value: 'MD' } } ); // US / MD

        // A Canadian result with no administrative_area_level_1 component.
        getPlaceImpl = () => ( {
            address_components: [
                cmp( '1', [ 'street_number' ] ),
                cmp( 'Rue Sainte-Catherine', [ 'route' ] ),
                cmp( 'Montreal', [ 'locality' ] ),
                cmp( 'Canada', [ 'country' ], 'CA' ),
            ],
        } );
        act( () => placeChangedCb() );

        expect( screen.getByLabelText( /Country/i ).value ).toBe( 'CA' );
        // MD is a US state; it must not ride along onto a CA address.
        expect( screen.getByLabelText( /State/i ).value ).toBe( '' );
    } );

    it( 'keeps a state the Places result supplies for the new country', () => {
        renderModal();
        fireEvent.change( screen.getByLabelText( /State/i ), { target: { value: 'MD' } } );

        getPlaceImpl = () => ( {
            address_components: [
                cmp( 'Toronto', [ 'locality' ] ),
                cmp( 'Ontario', [ 'administrative_area_level_1' ], 'ON' ),
                cmp( 'Canada', [ 'country' ], 'CA' ),
            ],
        } );
        act( () => placeChangedCb() );

        expect( screen.getByLabelText( /Country/i ).value ).toBe( 'CA' );
        expect( screen.getByLabelText( /State/i ).value ).toBe( 'ON' );
    } );
} );

// ---------------------------------------------------------------------------
// Accessibility: focus trap, Escape, scroll lock
// ---------------------------------------------------------------------------

describe( 'AddressModal — focus trap and dismissal', () => {
    const onClose = jest.fn();

    beforeEach( () => {
        onClose.mockClear();
        jest.spyOn( console, 'error' ).mockImplementation( () => {} );
    } );

    afterEach( () => jest.restoreAllMocks() );

    const renderModal = () =>
        render( <AddressModal mode="add" entry={ null } addressType="shipping" params={ PARAMS } onSave={ jest.fn() } onClose={ onClose } /> );

    const focusables = () =>
        [ ...document.querySelectorAll( '.wcaba-modal button:not([disabled]), .wcaba-modal input:not([disabled]), .wcaba-modal select:not([disabled])' ) ];

    it( 'focuses the first field on open', () => {
        renderModal();
        expect( document.activeElement.id ).toBe( 'wcaba-modal-address_label' );
    } );

    it( 'wraps Tab from the last focusable element to the first', () => {
        renderModal();
        const list = focusables();
        list[ list.length - 1 ].focus();
        const ev = new KeyboardEvent( 'keydown', { key: 'Tab', bubbles: true, cancelable: true } );
        document.dispatchEvent( ev );
        expect( ev.defaultPrevented ).toBe( true );
        expect( document.activeElement ).toBe( list[ 0 ] );
    } );

    it( 'wraps Shift+Tab from the first focusable element to the last', () => {
        renderModal();
        const list = focusables();
        list[ 0 ].focus();
        const ev = new KeyboardEvent( 'keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true } );
        document.dispatchEvent( ev );
        expect( ev.defaultPrevented ).toBe( true );
        expect( document.activeElement ).toBe( list[ list.length - 1 ] );
    } );

    it( 'does not interfere with Tab in the middle of the form', () => {
        renderModal();
        const list = focusables();
        list[ 2 ].focus();
        const ev = new KeyboardEvent( 'keydown', { key: 'Tab', bubbles: true, cancelable: true } );
        document.dispatchEvent( ev );
        expect( ev.defaultPrevented ).toBe( false );
    } );

    it( 'closes on Escape, but not when something already handled the key', () => {
        renderModal();
        const handled = new KeyboardEvent( 'keydown', { key: 'Escape', bubbles: true, cancelable: true } );
        handled.preventDefault(); // e.g. the browser closing an open <select>
        document.dispatchEvent( handled );
        expect( onClose ).not.toHaveBeenCalled();

        document.dispatchEvent( new KeyboardEvent( 'keydown', { key: 'Escape', bubbles: true, cancelable: true } ) );
        expect( onClose ).toHaveBeenCalledTimes( 1 );
    } );

    it( 'closes on overlay click but not on clicks inside the dialog', () => {
        renderModal();
        fireEvent.click( document.querySelector( '.wcaba-modal' ) );
        expect( onClose ).not.toHaveBeenCalled();
        fireEvent.click( document.querySelector( '.wcaba-modal-overlay' ) );
        expect( onClose ).toHaveBeenCalledTimes( 1 );
    } );

    it( 'locks body scroll while open and restores it on unmount', () => {
        document.body.style.overflow = 'auto';
        const { unmount } = renderModal();
        expect( document.body.style.overflow ).toBe( 'hidden' );
        unmount();
        expect( document.body.style.overflow ).toBe( 'auto' );
    } );
} );

// ---------------------------------------------------------------------------
// Legacy stored values outside the currently allowed lists
// ---------------------------------------------------------------------------

describe( 'AddressModal — legacy values outside the allowed lists', () => {
    const onSave  = jest.fn();
    const onClose = jest.fn();

    let fetchMock;

    beforeEach( () => {
        onSave.mockClear();
        onClose.mockClear();
        fetchMock = jest.fn();
        global.fetch = fetchMock;
        jest.spyOn( console, 'error' ).mockImplementation( () => {} );
    } );

    afterEach( () => {
        delete global.fetch;
        jest.restoreAllMocks();
    } );

    const LEGACY = {
        address_id: 9, first_name: 'Old', last_name: 'Entry', company: '',
        address_1: '1 Old Rd', address_2: '', city: 'Somewhere', state: 'XX',
        postcode: '00000', country: 'ZZ', phone: '1', email: '',
        address_label: '', default_shipping: 0, default_billing: 0,
    };

    const renderLegacy = ( entry ) =>
        render( <AddressModal mode="edit" entry={ entry } addressType="shipping" params={ PARAMS } onSave={ onSave } onClose={ onClose } /> );

    it( 'shows the stored country instead of a blank select', () => {
        renderLegacy( LEGACY );
        const country = screen.getByLabelText( /Country/i );
        expect( country.value ).toBe( 'ZZ' );
        expect( country.selectedOptions[ 0 ].textContent ).toBe( 'ZZ' );
    } );

    it( 'shows the stored state alongside the current options', () => {
        renderLegacy( { ...LEGACY, country: 'US', state: 'XX' } );
        const state = screen.getByLabelText( /State/i );
        expect( state.value ).toBe( 'XX' );
        expect( [ ...state.options ].map( ( o ) => o.value ) ).toEqual(
            expect.arrayContaining( [ '', 'MD', 'NY', 'XX' ] )
        );
    } );

    it( 'submits the stored values unchanged when untouched', async () => {
        fetchMock.mockResolvedValue( { ok: true, json: async () => ( { ...LEGACY, address_id: 9 } ) } );
        renderLegacy( LEGACY );
        fireEvent.click( screen.getByText( 'Save Address' ) );
        await waitFor( () => expect( fetchMock ).toHaveBeenCalled() );
        const body = JSON.parse( fetchMock.mock.calls[ 0 ][ 1 ].body );
        expect( body.country ).toBe( 'ZZ' );
        expect( body.state ).toBe( 'XX' );
    } );
} );
