// End-to-end tests of the block checkout against the LOCAL site.
//   npm run test:e2e            (needs WP-CLI, the site running, and the plugin active)
// Env: E2E_BASE_URL (default https://baltcoffee.local), E2E_CHANNEL (default "chrome",
// use "chromium" after `npx playwright install chromium`), WP, WP_PATH.
// Creates a throwaway customer and deletes it afterwards. Never run against production.
//
// Projects: "chrome" runs every spec (npm run test:e2e). The other browsers and phone
// sizes run the address-book UI specs, no payments (npm run test:e2e:browsers; needs
// `npx playwright install webkit firefox` once).
const { defineConfig, devices } = require( '@playwright/test' );

const UI_SPECS = [ '**/checkout.spec.js', '**/guest-checkout.spec.js', '**/myaccount.spec.js' ];

module.exports = defineConfig( {
    testDir: 'tests/e2e',
    testMatch: '**/*.spec.js',
    globalSetup: require.resolve( './tests/e2e/global-setup.js' ),
    globalTeardown: require.resolve( './tests/e2e/global-teardown.js' ),
    fullyParallel: false,
    workers: 1, // tests share one seeded customer
    retries: 1, // the block checkout hydrates asynchronously; one retry absorbs rare slow loads
    timeout: 90_000,
    expect: { timeout: 20_000 },
    reporter: [ [ 'list' ] ],
    outputDir: 'tests/e2e/.artifacts',
    use: {
        baseURL: process.env.E2E_BASE_URL || 'https://baltcoffee.local',
        ignoreHTTPSErrors: true, // Local's self-signed certificate
        headless: true,
        screenshot: 'only-on-failure',
        trace: 'retain-on-failure',
    },
    projects: [
        { name: 'chrome', use: { channel: process.env.E2E_CHANNEL || 'chrome' } },
        { name: 'firefox', testMatch: UI_SPECS, use: { ...devices[ 'Desktop Firefox' ] } },
        { name: 'webkit', testMatch: UI_SPECS, use: { ...devices[ 'Desktop Safari' ] } },
        { name: 'iphone', testMatch: UI_SPECS, use: { ...devices[ 'iPhone 15' ] } },
        { name: 'android', testMatch: UI_SPECS, use: { ...devices[ 'Pixel 7' ], channel: process.env.E2E_CHANNEL || 'chrome' } },
    ],
} );
