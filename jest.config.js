const defaultConfig = require( '@wordpress/scripts/config/jest-unit.config.js' );

module.exports = {
    ...defaultConfig,
    moduleNameMapper: {
        // Pass through SCSS/CSS mocks from the default config.
        ...defaultConfig.moduleNameMapper,
        // @wordpress/data is a WordPress runtime dep — not in node_modules.
        // Point to a minimal stub; individual tests override with jest.mock() factories.
        '^@wordpress/data$': '<rootDir>/src/checkout/__mocks__/wordpress-data.js',
        // @wordpress/element is in node_modules and works as-is; no redirect needed.
    },
};
