/**
 * @jest-environment jsdom
 */

// CR-018: Places selection merges only what Google returned; it never blanks typed values.
describe( 'my-account Places autocomplete', () => {
    let onPlaceChanged;
    let place;

    const comp = ( long, short, ...types ) => ( { long_name: long, short_name: short, types } );
    const val = ( id ) => document.getElementById( id ).value;

    beforeEach( () => {
        jest.resetModules();
        document.body.innerHTML = `
            <div id="wcaba-form-wrapper"><form id="wcaba-address-form">
                <input id="wcaba-field-address_1"><input id="wcaba-field-city">
                <input id="wcaba-field-postcode">
                <select id="wcaba-field-country">
                    <option value="US">US</option><option value="CA">CA</option>
                </select>
                <div id="wcaba-state-wrapper"><input id="wcaba-field-state" name="state"></div>
            </form></div>`;
        window.wcaba_account_params = {
            has_google_places: true,
            countries: { US: 'United States', CA: 'Canada' },
            states: { US: { MD: 'Maryland', NY: 'New York' } },
        };
        window.google = { maps: { places: { Autocomplete: jest.fn( function () {
            this.addListener = ( _evt, cb ) => { onPlaceChanged = cb; };
            this.getPlace = () => place;
        } ) } } };
        require( '../index.js' );
        document.dispatchEvent( new Event( 'DOMContentLoaded' ) );
    } );

    const attach = async () => {
        // initGooglePlaces runs from waitForGoogleThenInit on DOMContentLoaded.
        await Promise.resolve();
        expect( onPlaceChanged ).toBeDefined();
    };

    it( 'keeps typed city/postcode/state when Google omits those components', async () => {
        await attach();
        document.getElementById( 'wcaba-field-city' ).value = 'Typed City';
        document.getElementById( 'wcaba-field-postcode' ).value = '99999';
        place = { address_components: [ comp( '1', '1', 'street_number' ), comp( 'Main St', 'Main St', 'route' ), comp( 'United States', 'US', 'country' ) ] };
        onPlaceChanged();
        expect( val( 'wcaba-field-address_1' ) ).toBe( '1 Main St' );
        expect( val( 'wcaba-field-city' ) ).toBe( 'Typed City' );
        expect( val( 'wcaba-field-postcode' ) ).toBe( '99999' );
    } );

    it( 'finds the city under sublocality when there is no locality', async () => {
        await attach();
        place = { address_components: [ comp( 'Brooklyn', 'Brooklyn', 'sublocality', 'sublocality_level_1' ), comp( 'United States', 'US', 'country' ) ] };
        onPlaceChanged();
        expect( val( 'wcaba-field-city' ) ).toBe( 'Brooklyn' );
    } );

    it( 'sets the state on the rebuilt select and clears it when the country changes without one', async () => {
        await attach();
        place = { address_components: [ comp( 'Maryland', 'MD', 'administrative_area_level_1' ), comp( 'United States', 'US', 'country' ) ] };
        onPlaceChanged();
        expect( val( 'wcaba-field-state' ) ).toBe( 'MD' );

        // Moving to Canada with no state returned must not carry MD along.
        place = { address_components: [ comp( 'Canada', 'CA', 'country' ) ] };
        onPlaceChanged();
        expect( val( 'wcaba-field-country' ) ).toBe( 'CA' );
        expect( val( 'wcaba-field-state' ) ).toBe( '' );
    } );

    it( 'ignores a place with no address components', async () => {
        await attach();
        document.getElementById( 'wcaba-field-city' ).value = 'Keep';
        place = {};
        onPlaceChanged();
        expect( val( 'wcaba-field-city' ) ).toBe( 'Keep' );
    } );
} );

// The My Account poll window must match checkout's ~10s: a slow Maps script
// must still attach here instead of giving up after ~3s.
describe( 'my-account Places late-loading script', () => {
    const autocompleteMock = () =>
        jest.fn( function () {
            this.addListener = () => {};
        } );

    function loadWithoutGoogle() {
        jest.resetModules();
        document.body.innerHTML = `
            <div id="wcaba-form-wrapper"><form id="wcaba-address-form">
                <input id="wcaba-field-address_1">
                <select id="wcaba-field-country"><option value="US">US</option></select>
                <div id="wcaba-state-wrapper"><input id="wcaba-field-state" name="state"></div>
            </form></div>`;
        window.wcaba_account_params = {
            has_google_places: true,
            countries: { US: 'United States' },
            states: {},
        };
        delete window.google;
        require( '../index.js' );
        document.dispatchEvent( new Event( 'DOMContentLoaded' ) );
    }

    beforeEach( () => {
        jest.useFakeTimers();
    } );

    afterEach( () => {
        jest.useRealTimers();
        delete window.google;
    } );

    it( 'attaches Places when the script arrives 5s in', () => {
        loadWithoutGoogle();

        jest.advanceTimersByTime( 5000 );
        const Autocomplete = autocompleteMock();
        window.google = { maps: { places: { Autocomplete } } };
        jest.advanceTimersByTime( 100 );

        expect( Autocomplete ).toHaveBeenCalled();
        expect( document.getElementById( 'wcaba-field-address_1' ).dataset.wcabaPlaces ).toBe( 'true' );
    } );

    it( 'gives up after ~10s instead of polling forever', () => {
        loadWithoutGoogle();

        jest.advanceTimersByTime( 11000 );
        const Autocomplete = autocompleteMock();
        window.google = { maps: { places: { Autocomplete } } };
        jest.advanceTimersByTime( 1000 );

        expect( Autocomplete ).not.toHaveBeenCalled();
    } );
} );
