<?php
/**
 * PHPUnit bootstrap for WCABA unit tests.
 *
 * Defines lightweight stubs for every WordPress / WooCommerce global function
 * used by WCABA_Address_Book so the class can be loaded and exercised without
 * a full WordPress installation.
 *
 * Stub behaviour is controlled via $GLOBALS['_wcaba_test_stubs'], which each
 * test's setUp() resets to a known-good state.
 */

defined( 'ABSPATH' ) || define( 'ABSPATH', __DIR__ . '/../../' );

// ---------------------------------------------------------------------------
// WordPress function stubs
// ---------------------------------------------------------------------------

if ( ! function_exists( 'get_current_user_id' ) ) {
    function get_current_user_id(): int {
        return (int) ( $GLOBALS['_wcaba_test_stubs']['current_user_id'] ?? 0 );
    }
}

if ( ! function_exists( 'get_user_meta' ) ) {
    /**
     * Returns meta stored in $GLOBALS['_wcaba_test_stubs']['user_meta'][$user_id][$key].
     * When $single is true (the only mode WCABA uses), returns the value directly or
     * an empty string when not set — mirroring WordPress behaviour.
     */
    function get_user_meta( int $user_id, string $key, bool $single = false ): mixed {
        $meta = $GLOBALS['_wcaba_test_stubs']['user_meta'][ $user_id ][ $key ] ?? '';
        return $single ? $meta : [ $meta ];
    }
}

if ( ! function_exists( 'sanitize_text_field' ) ) {
    /**
     * Mirrors WordPress's sanitize_text_field: strips tags and trims whitespace.
     */
    function sanitize_text_field( string $str ): string {
        return trim( strip_tags( $str ) );
    }
}

if ( ! function_exists( 'sanitize_email' ) ) {
    /**
     * Mirrors WordPress's sanitize_email: strips characters that are not valid
     * in an e-mail address using PHP's FILTER_SANITIZE_EMAIL filter.
     */
    function sanitize_email( string $email ): string {
        return (string) filter_var( trim( $email ), FILTER_SANITIZE_EMAIL );
    }
}

if ( ! function_exists( 'apply_filters' ) ) {
    function apply_filters( string $tag, mixed $value, mixed ...$args ): mixed {
        // Tests can force a filter result via $GLOBALS['_wcaba_test_stubs']['filters'][ $tag ].
        $over = $GLOBALS['_wcaba_test_stubs']['filters'] ?? [];
        return array_key_exists( $tag, $over ) ? $over[ $tag ] : $value;
    }
}

if ( ! function_exists( 'wp_rand' ) ) {
    function wp_rand( int $min = 0, int $max = PHP_INT_MAX ): int {
        return random_int( $min, $max );
    }
}

if ( ! function_exists( 'maybe_serialize' ) ) {
    function maybe_serialize( mixed $data ): string {
        return is_string( $data ) ? $data : serialize( $data ); // phpcs:ignore
    }
}

if ( ! function_exists( 'is_serialized' ) ) {
    function is_serialized( mixed $data ): bool {
        if ( ! is_string( $data ) ) {
            return false;
        }
        $data = trim( $data );
        if ( 'N;' === $data ) {
            return true;
        }
        if ( ! preg_match( '/^([adObis]):/', $data, $m ) ) {
            return false;
        }
        return true;
    }
}

if ( ! function_exists( 'wp_cache_delete' ) ) {
    function wp_cache_delete( mixed $key, string $group = '' ): bool {
        return true;
    }
}

if ( ! function_exists( 'clean_user_cache' ) ) {
    function clean_user_cache( int $user_id ): void {
        // no-op in test context
    }
}

// ---------------------------------------------------------------------------
// Load the class under test
// ---------------------------------------------------------------------------

require_once __DIR__ . '/../../includes/class-wcaba-address-book.php';
