/**
 * Minimal stub for @wordpress/data.
 *
 * @wordpress/data is a WordPress runtime dependency not shipped in node_modules.
 * This file satisfies the jest moduleNameMapper so the module resolves during
 * tests. Individual test files override specific functions with jest.mock()
 * factories, which take precedence over this stub.
 */
module.exports = {
    dispatch:  () => ( {} ),
    select:    () => ( {} ),
    subscribe: () => () => {},
};
