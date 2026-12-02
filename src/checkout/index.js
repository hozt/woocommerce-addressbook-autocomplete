/**
 * Checkout block integration entry point.
 *
 * Mounts the AddressBookSelector component into billing and shipping address
 * blocks, and wires up Google Places autocomplete on the address_1 field.
 *
 * Also intercepts WooCommerce's own "Edit" buttons on completed checkout steps
 * so that editing goes through our modal rather than the inline block form.
 */

import { createRoot } from '@wordpress/element';
import AddressBookSelector from './AddressBookSelector';
import { getComponentRestriction, placeToAddress, fetchAddressBook, defaultIdFor } from './helpers';
import './style.scss';

const params = window.wcaba_checkout_params || {};

/**
 * The saved addresses are fetched from the REST API rather than printed into the
 * page (see fetchAddressBook()). Selectors mount only once they have arrived; if
 * the request fails nothing mounts and WooCommerce's native form is left alone
 * until a retry succeeds.
 */
let addressBookReady = false;
let addressBookPromise = null;
let addressBookAttempts = 0;
let addressBookFailed = false;

// Initial load + 4 retries. Retries ride on the MutationObserver's heal()
// (below): a failed load is retried on the next WC re-render instead of on a
// timer, so a quiet page makes no requests and a transient failure recovers
// as soon as checkout mutates again — which it always does while hydrating.
const MAX_ADDRESS_BOOK_ATTEMPTS = 5;

function loadAddressBook() {
    if ( ! addressBookPromise && ! addressBookFailed ) {
        if ( addressBookAttempts >= MAX_ADDRESS_BOOK_ATTEMPTS ) {
            addressBookFailed = true;
            return Promise.reject( new Error( 'address book retries exhausted' ) );
        }
        addressBookAttempts++;
        addressBookPromise = fetchAddressBook( params ).then( ( list ) => {
            params.addresses           = list;
            params.default_shipping_id = defaultIdFor( list, 'shipping' );
            params.default_billing_id  = defaultIdFor( list, 'billing' );
            addressBookReady           = true;
        } ).catch( ( err ) => {
            // A settled failure releases the promise so the next heal() can
            // retry; an in-flight fetch stays shared between heal() calls.
            addressBookPromise = null;
            // The first failure is always logged; intermediate retries stay
            // quiet to avoid console spam on a flaky network. This runs once
            // per attempt no matter how many heal() calls share the fetch.
            if ( addressBookAttempts <= 1 ) {
                console.warn( '[wcaba] Could not load the address book:', err );
            }
            throw err;
        } );
    }
    return addressBookPromise;
}

/**
 * Fetch the address book (unless it already arrived or finally failed) and
 * mount both selectors on success. Safe to call from startup and from every
 * heal() pass. Either way WC's native address form stays in charge until a
 * load succeeds.
 */
function loadAndMount() {
    if ( addressBookFailed ) return;
    if ( addressBookReady ) {
        // Late pass after the book arrived: just re-assert the mounts
        // (mountSelector no-ops when the mount is already live).
        mountSelector( 'billing' );
        mountSelector( 'shipping' );
        return;
    }
    loadAddressBook()
        .then( () => {
            mountSelector( 'billing' );
            mountSelector( 'shipping' );
        } )
        .catch( ( err ) => {
            // Final give-up only (loadAddressBook flips the flag when the
            // budget is spent); anything earlier was already handled above.
            if ( addressBookFailed ) {
                console.warn( '[wcaba] Could not load the address book:', err );
            }
        } );
}


// ---------------------------------------------------------------------------
// Step registry
//
// Maps a .wc-block-components-checkout-step DOM element → 'billing'|'shipping'
// so the click interceptor can identify which type an Edit button belongs to.
//
// The CSS selectors below are centralised because they follow WooCommerce's block
// class naming. If WC renames them, updating these constants is the single fix.
// ---------------------------------------------------------------------------

const addressBlockSelector = ( addressType ) => `.wp-block-woocommerce-checkout-${ addressType }-address-block`;
const stepContentSelector  = ( addressType ) => `${ addressBlockSelector( addressType ) } .wc-block-components-checkout-step__content`;

/** @type {WeakMap<Element, string>} */
const stepToType = new WeakMap();

/**
 * Find the checkout step that contains the given address block and register it.
 *
 * @param {'billing'|'shipping'} addressType
 */
function registerStepType( addressType ) {
    const block = document.querySelector( addressBlockSelector( addressType ) );
    if ( ! block ) return;

    const step = block.closest( '.wc-block-components-checkout-step' );
    if ( step ) {
        stepToType.set( step, addressType );
    }
}

