# Privacy Policy for Free Games Claim

**Last updated:** December 21, 2026

Free Games Claim (listed as "Claim Epic, Steam, GOG, Prime for free") doesn't collect, sell, or send your personal data to me or to any third party. I don't run a backend server, analytics, crash reporting, or ads.

## What stays on your device

Everything the extension saves lives inside your browser's local storage (`browser.storage.local`):

- Your settings (enabled stores, check schedule, list-only mode, Steam skip rules, and notification preference)
- Cached free-game listings and upcoming giveaways
- Your claimed game history and pending promo codes
- Your Legacy Games email address, only if you type one into Settings for Prime Gaming code redemption

Nothing gets synced to an external database. If you uninstall Free Games Claim, your browser clears its local storage.

## How it talks to game stores

To check for giveaways, see if you're signed in, and claim 100%-off offers, the extension sends requests directly from your browser to the store websites you turn on:

- **Epic Games Store** (`store.epicgames.com`, `store-site-backend-static-ipv4.ak.epicgames.com`, `egs-platform-service.store.epicgames.com`, and `www.epicgames.com/id/api/*`)
- **Steam** (`store.steampowered.com` and `api.steampowered.com`)
- **GOG** (`www.gog.com`)
- **IndieGala** (`freebies.indiegala.com` and `www.indiegala.com`)
- **Prime Gaming / Amazon Luna** (`gaming.amazon.com`, `luna.amazon.com`, and regional `luna.amazon.*` hosts)
- **Microsoft Store** (`account.microsoft.com` and `www.microsoft.com/store/purchase/buynowui/*`)
- **Legacy Games** (`legacygames.com` and `promo.legacygames.com`)

Those requests use the store sessions you're already signed into in your browser. The extension never sees or asks for your passwords. If you enter a Legacy Games email address, it's filled only on `promo.legacygames.com` when redeeming a Legacy Games offer.

Each store has its own privacy policy covering how it handles requests from your browser.

## Permissions explained

- **`storage`:** Keeps your preferences, cached game lists, history, and saved promo codes on your device.
- **`tabs` and `scripting`:** Opens store and redemption pages in background tabs, reads login state on open Epic tabs, and runs claiming or key-activation steps.
- **`alarms`:** Runs scheduled background checks and offline retries.
- **`declarativeNetRequestWithHostAccess`:** Sets the `Origin` header that Amazon Luna expects on background GraphQL requests.
- **`notifications` (optional):** Shows desktop alerts when new free games show up, only after you turn notifications on.

## Report a bug

If you click **Report an issue**, the extension opens a GitHub issue form on `github.com/ByteObsidian/free-games-claim`. Diagnostic lines scrub email addresses and URL query strings before anything appears in the draft, and nothing is sent until you review and submit it yourself.

## Changes and contact

If anything in how Free Games Claim handles data changes, I'll update this page and the date at the top.

Questions? Open an issue at [github.com/ByteObsidian/free-games-claim/issues](https://github.com/ByteObsidian/free-games-claim/issues).
