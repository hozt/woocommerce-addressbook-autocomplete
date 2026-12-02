# WooCommerce Addressbook Autocomplete

A WordPress plugin that adds a saved address book to WooCommerce, with Google Places autocomplete, designed to work natively with the WooCommerce checkout block.

[![CI](https://github.com/hozt/woocommerce-addressbook-autocomplete/actions/workflows/ci.yml/badge.svg)](https://github.com/hozt/woocommerce-addressbook-autocomplete/actions/workflows/ci.yml)

**Author:** Jeffrey Haug  
**Website:** [https://hozt.com](https://hozt.com)

---

## Features

- **Saved address cards** — customers pick a saved address at checkout from a visual card grid; no dropdowns
- **Google Places autocomplete** — attaches to the street address field for fast, accurate entry
- **My Account tab** — full address book management (add, edit, delete) under WooCommerce My Account
- **Fluid Addressbook compatible** — reads and writes the same `_fc_pro_address_book` user meta format, so existing addresses migrate automatically when switching from Fluid Checkout Pro
- **Block checkout native** — works with the WooCommerce checkout block (`wp:woocommerce/checkout`) via DOM injection and `dispatch('wc/store/cart').updateCustomerData()`
- **In-page modal editing** — addresses can be added or edited at checkout without leaving the page
- **Guest checkout** — the address step stays expanded until a street address and name are entered (never an empty "Edit" card); Places autocomplete works for guests too
- **Existing-account fallback** — a guest who ticks "Create an account" with an email that already has an account checks out as a guest instead of being blocked (the order is not linked to that account; the thank-you page invites them to log in). Stores or carts that require an account (guest checkout off, subscriptions) keep WooCommerce's error

---

## Requirements

- WordPress 6.4+
- WooCommerce 8.0+ with the block checkout (tested up to 11.2)
- PHP 8.0+ (dev tools need PHP 8.1+)
- Node.js 18+ and Composer, only to build from source

---

## Installation

**From a release (recommended).** Download `woocommerce-addressbook-autocomplete-<version>.zip` from the [Releases page](https://github.com/hozt/woocommerce-addressbook-autocomplete/releases), then in WordPress go to **Plugins → Add New → Upload Plugin**. The zip already contains the compiled assets.

**From source.**

1. Clone into `wp-content/plugins/woocommerce-addressbook-autocomplete/`
2. Run `npm ci && npm run build` to compile `build/` (not committed)
3. Activate the plugin in **Plugins → Installed Plugins**

Either way, flush rewrite rules once afterwards: **Settings → Permalinks → Save Changes** (needed for the My Account endpoint).

---

## Google Places Setup

1. Go to **WooCommerce → Address Book** in the WordPress admin
2. Enter your Google Maps API key
3. Ensure the key has **Places API** enabled in Google Cloud Console
4. Restrict the key to your site's domain in **Google Cloud Console → APIs & Services → Credentials** to prevent unauthorized use

---

## Building and releasing

```bash
npm ci && composer install   # dev dependencies
npm run build                # compile src/ to build/ (production)
npm run start                # watch mode while developing
npm run check                # every check that needs no WordPress site (see below)
npm run release              # build dist/woocommerce-addressbook-autocomplete-<version>.zip
```

`build/` and `dist/` are not committed. `npm run release` (`bin/build-zip.sh`) refuses to build unless the version matches in the plugin header, `WCABA_VERSION` and `package.json`; it installs JS dependencies from the lock file, compiles, and zips only runtime files (everything not listed in `.distignore`: no sources, tests, dependencies or tool configs).

**Release steps**

1. Bump the version in `woocommerce-addressbook-autocomplete.php` (header and `WCABA_VERSION`) and `package.json`.
2. `npm run check` and, against a local site, `npm run test:e2e` (see Testing).
3. Commit, then tag and push: `git tag v1.2.3 && git push origin main v1.2.3`.

CI (GitHub Actions, `.github/workflows/ci.yml`) runs on every push and pull request: PHP syntax on 8.0–8.4, PHPUnit, PHPStan, PHPCS, Jest, a production build and dependency audits. A `v*` tag that matches the plugin version also builds the zip and publishes it as a GitHub release.

---

## Testing

### JavaScript

```bash
npm test              # run all JS tests once
npm run test:watch    # watch mode
```

Tests live in `src/checkout/__tests__/` and use Jest via `@wordpress/scripts`.

### PHP

```bash
composer install
composer test         # PHPUnit (also: npm run test:php)
composer analyse      # PHPStan, level 8, with WordPress + WooCommerce stubs
composer lint         # PHPCS: WordPress security / prepared-SQL / i18n sniffs only
```

PHP tests live in `tests/php/` and cover the address book data layer, REST API, My Account handler, checkout asset gating and the settings tab. They run without a database or WordPress install (WordPress/WooCommerce functions are stubbed).

```bash
composer test:integration   # real WordPress + DB via WP-CLI (dev/local sites ONLY)
```

`tests/integration/` runs against the live local site: REST lifecycle, ownership, validation against real WooCommerce country/state data, rate limits, cache headers, meta hooks, data-integrity behaviours, and a **concurrent-writers test** (several processes adding addresses to one user, proving the advisory lock prevents lost updates). It creates a throwaway customer and deletes it afterwards. Needs WP-CLI; set `WP`, `WP_PATH`, `WORKERS`, `PER` if the defaults don't fit.

```bash
npm run test:e2e        # Playwright against the LOCAL site (real checkout, real Stripe TEST payments)
```

`tests/e2e/` drives a real Chrome against the live block checkout and My Account page: saved-address selection, modals, separate billing, and **complete orders paid with Stripe's test cards** (success, five declines, 3-D Secure pass/fail, guest). `guest-checkout.spec.js` covers the guest address step (expanded until filled, summary card when complete, no-shipping carts); `guest-account.spec.js` places real test orders for the existing-account fallback (placed as guest with a thank-you notice and order note, subscriptions still blocked, no stale notice after a decline, new emails still get an account).

`guest-account.spec.js` also checks the emails (through Local's Mailpit): a fallback order sends the usual guest confirmation and no account or password email; a new sign-up gets its "account has been created" email. The email checks are skipped if Mailpit can't be reached; Local changes its port on restart, so set `E2E_MAILPIT_URL` (the API base, e.g. `http://127.0.0.1:10015`) if needed.

`a11y.spec.js` runs **axe-core** (WCAG 2.1 A/AA) on the plugin's own markup (checkout cards, the add/edit dialog, the My Account address book and form, the guest address form) and checks the keyboard: cards select with Enter, the dialog takes focus, keeps Tab inside, closes on Escape and returns focus. Whole-page issues from the theme or WooCommerce are printed but don't fail the run.

```bash
npm run test:e2e:browsers   # the address-book UI specs in Firefox, Safari (WebKit), iPhone and Android sizes
```

Needs `npx playwright install webkit firefox` once. These projects skip the payment specs; Chrome (`npm run test:e2e`) runs everything.

`wc-contract.spec.js` is a **WooCommerce compatibility canary**: it checks the WooCommerce, Subscriptions and theme behaviour the plugin depends on (Store API hook order, request parameters, the thank-you hook, the registration rule) and names whatever moved. Run it after every WooCommerce update: `npx playwright test wc-contract`. It seeds a throwaway customer through WP-CLI, logs in with a real session cookie, blocks Google (no billed Maps calls), and deletes every order and account it creates. The order tests refuse to run unless Stripe is in **test mode** with `pk_test`/`sk_test` keys. Order emails are caught by Local's Mailpit. Env: `E2E_BASE_URL` (default `https://baltcoffee.local`), `E2E_CHANNEL` (`chrome` by default, or `chromium` after `npx playwright install chromium`), `WP`, `WP_PATH`. Local/dev sites only.

**Run one suite at a time.** The Playwright and integration suites share one WordPress site and one throwaway customer; running them concurrently (or alongside another run) makes each fail spuriously. The data helper refuses to touch anything that is not a `wcaba_e2e_*` user or an `@example.test` address.

PHPCS deliberately runs only the security and correctness sniffs from WordPress Coding Standards (see `phpcs.xml.dist`); the style sniffs are excluded because the code base uses its own formatting. Requires PHP 8.0+ at runtime (`composer.json` `require.php`); dev tools need 8.1+.

---

## Data Format

Addresses are stored in user meta under `_fc_pro_address_book` (PHP-serialized array) for compatibility with Fluid Addressbook:

```php
[
    45231 => [
        'address_id'       => 45231,
        'first_name'       => 'Jane',
        'last_name'        => 'Smith',
        'company'          => '',
        'address_1'        => '123 Main St',
        'address_2'        => '',
        'city'             => 'Baltimore',
        'state'            => 'MD',
        'postcode'         => '21201',
        'country'          => 'US',
        'phone'            => '410-555-0100',
        'email'            => 'jane@example.com',
        'address_label'    => 'Home',
        'default_shipping' => 1,  // 0 or 1
        'default_billing'  => 0,  // 0 or 1
    ],
]
```

---

## REST API

Namespace: `wc-address-book/v1`  
Authentication: WordPress cookie/nonce (`X-WP-Nonce` header)  
All endpoints require a logged-in user.

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/addresses` | List all saved addresses |
| POST | `/addresses` | Add a new address |
| PUT | `/addresses/{id}` | Update an existing address |
| DELETE | `/addresses/{id}` | Delete an address |

---

## File Structure

```
woocommerce-addressbook-autocomplete/
├── woocommerce-addressbook-autocomplete.php   # Bootstrap, constants, plugin header
├── includes/
│   ├── class-wcaba-address-book.php           # CRUD data layer
│   ├── class-wcaba-rest-api.php               # REST endpoints
│   ├── class-wcaba-checkout-blocks.php        # Checkout block assets + guest inline scripts
│   ├── class-wcaba-guest-account-fallback.php # Existing-email "Create an account" → guest order
│   ├── class-wcaba-my-account.php             # My Account tab + form handler
│   └── class-wcaba-admin-settings.php         # Admin settings page
├── src/
│   ├── checkout/
│   │   ├── index.js                           # DOM mount + MutationObserver
│   │   ├── AddressBookSelector.jsx            # Card selector React component
│   │   ├── AddressModal.jsx                   # Add/edit modal React component
│   │   ├── helpers.js                         # Pure helper functions
│   │   ├── style.scss                         # Checkout styles
│   │   └── __tests__/                         # Jest tests
│   └── my-account/
│       └── index.js                           # My Account JS (Places + form)
├── templates/
│   └── myaccount/
│       ├── address-book.php                   # Address list page template
│       └── address-form.php                   # Add/edit form template
├── assets/css/
│   └── my-account.css                         # My Account page styles
├── tests/                                     # php/ (PHPUnit), integration/, e2e/ (Playwright)
├── bin/
│   ├── check.sh                               # npm run check
│   └── build-zip.sh                           # npm run release
├── .github/workflows/ci.yml                   # CI + release zips
└── build/                                     # Compiled assets (gitignored)
```

---

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).
