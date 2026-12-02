<?php
/**
 * Guest checkout fallback for "Create an account" with an already-registered email.
 *
 * WooCommerce rejects the whole checkout when a guest ticks "Create an account"
 * with an email that already has an account ("An account is already registered
 * with …"), after the customer has filled in everything. Instead, when guest
 * checkout is allowed, account creation is switched off and the order goes
 * through as a plain guest order.
 *
 * The order is deliberately NOT attached to the existing account: anyone who
 * knows a customer's email could otherwise add orders to that account, and WC
 * copies an order's addresses onto its customer.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

defined( 'ABSPATH' ) || exit;

class WCABA_Guest_Account_Fallback {

    /** Order meta flag: the guest asked for an account their email already has. */
    const META_KEY = '_wcaba_existing_account_email';

    private static ?self $instance = null;

    private function __construct() {
        // Runs inside the Store API checkout POST after the cart is loaded (so
        // cart-based "account required" rules, e.g. subscriptions, are visible) and
        // before process_customer() creates the account. NR-020.
        add_action( 'woocommerce_store_api_checkout_update_order_from_request', [ $this, 'maybe_skip_account_creation' ], 10, 2 );
        add_action( 'woocommerce_before_thankyou', [ $this, 'render_thankyou_notice' ] );
    }

    public static function instance(): self {
        if ( null === self::$instance ) {
            self::$instance = new self();
        }
        return self::$instance;
    }

    /**
     * When a guest asks for an account their billing email already has, and the
     * store allows guest checkout, switch account creation off so the order goes
     * through as a guest, and flag the order for the thank-you notice.
     *
     * The flag is recomputed on every checkout POST: WC reuses the draft order
     * across attempts (e.g. after a declined card), so a flag from an earlier
     * attempt must not survive a later one with a different email. NR-021.
     *
     * @param \WC_Order        $order   Draft order being checked out.
     * @param \WP_REST_Request $request Checkout request.
     */
    public function maybe_skip_account_creation( $order, $request ): void {
        if ( ! $order instanceof \WC_Order || ! $request instanceof \WP_REST_Request || 'POST' !== $request->get_method() ) {
            return;
        }

        $downgrade = $this->should_downgrade( $request );

        if ( $downgrade ) {
            $request->set_param( 'create_account', false );
            $request->set_param( 'customer_password', '' );

            // Tell staff why this order isn't on the customer's account, once per
            // switch (a declined-card retry reuses the order and would repeat it).
            $already_flagged = 'yes' === $order->get_meta( self::META_KEY );
            $order->update_meta_data( self::META_KEY, 'yes' );
            if ( ! $already_flagged ) {
                $this->record( $order );
            }
        } else {
            $order->delete_meta_data( self::META_KEY );
        }
    }

    /**
     * Order note for staff and a log line for the store owner.
     *
     * The log carries the order number only: the email is personal data and is
     * already on the order.
     *
     * @param \WC_Order $order Draft order being checked out.
     */
    private function record( \WC_Order $order ): void {
        if ( $order->get_id() ) {
            $order->add_order_note(
                __( 'The customer asked to create an account, but one already exists for this email address, so checkout continued as a guest. This order is not linked to that account.', 'woocommerce-addressbook-autocomplete' )
            );
        }
        if ( function_exists( 'wc_get_logger' ) ) {
            wc_get_logger()->info(
                sprintf( 'Guest asked to create an account that already exists; checking out as a guest (order #%d).', $order->get_id() ),
                [ 'source' => 'wcaba' ]
            );
        }
    }

    /**
     * Whether this checkout request asks for an account that already exists and may proceed as a guest.
     *
     * @param \WP_REST_Request $request Checkout request.
     */
    private function should_downgrade( \WP_REST_Request $request ): bool {
        if ( is_user_logged_in() || ! filter_var( $request->get_param( 'create_account' ), FILTER_VALIDATE_BOOLEAN ) ) {
            return false;
        }

        // A store (or cart, e.g. a subscription) that requires an account keeps WC's
        // error: a guest order here would bypass that requirement.
        $checkout = function_exists( 'WC' ) ? WC()->checkout() : null;
        if ( ! $checkout || filter_var( $checkout->is_registration_required(), FILTER_VALIDATE_BOOLEAN ) ) {
            return false;
        }

        $billing = $request->get_param( 'billing_address' );
        $email   = is_array( $billing ) ? sanitize_email( (string) ( $billing['email'] ?? '' ) ) : '';

        return '' !== $email && false !== email_exists( $email );
    }

    /**
     * Thank-you page: tell a guest who asked for an account that they already have one.
     *
     * @param int $order_id Order ID.
     */
    public function render_thankyou_notice( $order_id ): void {
        if ( is_user_logged_in() ) {
            return;
        }
        $order = wc_get_order( $order_id );
        if ( ! $order || 'yes' !== $order->get_meta( self::META_KEY ) ) {
            return;
        }

        printf(
            '<div class="woocommerce-info wcaba-existing-account-notice">%s <a href="%s">%s</a></div>',
            esc_html__( 'You already have an account with this email address, so this order was placed as a guest.', 'woocommerce-addressbook-autocomplete' ),
            esc_url( wc_get_page_permalink( 'myaccount' ) ),
            esc_html__( 'Log in to keep track of your orders.', 'woocommerce-addressbook-autocomplete' )
        );
    }
}
