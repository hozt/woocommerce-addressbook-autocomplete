<?php
defined( 'ABSPATH' ) || exit; // dev script: only meaningful under WP-CLI, inert if requested over HTTP
/**
 * Tiny assertion helpers for the integration scripts (run via `wp eval-file`).
 */

$GLOBALS['wcaba_it'] = [ 'pass' => 0, 'fail' => 0 ];

function it_check( bool $ok, string $label, string $detail = '' ): void {
    $GLOBALS['wcaba_it'][ $ok ? 'pass' : 'fail' ]++;
    echo ( $ok ? '  ok   ' : '  FAIL ' ) . $label . ( ! $ok && $detail ? "  -> $detail" : '' ) . "\n";
}

function it_same( $expected, $actual, string $label ): void {
    it_check( $expected === $actual, $label, 'expected ' . var_export( $expected, true ) . ', got ' . var_export( $actual, true ) );
}

function it_finish(): void {
    $r = $GLOBALS['wcaba_it'];
    echo "  {$r['pass']} passed, {$r['fail']} failed\n";
    if ( $r['fail'] ) {
        exit( 1 );
    }
}

/** Perform a REST request as the current user. */
function it_rest( string $method, string $path, array $body = [] ): WP_REST_Response {
    $req = new WP_REST_Request( $method, '/wc-address-book/v1' . $path );
    $req->set_header( 'content-type', 'application/json' );
    $req->set_body( wp_json_encode( $body ) );
    return rest_do_request( $req );
}

/** A valid US address; override fields as needed. */
function it_addr( array $over = [] ): array {
    return array_merge( [
        'first_name' => 'IT', 'last_name' => 'Test', 'address_1' => '1 Main St', 'city' => 'Baltimore',
        'state' => 'MD', 'postcode' => '21201', 'country' => 'US', 'phone' => '4105550100',
    ], $over );
}

/** Drop caches so the next read hits the database. */
function it_flush( int $uid ): void {
    wp_cache_delete( $uid, 'user_meta' );
    clean_user_cache( $uid );
}
