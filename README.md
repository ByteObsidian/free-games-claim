# Free Games Claim

A cross-browser extension (Chrome, Edge, Brave, Firefox, and Firefox for Android) that automatically finds and claims 100%-off games across **Epic Games Store**, **Steam**, **GOG**, **IndieGala**, and **Prime Gaming** using the store sessions you are already signed into.

## Supported Stores

| Store | What it claims |
|---|---|
| **Epic Games Store** | Weekly free games, 100%-off publisher sales, and free Android / iOS mobile giveaways (iOS in the EU). Includes a zero-price checkout guard across all 16 Epic store languages so non-zero orders are never placed. |
| **Steam** | Free-to-keep (`-100%`) games with optional skip filters for generative AI disclosures, mature content descriptors, minimum positive review scores, and store genre tags. |
| **GOG** | Storefront giveaways and automatic two-step code redemption with library ownership verification. |
| **IndieGala** | Store freebies plus the daily Wheel of Fortune, with automatic Steam key activation for keys won on the wheel. |
| **Prime Gaming** | Amazon Luna / Prime Gaming offers and automatic code redemption for Amazon Games, Epic Games, GOG, Microsoft Store, and Legacy Games. |

## Key Features

- **Flexible scheduling**: Check on browser start, every 1, 6, or 12 hours, or once a day at a specific hour, plus instant **Claim now**.
- **List-only mode**: Browse current and upcoming giveaways across all enabled stores without auto-claiming, and pick individual games directly from their cards.
- **Pending code vault**: Any promo key blocked by a captcha or signed-out target store stays saved in the popup with one-click copy and direct activation links.
- **Claimed archive**: Monthly history of claimed and owned free games with instant search, store filters, and formula-safe CSV export.
- **Zero telemetry**: No external analytics, no tracking servers, no uninstall tracking tabs, and no password access. All settings and claim history remain in `browser.storage.local`.

## Development & Build

Requires Node.js 20+ and npm.

```bash
git clone https://github.com/ByteObsidian/free-games-claim.git
cd free-games-claim
npm install
```

| Command | Action |
|---|---|
| `npm run dev` | Start WXT development mode for Chromium |
| `npm run dev:firefox` | Start WXT development mode for Firefox |
| `npm run compile` | Run TypeScript type-checking (`tsc --noEmit`) |
| `npm test` | Run Vitest unit and popup UI test suites |
| `npm run build` | Build production Chrome MV3 extension in `dist/chrome-mv3` |
| `npm run build:firefox` | Build production Firefox MV2 extension in `dist/firefox-mv2` |
| `npm run zip` / `npm run zip:firefox` | Package store-ready `.zip` archives |

### Loading Unpacked

- **Chrome / Edge / Brave**: Run `npm run build`, open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `dist/chrome-mv3`.
- **Firefox**: Run `npm run build:firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and select `dist/firefox-mv2/manifest.json`.

## Permissions

- `storage`, `alarms`, `tabs`, `scripting`: Store preferences, schedule background checks, and run store claim scripts in background tabs.
- `declarativeNetRequestWithHostAccess`: Sets the required `Origin` header on background Amazon Luna GraphQL requests.
- All supported store hosts (`store.steampowered.com`, `api.steampowered.com`, `store.epicgames.com`, `www.epicgames.com/id/api/*`, `store-site-backend-static-ipv4.ak.epicgames.com`, `egs-platform-service.store.epicgames.com`, `www.gog.com`, `freebies.indiegala.com`, `www.indiegala.com`, `gaming.amazon.com`, `luna.amazon.com`, regional Amazon Luna domains, `account.microsoft.com`, `www.microsoft.com/store/purchase/buynowui/*`, `legacygames.com`, and `promo.legacygames.com`) are requested at install time so toggling stores never triggers a mid-popup permission prompt that closes the browser popup.
- `notifications` remains an optional permission requested only when you enable desktop notifications.

## License

Released under the [GNU General Public License v3.0](LICENSE).
