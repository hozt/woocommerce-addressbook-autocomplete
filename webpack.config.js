const defaultConfig = require( '@wordpress/scripts/config/webpack.config' );

module.exports = {
	...defaultConfig,
	entry: {
		checkout:   './src/checkout/index.js',
		'my-account': './src/my-account/index.js',
	},
};
