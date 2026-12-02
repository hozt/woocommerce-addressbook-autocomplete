/**
 * @jest-environment jsdom
 *
 * The My Account add/edit form controller: populating, resetting, per-country
 * state field and required markers, and client-side required validation.
 */

const FORM_DOM = `
<div class="wcaba-account">
  <button type="button" id="wcaba-add-new-btn">Add</button>
  <div class="wcaba-account-cards">
    <button type="button" data-wcaba-action="edit" data-edit-nonce="edit-nonce-7"
      data-address='{"address_id":7,"first_name":"Ann","last_name":"Lee","company":"Acme","address_1":"1 Main","address_2":"","city":"Baltimore","state":"MD","postcode":"21201","country":"US","phone":"555","email":"a@b.co","address_label":"Home","default_shipping":1,"default_billing":0}'>Edit</button>
  </div>
  <div id="wcaba-form-wrapper" style="display:none;"><h3 id="wcaba-form-heading">Add New Address</h3>
    <form id="wcaba-address-form" novalidate>
      <input type="hidden" name="address_id" id="wcaba-address-id" value="">
      <input type="hidden" name="_nonce" id="wcaba-address-form-nonce" value="add-nonce">
      <input id="wcaba-field-address_label" name="address_label">
      <input id="wcaba-field-first_name" name="first_name" required>
      <input id="wcaba-field-last_name" name="last_name" required>
      <input id="wcaba-field-company" name="company">
      <input id="wcaba-field-address_1" name="address_1" required>
      <input id="wcaba-field-address_2" name="address_2">
      <input id="wcaba-field-city" name="city" required>
      <select id="wcaba-field-country" name="country">
        <option value="US" selected>US</option><option value="CA">CA</option><option value="HK">HK</option>
      </select>
      <label for="wcaba-field-state">State <span class="wcaba-form__required">*</span></label>
      <div id="wcaba-state-wrapper"><input id="wcaba-field-state" name="state"></div>
      <label for="wcaba-field-postcode">Postcode <span class="wcaba-form__required">*</span></label>
      <input id="wcaba-field-postcode" name="postcode" required>
      <label for="wcaba-field-phone">Phone <span class="wcaba-form__required">*</span></label>
      <input id="wcaba-field-phone" name="phone" required>
      <input id="wcaba-field-email" name="email">
      <input type="checkbox" id="wcaba-field-default_shipping" name="default_shipping" value="1">
      <input type="checkbox" id="wcaba-field-default_billing" name="default_billing" value="1">
      <button type="submit">Save</button><button type="button" id="wcaba-cancel-btn">Cancel</button>
    </form>
  </div>
</div>`;

const $ = ( id ) => document.getElementById( `wcaba-field-${ id }` );
const star = ( field ) => document.querySelector( `label[for="wcaba-field-${ field }"] .wcaba-form__required` );

function load( paramsOverride = {}, dom = FORM_DOM ) {
    jest.resetModules();
    document.body.innerHTML = dom;
    window.scrollTo = jest.fn();
    Element.prototype.scrollIntoView = jest.fn();
    window.wcaba_account_params = {
        i18n: { addAddress: 'Add New Address', editAddress: 'Edit Address' },
        countries: { US: 'United States', CA: 'Canada', HK: 'Hong Kong' },
        states: { US: { MD: 'Maryland', NY: 'New York' } },
        locale: { HK: { postcode: { required: false } }, CA: { state: { required: false } } },
        phone_required: true,
        user_defaults: { first_name: 'Pat', last_name: 'Doe', email: 'pat@example.test', phone: '123' },
        ...paramsOverride,
    };
    require( '../index.js' );
    document.dispatchEvent( new Event( 'DOMContentLoaded' ) );
}

const changeCountry = ( code ) => {
    $( 'country' ).value = code;
    $( 'country' ).dispatchEvent( new Event( 'change' ) );
};

