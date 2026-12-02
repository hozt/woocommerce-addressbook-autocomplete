const wp = require( './wp' );

module.exports = async () => {
    const state = JSON.parse( process.env.WCABA_E2E_STATE || 'null' );
    if ( state ) {
        wp.teardown( state.userId, state.virtualProductId );
        console.log( `[e2e] removed throwaway customer ${ state.userId } and product ${ state.virtualProductId }` );
    }
};
