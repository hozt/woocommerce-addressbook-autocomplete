/**
 * My Account Address Book — vanilla JS controller.
 *
 * Handles:
 *  - Toggling the add/edit form visible
 *  - Populating the form when an edit button is clicked
 *  - Resetting / hiding the form on cancel
 *  - Wiring Google Places autocomplete on the address_1 field
 */

import { placeToAddress, getComponentRestriction } from '../checkout/helpers';

( function () {
    'use strict';

    const params = window.wcaba_account_params || {};

    // -----------------------------------------------------------------------
    // DOM references (resolved once on DOMContentLoaded)
    // -----------------------------------------------------------------------

    /** @type {HTMLElement|null} */
    let formWrapper;

    /** @type {HTMLFormElement|null} */
    let form;

    /** @type {HTMLInputElement|null} */
    let addressIdInput;

    /** @type {HTMLHeadingElement|null} */
    let formHeading;

    /** @type {HTMLInputElement|null} */
    let nonceInput;

    /** @type {string} */
    let addNonce = '';

    // -----------------------------------------------------------------------
    // Country / State
    // -----------------------------------------------------------------------

    const allStates = params.states || {};

    // Text fields populated from a saved entry (edit button) or from the
    // server-stashed failed submit (repopulation after a validation error).
    const TEXT_FIELDS = [
        'first_name', 'last_name', 'company',
        'address_1', 'address_2',
        'city', 'postcode', 'country',
        'phone', 'email', 'address_label',
    ];

    /**
     * Rebuild the state field inside #wcaba-state-wrapper based on country.
     * Creates a <select> when sub-divisions are available, <input> otherwise.
     *
     * @param {string} countryCode ISO 2-letter country code.
     * @param {string} currentState Value to pre-select / pre-fill.
     */
    function updateStateField( countryCode, currentState ) {
        const wrapper = document.getElementById( 'wcaba-state-wrapper' );
        if ( ! wrapper ) return;

        const states    = allStates[ countryCode ] || {};
        const stateCodes = Object.keys( states );

        // Remove the old element.
        const existing = document.getElementById( 'wcaba-field-state' );
        if ( existing ) existing.remove();

        if ( stateCodes.length > 0 ) {
            const select          = document.createElement( 'select' );
            select.id             = 'wcaba-field-state';
            select.name           = 'state';
            select.className      = 'wcaba-form__input';
            select.autocomplete   = 'address-level1';

            const blank           = document.createElement( 'option' );
            blank.value           = '';
            blank.textContent     = params.i18n?.selectState || '— Select state —';
            select.appendChild( blank );

            stateCodes.forEach( ( code ) => {
                const opt         = document.createElement( 'option' );
                opt.value         = code;
                opt.textContent   = states[ code ];
                if ( code === currentState ) opt.selected = true;
                select.appendChild( opt );
            } );

            wrapper.appendChild( select );
        } else {
            const input         = document.createElement( 'input' );
            input.type          = 'text';
            input.id            = 'wcaba-field-state';
            input.name          = 'state';
            input.className     = 'wcaba-form__input';
            input.autocomplete  = 'address-level1';
            input.value         = currentState || '';
            wrapper.appendChild( input );
        }

        // After the field is rebuilt so `required` lands on the new element.
        applyRequirements( countryCode );
    }

    // -----------------------------------------------------------------------
    // Country-dependent required fields
    // -----------------------------------------------------------------------

    /**
     * Whether a field is required for a country. Mirrors
     * WCABA_Address_Book::get_required_fields() on the server.
     *
     * @param {string} country ISO country code.
     * @param {string} field   'postcode' | 'phone' | 'state'
     * @return {boolean}
     */
    function isRequired( country, field ) {
        if ( field === 'state' ) {
            const loc = params.locale?.[ country ]?.state;
            const hasStates = Object.keys( allStates[ country ] || {} ).length > 0;
            return ( typeof loc?.required === 'boolean' ? loc.required : hasStates ) && ! loc?.hidden;
        }
        if ( field === 'phone' ) {
            // wp_localize_script stringifies top-level booleans ("1" / ""); absent = required.
            return params.phone_required === undefined ? true : !! params.phone_required;
        }
        const loc = params.locale?.[ country ]?.postcode;
        return loc?.required !== false && ! loc?.hidden;
    }

    /**
     * Sync the `required` attribute and asterisk of postcode/phone to the country.
     *
     * @param {string} country ISO country code.
     */
    function applyRequirements( country ) {
        [ 'state', 'postcode', 'phone' ].forEach( ( field ) => {
            const el = document.getElementById( `wcaba-field-${ field }` );
            if ( ! el ) return;
            const req = isRequired( country, field );
            el.required = req;
            const star = document.querySelector( `label[for="wcaba-field-${ field }"] .wcaba-form__required` );
            if ( star ) star.style.display = req ? '' : 'none';
        } );
    }

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------

    /**
     * Set a form field value by its wcaba field name.
     * For the state field, use updateStateField() after the country is set.
     *
     * @param {string} fieldName  e.g. 'first_name'
     * @param {string|number|boolean} value
     */
    function setField( fieldName, value ) {
        const el = document.getElementById( `wcaba-field-${ fieldName }` );
        if ( ! el ) return;

        if ( el.type === 'checkbox' ) {
            el.checked = !! value;
        } else {
            el.value = value ?? '';
        }
    }

    /**
     * Reset all form fields to blank / unchecked.
     * Restores the original "add" nonce so edits don't leave a stale per-ID nonce.
     */
    function resetForm() {
        if ( ! form ) return;
        form.reset();

        // Rebuild state field for the (now-reset) country value.
        const countryEl = document.getElementById( 'wcaba-field-country' );
        if ( countryEl ) {
            updateStateField( countryEl.value, '' );
        }

        if ( addressIdInput ) addressIdInput.value = '';
        if ( nonceInput && addNonce ) nonceInput.value = addNonce;
        if ( formHeading ) {
            formHeading.textContent =
                params.i18n?.addAddress || 'Add New Address';
        }
    }

    /**
     * Show the add/edit form wrapper.
     */
    function showForm() {
        if ( ! formWrapper ) return;
        formWrapper.style.display = '';
        formWrapper.removeAttribute( 'hidden' );
        formWrapper.removeAttribute( 'aria-hidden' );

        // Scroll into view smoothly.
        formWrapper.scrollIntoView( { behavior: 'smooth', block: 'start' } );
    }

    /**
     * Hide the add/edit form wrapper and reset it.
     */
    function hideForm() {
        if ( ! formWrapper ) return;
        formWrapper.style.display = 'none';
        formWrapper.setAttribute( 'aria-hidden', 'true' );
        resetForm();
    }

    // -----------------------------------------------------------------------
    // Edit button handler
    // -----------------------------------------------------------------------

    /**
     * Populate the form from a card's data-address JSON and reveal the form.
     *
     * @param {HTMLButtonElement} button The clicked edit button.
     */
    function handleEditClick( button ) {
        const raw = button.dataset.address;
        if ( ! raw ) return;

        let entry;
        try {
            entry = JSON.parse( raw );
        } catch ( e ) {
            console.error( '[wcaba] Invalid data-address JSON', e );
            return;
        }

        resetForm();

        // Populate every known field.
        TEXT_FIELDS.forEach( ( f ) => setField( f, entry[ f ] || '' ) );

        // Rebuild the state field for the entry's country, then set value.
        updateStateField( entry.country || '', entry.state || '' );

        setField( 'default_shipping', entry.default_shipping );
        setField( 'default_billing',  entry.default_billing );

        // Set the hidden address_id so the form submits an update.
        if ( addressIdInput ) {
            addressIdInput.value = entry.address_id || '';
        }

        // Swap in the per-ID edit nonce so the server can verify this specific update.
        if ( nonceInput && button.dataset.editNonce ) {
            nonceInput.value = button.dataset.editNonce;
        }

        // Update heading.
        if ( formHeading ) {
            formHeading.textContent =
                params.i18n?.editAddress || 'Edit Address';
        }

        showForm();
    }

    // -----------------------------------------------------------------------
    // Repopulation after a failed submit
    // -----------------------------------------------------------------------

    /**
     * Populate the form from the server-stashed failed submit (data-submitted
     * JSON: { address_id, fields }) and reveal it. The server already swapped
     * in the matching nonce and heading. Unlike showForm(), this does not
     * scroll: the validation notice sits at the top of the page and scrolling
     * on load would hide it.
     *
     * @param {string} raw The data-submitted JSON payload.
     */
    function populateFromSubmitted( raw ) {
        let submitted;
        try {
            submitted = JSON.parse( raw );
        } catch ( e ) {
            // Broken data: hide again rather than showing an unpopulated form.
            if ( formWrapper ) formWrapper.style.display = 'none';
            return;
        }
        const fields = submitted?.fields || {};

        TEXT_FIELDS.forEach( ( f ) => setField( f, fields[ f ] || '' ) );

        // Rebuild the state field for the submitted country, then set value.
        updateStateField( fields.country || '', fields.state || '' );

        setField( 'default_shipping', fields.default_shipping );
        setField( 'default_billing', fields.default_billing );

        if ( addressIdInput && submitted.address_id ) {
            addressIdInput.value = submitted.address_id;
        }

        if ( ! formWrapper ) return;
        formWrapper.style.display = '';
        formWrapper.removeAttribute( 'hidden' );
        formWrapper.removeAttribute( 'aria-hidden' );
    }

    // -----------------------------------------------------------------------
    // "Add new" button handler
    // -----------------------------------------------------------------------

    function handleAddNewClick() {
        resetForm();

        // Pre-fill with the current user's default name, email, and phone.
        const defaults = params.user_defaults || {};
        if ( defaults.first_name ) setField( 'first_name', defaults.first_name );
        if ( defaults.last_name  ) setField( 'last_name',  defaults.last_name  );
        if ( defaults.email      ) setField( 'email',      defaults.email      );
        if ( defaults.phone      ) setField( 'phone',      defaults.phone      );

        showForm();
    }

    // -----------------------------------------------------------------------
    // Google Places autocomplete
    // -----------------------------------------------------------------------

    /**
     * Attach Places autocomplete to the address_1 field.
     * Populates city, state, postcode, and country on place_changed.
     */
    function initGooglePlaces() {
        if ( ! params.has_google_places ) return;
        if ( ! window.google?.maps?.places ) return;

        const input = document.getElementById( 'wcaba-field-address_1' );
        if ( ! input || input.dataset.wcabaPlaces ) return;

        // Restrict to the store's allowed countries (Google caps this at 5).
        const restriction = getComponentRestriction( params.countries );

        const autocomplete = new window.google.maps.places.Autocomplete( input, {
            types:  [ 'address' ],
            fields: [ 'address_components' ],
            ...( restriction ? { componentRestrictions: restriction } : {} ),
        } );

        autocomplete.addListener( 'place_changed', () => {
            // Only the components Google actually returned: an omitted one must
            // never blank a value the customer already typed.
            const patch = placeToAddress( autocomplete.getPlace() );
            if ( ! Object.keys( patch ).length ) return;

            [ 'address_1', 'city', 'postcode' ].forEach( ( f ) => {
                if ( patch[ f ] ) setField( f, patch[ f ] );
            } );

            const countryEl = document.getElementById( 'wcaba-field-country' );
            if ( patch.country && countryEl && countryEl.value !== patch.country ) {
                countryEl.value = patch.country;
                // The 'change' listener rebuilds the state field for the new
                // country (dropping a state that isn't valid there).
                countryEl.dispatchEvent( new Event( 'change' ) );
            }

            // Set state after the field has been rebuilt for the right country.
            if ( patch.state && countryEl ) {
                updateStateField( countryEl.value, patch.state );
            }
        } );

        input.dataset.wcabaPlaces = 'true';
    }

    // -----------------------------------------------------------------------
    // Google Places lazy init
    //
    // The Places script is async; if it loads after DOMContentLoaded we watch
    // for window.google to appear via a short polling interval.
    // -----------------------------------------------------------------------

    let _placesPolling = false;

    function waitForGoogleThenInit() {
        if ( window.google?.maps?.places ) {
            initGooglePlaces();
            return;
        }

        // Guard: only one polling interval at a time.
        if ( _placesPolling ) return;
        _placesPolling = true;

        let attempts = 0;
        const interval = setInterval( () => {
            attempts++;
            if ( window.google?.maps?.places ) {
                clearInterval( interval );
                _placesPolling = false;
                initGooglePlaces();
            } else if ( attempts > 100 ) {
                // Give up after ~10 s, matching the checkout retry window so
                // a slow Maps script still attaches here.
                clearInterval( interval );
                _placesPolling = false;
            }
        }, 100 );
    }

    // -----------------------------------------------------------------------
    // Bootstrap
    // -----------------------------------------------------------------------

    function init() {
        formWrapper    = document.getElementById( 'wcaba-form-wrapper' );
        form           = formWrapper?.querySelector( 'form' ) ?? document.getElementById( 'wcaba-address-form' );
        addressIdInput = document.getElementById( 'wcaba-address-id' );
        formHeading    = document.getElementById( 'wcaba-form-heading' );
        // The add/edit form's nonce has a unique id; the per-card delete forms
        // also use name="_nonce" and would collide with getElementById('_nonce').
        nonceInput     = document.getElementById( 'wcaba-address-form-nonce' );
        // data-add-nonce always carries the pristine add nonce: after a failed
        // edit-submit the input itself holds that edit's per-ID nonce.
        if ( nonceInput ) addNonce = nonceInput.dataset.addNonce || nonceInput.value;

        // Country select — rebuild state field on change.
        const countrySelect = document.getElementById( 'wcaba-field-country' );
        if ( countrySelect ) {
            countrySelect.addEventListener( 'change', () => {
                updateStateField( countrySelect.value, '' );
            } );
            // Initialize state field for the pre-selected country.
            updateStateField( countrySelect.value, '' );
        }

        // "Add new address" button.
        const addBtn = document.getElementById( 'wcaba-add-new-btn' );
        if ( addBtn ) {
            addBtn.addEventListener( 'click', handleAddNewClick );
        }

        // Edit buttons — delegated from the card grid.
        const cardGrid = document.querySelector( '.wcaba-account-cards' );
        if ( cardGrid ) {
            cardGrid.addEventListener( 'click', ( e ) => {
                const btn = e.target.closest( '[data-wcaba-action="edit"]' );
                if ( btn ) {
                    e.preventDefault();
                    handleEditClick( btn );
                }
            } );
        }

        // Client-side required field validation — prevents a round-trip to the
        // server when a required field is blank. Mirrors the server's list.
        if ( form ) {
            form.addEventListener( 'submit', ( e ) => {
                const country = document.getElementById( 'wcaba-field-country' )?.value || '';
                const required = [
                    { id: 'wcaba-field-first_name', label: 'First Name'      },
                    { id: 'wcaba-field-last_name',  label: 'Last Name'       },
                    { id: 'wcaba-field-address_1',  label: 'Street Address'  },
                    { id: 'wcaba-field-city',        label: 'City'            },
                    ...( isRequired( country, 'state' )    ? [ { id: 'wcaba-field-state',    label: 'State / Province' } ] : [] ),
                    ...( isRequired( country, 'postcode' ) ? [ { id: 'wcaba-field-postcode', label: 'Postcode / ZIP' } ] : [] ),
                    ...( isRequired( country, 'phone' )    ? [ { id: 'wcaba-field-phone',    label: 'Phone'          } ] : [] ),
                ];

                for ( const { id, label } of required ) {
                    const el = document.getElementById( id );
                    if ( el && ! el.value.trim() ) {
                        e.preventDefault();
                        el.focus();
                        el.setCustomValidity( `${ label } is required.` );
                        el.reportValidity();
                        // Clear the custom message once the user starts typing.
                        el.addEventListener( 'input', () => el.setCustomValidity( '' ), { once: true } );
                        return;
                    }
                }
            } );
        }

        // Delete confirmation. A delegated submit handler instead of an inline
        // onclick, so the page works under a strict (no 'unsafe-inline') CSP.
        document.addEventListener( 'submit', ( e ) => {
            const deleteForm = e.target.closest?.( '.wcaba-delete-form' );
            if ( ! deleteForm ) return;
            const message = deleteForm.dataset.confirm || params.i18n?.confirmDelete || 'Delete this address?';
            if ( ! window.confirm( message ) ) {
                e.preventDefault();
            }
        } );

        // Cancel button.
        const cancelBtn = document.getElementById( 'wcaba-cancel-btn' );
        if ( cancelBtn ) {
            cancelBtn.addEventListener( 'click', ( e ) => {
                e.preventDefault();
                hideForm();
            } );
        }

        // Re-init Places whenever the form is shown (lazy load scenario).
        if ( formWrapper ) {
            const observer = new MutationObserver( () => {
                const visible =
                    formWrapper.style.display !== 'none' &&
                    ! formWrapper.hidden;
                if ( visible ) {
                    waitForGoogleThenInit();
                }
            } );
            observer.observe( formWrapper, { attributes: true, attributeFilter: [ 'style', 'hidden' ] } );
        }

        // Initial state: repopulate + reveal when the server kept a failed
        // submit, otherwise start hidden.
        if ( formWrapper?.dataset.submitted ) {
            populateFromSubmitted( formWrapper.dataset.submitted );
        } else if ( formWrapper ) {
            formWrapper.style.display = 'none';
        }

        // Start polling for Google Places in case it loads asynchronously.
        if ( params.has_google_places ) {
            waitForGoogleThenInit();
        }
    }

    // Run now if the DOM is already parsed (scripts delayed/deferred by an
    // optimiser load after DOMContentLoaded, which would then never fire).
    if ( document.readyState === 'loading' ) {
        document.addEventListener( 'DOMContentLoaded', init );
    } else {
        init();
    }
} )();
