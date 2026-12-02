/**
 * @jest-environment jsdom
 */

// CR-009: the delete confirmation is a delegated submit handler, not an inline onclick.
describe( 'my-account delete confirmation', () => {
    let form;

    beforeEach( () => {
        jest.resetModules();
        document.body.innerHTML = `
            <div class="wcaba-account-cards">
                <form method="post" class="wcaba-delete-form" data-confirm="Really delete?">
                    <button type="submit">Delete</button>
                </form>
            </div>
            <form id="other"><button type="submit">Other</button></form>`;
        window.wcaba_account_params = { i18n: { confirmDelete: 'Fallback?' } };
        require( '../index.js' );
        document.dispatchEvent( new Event( 'DOMContentLoaded' ) );
        form = document.querySelector( '.wcaba-delete-form' );
    } );

    const submit = ( el ) => {
        const ev = new Event( 'submit', { bubbles: true, cancelable: true } );
        el.dispatchEvent( ev );
        return ev;
    };

    it( 'has no inline handlers in the markup contract', () => {
        expect( form.getAttribute( 'onclick' ) ).toBeNull();
        expect( form.querySelector( '[onclick]' ) ).toBeNull();
    } );

    it( 'cancels the submit when the user declines', () => {
        window.confirm = jest.fn( () => false );
        const ev = submit( form );
        expect( window.confirm ).toHaveBeenCalledWith( 'Really delete?' );
        expect( ev.defaultPrevented ).toBe( true );
    } );

    it( 'lets the submit through when the user confirms', () => {
        window.confirm = jest.fn( () => true );
        expect( submit( form ).defaultPrevented ).toBe( false );
    } );

    it( 'uses the localized message when data-confirm is absent', () => {
        form.removeAttribute( 'data-confirm' );
        window.confirm = jest.fn( () => true );
        submit( form );
        expect( window.confirm ).toHaveBeenCalledWith( 'Fallback?' );
    } );

    it( 'ignores unrelated forms', () => {
        window.confirm = jest.fn( () => false );
        expect( submit( document.getElementById( 'other' ) ).defaultPrevented ).toBe( false );
        expect( window.confirm ).not.toHaveBeenCalled();
    } );
} );
