import {
    getCartAddress,
    sortAddressesByDefault,
    defaultIdFor,
    fetchAddressBook,
    addressMatchesCart,
    formatAddress,
    entryToCustomerData,
    applyModalSave,
    getComponentRestriction,
    placeToAddress,
} from '../helpers';

// Build a Google Places PlaceResult-shaped object from [long, short, [types]] rows.
const makePlace = ( rows ) => ( {
    address_components: rows.map( ( [ long_name, short_name, types ] ) => ( {
        long_name,
        short_name,
        types,
    } ) ),
} );

// ---------------------------------------------------------------------------
// formatAddress
// ---------------------------------------------------------------------------

describe( 'formatAddress', () => {
    it( 'returns both lines populated', () => {
        const entry = {
            address_1: '123 Main St',
            address_2: 'Apt 4',
            city:      'Baltimore',
            state:     'MD',
            postcode:  '21201',
            country:   'US',
        };
        expect( formatAddress( entry ) ).toEqual( {
            line1: '123 Main St, Apt 4',
            line2: 'Baltimore, MD, 21201, US',
        } );
    } );

    it( 'skips empty address_2', () => {
        const entry = { address_1: '123 Main St', address_2: '', city: 'Baltimore', state: 'MD', postcode: '21201', country: 'US' };
        expect( formatAddress( entry ).line1 ).toBe( '123 Main St' );
    } );

    it( 'returns empty strings for a fully empty entry', () => {
        const entry = { address_1: '', address_2: '', city: '', state: '', postcode: '', country: '' };
        expect( formatAddress( entry ) ).toEqual( { line1: '', line2: '' } );
    } );

    it( 'skips undefined fields', () => {
        const entry = { address_1: '1 Elm St' };
        expect( formatAddress( entry ).line1 ).toBe( '1 Elm St' );
        expect( formatAddress( entry ).line2 ).toBe( '' );
    } );
} );

// ---------------------------------------------------------------------------
// entryToCustomerData
// ---------------------------------------------------------------------------

const FULL_ENTRY = {
    address_id:   42,
    first_name:   'Jane',
    last_name:    'Smith',
    company:      'Acme',
    address_1:    '123 Main St',
    address_2:    'Suite 1',
    city:         'Baltimore',
    state:        'MD',
    postcode:     '21201',
    country:      'US',
    phone:        '410-555-0100',
    email:        'jane@example.com',
    address_label: 'Home',
};

describe( 'entryToCustomerData', () => {
    it( 'wraps billing fields under billing_address', () => {
        const result = entryToCustomerData( FULL_ENTRY, 'billing' );
        expect( result ).toHaveProperty( 'billing_address' );
        expect( result ).not.toHaveProperty( 'shipping_address' );
    } );

    it( 'includes email for billing', () => {
        const result = entryToCustomerData( FULL_ENTRY, 'billing' );
        expect( result.billing_address.email ).toBe( 'jane@example.com' );
    } );

    it( 'wraps shipping fields under shipping_address', () => {
        const result = entryToCustomerData( FULL_ENTRY, 'shipping' );
        expect( result ).toHaveProperty( 'shipping_address' );
        expect( result ).not.toHaveProperty( 'billing_address' );
    } );

    it( 'omits email for shipping', () => {
        const result = entryToCustomerData( FULL_ENTRY, 'shipping' );
        expect( result.shipping_address ).not.toHaveProperty( 'email' );
    } );

    it( 'maps core address fields correctly', () => {
        const result = entryToCustomerData( FULL_ENTRY, 'shipping' );
        const addr   = result.shipping_address;
        expect( addr.address_1 ).toBe( '123 Main St' );
        expect( addr.city      ).toBe( 'Baltimore' );
        expect( addr.state     ).toBe( 'MD' );
        expect( addr.postcode  ).toBe( '21201' );
        expect( addr.country   ).toBe( 'US' );
    } );

    it( 'falls back to empty string for missing fields', () => {
        const sparse = { address_id: 1 };
        const result = entryToCustomerData( sparse, 'billing' );
        expect( result.billing_address.first_name ).toBe( '' );
        expect( result.billing_address.address_1  ).toBe( '' );
    } );

    it( 'omits billing email when the entry has none (never blanks the contact field)', () => {
        const sparse = { address_id: 1 };
        const result = entryToCustomerData( sparse, 'billing' );
        expect( result.billing_address ).not.toHaveProperty( 'email' );
    } );

    it( 'includes billing email when the entry has one', () => {
        const result = entryToCustomerData( FULL_ENTRY, 'billing' );
        expect( result.billing_address.email ).toBe( FULL_ENTRY.email );
    } );

    it( 'includes phone for billing and shipping when present', () => {
        expect( entryToCustomerData( FULL_ENTRY, 'billing' ).billing_address.phone )
            .toBe( FULL_ENTRY.phone );
        expect( entryToCustomerData( FULL_ENTRY, 'shipping' ).shipping_address.phone )
            .toBe( FULL_ENTRY.phone );
    } );

    it( 'omits phone when the entry has none (never blanks the field)', () => {
        const sparse = { address_id: 1 };
        expect( entryToCustomerData( sparse, 'billing' ).billing_address )
            .not.toHaveProperty( 'phone' );
        expect( entryToCustomerData( sparse, 'shipping' ).shipping_address )
            .not.toHaveProperty( 'phone' );
    } );

    it( 'never sends email in the shipping payload', () => {
        expect( entryToCustomerData( FULL_ENTRY, 'shipping' ).shipping_address )
            .not.toHaveProperty( 'email' );
    } );
} );

