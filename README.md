# Claim Epic, Steam, GOG, Prime for free

![Claim Epic, Steam, GOG, Prime for free hero banner showing the browser toolbar popup on Epic Games Store](docs/screenshots/hero-banner-v5.png)

Never miss a weekly drop. Free Games Claim auto-claims 100%-off games across 5 stores (Chrome, Edge, Brave, Firefox, and Firefox for Android) with the logins you already use. You don't hand over any passwords, and there's no account to create.

[Latest Release (v1.0.4)](https://github.com/ByteObsidian/free-games-claim/releases/latest) · [Privacy Policy](https://byteobsidian.is-a.dev/free-games-claim/privacy.html) · [Report an Issue](https://github.com/ByteObsidian/free-games-claim/issues)

<table>
  <tr>
    <td><img src="docs/screenshots/card-schedule-v4.png" alt="Choose your stores, set your clock" /></td>
    <td><img src="docs/screenshots/card-prime-v3.png" alt="Route Prime drops where you play" /></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/card-upcoming-v3.png" alt="Know what is live and coming up" /></td>
    <td><img src="docs/screenshots/card-codes-v4.png" alt="Blocked keys stay saved for you" /></td>
  </tr>
</table>

### Full-tab dashboard

Prefer more room? Open the extension in its own tab for a 3-column game grid, 2-column Settings, and your full monthly Claimed archive.

![Claim Epic, Steam, GOG, Prime for free full-tab dashboard showing a 3-column grid of free games](docs/screenshots/fulltab-games-v3.png)

![Claim Epic, Steam, GOG, Prime for free full-tab Claimed archive view](docs/screenshots/fulltab-claimed-v3.png)

## Stores you can connect

| Store | What it grabs |
|---|---|
| **Epic Games Store** | Weekly freebies, 100%-off publisher sales, and Android/iOS mobile giveaways (iOS is EU-only). Before clicking buy, it checks the checkout total in all 16 Epic store languages so you'll never accidentally pay for a game. |
| **Steam** | Free-to-keep (`-100%`) titles. You can skip games with AI disclosures, mature content tags, low review scores, or specific genres. |
| **GOG** | Storefront giveaways plus two-step code redemption, checked against your library so you don't waste time on games you already own. |
| **IndieGala** | Freebies and the daily Wheel of Fortune. If you win a Steam key on the wheel, it tries to activate it for you too. |
| **Prime Gaming** | Amazon Luna / Prime Gaming claims and code redemption across Amazon Games, Epic, GOG, Microsoft Store, and Legacy Games. |

## What you get

- **Set your own schedule:** Run on startup, every 1, 6, or 12 hours, or once a day at the hour you pick. Want to run it right now? Hit **Claim now**.
- **Browse without claiming:** Turn on list-only mode if you'd rather see what's free and pick individual games yourself.
- **No lost keys:** If a captcha or signed-out store blocks a code, it stays saved right inside the popup with a copy button and a direct redeem link.
- **Your claimed history:** Search everything you've picked up by title or store, grouped by month, and export it to CSV whenever you want.
- **Private by design:** There's no analytics, no tracking server, and no pop-up tab when you uninstall. Everything stays in `browser.storage.local` on your device.

## Build it yourself

You'll need Node.js 20+ and npm.

```bash
git clone https://github.com/ByteObsidian/free-games-claim.git
cd free-games-claim
npm install
```

| Command | What it does |
|---|---|
| `npm run dev` | Runs the Chromium dev build |
| `npm run dev:firefox` | Runs the Firefox dev build |
| `npm run compile` | Type-checks with `tsc --noEmit` |
| `npm test` | Runs the Vitest suite |
| `npm run build` | Builds Chrome MV3 into `dist/chrome-mv3` |
| `npm run build:firefox` | Builds Firefox MV2 into `dist/firefox-mv2` |
| `npm run zip` / `npm run zip:firefox` | Packages ready-to-upload `.zip` files |

### Load unpacked

- **Chrome / Edge / Brave:** Run `npm run build`, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick `dist/chrome-mv3`.
- **Firefox:** Run `npm run build:firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and pick `dist/firefox-mv2/manifest.json`.

## Why it asks for permissions

- `storage`, `alarms`, `tabs`, and `scripting` save your settings, run scheduled checks, and handle claiming inside background tabs.
- `declarativeNetRequestWithHostAccess` sets the `Origin` header that Amazon Luna expects on background GraphQL requests.
- You grant access to the store sites at install time so turning a store on inside the popup doesn't trigger a browser dialog that closes the popup window (`store.steampowered.com`, `api.steampowered.com`, `store.epicgames.com`, `www.epicgames.com/id/api/*`, `store-site-backend-static-ipv4.ak.epicgames.com`, `egs-platform-service.store.epicgames.com`, `www.gog.com`, `freebies.indiegala.com`, `www.indiegala.com`, `gaming.amazon.com`, `luna.amazon.com`, regional Amazon Luna domains, `account.microsoft.com`, `www.microsoft.com/store/purchase/buynowui/*`, `legacygames.com`, and `promo.legacygames.com`).
- `notifications` stays optional. You'll only see that prompt if you turn on desktop alerts.

## License

Licensed under [GNU General Public License v3.0](LICENSE).
