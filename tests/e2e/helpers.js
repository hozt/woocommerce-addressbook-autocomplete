// Shared helpers for the end-to-end specs.
const { expect } = require( '@playwright/test' );
const wp = require( './wp' );

const state = () => JSON.parse( process.env.WCABA_E2E_STATE );

/** Log the throwaway customer in and keep Google (billed, external) out of the test. */
async function loginContext( context ) {
    const { cookie, siteHost } = state();
    await context.addCookies( [ { name: cookie.name, value: cookie.value, domain: siteHost, path: '/', secure: true, httpOnly: true, expires: cookie.expires } ] );
    await blockGoogle( context );
}

async function blockGoogle( context ) {
    await context.route( /maps\.(googleapis|gstatic)\.com/, ( route ) => route.abort() );
    // The theme scrolls smoothly: Playwright's auto-scroll before a click can then still
    // be animating, and the click lands where the element WAS (seen on Place Order and
    // "Add new address" late in long runs). Tests need instant scrolling.
    await context.addInitScript( () => {
        const style = document.createElement( 'style' );
        style.textContent = 'html, body { scroll-behavior: auto !important; }';
        const attach = () => document.head.appendChild( style );
        if ( document.head ) attach(); else document.addEventListener( 'DOMContentLoaded', attach );
    } );
}

async function openCheckout( page ) {
    await page.goto( `/?add-to-cart=${ state().productId }` );
    const response = await page.goto( '/checkout/' );
    await page.locator( '.wp-block-woocommerce-checkout' ).waitFor();
    return response;
}

const cardsIn = ( page, type = 'shipping' ) => page.locator( `#wcaba-${ type }-mount .wcaba-card` );
const cardIn = ( page, text, type = 'shipping' ) => page.locator( `#wcaba-${ type }-mount .wcaba-card`, { hasText: text } );
const nativeAddress1 = ( page ) => page.locator( '#shipping-address_1' );
const modal = ( page ) => page.locator( '.wcaba-modal' );
const wcSummary = ( page, type = 'shipping' ) =>
    page.locator( `.wp-block-woocommerce-checkout-${ type }-address-block .wc-block-components-address-card` );
const addressInStore = ( page, type = 'shipping' ) =>
    page.evaluate( ( t ) => window.wp.data.select( 'wc/store/cart' ).getCustomerData()[ `${ t }Address` ], type );

/**
 * Click an element after it has stopped moving. The theme uses smooth scrolling, so a
 * plain click right after an auto-scroll can land on the position the element WAS at.
 */
async function clickWhenSettled( locator ) {
    await locator.scrollIntoViewIfNeeded();
    let last = null;
    for ( let stable = 0; stable < 3; ) {
        const box = await locator.boundingBox();
        const key = box ? `${ Math.round( box.x ) }:${ Math.round( box.y ) }` : null;
        stable = key !== null && key === last ? stable + 1 : 0;
        last = key;
        await locator.page().waitForTimeout( 100 );
    }
    await locator.click();
}

/**
 * Turn WooCommerce's "Use same address for billing" off. The checkbox is a styled input
 * that re-renders as the checkout hydrates, so a single click can be swallowed (and a
 * forced click on the hidden input is rejected). Click the visible label until the
 * state really changes.
 */
async function useSeparateBillingAddress( page ) {
    const box = page.locator( '.wc-block-checkout__use-address-for-billing input[type="checkbox"]' );
    for ( let attempt = 0; attempt < 6; attempt++ ) {
        if ( ! ( await box.isChecked() ) ) return;
        await clickWhenSettled( page.locator( '.wc-block-checkout__use-address-for-billing label' ) );
        await page.waitForTimeout( 700 );
    }
    await expect( box ).not.toBeChecked();
}

async function fillModal( page, fields ) {
    for ( const [ key, value ] of Object.entries( fields ) ) {
        const el = page.locator( `#wcaba-modal-${ key }` );
        if ( await el.evaluate( ( n ) => n.tagName === 'SELECT' ) ) {
            await el.selectOption( value );
        } else {
            await el.fill( value );
        }
    }
}

// ---------------------------------------------------------------------------
// Payments (Stripe TEST mode only)
// ---------------------------------------------------------------------------

/** Stripe's documented test cards: https://docs.stripe.com/testing */
const CARDS = {
    success:           { number: '4242424242424242', expect: 'success' },
    // Messages are what the Stripe gateway really shows (checked against the live test API).
    // Note Stripe deliberately reports "insufficient funds" as a generic decline.
    declined:          { number: '4000000000000002', message: /card was declined/i },
    insufficientFunds: { number: '4000000000009995', message: /card was declined/i },
    incorrectCvc:      { number: '4000000000000127', message: /security code is incorrect/i },
    expired:           { number: '4000000000000069', message: /card has expired/i },
    processingError:   { number: '4000000000000119', message: /error occurred while processing/i },
    threeDSecure:      { number: '4000002500003155' },
};