// ---------------------------------------------------------------------------
// applyModalSave
// ---------------------------------------------------------------------------

const makeEntry = ( id, overrides = {} ) => ( {
    address_id:       id,
    first_name:       'A',
    last_name:        'B',
    company:          '',
    address_1:        '1 St',
    address_2:        '',
    city:             'City',
    state:            'ST',
    postcode:         '00000',
    country:          'US',
    phone:            '',
    email:            '',
    address_label:    '',
    default_shipping: 0,
    default_billing:  0,
    ...overrides,
} );

describe( 'applyModalSave', () => {
    it( 'appends a new entry to the list', () => {
        const prev   = [ makeEntry( 1 ) ];
        const saved  = makeEntry( 2 );
        const result = applyModalSave( prev, saved );
        expect( result ).toHaveLength( 2 );
        expect( result[ 1 ].address_id ).toBe( 2 );
    } );

    it( 'replaces an existing entry in-place', () => {
        const prev   = [ makeEntry( 1 ), makeEntry( 2 ) ];
        const saved  = makeEntry( 1, { first_name: 'Updated' } );
        const result = applyModalSave( prev, saved );
        expect( result ).toHaveLength( 2 );
        expect( result[ 0 ].first_name ).toBe( 'Updated' );
    } );

    it( 'clears default_shipping on siblings when saved entry sets it', () => {
        const prev = [
            makeEntry( 1, { default_shipping: 1 } ),
            makeEntry( 2, { default_shipping: 0 } ),
        ];
        const saved  = makeEntry( 2, { default_shipping: 1 } );
        const result = applyModalSave( prev, saved );

        expect( result.find( ( a ) => a.address_id === 1 ).default_shipping ).toBe( 0 );
        expect( result.find( ( a ) => a.address_id === 2 ).default_shipping ).toBe( 1 );
    } );

    it( 'clears default_billing on siblings when saved entry sets it', () => {
        const prev = [
            makeEntry( 1, { default_billing: 1 } ),
            makeEntry( 2 ),
        ];
        const saved  = makeEntry( 2, { default_billing: 1 } );
        const result = applyModalSave( prev, saved );

        expect( result.find( ( a ) => a.address_id === 1 ).default_billing ).toBe( 0 );
        expect( result.find( ( a ) => a.address_id === 2 ).default_billing ).toBe( 1 );
    } );

    it( 'does NOT clear sibling defaults when saved entry does not set them', () => {
        const prev = [
            makeEntry( 1, { default_shipping: 1, default_billing: 1 } ),
            makeEntry( 2 ),
        ];
        const saved  = makeEntry( 2 ); // default_shipping: 0, default_billing: 0
        const result = applyModalSave( prev, saved );

        expect( result.find( ( a ) => a.address_id === 1 ).default_shipping ).toBe( 1 );
        expect( result.find( ( a ) => a.address_id === 1 ).default_billing  ).toBe( 1 );
    } );

    it( 'does not touch the saved entry itself when clearing siblings', () => {
        const prev  = [ makeEntry( 1 ) ];
        const saved = makeEntry( 2, { default_shipping: 1, default_billing: 1 } );
        const result = applyModalSave( prev, saved );

        expect( result.find( ( a ) => a.address_id === 2 ).default_shipping ).toBe( 1 );
        expect( result.find( ( a ) => a.address_id === 2 ).default_billing  ).toBe( 1 );
    } );
} );

// ---------------------------------------------------------------------------
// getComponentRestriction
// ---------------------------------------------------------------------------