// ---------------------------------------------------------------------------
// WC "Edit" button interceptor
//
// WC's checkout block shows an "Edit" button when an address step is complete.
// Clicking it normally expands the step back to its inline form.  We intercept
// it in capture phase (before WC's bubble-phase handler sees it) and open our
// modal instead, providing a consistent single edit experience.
// ---------------------------------------------------------------------------

/**
 * Tracks which address_id is currently selected per address type so we know
 * whether we have something to edit before intercepting the click.
 *
 * Updated via the 'wcaba:selection-change' custom event fired by
 * AddressBookSelector whenever the selected card changes.
 *
 * @type {{ billing: string|null, shipping: string|null }}
 */
const selectedIds = { billing: null, shipping: null };

document.addEventListener(
    'wcaba:selection-change',
    ( e ) => {
        const { addressType, selectedId } = e.detail;
        selectedIds[ addressType ] = selectedId ?? null;
    }
);

/**
 * WC renders its Edit button as a <button> with one of several possible
 * classes depending on the block version and context.  We check both.
 */
const WC_EDIT_SELECTORS = [
    '.wc-block-components-checkout-step__edit-button',
    '.wc-block-components-address-card__edit',
].join( ', ' );

document.addEventListener(
    'click',
    ( e ) => {
        const btn = e.target.closest( WC_EDIT_SELECTORS );
        if ( ! btn ) return;

        // Identify the checkout step this button belongs to.
        const step = btn.closest( '.wc-block-components-checkout-step' );
        if ( ! step ) return;

        const addressType = stepToType.get( step );
        if ( ! addressType ) return; // not one of our steps

        // Only intercept when we have a selected card — otherwise let WC handle
        // it naturally so the user can still type a non-saved address.
        if ( ! selectedIds[ addressType ] ) return;

        // Ask the selector (synchronously) whether it can open the modal for
        // the current selection. The handler calls preventDefault() on this
        // custom event to signal "handled" — dispatchEvent then returns false.
        // If no listener claims it (selector unmounted, stale selection), we
        // leave WC's own Edit behaviour intact rather than dead-ending the
        // button.
        const handled = ! document.dispatchEvent(
            new CustomEvent( 'wcaba:open-modal', {
                detail: { addressType },
                cancelable: true,
            } )
        );

        if ( handled ) {
            e.preventDefault();
            e.stopPropagation();
        }
    },
    true // capture phase — fires before WC's bubble-phase handlers
);

// ---------------------------------------------------------------------------
// Component mounting
// ---------------------------------------------------------------------------

/**
 * Live mount nodes per address type. Lets us detect when WC's React tree has
 * discarded our mount div so the old root can be unmounted (cleaning up its
 * document-level listeners) instead of leaking alongside the replacement.
 *
 * @type {{ billing: { element: HTMLElement, root: import('@wordpress/element').Root }|null, shipping: { element: HTMLElement, root: import('@wordpress/element').Root }|null }}
 */
const mountNodes = { billing: null, shipping: null };

/**
 * Mount the address selector component for the given address type.
 *
 * @param {'billing'|'shipping'} addressType
 */
function mountSelector( addressType ) {
    if ( ! addressBookReady ) return;
    // Prefer the step content; fall back to the address block itself so mounting
    // keeps working even if WC renames/drops the step-content wrapper class.
    const parent =
        document.querySelector( stepContentSelector( addressType ) ) ||
        document.querySelector( addressBlockSelector( addressType ) );
    if ( ! parent ) return;

    const existing = mountNodes[ addressType ];
    if ( existing && existing.element.isConnected && existing.element.parentElement === parent ) {
        return; // current mount is still live in the right place
    }
    // WC re-rendered and dropped (or relocated) our mount div. Unmount the old
    // root so its effects clean up before we create a fresh one in the new parent.
    if ( existing ) {
        existing.root.unmount();
        mountNodes[ addressType ] = null;
    }

    const mount = document.createElement( 'div' );
    mount.id = `wcaba-${ addressType }-mount`;
    parent.prepend( mount );

    const root = createRoot( mount );
    root.render(
        <AddressBookSelector addressType={ addressType } params={ params } />
    );
    mountNodes[ addressType ] = { element: mount, root };

    registerStepType( addressType );
}

// ---------------------------------------------------------------------------
// Google Places autocomplete
// ---------------------------------------------------------------------------

/**
 * True when Places could be attached right now but isn't: Maps is loaded and the
 * address_1 input exists without our flag (e.g. WC swapped the input element).
 *
 * @param {'billing'|'shipping'} addressType
 * @return {boolean}
 */
function placesNeedsAttach( addressType ) {
    if ( ! params.has_google_places || ! window.google?.maps?.places ) return false;
    const input = document.querySelector(
        `${ addressBlockSelector( addressType ) } input[id$="address_1"]`
    );
    return !! input && ! input.dataset.wcabaPlaces;
}

