/**
 * AddressBookSelector component.
 *
 * Renders a horizontal scrollable row of saved address cards for billing or
 * shipping. Selecting a card dispatches the address into the WooCommerce cart
 * store so the checkout block form fields update automatically.
 *
 * Each card has an edit button that opens AddressModal in-page; saving via
 * the REST API updates the card list without a page reload.
 *
 * @module AddressBookSelector
 */

import { useState, useCallback, useEffect, useRef } from '@wordpress/element';
import { dispatch, select, subscribe } from '@wordpress/data';
import AddressModal from './AddressModal';
import { formatAddress, entryToCustomerData, applyModalSave, addressMatchesCart, getCartAddress } from './helpers';

// ---------------------------------------------------------------------------
// Inline SVG icons
// ---------------------------------------------------------------------------

const CheckIcon = () => (
    <svg
        className="wcaba-card__check"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 20 20"
        fill="currentColor"
        aria-hidden="true"
        width="18"
        height="18"
    >
        <circle cx="10" cy="10" r="10" className="wcaba-card__check-bg" />
        <path
            fillRule="evenodd"
            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
            clipRule="evenodd"
            className="wcaba-card__check-mark"
        />
    </svg>
);

const PlusIcon = () => (
    <svg
        className="wcaba-card-new__icon"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        width="28"
        height="28"
    >
        <line x1="12" y1="5" x2="12" y2="19" />
        <line x1="5"  y1="12" x2="19" y2="12" />
    </svg>
);