describe( 'my-account form controller', () => {
    describe( 'edit / add / cancel', () => {
        beforeEach( () => load() );

        it( 'populates every field from the card, swaps in the per-id nonce and shows the form', () => {
            document.querySelector( '[data-wcaba-action="edit"]' ).click();

            expect( $( 'first_name' ).value ).toBe( 'Ann' );
            expect( $( 'address_1' ).value ).toBe( '1 Main' );
            expect( $( 'country' ).value ).toBe( 'US' );
            expect( $( 'state' ).tagName ).toBe( 'SELECT' );
            expect( $( 'state' ).value ).toBe( 'MD' );
            expect( $( 'default_shipping' ).checked ).toBe( true );
            expect( $( 'default_billing' ).checked ).toBe( false );
            expect( document.getElementById( 'wcaba-address-id' ).value ).toBe( '7' );
            expect( document.getElementById( 'wcaba-address-form-nonce' ).value ).toBe( 'edit-nonce-7' );
            expect( document.getElementById( 'wcaba-form-heading' ).textContent ).toBe( 'Edit Address' );
            expect( document.getElementById( 'wcaba-form-wrapper' ).style.display ).toBe( '' );
        } );

        it( 'add-new clears any edit state, restores the add nonce and prefills the user defaults', () => {
            document.querySelector( '[data-wcaba-action="edit"]' ).click();
            document.getElementById( 'wcaba-add-new-btn' ).click();

            expect( document.getElementById( 'wcaba-address-id' ).value ).toBe( '' );
            expect( document.getElementById( 'wcaba-address-form-nonce' ).value ).toBe( 'add-nonce' );
            expect( $( 'address_1' ).value ).toBe( '' );
            expect( $( 'first_name' ).value ).toBe( 'Pat' );
            expect( $( 'email' ).value ).toBe( 'pat@example.test' );
            expect( $( 'phone' ).value ).toBe( '123' );
            expect( document.getElementById( 'wcaba-form-heading' ).textContent ).toBe( 'Add New Address' );
        } );

        it( 'cancel hides and fully resets the form', () => {
            document.querySelector( '[data-wcaba-action="edit"]' ).click();
            document.getElementById( 'wcaba-cancel-btn' ).click();

            expect( document.getElementById( 'wcaba-form-wrapper' ).style.display ).toBe( 'none' );
            expect( $( 'first_name' ).value ).toBe( '' );
            expect( document.getElementById( 'wcaba-address-id' ).value ).toBe( '' );
            expect( document.getElementById( 'wcaba-address-form-nonce' ).value ).toBe( 'add-nonce' );
        } );

        it( 'ignores an edit card with broken JSON instead of throwing', () => {
            const spy = jest.spyOn( console, 'error' ).mockImplementation( () => {} );
            const btn = document.querySelector( '[data-wcaba-action="edit"]' );
            btn.dataset.address = '{not json';
            expect( () => btn.click() ).not.toThrow();
            expect( document.getElementById( 'wcaba-form-wrapper' ).style.display ).toBe( 'none' );
            expect( spy ).toHaveBeenCalled();
            spy.mockRestore();
        } );
    } );

    describe( 'country-dependent fields', () => {
        beforeEach( () => load() );

        it( 'uses a state <select> for countries with a state list and a text input otherwise', () => {
            expect( $( 'state' ).tagName ).toBe( 'SELECT' );
            expect( [ ...$( 'state' ).options ].map( ( o ) => o.value ) ).toEqual( [ '', 'MD', 'NY' ] );

            changeCountry( 'CA' );
            expect( $( 'state' ).tagName ).toBe( 'INPUT' );
        } );

        it( 'marks state required only where required (list present and locale not opting out)', () => {
            expect( $( 'state' ).required ).toBe( true );
            expect( star( 'state' ).style.display ).toBe( '' );

            changeCountry( 'CA' ); // locale says state not required
            expect( $( 'state' ).required ).toBe( false );
            expect( star( 'state' ).style.display ).toBe( 'none' );

            changeCountry( 'HK' ); // no state list in params -> optional
            expect( $( 'state' ).required ).toBe( false );
        } );

        it( 'drops the postcode requirement where the locale says it is optional', () => {
            expect( $( 'postcode' ).required ).toBe( true );
            changeCountry( 'HK' );
            expect( $( 'postcode' ).required ).toBe( false );
            expect( star( 'postcode' ).style.display ).toBe( 'none' );
            changeCountry( 'US' );
            expect( $( 'postcode' ).required ).toBe( true );
            expect( star( 'postcode' ).style.display ).toBe( '' );
        } );

        it( 'clears the state when the country changes', () => {
            document.querySelector( '[data-wcaba-action="edit"]' ).click();
            expect( $( 'state' ).value ).toBe( 'MD' );
            changeCountry( 'CA' );
            expect( $( 'state' ).value ).toBe( '' );
        } );
    } );

    describe( 'phone requirement', () => {
        it( 'treats the localized "" / absent / "1" values correctly', () => {
            load( { phone_required: '' } );
            expect( $( 'phone' ).required ).toBe( false );
            expect( star( 'phone' ).style.display ).toBe( 'none' );

            load( { phone_required: '1' } );
            expect( $( 'phone' ).required ).toBe( true );

            const p = { phone_required: undefined };
            load( p );
            expect( $( 'phone' ).required ).toBe( true );
        } );
    } );

    describe( 'repopulation after a failed submit', () => {
        const SUBMITTED = {
            address_id: 7,
            fields: {
                first_name: 'Ann', last_name: 'Lee', company: '', address_1: '1 Main', address_2: '',
                city: '', state: 'MD', postcode: '21201', country: 'US', phone: '555', email: '',
                address_label: '', default_shipping: '1', default_billing: '',
            },
        };
        const submittedDom = () => FORM_DOM
            .replace(
                '<div id="wcaba-form-wrapper" style="display:none;">',
                `<div id="wcaba-form-wrapper" data-submitted='${ JSON.stringify( SUBMITTED ) }'>`
            )
            .replace(
                '<input type="hidden" name="_nonce" id="wcaba-address-form-nonce" value="add-nonce">',
                '<input type="hidden" name="_nonce" id="wcaba-address-form-nonce" value="edit-nonce-7" data-add-nonce="add-nonce">'
            );

        it( 'populates every field, keeps the stashed edit nonce and reveals the form without scrolling', () => {
            load( {}, submittedDom() );

            expect( $( 'first_name' ).value ).toBe( 'Ann' );
            expect( $( 'address_1' ).value ).toBe( '1 Main' );
            expect( $( 'city' ).value ).toBe( '' );
            expect( $( 'state' ).value ).toBe( 'MD' );
            expect( $( 'default_shipping' ).checked ).toBe( true );
            expect( $( 'default_billing' ).checked ).toBe( false );
            expect( document.getElementById( 'wcaba-address-id' ).value ).toBe( '7' );
            expect( document.getElementById( 'wcaba-address-form-nonce' ).value ).toBe( 'edit-nonce-7' );
            expect( document.getElementById( 'wcaba-form-wrapper' ).style.display ).toBe( '' );
            expect( Element.prototype.scrollIntoView ).not.toHaveBeenCalled();
        } );

        it( 'restores the pristine add nonce (not the stashed edit nonce) on cancel', () => {
            load( {}, submittedDom() );
            document.getElementById( 'wcaba-cancel-btn' ).click();
            expect( document.getElementById( 'wcaba-address-form-nonce' ).value ).toBe( 'add-nonce' );
        } );

        it( 'leaves the form hidden when the stashed data is broken', () => {
            const dom = FORM_DOM.replace(
                '<div id="wcaba-form-wrapper" style="display:none;">',
                '<div id="wcaba-form-wrapper" data-submitted="{oops">'
            );
            expect( () => load( {}, dom ) ).not.toThrow();
            expect( document.getElementById( 'wcaba-form-wrapper' ).style.display ).toBe( 'none' );
        } );
    } );

    describe( 'client-side validation on submit', () => {
        const fillValid = () => {
            Object.entries( { first_name: 'A', last_name: 'B', address_1: '1', city: 'C', postcode: '1', phone: '1' } )
                .forEach( ( [ k, v ] ) => { $( k ).value = v; } );
            $( 'state' ).value = 'MD';
        };
        const submit = () => {
            const ev = new Event( 'submit', { bubbles: true, cancelable: true } );
            document.getElementById( 'wcaba-address-form' ).dispatchEvent( ev );
            return ev;
        };

        beforeEach( () => {
            load();
            HTMLElement.prototype.reportValidity = jest.fn();
        } );

        it( 'blocks submit and flags the first blank required field', () => {
            fillValid();
            $( 'city' ).value = '  ';
            const ev = submit();
            expect( ev.defaultPrevented ).toBe( true );
            expect( $( 'city' ).validationMessage ).toBe( 'City is required.' );
        } );

        it( 'requires a state when the country has states, and not when it does not', () => {
            fillValid();
            $( 'state' ).value = '';
            expect( submit().defaultPrevented ).toBe( true );
            expect( $( 'state' ).validationMessage ).toBe( 'State / Province is required.' );

            changeCountry( 'HK' );
            fillValid.call( null );
            $( 'state' ).value = '';
            $( 'postcode' ).value = '';
            expect( submit().defaultPrevented ).toBe( false );
        } );

        it( 'lets a complete form through', () => {
            fillValid();
            expect( submit().defaultPrevented ).toBe( false );
        } );
    } );
} );
