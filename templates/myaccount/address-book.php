<?php
/**
 * My Account — Address Book template.
 *
 * Variables available:
 *   @var array<int, array<string, mixed>>                    $addresses Address entries keyed by address_id.
 *   @var array{address_id: int, fields: array<string, mixed>}|null $submitted Last submitted input after a failed save, for repopulation.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

defined( 'ABSPATH' ) || exit;

// Ensure WooCommerce notices are displayed.
do_action( 'woocommerce_before_account_address_book' ); // phpcs:ignore WordPress.NamingConventions.ValidHookName.UseUnderscores
?>

<div class="wcaba-account">

    <!-- Page header -->
    <div class="wcaba-account__header">
        <h2 class="wcaba-account__title">
            <?php esc_html_e( 'Address Book', 'woocommerce-addressbook-autocomplete' ); ?>
        </h2>
        <button
            type="button"
            id="wcaba-add-new-btn"
            class="button wcaba-btn wcaba-btn--primary"
        >
            + <?php esc_html_e( 'Add New Address', 'woocommerce-addressbook-autocomplete' ); ?>
        </button>
    </div>

    <?php if ( empty( $addresses ) ) : ?>

        <p class="wcaba-account__empty">
            <?php esc_html_e( 'You have no saved addresses yet. Click "Add New Address" to get started.', 'woocommerce-addressbook-autocomplete' ); ?>
        </p>

    <?php else : ?>

        <?php $all_countries = WC()->countries->get_countries(); ?>
        <div class="wcaba-account-cards" role="list">
            <?php foreach ( $addresses as $entry ) :
                $id    = (int) $entry['address_id'];
                $name  = trim( ( $entry['first_name'] ?? '' ) . ' ' . ( $entry['last_name'] ?? '' ) );
                $label = sanitize_text_field( $entry['address_label'] ?? '' );
                ?>

                <div class="wcaba-account-card" role="listitem">

                    <?php if ( $label ) : ?>
                        <span class="wcaba-account-card__badge">
                            <?php echo esc_html( $label ); ?>
                        </span>
                    <?php endif; ?>

                    <div class="wcaba-account-card__flags">
                        <?php if ( ! empty( $entry['default_shipping'] ) ) : ?>
                            <span class="wcaba-account-card__flag wcaba-account-card__flag--shipping">
                                <?php esc_html_e( 'Default shipping', 'woocommerce-addressbook-autocomplete' ); ?>
                            </span>
                        <?php endif; ?>
                        <?php if ( ! empty( $entry['default_billing'] ) ) : ?>
                            <span class="wcaba-account-card__flag wcaba-account-card__flag--billing">
                                <?php esc_html_e( 'Default billing', 'woocommerce-addressbook-autocomplete' ); ?>
                            </span>
                        <?php endif; ?>
                    </div>

                    <p class="wcaba-account-card__name"><?php echo esc_html( $name ); ?></p>

                    <?php if ( ! empty( $entry['company'] ) ) : ?>
                        <p class="wcaba-account-card__company">
                            <?php echo esc_html( $entry['company'] ); ?>
                        </p>
                    <?php endif; ?>

                    <address class="wcaba-account-card__address">
                        <?php if ( ! empty( $entry['address_1'] ) ) : ?>
                            <?php echo esc_html( $entry['address_1'] ); ?><br>
                        <?php endif; ?>
                        <?php if ( ! empty( $entry['address_2'] ) ) : ?>
                            <?php echo esc_html( $entry['address_2'] ); ?><br>
                        <?php endif; ?>
                        <?php
                        $city_line = array_filter( [
                            $entry['city']     ?? '',
                            $entry['state']    ?? '',
                            $entry['postcode'] ?? '',
                        ] );
                        if ( $city_line ) :
                        ?>
                            <?php echo esc_html( implode( ', ', $city_line ) ); ?><br>
                        <?php endif; ?>
                        <?php if ( ! empty( $entry['country'] ) ) :
                            $country_name = $all_countries[ $entry['country'] ] ?? $entry['country'];
                        ?>
                            <?php echo esc_html( $country_name ); ?>
                        <?php endif; ?>
                    </address>

                    <?php if ( ! empty( $entry['phone'] ) ) : ?>
                        <p class="wcaba-account-card__phone">
                            <a href="tel:<?php echo esc_attr( $entry['phone'] ); ?>">
                                <?php echo esc_html( $entry['phone'] ); ?>
                            </a>
                        </p>
                    <?php endif; ?>

                    <div class="wcaba-account-card__actions">
                        <!-- Edit button: carries the full entry as JSON for JS to read -->
                        <button
                            type="button"
                            class="button wcaba-btn wcaba-btn--secondary"
                            data-wcaba-action="edit"
                            data-address="<?php echo esc_attr( wp_json_encode( $entry ) ?: '{}' ); ?>"
                            data-edit-nonce="<?php echo esc_attr( wp_create_nonce( 'wcaba_save_address_' . $id ) ); ?>"
                            aria-label="<?php
                                /* translators: %s: address name */
                                echo esc_attr( sprintf( __( 'Edit %s', 'woocommerce-addressbook-autocomplete' ), $name ) );
                            ?>"
                        >
                            <?php esc_html_e( 'Edit', 'woocommerce-addressbook-autocomplete' ); ?>
                        </button>

                        <!-- Delete via POST form (prevents GET-based CSRF) -->
                        <form
                            method="post"
                            class="wcaba-delete-form"
                            data-confirm="<?php echo esc_attr__( 'Are you sure you want to delete this address?', 'woocommerce-addressbook-autocomplete' ); ?>"
                        >
                            <input type="hidden" name="wcaba_action" value="delete_address">
                            <input type="hidden" name="address_id"   value="<?php echo esc_attr( (string) $id ); ?>">
                            <input
                                type="hidden"
                                name="_nonce"
                                id="wcaba-delete-nonce-<?php echo esc_attr( (string) $id ); ?>"
                                value="<?php echo esc_attr( wp_create_nonce( 'wcaba_delete_' . $id ) ); ?>"
                            >
                            <button
                                type="submit"
                                class="wcaba-btn wcaba-btn--danger"
                                aria-label="<?php
                                    /* translators: %s: address name */
                                    echo esc_attr( sprintf( __( 'Delete %s', 'woocommerce-addressbook-autocomplete' ), $name ) );
                                ?>"
                            >
                                <?php esc_html_e( 'Delete', 'woocommerce-addressbook-autocomplete' ); ?>
                            </button>
                        </form>
                    </div>

                </div><!-- .wcaba-account-card -->

            <?php endforeach; ?>
        </div><!-- .wcaba-account-cards -->

    <?php endif; ?>

    <!-- ------------------------------------------------------------------ -->
    <!-- Add / Edit form (shown/hidden by JS)                                -->
    <!-- ------------------------------------------------------------------ -->
    <?php $submitted = $submitted ?? null; ?>
    <div id="wcaba-form-wrapper"
        <?php if ( empty( $submitted ) ) : ?>
            style="display:none;" aria-hidden="true"
        <?php else : ?>
            data-submitted="<?php echo esc_attr( wp_json_encode( $submitted ) ?: '{}' ); ?>"
        <?php endif; ?>
    >
        <h3 id="wcaba-form-heading" class="wcaba-form__heading">
            <?php if ( ! empty( $submitted['address_id'] ) ) : ?>
                <?php esc_html_e( 'Edit Address', 'woocommerce-addressbook-autocomplete' ); ?>
            <?php else : ?>
                <?php esc_html_e( 'Add New Address', 'woocommerce-addressbook-autocomplete' ); ?>
            <?php endif; ?>
        </h3>

        <?php
        wc_get_template(
            'myaccount/address-form.php',
            [ 'submitted' => $submitted ],
            '',
            WCABA_PLUGIN_PATH . 'templates/'
        );
        ?>
    </div><!-- #wcaba-form-wrapper -->

</div><!-- .wcaba-account -->
