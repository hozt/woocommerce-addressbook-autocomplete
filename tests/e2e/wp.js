// Runs the PHP data helper through WP-CLI against the local site.
const { execFileSync } = require( 'node:child_process' );
const path = require( 'node:path' );

const WP = process.env.WP || 'wp';
const WP_PATH = process.env.WP_PATH || path.resolve( __dirname, '../../../../..' );
const SCRIPT = path.join( __dirname, 'data.php' );

function run( ...args ) {
    const out = execFileSync( WP, [ `--path=${ WP_PATH }`, 'eval-file', SCRIPT, ...args.map( String ) ], {
        encoding: 'utf8',
        env: { ...process.env, PHP_INI_SCAN_DIR: '' },
        stdio: [ 'ignore', 'pipe', 'pipe' ],
    } );
    const line = out.split( '\n' ).find( ( l ) => l.startsWith( '@@JSON@@' ) );
    if ( ! line ) {
        throw new Error( `wp-cli returned no data for "${ args.join( ' ' ) }":\n${ out }` );
    }
    return JSON.parse( line.slice( '@@JSON@@'.length ) );
}

module.exports = {
    setup: () => run( 'setup' ),
    reseed: ( userId, { wcMismatch = false } = {} ) => run( 'reseed', userId, ...( wcMismatch ? [ 'wc_mismatch' ] : [] ) ),
    inspect: ( userId ) => run( 'inspect', userId ),
    persistedFormRows: () => run( 'persisted' ).form_rows,
    stripeMode: () => run( 'stripe-mode' ),
    orders: ( userId, email = '' ) => run( 'orders', userId, email ).orders,
    cleanupOrders: ( userId, email = '' ) => run( 'cleanup-orders', userId, email ).deleted,
    book: ( userId ) => run( 'book', userId ).entries,
    teardown: ( userId, productId = '' ) => run( 'teardown', userId, ...( productId ? [ productId ] : [] ) ),
    existingAccount: () => run( 'existing-account' ),
    wcContract: () => run( 'wc-contract' ).checks,
};
