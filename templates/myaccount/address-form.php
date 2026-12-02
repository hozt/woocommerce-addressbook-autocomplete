<?php
/**
 * My Account — Address add/edit form template.
 *
 * This template is included inside the hidden `#wcaba-form-wrapper` div.
 * The JS controller populates the fields when editing an existing address.
 *
 * Variables available:
 *   @var array{address_id: int, fields: array<string, mixed>}|null $submitted Last submitted input after a failed save.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

defined( 'ABSPATH' ) || exit;

$submitted    = $submitted ?? null;
$submitted_id = (int) ( $submitted['address_id'] ?? 0 );
?>

<form
    id="wcaba-address-form"
    method="post"
    action="<?php echo esc_url( wc_get_account_endpoint_url( 'address-book' ) ); ?>"
    class="wcaba-form"
    novalidate
>
    <!-- Hidden fields -->
    <input type="hidden" name="wcaba_action" value="save_address">
    <input type="hidden" name="address_id"   value="" id="wcaba-address-id">
    <!--
        The nonce uses a UNIQUE id: each delete card also renders a <input name="_nonce">
        (via wp_nonce_field), which would otherwise make getElementById('_nonce') collide
        with the first delete nonce and leave this one stale — causing "Security check failed".

        After a failed edit-submit the value is that edit's per-ID nonce (so the
        corrected form resubmits as an update); data-add-nonce always carries the
        pristine add nonce so the JS reset logic can restore it.
    -->
    <input
        type="hidden"
        name="_nonce"
        id="wcaba-address-form-nonce"
        value="<?php echo esc_attr( wp_create_nonce( $submitted_id > 0 ? 'wcaba_save_address_' . $submitted_id : 'wcaba_save_address' ) ); ?>"
        data-add-nonce="<?php echo esc_attr( wp_create_nonce( 'wcaba_save_address' ) ); ?>"
    >

    <div class="wcaba-form__grid">

        <!-- Address label -->
        <div class="wcaba-form__row wcaba-form__row--full">
            <label for="wcaba-field-address_label" class="wcaba-form__label">
                <?php esc_html_e( 'Address Label', 'woocommerce-addressbook-autocomplete' ); ?>
                <span class="wcaba-form__hint"><?php esc_html_e( 'e.g. Home, Work', 'woocommerce-addressbook-autocomplete' ); ?></span>
            </label>
            <input
                type="text"
                id="wcaba-field-address_label"
                name="address_label"
                class="wcaba-form__input"
                maxlength="50"
                placeholder="<?php esc_attr_e( 'Home', 'woocommerce-addressbook-autocomplete' ); ?>"
            >
        </div>

        <!-- First name -->
        <div class="wcaba-form__row">
            <label for="wcaba-field-first_name" class="wcaba-form__label">
                <?php esc_html_e( 'First Name', 'woocommerce-addressbook-autocomplete' ); ?>
                <span class="wcaba-form__required" aria-hidden="true">*</span>
            </label>
            <input
                type="text"
                id="wcaba-field-first_name"
                name="first_name"
                maxlength="100"
                class="wcaba-form__input"
                required
                autocomplete="given-name"
            >
        </div>

        <!-- Last name -->
        <div class="wcaba-form__row">
            <label for="wcaba-field-last_name" class="wcaba-form__label">
                <?php esc_html_e( 'Last Name', 'woocommerce-addressbook-autocomplete' ); ?>
                <span class="wcaba-form__required" aria-hidden="true">*</span>
            </label>
            <input
                type="text"
                id="wcaba-field-last_name"
                name="last_name"
                maxlength="100"
                class="wcaba-form__input"
                required
                autocomplete="family-name"
            >
        </div>

        <!-- Company -->
        <div class="wcaba-form__row wcaba-form__row--full">
            <label for="wcaba-field-company" class="wcaba-form__label">
                <?php esc_html_e( 'Company', 'woocommerce-addressbook-autocomplete' ); ?>
            </label>
            <input
                type="text"
                id="wcaba-field-company"
                name="company"
                maxlength="100"
                class="wcaba-form__input"
                autocomplete="organization"
            >
        </div>

        <!-- Address line 1 (with Places autocomplete) -->
        <div class="wcaba-form__row wcaba-form__row--full">
            <label for="wcaba-field-address_1" class="wcaba-form__label">
                <?php esc_html_e( 'Street Address', 'woocommerce-addressbook-autocomplete' ); ?>
                <span class="wcaba-form__required" aria-hidden="true">*</span>
            </label>
            <input
                type="text"
                id="wcaba-field-address_1"
                name="address_1"
                maxlength="150"
                class="wcaba-form__input"
                required
                autocomplete="off"
                placeholder="<?php esc_attr_e( 'Start typing your address…', 'woocommerce-addressbook-autocomplete' ); ?>"
            >
        </div>

        <!-- Address line 2 -->
        <div class="wcaba-form__row wcaba-form__row--full">
            <label for="wcaba-field-address_2" class="wcaba-form__label">
                <?php esc_html_e( 'Apartment, suite, etc.', 'woocommerce-addressbook-autocomplete' ); ?>
            </label>
            <input
                type="text"
                id="wcaba-field-address_2"
                name="address_2"
                maxlength="150"
                class="wcaba-form__input"
                autocomplete="address-line2"
            >
        </div>

        <!-- City -->
        <div class="wcaba-form__row">
            <label for="wcaba-field-city" class="wcaba-form__label">
                <?php esc_html_e( 'City', 'woocommerce-addressbook-autocomplete' ); ?>
                <span class="wcaba-form__required" aria-hidden="true">*</span>
            </label>
            <input
                type="text"
                id="wcaba-field-city"
                name="city"
                maxlength="100"
                class="wcaba-form__input"
                required
                autocomplete="address-level2"
            >
        </div>

        <!-- Country -->
        <?php
        // Match checkout: only countries the store sells to.
        $countries    = WC()->countries->get_allowed_countries();
        $base_country = WC()->countries->get_base_country();
        ?>
        <div class="wcaba-form__row">
            <label for="wcaba-field-country" class="wcaba-form__label">
                <?php esc_html_e( 'Country', 'woocommerce-addressbook-autocomplete' ); ?>
                <span class="wcaba-form__required" aria-hidden="true">*</span>
            </label>
            <select
                id="wcaba-field-country"
                name="country"
                class="wcaba-form__input"
                required
                autocomplete="country"
            >
                <?php foreach ( $countries as $code => $name ) : ?>
                    <option value="<?php echo esc_attr( $code ); ?>"
                        <?php selected( $code, $base_country ); ?>>
                        <?php echo esc_html( $name ); ?>
                    </option>
                <?php endforeach; ?>
            </select>
        </div>

        <!-- State / Province -->
        <div class="wcaba-form__row">
            <label for="wcaba-field-state" class="wcaba-form__label">
                <?php esc_html_e( 'State / Province', 'woocommerce-addressbook-autocomplete' ); ?>
                <span class="wcaba-form__required" aria-hidden="true">*</span>
            </label>
            <div id="wcaba-state-wrapper">
                <?php /* JS replaces this with a <select> or styled <input>. */ ?>
                <input
                    type="text"
                    id="wcaba-field-state"
                    name="state"
                    class="wcaba-form__input"
                    autocomplete="address-level1"
                >
            </div>
        </div>

        <!-- Postcode / ZIP -->
        <div class="wcaba-form__row">
            <label for="wcaba-field-postcode" class="wcaba-form__label">
                <?php esc_html_e( 'Postcode / ZIP', 'woocommerce-addressbook-autocomplete' ); ?>
                <span class="wcaba-form__required" aria-hidden="true">*</span>
            </label>
            <input
                type="text"
                id="wcaba-field-postcode"
                name="postcode"
                maxlength="20"
                class="wcaba-form__input"
                required
                autocomplete="postal-code"
            >
        </div>

        <!-- Phone -->
        <div class="wcaba-form__row">
            <label for="wcaba-field-phone" class="wcaba-form__label">
                <?php esc_html_e( 'Phone', 'woocommerce-addressbook-autocomplete' ); ?>
                <span class="wcaba-form__required" aria-hidden="true">*</span>
            </label>
            <input
                type="tel"
                id="wcaba-field-phone"
                name="phone"
                maxlength="30"
                class="wcaba-form__input"
                required
                autocomplete="tel"
            >
        </div>

        <!-- Email -->
        <div class="wcaba-form__row wcaba-form__row--full">
            <label for="wcaba-field-email" class="wcaba-form__label">
                <?php esc_html_e( 'Email', 'woocommerce-addressbook-autocomplete' ); ?>
            </label>
            <input
                type="email"
                id="wcaba-field-email"
                name="email"
                maxlength="100"
                class="wcaba-form__input"
                autocomplete="email"
            >
        </div>

        <!-- Default flags -->
        <div class="wcaba-form__row wcaba-form__row--full wcaba-form__checkboxes">
            <label class="wcaba-form__checkbox-label">
                <input
                    type="checkbox"
                    id="wcaba-field-default_shipping"
                    name="default_shipping"
                    value="1"
                    class="wcaba-form__checkbox"
                >
                <?php esc_html_e( 'Use as default shipping address', 'woocommerce-addressbook-autocomplete' ); ?>
            </label>

            <label class="wcaba-form__checkbox-label">
                <input
                    type="checkbox"
                    id="wcaba-field-default_billing"
                    name="default_billing"
                    value="1"
                    class="wcaba-form__checkbox"
                >
                <?php esc_html_e( 'Use as default billing address', 'woocommerce-addressbook-autocomplete' ); ?>
            </label>
        </div>

    </div><!-- .wcaba-form__grid -->

    <!-- Form actions -->
    <div class="wcaba-form__actions">
        <button type="submit" class="button wcaba-btn wcaba-btn--primary">
            <?php esc_html_e( 'Save Address', 'woocommerce-addressbook-autocomplete' ); ?>
        </button>
        <button type="button" id="wcaba-cancel-btn" class="button wcaba-btn wcaba-btn--ghost">
            <?php esc_html_e( 'Cancel', 'woocommerce-addressbook-autocomplete' ); ?>
        </button>
    </div>

</form>