describe( 'getComponentRestriction', () => {
    it( 'returns a restriction for 1–5 allowed countries', () => {
        expect( getComponentRestriction( { US: 'United States' } ) )
            .toEqual( { country: [ 'US' ] } );
        expect( getComponentRestriction( { US: 'United States', CA: 'Canada', GB: 'United Kingdom' } ) )
            .toEqual( { country: [ 'US', 'CA', 'GB' ] } );
    } );

    it( 'returns undefined when there are no allowed countries', () => {
        expect( getComponentRestriction( {} ) ).toBeUndefined();
        expect( getComponentRestriction( undefined ) ).toBeUndefined();
    } );

    it( 'returns undefined above the 5-country Google limit', () => {
        const many = {
            US: 'United States', CA: 'Canada', GB: 'United Kingdom',
            FR: 'France', DE: 'Germany', ES: 'Spain', IT: 'Italy',
        };
        expect( getComponentRestriction( many ) ).toBeUndefined();
    } );
} );

// ---------------------------------------------------------------------------
// getComponentRestriction — boundary cases (exactly 5 vs. 6 countries)
// ---------------------------------------------------------------------------

describe( 'getComponentRestriction — exact boundaries', () => {
    it( 'returns a restriction when there are exactly 5 countries (inclusive upper boundary)', () => {
        const five = { US: 'United States', CA: 'Canada', GB: 'United Kingdom', FR: 'France', DE: 'Germany' };
        expect( getComponentRestriction( five ) ).toEqual( { country: [ 'US', 'CA', 'GB', 'FR', 'DE' ] } );
    } );

    it( 'returns undefined when there are exactly 6 countries (one over the limit)', () => {
        const six = { US: 'United States', CA: 'Canada', GB: 'United Kingdom', FR: 'France', DE: 'Germany', ES: 'Spain' };
        expect( getComponentRestriction( six ) ).toBeUndefined();
    } );
} );

// ---------------------------------------------------------------------------
// formatAddress — edge cases
// ---------------------------------------------------------------------------

describe( 'formatAddress — edge cases', () => {
    it( 'returns an empty line2 when city, state, postcode, and country are all blank', () => {
        const entry = { address_1: '1 Elm St', address_2: '', city: '', state: '', postcode: '', country: '' };
        expect( formatAddress( entry ).line2 ).toBe( '' );
    } );

    it( 'does not produce a trailing separator in line1 when only address_1 is present', () => {
        const entry = { address_1: '1 Elm St', address_2: '', city: '', state: '', postcode: '', country: '' };
        expect( formatAddress( entry ).line1 ).toBe( '1 Elm St' );
    } );
} );

// ---------------------------------------------------------------------------
// applyModalSave — edge cases
// ---------------------------------------------------------------------------

describe( 'applyModalSave — edge cases', () => {
    it( 'returns a single-element list when prev is empty', () => {
        const saved  = makeEntry( 1 );
        const result = applyModalSave( [], saved );
        expect( result ).toHaveLength( 1 );
        expect( result[ 0 ].address_id ).toBe( 1 );
    } );

    it( 'clears both default_shipping and default_billing on siblings when saved entry sets both', () => {
        const prev = [
            makeEntry( 1, { default_shipping: 1, default_billing: 1 } ),
            makeEntry( 2 ),
        ];
        const saved  = makeEntry( 2, { default_shipping: 1, default_billing: 1 } );
        const result = applyModalSave( prev, saved );

        expect( result.find( ( a ) => a.address_id === 1 ).default_shipping ).toBe( 0 );
        expect( result.find( ( a ) => a.address_id === 1 ).default_billing  ).toBe( 0 );
        expect( result.find( ( a ) => a.address_id === 2 ).default_shipping ).toBe( 1 );
        expect( result.find( ( a ) => a.address_id === 2 ).default_billing  ).toBe( 1 );
    } );
} );

// ---------------------------------------------------------------------------
// placeToAddress
// ---------------------------------------------------------------------------