/** Refuse to place any order unless the site's Stripe gateway is in test mode with test keys. */
function assertStripeTestMode() {
    const mode = wp.stripeMode();
    if ( ! mode.enabled || ! mode.testmode || ! mode.testKeysOk ) {
        throw new Error( `Refusing to place orders: Stripe must be enabled in TEST mode with test keys (got ${ JSON.stringify( mode ) }).` );
    }
}

/**
 * Stripe renders the card inputs inside an iframe; the page can hold more than one frame
 * with the same title, so find the one that really contains the card number field.
 */
async function cardFrame( page ) {
    const deadline = Date.now() + 30_000;
    while ( Date.now() < deadline ) {
        for ( const frame of page.frames() ) {
            if ( frame !== page.mainFrame() && ( await frame.locator( 'input[name="number"]' ).count().catch( () => 0 ) ) ) {
                return frame;
            }
        }
        await page.waitForTimeout( 250 );
    }
    throw new Error( 'Stripe card input frame not found' );
}

async function fillCard( page, { number, expiry = '1230', cvc = '123' } ) {
    const frame = await cardFrame( page );
    await frame.locator( 'input[name="number"]' ).fill( number );
    await frame.locator( 'input[name="expiry"]' ).fill( expiry );
    await frame.locator( 'input[name="cvc"]' ).fill( cvc );
}

const placeOrderButton = ( page ) => page.locator( '.wc-block-components-checkout-place-order-button' );
const errorNotice = ( page ) => page.locator( '.wc-block-components-notice-banner.is-error, .wc-block-store-notices .is-error' ).first();

/** Answer Stripe's 3-D Secure test challenge. */
async function answer3DSChallenge( page, action = 'complete' ) {
    const deadline = Date.now() + 45_000;
    while ( Date.now() < deadline ) {
        const frame = page.frames().find( ( f ) => f.url().includes( '3d_secure_2_test' ) );
        if ( frame ) {
            const button = frame.getByRole( 'button', { name: action === 'complete' ? /complete/i : /fail/i } );
            if ( await button.count().catch( () => 0 ) ) {
                await button.click();
                // The challenge frame goes away once Stripe accepts the
                // answer; if it is still there the click landed too early —
                // keep trying instead of returning into a 60s timeout.
                try {
                    await button.waitFor( { state: 'detached', timeout: 5_000 } );
                } catch ( e ) {
                    continue;
                }
                return;
            }
        }
        await page.waitForTimeout( 300 );
    }
    throw new Error( '3-D Secure challenge did not appear' );
}

/** Click Place Order and wait for the thank-you page; returns the order id. */
async function placeOrderAndWaitForSuccess( page ) {
    await clickWhenSettled( placeOrderButton( page ) );
    await page.waitForURL( /\/checkout\/order-received\/\d+\//, { timeout: 90_000 } );
    return Number( page.url().match( /order-received\/(\d+)/ )[ 1 ] );
}

/** Orders that count as real/paid: anything the store would ship. */
const PAID = [ 'processing', 'completed', 'on-hold' ];
const paidOrders = ( orders ) => orders.filter( ( o ) => PAID.includes( o.status ) );

// Local's Mailpit (catches every email the site sends). The port changes when Local
// restarts: set E2E_MAILPIT_URL to the API base shown in Local > Tools > Mailpit.
const MAILPIT = ( process.env.E2E_MAILPIT_URL || 'http://127.0.0.1:10015' ).replace( /\/$/, '' );
const mailpit = {
    async available() {
        try {
            return ( await fetch( `${ MAILPIT }/api/v1/info`, { signal: AbortSignal.timeout( 3000 ) } ) ).ok;
        } catch {
            return false;
        }
    },
    /** Subjects of every message sent to this address (newest first). */
    async subjectsTo( email ) {
        const query = encodeURIComponent( `to:"${ email }"` );
        const res = await fetch( `${ MAILPIT }/api/v1/search?query=${ query }&limit=50` );
        if ( ! res.ok ) throw new Error( `Mailpit search failed: ${ res.status }` );
        return ( await res.json() ).messages.map( ( m ) => m.Subject );
    },
    /** Delete messages to these addresses so a later run starts clean. */
    async clear( ...emails ) {
        for ( const email of emails ) {
            const query = encodeURIComponent( `to:"${ email }"` );
            await fetch( `${ MAILPIT }/api/v1/search?query=${ query }`, { method: 'DELETE' } ).catch( () => {} );
        }
    },
};

module.exports = {
    expect, wp, state, loginContext, blockGoogle, openCheckout,
    cardsIn, cardIn, nativeAddress1, modal, wcSummary, addressInStore, fillModal, clickWhenSettled, useSeparateBillingAddress,
    CARDS, assertStripeTestMode, fillCard, answer3DSChallenge, placeOrderButton, errorNotice, placeOrderAndWaitForSuccess, PAID, paidOrders, mailpit,
};
