/**
 * Pure helper functions shared by AddressBookSelector and its tests.
 *
 * Kept in a separate module so they can be imported independently
 * without pulling in React or WordPress dependencies.
 */

/**
 * Format a saved address entry into two display lines.
 *
 * @param {Object} entry
 * @return {{ line1: string, line2: string }}
 */
export function formatAddress( entry ) {
    const line1Parts = [ entry.address_1, entry.address_2 ].filter( Boolean );
    const line2Parts = [ entry.city, entry.state, entry.postcode, entry.country ].filter( Boolean );
    return {
        line1: line1Parts.join( ', ' ),
        line2: line2Parts.join( ', ' ),
    };
}

/**
 * Sort saved addresses default-shipping first, then default-billing, then the rest
 * (stable for equal scores). Mirrors the order the address book is shown in.
 *
 * @param {Object[]} list
 * @return {Object[]} A new array.
 */
export function sortAddressesByDefault( list ) {
    const score = ( a ) => ( a.default_shipping ? 2 : 0 ) + ( a.default_billing ? 1 : 0 );
    return list
        .map( ( entry, index ) => ( { entry, index } ) )
        .sort( ( a, b ) => score( b.entry ) - score( a.entry ) || a.index - b.index )
        .map( ( { entry } ) => entry );
}

/**
 * The address_id of the entry flagged as the default for a type, or null.
 *
 * @param {Object[]}             list
 * @param {'billing'|'shipping'} type
 * @return {number|null}
 */
export function defaultIdFor( list, type ) {
    const entry = list.find( ( a ) => a[ `default_${ type }` ] );
    return entry ? Number( entry.address_id ) : null;
}

/**
 * Load the signed-in customer's address book from the REST API.
 *
 * The addresses are deliberately NOT printed into the checkout HTML: they are
 * personal data, and a page cache that wrongly stores that HTML would serve one
 * customer's addresses to another. The REST response is sent no-store and varies
 * on the login cookie.
 *
 * @param {{ rest_url?: string, nonce?: string }} params
 * @param {Function}                              fetchFn Injectable for tests.
 * @return {Promise<Object[]>} Entries sorted default-first.
 */
export async function fetchAddressBook( params, fetchFn = window.fetch.bind( window ) ) {
    const res = await fetchFn( `${ params.rest_url || '' }addresses`, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json', 'X-WP-Nonce': params.nonce || '' },
    } );
    if ( ! res.ok ) {
        throw new Error( `Address book request failed (${ res.status })` );
    }
    const data = await res.json();
    return sortAddressesByDefault( Array.isArray( data ) ? data : [] );
}

/**
 * Build a Google Places `componentRestrictions` value from the store's allowed
 * countries, or undefined when it can't (or shouldn't) be restricted.
 *
 * Google's Places Autocomplete widget accepts up to 5 countries per restriction,
 * so a larger catalog is left unrestricted rather than silently cutting off valid
 * delivery countries.
 *
 * @param {Object} countries Map of allowed country ISO codes.
 * @return {{ country: string[] }|undefined}
 */
export function getComponentRestriction( countries ) {
    const codes = Object.keys( countries || {} );
    if ( codes.length >= 1 && codes.length <= 5 ) {
        return { country: codes };
    }
    return undefined;
}

/**
 * Google `address_component` types that can carry the locality / "city", in
 * priority order. Google files the city under different types by country and
 * address shape — checking only `locality` misses it for many valid results.
 */
const PLACE_CITY_TYPES = [
    'locality',
    'postal_town',
    'sublocality',
    'sublocality_level_1',
    'administrative_area_level_3',
    'administrative_area_level_2',
    'neighborhood',
];

/**
 * Extract address fields from a Google Places PlaceResult.
 *
 * Only fields Google actually returned are included: a component Google omits is
 * left out of the result entirely (never set to '') so a caller that merges this
 * onto existing form data can't wipe a value the customer already typed.
 *
 * @param {Object} place Google Places PlaceResult (needs `address_components`).
 * @return {{address_1?: string, city?: string, state?: string, postcode?: string, country?: string}}
 */
