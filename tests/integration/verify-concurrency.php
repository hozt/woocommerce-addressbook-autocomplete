<?php
defined( 'ABSPATH' ) || exit; // dev script: only meaningful under WP-CLI, inert if requested over HTTP
/** wp eval-file verify-concurrency.php <user_id> <workers> <per>: every concurrent add must have survived. */
require __DIR__ . '/_assert.php';
$uid = (int) $args[0];
$w   = (int) $args[1];
$per = (int) $args[2];
it_flush( $uid );
$entries = WCABA_Address_Book::instance()->get_entries( $uid );
$labels  = array_column( $entries, 'address_label' );
$expect  = [];
for ( $a = 1; $a <= $w; $a++ ) {
    for ( $b = 1; $b <= $per; $b++ ) {
        $expect[] = "w{$a}n{$b}";
    }
}
it_same( $w * $per, count( $entries ), "all $w x $per concurrent adds survived (no lost updates)" );
it_check( ! array_diff( $expect, $labels ), 'every expected entry is present', implode( ',', array_diff( $expect, $labels ) ) );
it_same( count( $entries ), count( array_unique( array_keys( $entries ) ) ), 'address ids are unique' );
global $wpdb;
it_same( '1', (string) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$wpdb->usermeta} WHERE user_id=%d AND meta_key=%s", $uid, WCABA_Address_Book::META_KEY ) ), 'still a single meta row' );
it_same( '1', (string) $wpdb->get_var( "SELECT IS_FREE_LOCK('wcaba_addrbook_$uid')" ), 'advisory lock released' );
it_finish();