/**
 * Attach Google Places autocomplete to the address_1 field for the given type.
 *
 * Retries if the Google Maps API script has not finished loading yet (new
 * customers who have never triggered a re-render) or if the address_1 input
 * is not yet in the DOM.
 *
 * @param {'billing'|'shipping'} addressType
 * @param {number}               attempt      Internal retry counter.
 */
export function initPlacesForType( addressType, attempt = 0 ) {
    if ( ! params.has_google_places ) return;

    // Google Maps JS API loads asynchronously. Retry for up to 10 seconds.
    if ( ! window.google?.maps?.places ) {
        if ( attempt < 20 ) {
            setTimeout( () => initPlacesForType( addressType, attempt + 1 ), 500 );
        }
        return;
    }

    const input = document.querySelector(
        `${ addressBlockSelector( addressType ) } input[id$="address_1"]`
    );

    // Input may not exist yet if WC blocks are still hydrating. Retry a few times.
    if ( ! input ) {
        if ( attempt < 20 ) {
            setTimeout( () => initPlacesForType( addressType, attempt + 1 ), 300 );
        }
        return;
    }

    if ( input.dataset.wcabaPlaces ) return;

    // Restrict to the store's allowed countries so we never suggest an address the
    // store can't deliver to (Google caps this at 5 countries).
    const restriction = getComponentRestriction( params.countries );
    const autocomplete = new window.google.maps.places.Autocomplete( input, {
        types: [ 'address' ],
        fields: [ 'address_components' ],
        ...( restriction ? { componentRestrictions: restriction } : {} ),
    } );

    autocomplete.addListener( 'place_changed', () => {
        try {
            const addressData = placeToAddress( autocomplete.getPlace() );
            if ( ! Object.keys( addressData ).length ) return;

            // Tell the AddressBookSelector to apply the Places result via
            // setShippingAddress / setBillingAddress (the same actions WC's own
            // autocomplete providers use — synchronous optimistic update, no DOM
            // events needed, Places dropdown stays closed).
            document.dispatchEvent(
                new CustomEvent( 'wcaba:places-address', {
                    detail: { addressType, addressData },
                } )
            );
        } catch ( err ) {
            console.error( '[wcaba] place_changed error:', err );
        }
    } );

    input.dataset.wcabaPlaces = 'true';
}

// ---------------------------------------------------------------------------
// MutationObserver — re-mount after React block re-renders
// ---------------------------------------------------------------------------

// Give up after ~10s (50 x 200ms): on pages without the checkout block in the
// DOM (e.g. a stray script load) an uncapped retry would poll forever.
const MAX_START_ATTEMPTS = 50;

function startObserver( attempt = 0 ) {
    const checkout = document.querySelector( '.wp-block-woocommerce-checkout' );
    if ( ! checkout ) {
        // Checkout block not in DOM yet — retry shortly, a bounded number of times.
        if ( attempt < MAX_START_ATTEMPTS ) {
            setTimeout( () => startObserver( attempt + 1 ), 200 );
        }
        return;
    }

    // Places needs no saved data: wire it straight away. The selectors mount as
    // soon as the address book has been fetched.
    initPlacesForType( 'billing' );
    initPlacesForType( 'shipping' );
    loadAndMount();

    // Self-healing observer: WC frequently rebuilds an address step's inner
    // content in place (not the whole block node), which discards our mount div
    // without the previous block-node detection ever firing. So any added node
    // under the checkout triggers a re-assert — if a mount is missing, remount it.
    // mountSelector is idempotent/cheap and no-ops when the mount is already live.
    //
    // The same pass also retries a failed address book load (loadAndMount is a
    // no-op while a fetch is in flight, once the book has arrived, and after
    // the retry budget is spent).
    //
    // WC can also replace just the address_1 input while our mount survives; the
    // new input has no Places flag, so re-attach whenever Maps is ready and an
    // input is present without one (idempotent, and no retry timers are queued).
    const heal = ( addressType ) => {
        if ( ! addressBookReady ) {
            loadAndMount();
        } else if ( ! document.getElementById( `wcaba-${ addressType }-mount` ) ) {
            mountSelector( addressType );
        }
        if ( placesNeedsAttach( addressType ) ) {
            initPlacesForType( addressType );
        }
    };
    new MutationObserver( () => {
        heal( 'billing' );
        heal( 'shipping' );
    } ).observe( checkout, { childList: true, subtree: true } );
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

// Start now if the DOM is already parsed: optimisers that delay/defer scripts run
// this file after DOMContentLoaded has fired, and the event would never come.
if ( document.readyState === 'loading' ) {
    document.addEventListener( 'DOMContentLoaded', () => startObserver() );
} else {
    startObserver();
}