describe( 'placeToAddress', () => {
    it( 'extracts a full US address', () => {
        const place = makePlace( [
            [ '1600', '1600', [ 'street_number' ] ],
            [ 'Pennsylvania Avenue NW', 'Pennsylvania Avenue NW', [ 'route' ] ],
            [ 'Washington', 'Washington', [ 'locality', 'political' ] ],
            [ 'District of Columbia', 'DC', [ 'administrative_area_level_1', 'political' ] ],
            [ '20500', '20500', [ 'postal_code' ] ],
            [ 'United States', 'US', [ 'country', 'political' ] ],
        ] );
        expect( placeToAddress( place ) ).toEqual( {
            address_1: '1600 Pennsylvania Avenue NW',
            city:      'Washington',
            state:     'DC',
            postcode:  '20500',
            country:   'US',
        } );
    } );

    it( 'omits the city key entirely when Google returns no city-type component', () => {
        const place = makePlace( [
            [ '5', '5', [ 'street_number' ] ],
            [ 'Rural Route 2', 'Rural Route 2', [ 'route' ] ],
            [ 'Montana', 'MT', [ 'administrative_area_level_1', 'political' ] ],
            [ '59000', '59000', [ 'postal_code' ] ],
            [ 'United States', 'US', [ 'country', 'political' ] ],
        ] );
        const result = placeToAddress( place );
        expect( result ).not.toHaveProperty( 'city' );
        expect( result ).toEqual( {
            address_1: '5 Rural Route 2',
            state:     'MT',
            postcode:  '59000',
            country:   'US',
        } );
    } );

    it( 'uses administrative_area_level_2 as a city fallback when no finer locality exists', () => {
        const place = makePlace( [
            [ 'Fairfax County', 'Fairfax County', [ 'administrative_area_level_2', 'political' ] ],
            [ 'Virginia', 'VA', [ 'administrative_area_level_1', 'political' ] ],
            [ 'United States', 'US', [ 'country', 'political' ] ],
        ] );
        expect( placeToAddress( place ).city ).toBe( 'Fairfax County' );
    } );

    it( 'never emits an empty-string field (missing components are dropped)', () => {
        const place = makePlace( [
            [ 'Main Street', 'Main Street', [ 'route' ] ], // no street_number, no city, no state, no postcode
            [ 'Ireland', 'IE', [ 'country', 'political' ] ],
        ] );
        expect( placeToAddress( place ) ).toEqual( {
            address_1: 'Main Street',
            country:   'IE',
        } );
    } );

    it( 'falls back to postal_town for UK-style results', () => {
        const place = makePlace( [
            [ '10', '10', [ 'street_number' ] ],
            [ 'Downing Street', 'Downing Street', [ 'route' ] ],
            [ 'London', 'London', [ 'postal_town' ] ],
            [ 'SW1A 2AA', 'SW1A 2AA', [ 'postal_code' ] ],
            [ 'United Kingdom', 'GB', [ 'country', 'political' ] ],
        ] );
        expect( placeToAddress( place ).city ).toBe( 'London' );
    } );

    it( 'returns {} for a place with no address_components', () => {
        expect( placeToAddress( undefined ) ).toEqual( {} );
        expect( placeToAddress( {} ) ).toEqual( {} );
        expect( placeToAddress( { address_components: null } ) ).toEqual( {} );
    } );

    it( 'prefers locality over the lower-priority fallbacks', () => {
        const place = makePlace( [
            [ 'Brooklyn', 'Brooklyn', [ 'sublocality', 'sublocality_level_1', 'political' ] ],
            [ 'New York', 'New York', [ 'locality', 'political' ] ],
            [ 'New York', 'NY', [ 'administrative_area_level_1', 'political' ] ],
            [ 'United States', 'US', [ 'country', 'political' ] ],
        ] );
        expect( placeToAddress( place ).city ).toBe( 'New York' );
    } );
} );

describe( 'addressMatchesCart', () => {
    const entry = { address_1: '1 Main St', city: 'Baltimore', postcode: '21201', country: 'US' };

    it( 'matches regardless of case and surrounding whitespace', () => {
        expect( addressMatchesCart( entry, { address_1: ' 1 main st ', city: 'BALTIMORE', postcode: '21201', country: 'us' } ) ).toBe( true );
    } );

    it( 'does not match when any identifying field differs', () => {
        for ( const key of [ 'address_1', 'city', 'postcode', 'country' ] ) {
            expect( addressMatchesCart( entry, { ...entry, [ key ]: 'Other' } ) ).toBe( false );
        }
    } );

    it( 'is false for missing input', () => {
        expect( addressMatchesCart( entry, null ) ).toBe( false );
        expect( addressMatchesCart( null, entry ) ).toBe( false );
    } );
} );

