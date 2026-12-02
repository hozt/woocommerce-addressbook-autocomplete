// Accessibility: axe-core (WCAG 2.1 A/AA rules) on the parts of each page this plugin
// renders, plus keyboard checks axe can't do (focus moves into the modal, Escape closes
// it, cards work from the keyboard). Theme and WooCommerce markup outside the
// plugin's own elements is reported in the test output but does not fail the run.
const { test, expect } = require( '@playwright/test' );
const AxeBuilder = require( '@axe-core/playwright' ).default;
const { wp, state, loginContext, blockGoogle, openCheckout, cardsIn, modal, clickWhenSettled } = require( './helpers' );

const TAGS = [ 'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa' ];

/** Violations inside `include`, as readable lines. */
async function violations( page, include ) {
    // Let fades and slides finish: axe measures colours as rendered, and a dialog
    // caught mid fade-in reads as low contrast. (Endless animations are ignored.)
    await page.waitForFunction( () => document.getAnimations().every( ( a ) =>
        a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity ) );
    const results = await new AxeBuilder( { page } ).include( include ).withTags( TAGS ).analyze();
    return results.violations.map( ( v ) =>
        `${ v.id } (${ v.impact }): ${ v.help } -> ${ v.nodes.map( ( n ) => n.target.join( ' ' ) ).slice( 0, 3 ).join( ', ' ) }` +
        ` [${ ( v.nodes[ 0 ]?.any[ 0 ]?.message || v.nodes[ 0 ]?.failureSummary || '' ).replace( /\s+/g, ' ' ).slice( 0, 160 ) }]` );
}

/** Whole-page scan, logged for information only (theme/WooCommerce issues). */
async function logPageIssues( page, label ) {
    const results = await new AxeBuilder( { page } ).withTags( TAGS ).analyze();
    const ours = results.violations.filter( ( v ) => v.nodes.some( ( n ) => n.target.join( ' ' ).includes( 'wcaba' ) ) );
    console.log( `[a11y] ${ label }: ${ results.violations.length } rule(s) failing on the page, ${ ours.length } touching wcaba elements` );
}

test.describe( 'accessibility', () => {
    test.beforeEach( async ( { context } ) => {
        wp.reseed( state().userId );
        await blockGoogle( context );
    } );

    test( 'checkout address cards', async ( { page, context } ) => {
        await loginContext( context );
        await openCheckout( page );
        await expect( cardsIn( page ).first() ).toBeVisible();
        expect.soft( await violations( page, '#wcaba-shipping-mount' ) ).toEqual( [] );
        await logPageIssues( page, 'checkout (logged in)' );
    } );

    test( 'address cards can be chosen with the keyboard', async ( { page, context } ) => {
        await loginContext( context );
        await openCheckout( page );
        // Each card's select control is a native button with aria-pressed.
        const second = cardsIn( page ).nth( 1 );
        const select = second.locator( '.wcaba-card__select' );
        await expect( select ).toHaveAttribute( 'aria-pressed', 'false' );
        await select.focus();
        await expect( select ).toBeFocused();
        await page.keyboard.press( 'Enter' );
        await expect( select ).toHaveAttribute( 'aria-pressed', 'true' );

        // Space toggles too (here: deselects), then selects again.
        await page.keyboard.press( ' ' );
        await expect( select ).toHaveAttribute( 'aria-pressed', 'false' );
        await page.keyboard.press( ' ' );
        await expect( select ).toHaveAttribute( 'aria-pressed', 'true' );

        // Once selected, its Edit button is the next Tab stop and opens the dialog.
        await page.keyboard.press( 'Tab' );
        await expect( second.locator( '.wcaba-card__edit-inline' ) ).toBeFocused();
        await page.keyboard.press( 'Enter' );
        await expect( modal( page ) ).toBeVisible();
    } );

    test( 'add/edit modal: no violations, focus moves in, Escape closes it', async ( { page, context } ) => {
        await loginContext( context );
        await openCheckout( page );
        const addButton = page.locator( '#wcaba-shipping-mount .wcaba-selector__add-btn' );
        await clickWhenSettled( addButton );
        await expect( modal( page ) ).toBeVisible();
        expect.soft( await violations( page, '.wcaba-modal-overlay' ) ).toEqual( [] );

        const dialog = page.getByRole( 'dialog', { name: /address/i } );
        await expect( dialog ).toHaveAttribute( 'aria-modal', 'true' );
        expect( await page.evaluate( () => !! document.activeElement?.closest( '.wcaba-modal' ) ), 'focus moves into the dialog' ).toBe( true );

        // Tab cycles inside the dialog (focus trap) instead of escaping to the page.
        for ( let i = 0; i < 25; i++ ) await page.keyboard.press( 'Tab' );
        expect( await page.evaluate( () => !! document.activeElement?.closest( '.wcaba-modal' ) ), 'focus stays inside the dialog' ).toBe( true );

        await page.keyboard.press( 'Escape' );
        await expect( modal( page ) ).toBeHidden();
        await expect( addButton ).toBeFocused(); // focus returns to what opened it
    } );

    test( 'My Account address book and its form', async ( { page, context } ) => {
        await loginContext( context );
        await page.goto( '/my-account/address-book/' );
        await expect( page.locator( '.wcaba-account-card' ).first() ).toBeVisible();
        expect.soft( await violations( page, '.woocommerce-MyAccount-content' ) ).toEqual( [] );

        await page.locator( '#wcaba-add-new-btn' ).click();
        await expect( page.locator( '#wcaba-form-wrapper' ) ).toBeVisible();
        expect.soft( await violations( page, '#wcaba-form-wrapper' ) ).toEqual( [] );
        await logPageIssues( page, 'my account address book' );
    } );

    test( 'with "reduce motion" on, the dialog opens without animating', async ( { browser } ) => {
        const context = await browser.newContext( { ignoreHTTPSErrors: true, baseURL: test.info().project.use.baseURL, reducedMotion: 'reduce' } );
        await loginContext( context );
        const page = await context.newPage();
        await openCheckout( page );
        await clickWhenSettled( page.locator( '#wcaba-shipping-mount .wcaba-selector__add-btn' ) );
        await expect( modal( page ) ).toBeVisible();
        expect( await page.evaluate( () => document.getAnimations().length ) ).toBe( 0 );
        await context.close();
    } );

    test( 'guest checkout address form', async ( { browser } ) => {
        const context = await browser.newContext( { ignoreHTTPSErrors: true, baseURL: test.info().project.use.baseURL } );
        await blockGoogle( context );
        const page = await context.newPage();
        await page.goto( `/?add-to-cart=${ state().productId }` );
        await page.goto( '/checkout/' );
        await expect( page.locator( '#shipping-address_1' ) ).toBeVisible();
        expect.soft( await violations( page, '.wc-block-checkout__shipping-fields, #shipping-fields' ) ).toEqual( [] );
        await logPageIssues( page, 'checkout (guest)' );
        await context.close();
    } );
} );
