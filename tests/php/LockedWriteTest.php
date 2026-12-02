<?php
/**
 * Integration-style tests for the locked read-modify-write path
 * (add_entry / update_entry / delete_entry) against an in-memory $wpdb fake.
 *
 * @package WooCommerce_Addressbook_Autocomplete
 */

use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\TestCase;

if ( ! class_exists( 'WCABA_Fake_Wpdb' ) ) {
    class WCABA_Fake_Wpdb {
        public string $usermeta = 'wp_usermeta';
        public ?string $stored  = null;   // serialized meta_value, null = no row
        public bool $lock_ok    = true;
        public bool $write_ok   = true;
        public array $log       = [];
        public int $meta_id     = 41;
        public array $meta_calls = [];

        public function prepare( string $sql, mixed ...$args ): string {
            $i = 0;
            return preg_replace_callback( '/%[sd]/', function ( $m ) use ( $args, &$i ) {
                $v = $args[ $i++ ];
                return '%d' === $m[0] ? (string) (int) $v : "'" . $v . "'";
            }, $sql );
        }
        public function get_var( string $sql ): ?string {
            if ( str_contains( $sql, 'GET_LOCK' ) ) {
                $this->log[] = 'lock';
                return $this->lock_ok ? '1' : '0';
            }
            if ( str_contains( $sql, 'RELEASE_LOCK' ) ) {
                $this->log[] = 'unlock';
                return '1';
            }
            return $this->stored;
        }
        public function get_row( string $sql ): ?object {
            $this->log[] = 'get_row';
            return null === $this->stored ? null : (object) [ 'umeta_id' => $this->meta_id, 'meta_value' => $this->stored ];
        }
        public function query( string $sql ): int {
            $this->log[] = $sql;
            return 1;
        }
        public function entries(): array {
            return null === $this->stored ? [] : unserialize( $this->stored ); // phpcs:ignore
        }
    }
}

// Meta API stubs: writes land in the fake $wpdb so tests can inspect them.
if ( ! function_exists( 'update_metadata_by_mid' ) ) {
    function update_metadata_by_mid( $type, $mid, $value ) {
        $db = $GLOBALS['wpdb'];
        $db->meta_calls[] = [ 'update_by_mid', $type, $mid ];
        if ( ! $db->write_ok ) {
            return false;
        }
        $db->stored = serialize( $value ); // phpcs:ignore
        return true;
    }
}
if ( ! function_exists( 'add_user_meta' ) ) {
    function add_user_meta( $uid, $key, $value, $unique = false ) {
        $db = $GLOBALS['wpdb'];
        $db->meta_calls[] = [ 'add_user_meta', $uid, $key, $unique ];
        if ( ! $db->write_ok ) {
            return false;
        }
        $db->stored = serialize( wcaba_test_unslash( $value ) ); // phpcs:ignore
        return 99;
    }
}
if ( ! function_exists( 'wp_slash' ) ) {
    function wp_slash( $v ) {
        return is_array( $v ) ? array_map( 'wp_slash', $v ) : ( is_string( $v ) ? addslashes( $v ) : $v );
    }
}
if ( ! function_exists( 'wcaba_test_unslash' ) ) {
    // What add_metadata() does to its value.
    function wcaba_test_unslash( $v ) {
        return is_array( $v ) ? array_map( 'wcaba_test_unslash', $v ) : ( is_string( $v ) ? stripslashes( $v ) : $v );
    }
}

// Counts how often the WC customer sync would run.
if ( ! class_exists( 'WCABA_Sync_Spy_Book' ) ) {
    class WCABA_Sync_Spy_Book extends WCABA_Address_Book {
        public int $syncs = 0;
        public function __construct() {}
        public function sync_wc_customer_defaults( int $user_id ): void {
            $this->syncs++;
        }
    }
}

#[CoversClass( WCABA_Address_Book::class )]
class LockedWriteTest extends TestCase {

    private WCABA_Fake_Wpdb $db;
    private WCABA_Address_Book $book;

    protected function setUp(): void {
        parent::setUp();
        $GLOBALS['_wcaba_test_stubs'] = [ 'current_user_id' => 7, 'user_meta' => [] ];
        $this->db = $GLOBALS['wpdb'] = new WCABA_Fake_Wpdb();
        ( new ReflectionProperty( WCABA_Address_Book::class, 'instance' ) )->setValue( null, null );
        $this->book = WCABA_Address_Book::instance();
    }

    protected function tearDown(): void {
        unset( $GLOBALS['wpdb'] );
        parent::tearDown();
    }

    private function data( array $over = [] ): array {
        return array_merge( [
            'first_name' => 'Jane', 'last_name' => 'Doe', 'address_1' => '1 Main',
            'city' => 'Town', 'postcode' => '1', 'country' => 'US', 'phone' => '5',
        ], $over );
    }

    public function test_first_add_inserts_row_and_returns_entry(): void {
        $entry = $this->book->add_entry( $this->data() );
        $this->assertIsArray( $entry );
        $this->assertArrayHasKey( $entry['address_id'], $this->db->entries() );
        $this->assertContains( 'COMMIT', $this->db->log );
    }

    public function test_second_add_updates_existing_row(): void {
        $a = $this->book->add_entry( $this->data() );
        $b = $this->book->add_entry( $this->data( [ 'first_name' => 'Bob' ] ) );
        $this->assertCount( 2, $this->db->entries() );
        $this->assertNotSame( $a['address_id'], $b['address_id'] );
    }

    public function test_new_default_clears_previous_default(): void {
        $a = $this->book->add_entry( $this->data( [ 'default_shipping' => 1 ] ) );
        $b = $this->book->add_entry( $this->data( [ 'default_shipping' => 1 ] ) );
        $stored = $this->db->entries();
        $this->assertSame( 0, $stored[ $a['address_id'] ]['default_shipping'] );
        $this->assertSame( 1, $stored[ $b['address_id'] ]['default_shipping'] );
    }

