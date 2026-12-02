const wp = require( './wp' );

module.exports = async () => {
    const state = wp.setup();
    if ( ! state.productId ) {
        throw new Error( 'No purchasable, shippable simple product found: the checkout needs a physical item in the cart.' );
    }
    // Inherited by the test workers.
    process.env.WCABA_E2E_STATE = JSON.stringify( state );
    console.log( `[e2e] throwaway customer ${ state.userId }, product ${ state.productId }` );
};
