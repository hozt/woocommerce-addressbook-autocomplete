/**
 * AddressModal component.
 *
 * Full-screen modal for adding or editing a saved address from within the
 * checkout page. Saves via the REST API and returns the updated entry to
 * the parent without a page reload.
 *
 * @module AddressModal
 */

import { useState, useEffect, useCallback, useRef } from '@wordpress/element';
import { getComponentRestriction, placeToAddress } from './helpers';

const EMPTY = {
    address_label:    '',
    first_name:       '',
    last_name:        '',
    company:          '',
    address_1:        '',
    address_2:        '',
    city:             '',
    state:            '',
    postcode:         '',
    country:          '',
    phone:            '',
    email:            '',
    default_shipping: false,
    default_billing:  false,
};

/**
 * @param {Object}   props
 * @param {'add'|'edit'} props.mode
 * @param {Object|null}  props.entry      Existing entry when mode === 'edit'.
 * @param {'billing'|'shipping'} props.addressType
 * @param {Object}   props.params         wp_localize_script data (countries, states, i18n…).
 * @param {Function} props.onSave         Called with the saved entry object.
 * @param {Function} props.onClose
 */
export default function AddressModal( { mode, entry, addressType, params, onSave, onClose } ) {
    const i18n        = params.i18n        || {};
    const countries   = params.countries   || {};
    const allStates   = params.states      || {};
    const baseCountry = params.base_country || 'US';

    const initialCountry = ( mode === 'edit' && entry?.country ) ? entry.country : baseCountry;

    const [ fields,  setFields  ] = useState( () => {
        if ( mode === 'edit' && entry ) {
            return {
                ...EMPTY,
                ...entry,
                default_shipping: !! entry.default_shipping,
                default_billing:  !! entry.default_billing,
            };
        }
        return { ...EMPTY, country: initialCountry };
    } );

    const [ saving, setSaving ] = useState( false );
    const [ error,  setError  ] = useState( null );

    const firstInputRef  = useRef( null );
    const address1Ref    = useRef( null );
    const overlayRef     = useRef( null );
    const modalRef       = useRef( null );
    const abortCtrlRef   = useRef( null );

    // Focus the first field on open; on close, return focus to whatever opened
    // the dialog (WCAG 2.4.3), if it is still on the page.
    useEffect( () => {
        const opener = document.activeElement;
        firstInputRef.current?.focus();
        return () => {
            if ( opener instanceof HTMLElement && opener !== document.body && opener.isConnected ) {
                opener.focus();
            }
        };
    }, [] );

    // Abort any in-flight request when the modal unmounts.
    useEffect( () => () => abortCtrlRef.current?.abort(), [] );

    // Close on Escape. Skip when another handler already consumed the key
    // (e.g. the browser closing an open <select> dropdown) so we don't
    // discard the form under the user.
    useEffect( () => {
        const handler = ( e ) => {
            if ( e.key === 'Escape' && ! e.defaultPrevented ) onClose();
        };
        document.addEventListener( 'keydown', handler );
        return () => document.removeEventListener( 'keydown', handler );
    }, [ onClose ] );

    // Prevent body scroll while open.
    useEffect( () => {
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { document.body.style.overflow = prev; };
    }, [] );

    // Focus trap — keep Tab/Shift-Tab cycling inside the modal.
    useEffect( () => {
        const trapFocus = ( e ) => {
            if ( e.key !== 'Tab' ) return;
            const modal = modalRef.current;
            if ( ! modal ) return;

            const focusable = [
                ...modal.querySelectorAll(
                    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
                ),
            ];
            if ( focusable.length === 0 ) return;

            const first = focusable[ 0 ];
            const last  = focusable[ focusable.length - 1 ];

            if ( e.shiftKey && document.activeElement === first ) {
                e.preventDefault();
                last.focus();
            } else if ( ! e.shiftKey && document.activeElement === last ) {
                e.preventDefault();
                first.focus();
            }
        };

        document.addEventListener( 'keydown', trapFocus );
        return () => document.removeEventListener( 'keydown', trapFocus );
    }, [] );

    // Google Places autocomplete on the Street Address field.
    // The modal is the primary edit UI on desktop (the WC checkout form collapses
    // when an address is applied), so Places must be wired here too.
    useEffect( () => {
        if ( ! params.has_google_places ) return;

        let timeoutId;
        let cancelled = false;

        function tryInit( attempt = 0 ) {
            if ( cancelled ) return;

            if ( ! window.google?.maps?.places ) {
                if ( attempt < 20 ) {
                    timeoutId = setTimeout( () => tryInit( attempt + 1 ), 500 );
                }
                return;
            }

            const input = address1Ref.current;
            if ( ! input || input.dataset.wcabaPlaces ) return;

            const restriction = getComponentRestriction( params.countries );
            const ac = new window.google.maps.places.Autocomplete( input, {
                types:  [ 'address' ],
                fields: [ 'address_components' ],
                ...( restriction ? { componentRestrictions: restriction } : {} ),
            } );

            ac.addListener( 'place_changed', () => {
                if ( cancelled ) return;
                try {
                    // Merge only the components Google returned — a field it omits
                    // must not blank what the customer already typed.
                    const patch = placeToAddress( ac.getPlace() );
                    if ( ! Object.keys( patch ).length ) return;
                    setFields( ( prev ) => {
                        const next = { ...prev, ...patch };
                        // If Places moved us to a different country without
                        // supplying a state, drop a state that isn't valid there
                        // (mirrors handleCountryChange) so the saved address
                        // isn't country/state-mismatched.
                        if ( patch.country && patch.country !== prev.country && ! patch.state ) {
                            const newStates = allStates[ patch.country ] || {};
                            next.state = newStates[ prev.state ] ? prev.state : '';
                        }
                        return next;
                    } );
                } catch ( err ) {
                    console.error( '[wcaba modal places]', err );
                }
            } );

            input.dataset.wcabaPlaces = 'true';
        }

        tryInit();

        return () => {
            cancelled = true;
            clearTimeout( timeoutId );
        };
    }, [] ); // eslint-disable-line react-hooks/exhaustive-deps

    const statesForCountry = allStates[ fields.country ] || {};
    const stateOptions     = Object.entries( statesForCountry );

    // When country changes, clear state only if it's not valid for the new country.
    const handleCountryChange = useCallback( ( countryCode ) => {
        const newStates = allStates[ countryCode ] || {};
        setFields( ( prev ) => ( {
            ...prev,
            country: countryCode,
            state: newStates[ prev.state ] ? prev.state : '',
        } ) );
    }, [ allStates ] );

    const handleChange = useCallback( ( e ) => {
        const { name, type, value, checked } = e.target;
        if ( name === 'country' ) {
            handleCountryChange( value );
        } else {
            setFields( ( prev ) => ( {
                ...prev,
                [ name ]: type === 'checkbox' ? checked : value,
            } ) );
        }
    }, [ handleCountryChange ] );

    // Country-dependent requirements (mirrors WCABA_Address_Book::get_required_fields()).
    const postcodeLocale   = params.locale?.[ fields.country ]?.postcode;
    const postcodeRequired = postcodeLocale?.required !== false && ! postcodeLocale?.hidden;
    // wp_localize_script stringifies top-level booleans ("1" / ""); absent = required.
    const phoneRequired    = params.phone_required === undefined ? true : !! params.phone_required;
    // State: locale decides when it says so, otherwise required iff the country has
    // subdivisions (mirrors get_required_fields() and isIncomplete()).
    const stateLocale      = params.locale?.[ fields.country ]?.state;
    const stateRequired    = ( typeof stateLocale?.required === 'boolean' ? stateLocale.required : stateOptions.length > 0 ) && ! stateLocale?.hidden;

    const handleSubmit = useCallback( async ( e ) => {
        e.preventDefault();

        // Client-side required field validation — mirrors the server's required list.
        const REQUIRED = [
            { key: 'first_name', label: i18n.firstName || 'First Name' },
            { key: 'last_name',  label: i18n.lastName  || 'Last Name'  },
            { key: 'address_1',  label: i18n.address1  || 'Street Address' },
            { key: 'city',       label: i18n.city      || 'City'       },
            ...( stateRequired ? [ { key: 'state', label: i18n.state || 'State / Province' } ] : [] ),
            ...( postcodeRequired ? [ { key: 'postcode', label: i18n.postcode || 'Postcode / ZIP' } ] : [] ),
            { key: 'country',    label: i18n.country   || 'Country'    },
            ...( phoneRequired ? [ { key: 'phone', label: i18n.phone || 'Phone' } ] : [] ),
        ];

        for ( const { key, label } of REQUIRED ) {
            if ( ! String( fields[ key ] ?? '' ).trim() ) {
                setError( `${ label } is required.` );
                // Focus the matching input/select in the modal.
                document.getElementById( `wcaba-modal-${ key }` )?.focus();
                return;
            }
        }

        setSaving( true );
        setError( null );

        const restUrl = params.rest_url || '';
        const nonce   = params.nonce    || '';

        const body = {
            ...fields,
            default_shipping: fields.default_shipping ? 1 : 0,
            default_billing:  fields.default_billing  ? 1 : 0,
        };

        // Abort any previous in-flight request before starting a new one.
        abortCtrlRef.current?.abort();
        abortCtrlRef.current = new AbortController();

        try {
            const isEdit = mode === 'edit' && entry?.address_id;
            const url    = isEdit
                ? restUrl + 'addresses/' + entry.address_id
                : restUrl + 'addresses';

            const res = await fetch( url, {
                method:  isEdit ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': nonce },
                body:    JSON.stringify( body ),
                signal:  abortCtrlRef.current.signal,
            } );

            if ( ! res.ok ) {
                const text = await res.text();
                let message;
                try {
                    const json = JSON.parse( text );
                    message = json?.message;
                } catch {
                    // not JSON — fall through to generic
                }
                throw new Error( message || text );
            }

            const saved = await res.json();
            if ( ! saved || typeof saved.address_id === 'undefined' ) {
                throw new Error( 'Unexpected response from server.' );
            }
            onSave( saved );
        } catch ( err ) {
            if ( err.name === 'AbortError' ) return; // modal closed mid-request; ignore
            setError( err.message || i18n.errorSaving || 'Could not save address. Please try again.' );
            console.error( '[wcaba modal]', err );
        } finally {
            setSaving( false );
        }
    }, [ fields, mode, entry, params, i18n, onSave ] );

    const handleOverlayClick = useCallback( ( e ) => {
        if ( e.target === overlayRef.current ) onClose();
    }, [ onClose ] );

    const title = mode === 'edit'
        ? ( i18n.editAddress || 'Edit Address' )
        : ( i18n.addNew      || 'Add New Address' );

    return (
        <div
            className="wcaba-modal-overlay"
            ref={ overlayRef }
            onClick={ handleOverlayClick }
            role="dialog"
            aria-modal="true"
            aria-labelledby="wcaba-modal-title"
        >
            <div className="wcaba-modal" ref={ modalRef }>

                <div className="wcaba-modal__header">
                    <h2 id="wcaba-modal-title" className="wcaba-modal__title">{ title }</h2>
                    <button
                        type="button"
                        className="wcaba-modal__close"
                        onClick={ onClose }
                        aria-label={ i18n.close || 'Close' }
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <line x1="18" y1="6" x2="6" y2="18"/>
                            <line x1="6" y1="6" x2="18" y2="18"/>
                        </svg>
                    </button>
                </div>

                { error && (
                    <p className="wcaba-modal__error" role="alert">{ error }</p>
                ) }

                <form onSubmit={ handleSubmit } className="wcaba-modal__form" noValidate>
                    <div className="wcaba-modal__grid">

                        { /* Address label */ }
                        <div className="wcaba-modal__row wcaba-modal__row--full">
                            <label className="wcaba-modal__label" htmlFor="wcaba-modal-address_label">
                                { i18n.addressLabel || 'Address Label' }
                                <span className="wcaba-modal__hint"> — { i18n.addressLabelHint || 'e.g. Home, Work' }</span>
                            </label>
                            <input
                                ref={ firstInputRef }
                                id="wcaba-modal-address_label"
                                type="text"
                                name="address_label"
                                value={ fields.address_label }
                                onChange={ handleChange }
                                className="wcaba-modal__input"
                                maxLength={ 50 }
                                placeholder="Home"
                            />
                        </div>

                        { /* First name */ }
                        <div className="wcaba-modal__row">
                            <label className="wcaba-modal__label" htmlFor="wcaba-modal-first_name">
                                { i18n.firstName || 'First Name' }
                                <span className="wcaba-modal__req" aria-hidden="true"> *</span>
                            </label>
                            <input
                                id="wcaba-modal-first_name"
                                type="text"
                                name="first_name"
                                maxLength={ 100 }
                                value={ fields.first_name }
                                onChange={ handleChange }
                                className="wcaba-modal__input"
                                required
                                autoComplete="given-name"
                            />
                        </div>

                        { /* Last name */ }
                        <div className="wcaba-modal__row">
                            <label className="wcaba-modal__label" htmlFor="wcaba-modal-last_name">
                                { i18n.lastName || 'Last Name' }
                                <span className="wcaba-modal__req" aria-hidden="true"> *</span>
                            </label>
                            <input
                                id="wcaba-modal-last_name"
                                type="text"
                                name="last_name"
                                maxLength={ 100 }
                                value={ fields.last_name }
                                onChange={ handleChange }
                                className="wcaba-modal__input"
                                required
                                autoComplete="family-name"
                            />
                        </div>

                        { /* Company */ }
                        <div className="wcaba-modal__row wcaba-modal__row--full">
                            <label className="wcaba-modal__label" htmlFor="wcaba-modal-company">{ i18n.company || 'Company' }</label>
                            <input
                                id="wcaba-modal-company"
                                type="text"
                                name="company"
                                maxLength={ 100 }
                                value={ fields.company }
                                onChange={ handleChange }
                                className="wcaba-modal__input"
                                autoComplete="organization"
                            />
                        </div>

                        { /* Street address */ }
                        <div className="wcaba-modal__row wcaba-modal__row--full">
                            <label className="wcaba-modal__label" htmlFor="wcaba-modal-address_1">
                                { i18n.address1 || 'Street Address' }
                                <span className="wcaba-modal__req" aria-hidden="true"> *</span>
                            </label>
                            <input
                                ref={ address1Ref }
                                id="wcaba-modal-address_1"
                                type="text"
                                name="address_1"
                                maxLength={ 150 }
                                value={ fields.address_1 }
                                onChange={ handleChange }
                                className="wcaba-modal__input"
                                required
                                autoComplete="address-line1"
                            />
                        </div>

                        { /* Address line 2 */ }
                        <div className="wcaba-modal__row wcaba-modal__row--full">
                            <label className="wcaba-modal__label" htmlFor="wcaba-modal-address_2">{ i18n.address2 || 'Apartment, suite, etc.' }</label>
                            <input
                                id="wcaba-modal-address_2"
                                type="text"
                                name="address_2"
                                maxLength={ 150 }
                                value={ fields.address_2 }
                                onChange={ handleChange }
                                className="wcaba-modal__input"
                                autoComplete="address-line2"
                            />
                        </div>

                        { /* Country */ }
                        <div className="wcaba-modal__row">
                            <label className="wcaba-modal__label" htmlFor="wcaba-modal-country">
                                { i18n.country || 'Country' }
                                <span className="wcaba-modal__req" aria-hidden="true"> *</span>
                            </label>
                            <select
                                id="wcaba-modal-country"
                                name="country"
                                value={ fields.country }
                                onChange={ handleChange }
                                className="wcaba-modal__input wcaba-modal__select"
                                required
                                autoComplete="country"
                            >
                                { /* A stored country the store no longer sells to would
                                    otherwise render as a blank select. */ }
                                { fields.country && ! countries[ fields.country ] && (
                                    <option key="__stored" value={ fields.country }>{ fields.country }</option>
                                ) }
                                { Object.entries( countries ).map( ( [ code, name ] ) => (
                                    <option key={ code } value={ code }>{ name }</option>
                                ) ) }
                            </select>
                        </div>

                        { /* State — select when sub-divisions exist, text otherwise */ }
                        <div className="wcaba-modal__row">
                            <label className="wcaba-modal__label" htmlFor="wcaba-modal-state">
                                { i18n.state || 'State / Province' }
                                { stateRequired && <span className="wcaba-modal__req" aria-hidden="true"> *</span> }
                            </label>
                            { stateOptions.length > 0 ? (
                                <select
                                    id="wcaba-modal-state"
                                    name="state"
                                    value={ fields.state }
                                    onChange={ handleChange }
                                    className="wcaba-modal__input wcaba-modal__select"
                                    required={ stateRequired }
                                    autoComplete="address-level1"
                                >
                                    <option value="">{ i18n.selectState || '— Select state —' }</option>
                                    { /* A stored state that is no longer listed (or was
                                        free text) would otherwise render blank. */ }
                                    { fields.state && ! statesForCountry[ fields.state ] && (
                                        <option key="__stored" value={ fields.state }>{ fields.state }</option>
                                    ) }
                                    { stateOptions.map( ( [ code, name ] ) => (
                                        <option key={ code } value={ code }>{ name }</option>
                                    ) ) }
                                </select>
                            ) : (
                                <input
                                    id="wcaba-modal-state"
                                    type="text"
                                    name="state"
                                    value={ fields.state }
                                    onChange={ handleChange }
                                    className="wcaba-modal__input"
                                    required={ stateRequired }
                                    autoComplete="address-level1"
                                />
                            ) }
                        </div>

                        { /* City */ }
                        <div className="wcaba-modal__row">
                            <label className="wcaba-modal__label" htmlFor="wcaba-modal-city">
                                { i18n.city || 'City' }
                                <span className="wcaba-modal__req" aria-hidden="true"> *</span>
                            </label>
                            <input
                                id="wcaba-modal-city"
                                type="text"
                                name="city"
                                maxLength={ 100 }
                                value={ fields.city }
                                onChange={ handleChange }
                                className="wcaba-modal__input"
                                required
                                autoComplete="address-level2"
                            />
                        </div>

                        { /* Postcode */ }
                        <div className="wcaba-modal__row">
                            <label className="wcaba-modal__label" htmlFor="wcaba-modal-postcode">
                                { i18n.postcode || 'Postcode / ZIP' }
                                { postcodeRequired && <span className="wcaba-modal__req" aria-hidden="true"> *</span> }
                            </label>
                            <input
                                id="wcaba-modal-postcode"
                                type="text"
                                name="postcode"
                                maxLength={ 20 }
                                value={ fields.postcode }
                                onChange={ handleChange }
                                className="wcaba-modal__input"
                                required={ postcodeRequired }
                                autoComplete="postal-code"
                            />
                        </div>

                        { /* Phone */ }
                        <div className="wcaba-modal__row">
                            <label className="wcaba-modal__label" htmlFor="wcaba-modal-phone">
                                { i18n.phone || 'Phone' }
                                { phoneRequired && <span className="wcaba-modal__req" aria-hidden="true"> *</span> }
                            </label>
                            <input
                                id="wcaba-modal-phone"
                                type="tel"
                                name="phone"
                                maxLength={ 30 }
                                value={ fields.phone }
                                onChange={ handleChange }
                                className="wcaba-modal__input"
                                required={ phoneRequired }
                                autoComplete="tel"
                            />
                        </div>

                        { /* Email — billing only */ }
                        { addressType === 'billing' && (
                            <div className="wcaba-modal__row">
                                <label className="wcaba-modal__label" htmlFor="wcaba-modal-email">{ i18n.email || 'Email' }</label>
                                <input
                                    id="wcaba-modal-email"
                                    type="email"
                                    name="email"
                                    maxLength={ 100 }
                                    value={ fields.email }
                                    onChange={ handleChange }
                                    className="wcaba-modal__input"
                                    autoComplete="email"
                                />
                            </div>
                        ) }

                        { /* Default checkboxes */ }
                        <div className="wcaba-modal__row wcaba-modal__row--full wcaba-modal__checkboxes">
                            <label className="wcaba-modal__checkbox-label">
                                <input
                                    type="checkbox"
                                    name="default_shipping"
                                    checked={ fields.default_shipping }
                                    onChange={ handleChange }
                                    className="wcaba-modal__checkbox"
                                />
                                { i18n.defaultShippingLabel || 'Use as default shipping address' }
                            </label>
                            <label className="wcaba-modal__checkbox-label">
                                <input
                                    type="checkbox"
                                    name="default_billing"
                                    checked={ fields.default_billing }
                                    onChange={ handleChange }
                                    className="wcaba-modal__checkbox"
                                />
                                { i18n.defaultBillingLabel || 'Use as default billing address' }
                            </label>
                        </div>

                    </div>{ /* .wcaba-modal__grid */ }

                    <div className="wcaba-modal__actions">
                        <button
                            type="submit"
                            className="wcaba-modal__btn wcaba-modal__btn--primary"
                            disabled={ saving }
                        >
                            { saving ? ( i18n.saving || 'Saving…' ) : ( i18n.save || 'Save Address' ) }
                        </button>
                        <button
                            type="button"
                            className="wcaba-modal__btn wcaba-modal__btn--ghost"
                            onClick={ onClose }
                        >
                            { i18n.cancel || 'Cancel' }
                        </button>
                    </div>

                </form>
            </div>{ /* .wcaba-modal */ }
        </div>
    );
}