const PencilIcon = () => (
    <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        width="13"
        height="13"
    >
        <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>
        <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/>
    </svg>
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Fields required for a placable address, regardless of country.
 *
 * phone is deliberately NOT listed here: phone is enforced at the checkout field
 * level via the shop's checkout settings, so the plugin must not additionally
 * flag a legacy address that lacks one.
 */
const ALWAYS_REQUIRED = [ 'first_name', 'last_name', 'address_1', 'city', 'country' ];

/**
 * Read whether a given address field is required for a country.
 *
 * Mirrors WooCommerce's per-country locale (`WC()->countries->get_country_locale()`)
 * so we never block an address WC would accept (e.g. a country that doesn't use
 * postcodes) and never let a genuinely required field slip through.
 *
 * @param {string}  country     ISO 2-letter country code.
 * @param {string}  field       Field key, e.g. 'postcode'.
 * @param {Object}  params      wp_localize_script data.
 * @param {boolean} defaultVal  Assumed requirement when the locale is silent.
 * @return {boolean}
 */
function isFieldRequired( country, field, params, defaultVal ) {
    const req = params.locale?.[ country ]?.[ field ]?.required;
    return typeof req === 'boolean' ? req : defaultVal;
}

/**
 * In-memory address list + selection per address type, kept in module scope so it
 * survives WC re-renders that discard our mount div (e.g. right after an address
 * edit). A remount restores the latest list/selection instead of resetting to the
 * page-load server snapshot. Reset whenever the params source array changes.
 *
 * @type {Record<string, { sourceRef: Object[], addresses: Object[], selectedId: string|null }>}
 */
const stateCache = {};

/**
 * Returns true if the entry is missing any required address field for its country.
 *
 * @param {Object} entry
 * @param {Object} params
 * @return {boolean}
 */
function isIncomplete( entry, params = {} ) {
    const country = entry.country;

    if ( ALWAYS_REQUIRED.some( ( key ) => ! entry[ key ]?.trim() ) ) {
        return true;
    }

    // Postcode is only a hard requirement for countries that use them.
    if ( isFieldRequired( country, 'postcode', params, true ) && ! entry.postcode?.trim() ) {
        return true;
    }

    // State is required for countries that define subdivisions (or that declare it
    // required in their locale), never for those that don't.
    const states = params.states?.[ country ];
    const hasStateOptions = !!( states && Object.keys( states ).length > 0 );
    const stateHidden = !! params.locale?.[ country ]?.state?.hidden;
    if ( ! stateHidden && isFieldRequired( country, 'state', params, hasStateOptions ) && ! entry.state?.trim() ) {
        return true;
    }

    return false;
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

/**
 * @param {Object}               props
 * @param {'billing'|'shipping'} props.addressType
 * @param {Object}               props.params     wp_localize_script data.
 */
export default function AddressBookSelector( { addressType, params } ) {
    const initialAddresses = params.addresses || [];
    const i18n             = params.i18n      || {};

    // Restore live state if we have just remounted after a WC re-render (same
    // source array reference); otherwise start fresh from the page-load snapshot.
    const cache = stateCache[ addressType ];
    const cacheIsCurrent = cache && cache.sourceRef === initialAddresses;
    // Only restore a cache that plausibly belongs to this page's address set (same
    // source reference AND at least one shared address id) so a stale/foreign entry
    // is never replayed. An empty source list is always safe to restore.
    const cacheSharesSource =
        cacheIsCurrent &&
        ( initialAddresses.length === 0 ||
          cache.addresses.some( ( a ) =>
              initialAddresses.some( ( p ) => String( p.address_id ) === String( a.address_id ) )
          ) );
    const hasValidCache = cacheSharesSource;

    // Determine which saved address (if any) to auto-select on load.
    //
    // Auto-selecting an *incomplete* address is harmful: it collapses the native
    // form and raises a hidden validation error, so an easily-missed amber banner
    // becomes the only route to placing the order. So neither the explicit
    // account default nor the shipping fallback is honoured unless the entry is
    // actually complete for its country — otherwise we select nothing and let
    // WC's own form (and validation) take over. Legacy imports frequently lack a
    // postcode / state / name, which is exactly when this matters.
    const defaultIdKey  = `default_${ addressType }_id`;
    const rawExplicitId = params[ defaultIdKey ] ? String( params[ defaultIdKey ] ) : null;
    const explicitEntry = rawExplicitId
        ? initialAddresses.find( ( a ) => String( a.address_id ) === rawExplicitId )
        : null;
    const explicitId = explicitEntry && ! isIncomplete( explicitEntry, params )
        ? rawExplicitId
        : null;

    // Shipping fallback when there is no usable explicit default: the first
    // address that is complete. Billing stays unselected — "same as shipping"
    // covers it.
    const firstCompleteEntry = initialAddresses.find( ( a ) => ! isIncomplete( a, params ) );
    const firstCompleteId    = firstCompleteEntry ? String( firstCompleteEntry.address_id ) : null;
    const defaultId = explicitId ?? ( addressType === 'shipping' ? firstCompleteId : null );

    // Addresses live in state so adding/editing updates cards without reload.
    const [ addresses, setAddresses ] = useState( () =>
        hasValidCache ? cache.addresses : initialAddresses
    );

    const [ selectedId, setSelectedId ] = useState( () => {
        if ( hasValidCache && cache.addresses.some( ( a ) => String( a.address_id ) === String( cache.selectedId ) ) ) {
            return String( cache.selectedId );
        }
        return defaultId;
    } );

    const [ error,      setError      ] = useState( null );

    // Keep the cache in sync so a remount after WC re-render restores this state.
    useEffect( () => {
        stateCache[ addressType ] = { sourceRef: initialAddresses, addresses, selectedId };
    }, [ addresses, selectedId, addressType, initialAddresses ] );

    // Modal state: null = closed, otherwise { mode, entry }
    const [ modal, setModal ] = useState( null );

    // Debounce timer for updateCustomerData server syncs.
    const syncTimerRef = useRef( null );

    // Serialises updateCustomerData calls so an older in-flight response can never
    // overwrite a newer one (which would revert the address and re-block the order).
    const syncPromiseRef = useRef( Promise.resolve() );

    // Clear a pending debounced server sync on unmount (WC re-renders discard
    // our mount div) so it can't fire after the component is gone.
    useEffect( () => () => clearTimeout( syncTimerRef.current ), [] );

    // Derived from current selection — computed once here so both render and the
    // form-collapse effect can use the same values without stale closures.
    const selectedEntry        = selectedId ? addresses.find( ( a ) => String( a.address_id ) === selectedId ) : null;
    const selectedIsIncomplete = selectedEntry ? isIncomplete( selectedEntry, params ) : false;


    // Serialised server sync: calls updateCustomerData one at a time so an older
    // in-flight response can never overwrite the newest address selection.
    const syncCustomerData = useCallback( ( customerData ) => {
        const store = dispatch( 'wc/store/cart' );
        if ( ! store?.updateCustomerData ) return;
        const prev = syncPromiseRef.current;
        syncPromiseRef.current = Promise.resolve( prev )
            .then( () => store.updateCustomerData( customerData ) )
            .catch( () => {} );
    }, [] );

    // Apply an address to the WC block checkout form fields.
    //
    // Two-step dispatch:
    //   1. setShipping/BillingAddress  — a plain (optimistic) action that updates
    //      the local cart store synchronously so controlled inputs re-render at
    //      once. Guarded: if WC renames/removes it we simply skip to step 2.
    //   2. updateCustomerData          — async REST call that pushes the address
    //      to the server and returns updated shipping rates. Serialised via
    //      syncCustomerData so a stale response can never revert a newer one.
    //      Debounced 400ms unless "immediate" is set (mount apply and Google
    //      Places, both explicit user-intent actions).
    //
    // If neither the optimistic action nor updateCustomerData is available we set
    // a visible error rather than failing silently.
    const applyCustomerData = useCallback(
        ( customerData, { immediate = false } = {} ) => {
            const isShipping = addressType === 'shipping';
            const payload    = isShipping
                ? customerData.shipping_address
                : customerData.billing_address;

            if ( ! payload ) {
                return;
            }

            const store = dispatch( 'wc/store/cart' );

            if ( ! store ) {
                setError( i18n.errorApplying || 'Could not apply address.' );
                return;
            }

            // With "Use same address for billing" on, WooCommerce's own address form
            // copies every shipping change to billing. We bypass that form (raw store
            // actions), so do the copy ourselves; otherwise the order would ship to the
            // chosen address but be billed to whatever billing address was there before.
            const mirrorToBilling =
                isShipping && select( 'wc/store/checkout' )?.getUseShippingAsBilling?.() === true;
            const syncData = mirrorToBilling
                ? { ...customerData, billing_address: payload }
                : customerData;

            try {
                // Step 1: optimistic local update — form fields re-render immediately.
                const setter = isShipping ? store.setShippingAddress : store.setBillingAddress;
                if ( typeof setter === 'function' ) {
                    setter( payload );
                }
                if ( mirrorToBilling && typeof store.setBillingAddress === 'function' ) {
                    store.setBillingAddress( payload );
                }

                // Step 2: server sync — recalculates shipping rates.
                const hasSync = typeof store.updateCustomerData === 'function';
                if ( hasSync ) {
                    clearTimeout( syncTimerRef.current );
                    if ( immediate ) {
                        syncCustomerData( syncData );
                    } else {
                        syncTimerRef.current = setTimeout( () => syncCustomerData( syncData ), 400 );
                    }
                } else if ( typeof setter !== 'function' && ! hasSync ) {
                    // Neither path is available — surface it instead of silently no-opping.
                    setError( i18n.errorApplying || 'Could not apply address.' );
                    return;
                }

                setError( null );
            } catch ( err ) {
                setError( i18n.errorApplying || 'Could not apply address.' );
                console.error( '[wcaba] address apply failed:', err );
            }
        },
        [ addressType, i18n, syncCustomerData ]
    );

    const handleSelect = useCallback(
        ( entry ) => {
            const entryId = String( entry.address_id );

            if ( entryId === selectedId ) {
                // Deselect: reveal the native WC form (already populated with the
                // applied address) so the customer can edit or add to it. We do NOT
                // blank the address — an accidental second click must never wipe
                // what the customer filled. The form-collapse effect re-opens the
                // fields once selectedId is null.
                setSelectedId( null );
                return;
            }

            setSelectedId( entryId );
            applyCustomerData( entryToCustomerData( entry, addressType ) );
        },
        [ selectedId, addressType, applyCustomerData ]
    );

    // Sync initially-selected card into cart on first render.
    //
    // Subscribes to the wc/store/cart store and applies the default address as
    // soon as WC signals its initial data fetch is complete. This avoids the
    // fixed-delay approach (which could apply before WC hydrates, or wait
    // longer than necessary).
    //
    // When WC loads with no address of its own we also push the address to the
    // server (not just an optimistic local set) so shipping rates are
    // calculated on load. Without that the customer sees "no shipping options
    // for this address" until they manually pick a card.
    useEffect( () => {
        if ( ! defaultId ) return;
        const entry = initialAddresses.find( ( a ) => String( a.address_id ) === defaultId );
        if ( ! entry ) return;

        let applied     = false;
        let unsubscribe = () => {};

        const tryApply = () => {
            if ( applied ) return;

            const cartStore = select( 'wc/store/cart' );

            // hasFinishedResolution signals when WC's initial cart fetch is done.
            // If it returns false the store is still loading — wait for the next
            // subscribe notification. If the method is unavailable (older WC),
            // undefined !== false so we proceed immediately.
            if ( cartStore?.hasFinishedResolution?.( 'getCartData' ) === false ) return;

            applied = true;
            unsubscribe();

            // Only apply the default if WC hasn't already hydrated address data
            // from session (e.g. the customer used a custom address on a prior visit).
            const cartData = cartStore?.getCustomerData?.();
            const existing = getCartAddress( cartData, addressType );

            if ( ! ( existing?.address_1 || existing?.city || existing?.postcode ) ) {
                // immediate: skip the 400ms debounce so rates recalc on first paint.
                applyCustomerData( entryToCustomerData( entry, addressType ), { immediate: true } );
            } else if ( ! hasValidCache ) {
                // WC already holds an address (session / last order) and we are
                // deliberately not overwriting it. The default card was optimistically
                // selected (which hides the native form), so reconcile it with what
                // the order will really use: select the saved card that IS that
                // address, otherwise select nothing so the native form shows it.
                // (Skipped on a remount, which must keep the customer's own selection.)
                const match = initialAddresses.find(
                    ( a ) => addressMatchesCart( a, existing ) && ! isIncomplete( a, params )
                );
                setSelectedId( match ? String( match.address_id ) : null );
            }
        };

        // Attempt immediately — store may already be resolved on re-renders.
        tryApply();

        // Subscribe to catch the moment WC finishes hydrating if not yet resolved.
        if ( ! applied ) {
            unsubscribe = subscribe( tryApply, 'wc/store/cart' );
        }

        return () => {
            applied = true;
            unsubscribe();
        };
    }, [] ); // eslint-disable-line react-hooks/exhaustive-deps

    // Tell index.js which card is selected so it knows whether to intercept
    // WC's "Edit" button click.
    useEffect( () => {
        document.dispatchEvent(
            new CustomEvent( 'wcaba:selection-change', {
                detail: { addressType, selectedId },
            } )
        );
    }, [ selectedId, addressType ] );

    // Hide WC's native address form fields whenever a card is selected.
    // The mount div is prepended inside .wc-block-components-checkout-step__content;
    // toggling a class on that parent lets CSS hide the sibling WC form elements.
    //
    // An incomplete selected card is prevented from being placed (see the
    // validation effect below) and is fixed through the modal's "Edit Address"
    // flow — so we keep the native form collapsed for a consistent experience.
    useEffect( () => {
        const mount = document.getElementById( `wcaba-${ addressType }-mount` );
        const parent = mount?.parentElement;
        if ( ! parent ) return;

        parent.classList.toggle( 'wcaba-form-hidden', !! selectedId );

        return () => parent.classList.remove( 'wcaba-form-hidden' );
    }, [ selectedId, addressType ] );

    // Receive Google Places selections from index.js.
    // Reuses the same applyCustomerData path (optimistic set* + serialised server
    // sync); Places is an explicit user action so the sync is immediate.
    useEffect( () => {
        const handler = ( e ) => {
            if ( e.detail.addressType !== addressType ) return;
            const key = addressType === 'shipping' ? 'shipping_address' : 'billing_address';

            // Merge the Places fields onto the address WC currently holds so
            // first/last name, phone, address_2 etc. are not dropped by the
            // partial update (and any field Google omitted keeps its value).
            const current = select( 'wc/store/cart' )?.getCustomerData?.() || {};
            const merged  = { ...( getCartAddress( current, addressType ) || {} ), ...e.detail.addressData };

            applyCustomerData( { [ key ]: merged }, { immediate: true } );
        };
        document.addEventListener( 'wcaba:places-address', handler );
        return () => document.removeEventListener( 'wcaba:places-address', handler );
    }, [ addressType, applyCustomerData ] );

    // Sync address list when the sibling selector (billing ↔ shipping) saves an
    // address via its modal. The saved entry is added/updated in this list too so
    // the user can immediately select it for this address type without reloading.
    useEffect( () => {
        const handler = ( e ) => {
            if ( e.detail.sourceType === addressType ) return; // our own save — already handled
            setAddresses( ( prev ) => applyModalSave( prev, e.detail.saved ) );
        };
        document.addEventListener( 'wcaba:address-saved', handler );
        return () => document.removeEventListener( 'wcaba:address-saved', handler );
    }, [ addressType ] );

    // Open edit modal when index.js intercepts WC's "Edit" button.
    // Calling preventDefault() on the (cancelable) event tells the interceptor
    // we handled the click; if we can't (stale selection), the interceptor
    // falls through to WC's native Edit behaviour.
    useEffect( () => {
        const handler = ( e ) => {
            if ( e.detail.addressType !== addressType ) return;
            const entry = selectedId
                ? addresses.find( ( a ) => String( a.address_id ) === selectedId )
                : null;
            if ( entry ) {
                e.preventDefault();
                setModal( { mode: 'edit', entry } );
            }
        };
        document.addEventListener( 'wcaba:open-modal', handler );
        return () => document.removeEventListener( 'wcaba:open-modal', handler );
    }, [ addressType, selectedId, addresses ] );

    // Block placing the order while the selected address is incomplete.
    //
    // This is deterministic — the error is present for the whole time the card is
    // selected and removed the moment it becomes complete or is deselected — so
    // WooCommerce's checkout store keeps the "Place order" button disabled. We
    // drive it purely from our own accurate (country-aware) completeness check,
    // so we never block an address WC would accept, and never let a genuinely
    // incomplete address through.
    useEffect( () => {
        const key = `wcaba-${ addressType }-incomplete`;
        const validationDispatch = dispatch( 'wc/store/validation' );
        // Need both actions — never set an error we have no way to clear later.
        if ( ! validationDispatch?.setValidationErrors || ! validationDispatch?.clearValidationError ) return;

        if ( selectedIsIncomplete ) {
            validationDispatch.setValidationErrors( {
                [ key ]: {
                    message: i18n.incompleteAddressError || 'Review this address before completing your order.',
                    hidden: true, // our amber banner is the visible indicator
                },
            } );
        } else {
            validationDispatch.clearValidationError?.( key );
        }

        return () => validationDispatch.clearValidationError?.( key );
    }, [ selectedIsIncomplete, addressType, i18n.incompleteAddressError ] );

    // -----------------------------------------------------------------------
    // Modal handlers
    // -----------------------------------------------------------------------

    const openAddModal = useCallback( () => {
        setModal( { mode: 'add', entry: null } );
    }, [] );

    const openEditModal = useCallback( ( entry ) => {
        setModal( { mode: 'edit', entry } );
    }, [] );

    const closeModal = useCallback( () => {
        setModal( null );
    }, [] );

    /**
     * Called when the modal successfully saves an address via REST API.
     * Updates the card list and auto-applies the saved address to checkout.
     *
     * @param {Object} saved The saved entry returned by the REST API.
     */
    const handleModalSave = useCallback(
        ( saved ) => {
            const savedId = String( saved.address_id );

            setAddresses( ( prev ) => applyModalSave( prev, saved ) );

            // Select and apply the newly saved address.
            setSelectedId( savedId );
            applyCustomerData( entryToCustomerData( saved, addressType ) );

            // Notify the sibling selector (billing ↔ shipping) so it can add
            // this entry to its own list and let the user select it.
            document.dispatchEvent(
                new CustomEvent( 'wcaba:address-saved', {
                    detail: { saved, sourceType: addressType },
                } )
            );

            closeModal();
        },
        [ addressType, applyCustomerData, closeModal ]
    );

    if ( ! addresses.length ) {
        return (
            <>
                <div className="wcaba-selector" role="region" aria-label={ i18n.selectAddress || 'Saved addresses' }>
                    <div className="wcaba-selector__footer">
                        <button
                            type="button"
                            className="wcaba-selector__add-btn"
                            onClick={ openAddModal }
                        >
                            <PlusIcon />
                            { i18n.addNew || 'Add new address' }
                        </button>
                    </div>
                </div>
                { modal && (
                    <AddressModal
                        mode={ modal.mode }
                        entry={ modal.entry }
                        addressType={ addressType }
                        params={ params }
                        onSave={ handleModalSave }
                        onClose={ closeModal }
                    />
                ) }
            </>
        );
    }

    return (
        <>
            <div className="wcaba-selector" role="region" aria-label={ i18n.selectAddress || 'Saved addresses' }>
                { error && (
                    <p className="wcaba-selector__error" role="alert">{ error }</p>
                ) }

                { selectedIsIncomplete && (
                    <p className="wcaba-selector__incomplete-error" role="alert">
                        { i18n.incompleteAddressError || 'Review this address before completing your order.' }
                        { ' ' }
                        <button
                            type="button"
                            className="wcaba-selector__incomplete-edit-link"
                            onClick={ () => openEditModal( selectedEntry ) }
                        >
                            { i18n.editAddress || 'Edit Address' }
                        </button>
                    </p>
                ) }

                <div className="wcaba-cards" role="list">
                    { addresses.map( ( entry ) => {
                        const entryId      = String( entry.address_id );
                        const isSelected   = entryId === selectedId;
                        const incomplete   = isIncomplete( entry, params );
                        const { line1, line2 } = formatAddress( entry );
                        const fullName     = [ entry.first_name, entry.last_name ].filter( Boolean ).join( ' ' );
                        const editLabel    = `${ i18n.editAddressAriaLabel || 'Edit this address' }: ${ [ fullName, line1 ].filter( Boolean ).join( ', ' ) }`;

                        return (
                            // The card is a list item; selecting is a real <button>
                            // (aria-pressed) holding the visible address, so its
                            // accessible name is exactly what is shown. The edit
                            // buttons are siblings of it, never nested inside it.
                            // Clicking anywhere on the card (padding included) selects
                            // too: the click handler is on the card and the edit
                            // buttons stop propagation.
                            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                            <div
                                key={ entryId }
                                role="listitem"
                                className={
                                    'wcaba-card' +
                                    ( isSelected   ? ' wcaba-card--selected'   : '' ) +
                                    ( incomplete   ? ' wcaba-card--incomplete' : '' )
                                }
                                onClick={ () => handleSelect( entry ) }
                            >
                                { /* Checkmark shown when selected */ }
                                { isSelected && <CheckIcon /> }

                                <button
                                    type="button"
                                    className="wcaba-card__select"
                                    aria-pressed={ isSelected }
                                >
                                    { entry.address_label && (
                                        <span className="wcaba-card__badge">
                                            { entry.address_label }
                                        </span>
                                    ) }

                                    { incomplete && (
                                        <span className="wcaba-card__incomplete-badge">
                                            { i18n.incomplete || 'Incomplete' }
                                        </span>
                                    ) }

                                    <span className="wcaba-card__name">{ fullName }</span>

                                    { entry.company && (
                                        <span className="wcaba-card__company">{ entry.company }</span>
                                    ) }

                                    { line1 && (
                                        <span className="wcaba-card__line">{ line1 }</span>
                                    ) }

                                    { line2 && (
                                        <span className="wcaba-card__line">{ line2 }</span>
                                    ) }

                                    <span className="wcaba-card__flags">
                                        { !! entry.default_shipping && (
                                            <span className="wcaba-card__flag wcaba-card__flag--shipping">
                                                { i18n.defaultShipping || 'Default shipping' }
                                            </span>
                                        ) }
                                        { !! entry.default_billing && (
                                            <span className="wcaba-card__flag wcaba-card__flag--billing">
                                                { i18n.defaultBilling || 'Default billing' }
                                            </span>
                                        ) }
                                    </span>
                                </button>

                                { /* Pencil (top-right): on hover, and on keyboard focus */ }
                                { ! isSelected && (
                                    <button
                                        type="button"
                                        className="wcaba-card__edit-btn"
                                        onClick={ ( e ) => {
                                            e.stopPropagation();
                                            openEditModal( entry );
                                        } }
                                        aria-label={ editLabel }
                                    >
                                        <PencilIcon />
                                    </button>
                                ) }

                                { isSelected && (
                                    <button
                                        type="button"
                                        className="wcaba-card__edit-inline"
                                        onClick={ ( e ) => {
                                            e.stopPropagation();
                                            openEditModal( entry );
                                        } }
                                    >
                                        <PencilIcon />
                                        { i18n.editAddress || 'Edit Address' }
                                    </button>
                                ) }
                            </div>
                        );
                    } ) }

                </div>

                { /* Footer row — always visible, not inside the scroll container */ }
                <div className="wcaba-selector__footer">
                    <button
                        type="button"
                        className="wcaba-selector__add-btn"
                        onClick={ openAddModal }
                    >
                        <PlusIcon />
                        { i18n.addNew || 'Add new address' }
                    </button>
                </div>
            </div>

            { modal && (
                <AddressModal
                    mode={ modal.mode }
                    entry={ modal.entry }
                    addressType={ addressType }
                    params={ params }
                    onSave={ handleModalSave }
                    onClose={ closeModal }
                />
            ) }
        </>
    );
}