export function placeToAddress( place ) {
    if ( ! place || ! Array.isArray( place.address_components ) ) {
        return {};
    }

    const readComponent = ( component, short ) =>
        component ? ( ( short ? component.short_name : component.long_name ) ?? '' ) : '';

    const first = ( type, short = false ) =>
        readComponent(
            place.address_components.find(
                ( c ) => Array.isArray( c?.types ) && c.types.includes( type )
            ),
            short
        );

    // Try each type in priority order and take the first Google returned, so
    // `locality` still wins over `sublocality` regardless of component order.
    const firstOf = ( types, short = false ) => {
        for ( const type of types ) {
            const value = first( type, short );
            if ( value ) {
                return value;
            }
        }
        return '';
    };

    const fields = {
        address_1: [ first( 'street_number' ), first( 'route' ) ].filter( Boolean ).join( ' ' ),
        city:      firstOf( PLACE_CITY_TYPES ),
        state:     first( 'administrative_area_level_1', true ),
        postcode:  first( 'postal_code' ),
        country:   first( 'country', true ),
    };

    return Object.fromEntries(
        Object.entries( fields ).filter( ( [ , value ] ) => value !== '' )
    );
}

/**
 * Read the shipping or billing address out of `select( 'wc/store/cart' ).getCustomerData()`.
 *
 * WooCommerce's cart store returns camelCase keys (`shippingAddress`, `billingAddress`);
 * the REST/Store API request format is snake_case (`shipping_address`). This reads the
 * real (camelCase) shape and falls back to snake_case so older/other builds keep
 * working. Reading only the snake_case keys made the plugin believe the cart never
 * held an address, so it overwrote the customer's address with the default on every load.
 *
 * @param {Object|undefined}     customerData Result of getCustomerData().
 * @param {'billing'|'shipping'} addressType
 * @return {Object|null}
 */
export function getCartAddress( customerData, addressType ) {
    const camel = addressType === 'billing' ? 'billingAddress' : 'shippingAddress';
    return customerData?.[ camel ] ?? customerData?.[ `${ addressType }_address` ] ?? null;
}

/**
 * Whether a saved entry is the same street address as one WooCommerce's cart
 * store currently holds (case/whitespace-insensitive on the fields that identify
 * a delivery location).
 *
 * @param {Object} entry     Saved address book entry.
 * @param {Object} wcAddress shipping_address / billing_address from the cart store.
 * @return {boolean}
 */
export function addressMatchesCart( entry, wcAddress ) {
    if ( ! entry || ! wcAddress ) return false;
    const norm = ( v ) => String( v ?? '' ).trim().toLowerCase();
    return [ 'address_1', 'city', 'postcode', 'country' ].every(
        ( key ) => norm( entry[ key ] ) === norm( wcAddress[ key ] )
    );
}

/**
 * Map a saved address entry to the shape expected by
 * `dispatch('wc/store/cart').updateCustomerData()`.
 *
 * @param {Object}               entry
 * @param {'billing'|'shipping'} addressType
 * @return {Object}
 */
export function entryToCustomerData( entry, addressType ) {
    const addressData = {
        address_1: entry.address_1 || '',
        address_2: entry.address_2 || '',
        city:      entry.city      || '',
        state:     entry.state     || '',
        postcode:  entry.postcode  || '',
        country:   entry.country   || '',
    };

    if ( addressType === 'billing' ) {
        return {
            billing_address: {
                ...addressData,
                first_name: entry.first_name || '',
                last_name:  entry.last_name  || '',
                company:    entry.company    || '',
                // Only send phone/email when the entry actually has one.
                // Omitting them preserves whatever WC already has in those
                // fields so a legacy address without phone doesn't clear the
                // field and block Place Order.
                ...( entry.phone ? { phone: entry.phone } : {} ),
                ...( entry.email ? { email: entry.email } : {} ),
            },
        };
    }

    return {
        shipping_address: {
            ...addressData,
            first_name: entry.first_name || '',
            last_name:  entry.last_name  || '',
            company:    entry.company    || '',
            // Only send phone when the entry has one (same reasoning as billing).
            ...( entry.phone ? { phone: entry.phone } : {} ),
        },
    };
}

/**
 * Given a list of address entries and a newly-saved entry, return the updated
 * list with the saved entry inserted/replaced and sibling default flags cleared.
 *
 * This mirrors the server-side `clear_conflicting_defaults()` logic so React
 * state stays consistent without a page reload.
 *
 * @param {Object[]} prev  Current addresses list.
 * @param {Object}   saved Entry returned by the REST API after save.
 * @return {Object[]}
 */
export function applyModalSave( prev, saved ) {
    const savedId = String( saved.address_id );
    const exists  = prev.some( ( a ) => String( a.address_id ) === savedId );

    const list = exists
        ? prev.map( ( a ) => String( a.address_id ) === savedId ? saved : a )
        : [ ...prev, saved ];

    return list.map( ( a ) => {
        if ( String( a.address_id ) === savedId ) return a;
        return {
            ...a,
            default_shipping: saved.default_shipping ? 0 : a.default_shipping,
            default_billing:  saved.default_billing  ? 0 : a.default_billing,
        };
    } );
}