describe( 'sortAddressesByDefault / defaultIdFor', () => {
    const list = [
        { address_id: 1 },
        { address_id: 2, default_billing: 1 },
        { address_id: 3, default_shipping: 1 },
        { address_id: 4 },
    ];

    it( 'puts default shipping first, then default billing, then the rest in original order', () => {
        expect( sortAddressesByDefault( list ).map( ( a ) => a.address_id ) ).toEqual( [ 3, 2, 1, 4 ] );
    } );

    it( 'does not mutate the input', () => {
        const copy = list.map( ( a ) => ( { ...a } ) );
        sortAddressesByDefault( list );
        expect( list ).toEqual( copy );
    } );

    it( 'treats an entry that is both defaults as the top', () => {
        expect( sortAddressesByDefault( [ { address_id: 1, default_billing: 1 }, { address_id: 2, default_shipping: 1, default_billing: 1 } ] )[ 0 ].address_id ).toBe( 2 );
    } );

    it( 'finds the default id per type, as a number, or null', () => {
        expect( defaultIdFor( list, 'shipping' ) ).toBe( 3 );
        expect( defaultIdFor( list, 'billing' ) ).toBe( 2 );
        expect( defaultIdFor( [ { address_id: '9', default_shipping: 1 } ], 'shipping' ) ).toBe( 9 );
        expect( defaultIdFor( [ { address_id: 1 } ], 'billing' ) ).toBeNull();
        expect( defaultIdFor( [], 'shipping' ) ).toBeNull();
    } );
} );

describe( 'fetchAddressBook', () => {
    const ok = ( body ) => jest.fn( () => Promise.resolve( { ok: true, status: 200, json: async () => body } ) );

    it( 'requests the REST collection with the nonce, cookies and no caching', async () => {
        const fetchFn = ok( [] );
        await fetchAddressBook( { rest_url: '/wp-json/wc-address-book/v1/', nonce: 'abc' }, fetchFn );

        expect( fetchFn ).toHaveBeenCalledTimes( 1 );
        const [ url, opts ] = fetchFn.mock.calls[ 0 ];
        expect( url ).toBe( '/wp-json/wc-address-book/v1/addresses' );
        expect( opts.method ).toBe( 'GET' );
        expect( opts.credentials ).toBe( 'same-origin' );
        expect( opts.cache ).toBe( 'no-store' );
        expect( opts.headers[ 'X-WP-Nonce' ] ).toBe( 'abc' );
    } );

    it( 'returns the entries sorted default-first', async () => {
        const list = await fetchAddressBook( { rest_url: '/r/' }, ok( [ { address_id: 1 }, { address_id: 2, default_shipping: 1 } ] ) );
        expect( list.map( ( a ) => a.address_id ) ).toEqual( [ 2, 1 ] );
    } );

    it( 'treats a non-array body as an empty address book', async () => {
        expect( await fetchAddressBook( { rest_url: '/r/' }, ok( { code: 'x' } ) ) ).toEqual( [] );
        expect( await fetchAddressBook( { rest_url: '/r/' }, ok( null ) ) ).toEqual( [] );
    } );

    it( 'rejects on an HTTP error so callers can fall back to the native form', async () => {
        const fetchFn = jest.fn( () => Promise.resolve( { ok: false, status: 401, json: async () => ( {} ) } ) );
        await expect( fetchAddressBook( { rest_url: '/r/' }, fetchFn ) ).rejects.toThrow( '401' );
    } );

    it( 'rejects on a network failure', async () => {
        const fetchFn = jest.fn( () => Promise.reject( new Error( 'offline' ) ) );
        await expect( fetchAddressBook( { rest_url: '/r/' }, fetchFn ) ).rejects.toThrow( 'offline' );
    } );
} );

describe( 'getCartAddress', () => {
    const addr = { address_1: '1 Main' };

    it( 'reads the real camelCase store shape', () => {
        expect( getCartAddress( { shippingAddress: addr, billingAddress: { address_1: 'B' } }, 'shipping' ) ).toBe( addr );
        expect( getCartAddress( { shippingAddress: addr, billingAddress: { address_1: 'B' } }, 'billing' ) ).toEqual( { address_1: 'B' } );
    } );

    it( 'falls back to the snake_case request shape', () => {
        expect( getCartAddress( { shipping_address: addr }, 'shipping' ) ).toBe( addr );
        expect( getCartAddress( { billing_address: addr }, 'billing' ) ).toBe( addr );
    } );

    it( 'prefers camelCase when both are present', () => {
        expect( getCartAddress( { shippingAddress: addr, shipping_address: { address_1: 'old' } }, 'shipping' ) ).toBe( addr );
    } );

    it( 'returns null for missing data', () => {
        expect( getCartAddress( undefined, 'shipping' ) ).toBeNull();
        expect( getCartAddress( {}, 'billing' ) ).toBeNull();
    } );
} );