    public function test_update_merges_fields_and_unknown_id_fails(): void {
        $a   = $this->book->add_entry( $this->data() );
        $upd = $this->book->update_entry( [ 'address_id' => $a['address_id'], 'city' => 'Newtown' ] );
        $this->assertSame( 'Newtown', $upd['city'] );
        $this->assertSame( 'Jane', $upd['first_name'] );
        $this->assertFalse( $this->book->update_entry( [ 'address_id' => 1, 'city' => 'x' ] ) );
    }

    public function test_delete_removes_entry_and_missing_id_returns_false(): void {
        $a = $this->book->add_entry( $this->data() );
        $this->assertTrue( $this->book->delete_entry( $a['address_id'] ) );
        $this->assertSame( [], $this->db->entries() );
        $this->assertFalse( $this->book->delete_entry( $a['address_id'] ) );
    }

    public function test_limit_is_enforced(): void {
        $existing = [];
        for ( $i = 1; $i <= 100; $i++ ) {
            $existing[ $i ] = $this->book->sanitize_entry( $this->data( [ 'address_id' => $i ] ) );
        }
        $this->db->stored = serialize( $existing ); // phpcs:ignore
        $this->assertFalse( $this->book->add_entry( $this->data() ) );
        $this->assertCount( 100, $this->db->entries() );
    }

    public function test_lock_failure_returns_false_without_writing(): void {
        $this->db->lock_ok = false;
        $this->assertFalse( $this->book->add_entry( $this->data() ) );
        $this->assertNull( $this->db->stored );
    }

    public function test_write_failure_rolls_back_and_releases_lock(): void {
        $this->db->write_ok = false;
        $this->assertFalse( $this->book->add_entry( $this->data() ) );
        $this->assertContains( 'ROLLBACK', $this->db->log );
        $this->assertNotContains( 'COMMIT', $this->db->log );
        $this->assertSame( 'unlock', end( $this->db->log ) );
    }

    public function test_serialized_object_in_stored_meta_is_dropped_not_instantiated(): void {
        $this->db->stored = 'a:1:{i:1;O:8:"stdClass":0:{}}';
        $a = $this->book->add_entry( $this->data() );
        $this->assertIsArray( $a );
        $this->assertCount( 1, $this->db->entries() ); // the object entry was discarded, only the new array entry remains
    }

    // CR-005 ------------------------------------------------------------------

    public function test_first_write_uses_add_user_meta_and_second_uses_update_by_mid(): void {
        $this->book->add_entry( $this->data() );
        $this->book->add_entry( $this->data( [ 'first_name' => 'Bob' ] ) );
        $this->assertSame( [ 'add_user_meta', 7, WCABA_Address_Book::META_KEY, true ], $this->db->meta_calls[0] );
        $this->assertSame( [ 'update_by_mid', 'user', 41 ], $this->db->meta_calls[1] );
    }

    public function test_backslashes_survive_the_add_user_meta_unslash_quirk(): void {
        $entry = $this->book->add_entry( $this->data( [ 'address_2' => 'Apt \\ 5' ] ) );
        $this->assertSame( 'Apt \\ 5', $this->db->entries()[ $entry['address_id'] ]['address_2'] );
    }

    public function test_corrupt_stored_value_is_not_overwritten(): void {
        foreach ( [ 'garbage', 'b:0;', 's:3:"abc";' ] as $bad ) {
            $this->db->stored     = $bad;
            $this->db->meta_calls = [];
            $this->assertFalse( $this->book->add_entry( $this->data() ), $bad );
            $this->assertSame( $bad, $this->db->stored );
            $this->assertSame( [], $this->db->meta_calls );
            $this->assertContains( 'ROLLBACK', $this->db->log );
        }
    }

    public function test_empty_string_value_is_treated_as_empty_book(): void {
        $this->db->stored = '';
        $this->assertIsArray( $this->book->add_entry( $this->data() ) );
        $this->assertCount( 1, $this->db->entries() );
    }

    public function test_no_write_when_mutation_leaves_value_identical(): void {
        $a = $this->book->add_entry( $this->data() );
        $this->db->meta_calls = [];
        // Re-saving identical data serialises to the same string: success, no meta write.
        $this->assertIsArray( $this->book->update_entry( [ 'address_id' => $a['address_id'] ] + $a ) );
        $this->assertSame( [], $this->db->meta_calls );
    }

    // CR-006: WC customer sync runs after successful writes only ---------------

    public function test_wc_customer_sync_runs_after_each_successful_write(): void {
        $spy = new WCABA_Sync_Spy_Book();
        $a   = $spy->add_entry( $this->data(), 7 );
        $spy->update_entry( [ 'address_id' => $a['address_id'], 'city' => 'X' ], 7 );
        $spy->delete_entry( $a['address_id'], 7 );
        $this->assertSame( 3, $spy->syncs );
    }

    public function test_wc_customer_sync_is_skipped_when_nothing_was_written(): void {
        $spy = new WCABA_Sync_Spy_Book();

        $this->assertFalse( $spy->update_entry( [ 'address_id' => 1, 'city' => 'x' ], 7 ) ); // unknown id
        $this->assertFalse( $spy->delete_entry( 1, 7 ) );                                      // unknown id

        $this->db->lock_ok = false;
        $this->assertFalse( $spy->add_entry( $this->data(), 7 ) );                             // lock failure
        $this->db->lock_ok = true;

        $this->db->write_ok = false;
        $this->assertFalse( $spy->add_entry( $this->data(), 7 ) );                             // write failure

        $this->assertSame( 0, $spy->syncs );
    }
}
