<?php
defined( 'ABSPATH' ) || exit; // dev script: only meaningful under WP-CLI, inert if requested over HTTP
/** wp eval-file worker.php <user_id> <worker> <count>: add <count> addresses for the user. */
$uid = (int) $args[0];
$w   = (int) $args[1];
$n   = (int) $args[2];
$book = WCABA_Address_Book::instance();
for ( $i = 1; $i <= $n; $i++ ) {
    $entry = $book->add_entry( [
        'first_name' => 'W' . $w, 'last_name' => 'N' . $i, 'address_1' => "$w-$i Main St", 'city' => 'Baltimore',
        'state' => 'MD', 'postcode' => '21201', 'country' => 'US', 'phone' => '1', 'address_label' => "w{$w}n{$i}",
    ], $uid );
    if ( false === $entry ) {
        fwrite( STDERR, "worker $w add $i returned false\n" );
        exit( 1 );
    }
}
