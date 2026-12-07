# Card Shop HQ ⚡🃏

A phone-first business app for small Pokémon / trading-card sellers: inventory, buying and selling, fees, cash flow, profit & loss, live shows on Whatnot, a public shop page, and AI that reads card photos for you.

It was built for a young seller who sells cards on Whatnot live shows, so the bar is: **big buttons, as few fields as possible, numbers worked out for you, and nothing confusing.**

> 🎬 **Demo:** run `npm run demo` (below) to explore a ready-made shop on your own computer. No accounts or API keys needed.

---

## Contents

1. [What it does](#what-it-does)
2. [Try it in 2 minutes (demo)](#try-it-in-2-minutes-demo)
3. [Run your own copy locally](#run-your-own-copy-locally)
4. [Configuration reference](#configuration-reference)
5. [Getting the API keys](#getting-the-api-keys)
6. [Deploy to Azure (GitHub Actions)](#deploy-to-azure-github-actions)
7. [Deploying somewhere else](#deploying-somewhere-else)
8. [How it's built](#how-its-built)
9. [Tests and the demo video](#tests-and-the-demo-video)
10. [Security and privacy notes](#security-and-privacy-notes)
11. [Contributing](#contributing)

---

## What it does

| Area | Highlights |
|---|---|
| **Home** | Monthly profit goal, four big buttons (*I sold something*, *I bought cards*, *I spent money*, *Scan cards*), next live show, this month at a glance |
| **Add cards** 📷 | Photograph one card or a whole binder page. AI reads every card, matches it to the card database (stock image + market price), prices it with your rule, and flags only what needs a human (👀). Duplicates merge. Drafts are saved on the server. |
| **Bulk lots** 📚 | Bought a binder or box for one price? The cost is split across its cards by market value (or evenly), **exact to the cent**, and you see how much you've earned back. |
| **Cards** | Inventory with stock images, cost vs. price vs. market, where each card is stored, one-tap *Sell*. Packs: bundle cards into a "mystery pack" and sell it like a card. |
| **Sales** | Fees worked out per platform (Whatnot, eBay, TCGplayer… editable), profit shown before you save. CSV import. |
| **Money** | Money in / out / profit / cash on hand, chart, how profit is worked out, a month-by-month **Profit & Loss statement**, CSV exports for taxes, recurring bills. |
| **Price check** 🔍 | Any card's market prices (TCGplayer, Cardmarket), a deal checker ("pay at most $X"), **best place to sell after fees**, and a **deal finder** with live eBay / Whatnot / TCGplayer / Mercari listings rated against market. |
| **Grow** 🚀 | Plan live shows with checklists, live-show mode, recaps, follower tracking. **Shop page:** a public "link in bio" with your channels, next live show (in the visitor's time zone, with *Remind me*), and featured cards. Share kit with QR code and captions, visit/tap stats, a public **Discover** list, and referral credits. |
| **AI your way** 🤖 | Pay with **shop credits** (the platform's key, metered per shop), or connect **your own** Claude / OpenAI / Gemini / OpenRouter key, which never leaves your browser. |
| **Teams & families** 👥 | Owner / manager / helper / viewer roles enforced on the server. Teens (13–17) join with a parent/guardian's confirmation; under-13s are refused (COPPA / GDPR). |
| **Privacy** 🔒 | Each shop has its **own database file**. Data export, account deletion, sign out everywhere. Terms, Privacy, Disclaimer and Cookie pages included. |

How the money works:
- **Fees** are calculated per platform (Whatnot default: 8% + 2.9% + $0.30) and can be changed in Settings or on any sale.
- **Profit** = sales + shipping charged − fees − shipping paid − what the sold cards cost − other spending.
- **Buying cards isn't a loss.** The cost sits on the shelf and counts when the cards sell.
- All money is stored as **integer cents**.

---

## Try it in 2 minutes (demo)

You need **Node.js 22+** ([nodejs.org](https://nodejs.org)) and git.

```bash
git clone https://github.com/<you>/cards-biz-mgr.git
```

```bash
cd cards-biz-mgr && npm install && npm run build
```

```bash
npm run demo
```

Open **http://localhost:3000**, type `demo@cardshop.example` in the **Dev sign in** box, and you're in a shop called *Lightning Card Co.* with:

- cards on the shelf (with real stock images and live market prices from TCGdex),
- a bulk binder lot, a mystery pack, sales over the last two months, expenses and a monthly bill,
- past and upcoming live shows, follower history, a helper on the team,
- a live public shop page at http://localhost:3000/s/lightning-card-co and two neighbour shops on Discover.

Demo notes:

- **AI card reading is simulated** in the demo (it returns ready-made readings), so you can try *Scan cards* without an API key. Set `ANTHROPIC_API_KEY` before `npm run demo` to use real Claude instead.
- The **deal finder** only appears if you set `FIRECRAWL_API_KEY` (see [Getting the API keys](#getting-the-api-keys)).
- Demo data lives in `./demo-data` (git-ignored). Start over with `npm run demo -- --fresh`.
- The demo turns on "dev sign-in" (no password), so it refuses to run with `NODE_ENV=production` or on Azure.

---

## Run your own copy locally

```bash
npm install
```

```bash
npm run build
```

```bash
DEV_LOGIN=1 npm start
```

Open http://localhost:3000. With `DEV_LOGIN=1` there's a **Dev sign in** box where any email works. Use it only on your own computer; it's ignored on Azure and when `NODE_ENV=production`.

- Live-reload development: `npm run dev` (API on :3000, UI on :5173).
- Tests: `npm test`.
- Data is stored in `./data` (git-ignored): `global.db` (accounts), `shops/<id>/shop.db` + photos (each shop), daily `backups/`.

To sign in with Google locally instead, set `GOOGLE_CLIENT_ID` (see below) and add `http://localhost:3000` to the client's authorized origins.

---

## Configuration reference

Settings come from **environment variables** (secrets go here, never in git) and **`app-config.json`** (public, non-secret values).

### Environment variables

| Variable | Needed? | What it does |
|---|---|---|
| `GOOGLE_CLIENT_ID` | for real sign-in | Google OAuth **Web** client ID. Overrides `app-config.json`. |
| `SESSION_SECRET` | recommended in production | Long random string that signs login cookies. If unset, one is generated once and stored in `DATA_DIR/.session-secret`. Changing it signs everyone out (and resets "free credits already claimed" records). |
| `ANTHROPIC_API_KEY` | optional | Turns on **shop credits** for AI card reading (Claude `claude-opus-5-5`). Without it, people can still connect their own AI in Settings → AI. |
| `FIRECRAWL_API_KEY` | optional | Turns on the **deal finder** (marketplace search + listing prices). |
| `FIRECRAWL_CREDIT_MICRO` | optional | What one Firecrawl credit costs you, in millionths of a dollar (default `5300` = $0.0053). Only used for the admin's cost view. |
| `PLATFORM_ADMINS` | optional | Comma-separated emails who can open `/admin` to approve credit purchases and adjust credits. They must be adults with a finished profile. If unset, the first `ALLOWED_EMAILS` address is used. Credit packs are hidden when no admin exists. |
| `ALLOWED_EMAILS` | optional | Comma-separated emails always allowed to sign up (useful with `SIGNUP_MODE=invite`). |
| `SIGNUP_MODE` | optional | `open` (anyone can sign up, default) or `invite` (only invited people and `ALLOWED_EMAILS`). |
| `DATA_DIR` | optional | Where databases and photos live. Default `./data`, or `/home/data` on Azure App Service. |
| `PORT` | optional | Port to listen on (default `3000`). |
| `SECURE_COOKIES` | optional | `1` to force `Secure` cookies (automatic on Azure). Use behind HTTPS. |
| `DEV_LOGIN` | local only | `1` shows the password-less dev sign-in. Never set it on a public server; it's ignored on Azure and with `NODE_ENV=production`. |

### `app-config.json` (public values)

```json
{
  "googleClientId": "1234-abc.apps.googleusercontent.com",
  "signupMode": "open",
  "legal": {
    "publisherName": "Your name or company",
    "contactEmail": "privacy@yourdomain.com",
    "jurisdiction": "the State of Washington, USA",
    "hostingRegion": "the United States (Microsoft Azure, West US 2)"
  },
  "billing": {
    "welcomeCredits": 100,
    "prices": { "identify": 3, "dealSearch": 2, "dealPrice": 3 },
    "packs": [{ "id": "small", "credits": 500, "priceCents": 500 }]
  }
}
```

- **`googleClientId`**: a Google OAuth client ID is public by design (it's sent to every browser). **Replace it with your own** when you fork; the one in this repo only works on the original site.
- **`legal`**: shown on `/terms`, `/privacy`, `/disclaimer`, `/cookies`. Fill these in, and have a lawyer review the documents before relying on them. Changing `TERMS_VERSION` / `PRIVACY_VERSION` in `server/platform.js` asks everyone to accept again.
- **`billing`** (optional): credits per action, free welcome credits, credit packs (1 credit = 1¢ by default). Defaults are in `server/billing.js`.

---

## Getting the API keys

All keys are optional except Google sign-in for a real deployment. **Never commit keys.** Put them in environment variables (locally: your shell; on Azure: App Service → Environment variables).

### Google sign-in (OAuth Client ID)

1. Open https://console.cloud.google.com/ and create a project (e.g. "Card Shop HQ").
2. **APIs & Services → OAuth consent screen**: choose **External**, enter an app name and your email, and save. Add your home page, privacy (`/privacy`) and terms (`/terms`) links and your domain under *Branding*. Then either add test users or press **Publish app**. Only name and email are requested, so no verification is needed.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**.
   - **Authorized JavaScript origins:** your site address (e.g. `https://shop.example.com` and/or `https://<app>.azurewebsites.net`) plus `http://localhost:3000` for local testing.
   - No redirect URIs are needed.
4. Copy the **Client ID** into `GOOGLE_CLIENT_ID` (or `app-config.json`). If you see **Error 400: origin_mismatch**, the address you're on isn't in the authorized origins.

### Anthropic (AI card reading with shop credits)

1. Sign in at https://console.anthropic.com, add a little credit under **Billing**, then **Settings → API keys → Create key**.
2. Set `ANTHROPIC_API_KEY=sk-ant-…` on the server.
3. Each photo costs the platform about 1–2¢, and shops pay 3 credits (3¢) per photo where cards are found. Failed readings are refunded. Every call's real cost is recorded for the admin; shops only see credits.

People can also skip shop credits and connect **their own** Claude, OpenAI, Gemini or OpenRouter key in **Settings → AI**. That key is stored encrypted in their browser only (IndexedDB + a non-extractable WebCrypto key), and photos go straight from their browser to that company. Your server never sees the key.

### Firecrawl (deal finder)

1. Sign up at https://www.firecrawl.dev (free plan: 1,000 credits/month) and copy your key (starts with `fc-`) from https://www.firecrawl.dev/app/api-keys.
2. Set `FIRECRAWL_API_KEY=fc-…` on the server.
3. A marketplace search uses about 2 Firecrawl credits and reading one listing's price about 5. Shops pay 2 and 3 of their credits, and searches that find nothing are free up to 10 a day per shop.

### TCGdex (card database)

No key needed. Card data, images and market prices come from the free [TCGdex](https://tcgdex.dev) API and are cached in `global.db`.

---

## Deploy to Azure (GitHub Actions)

This repo deploys to **Azure App Service (Linux, Node 22)** on every push to `main`, after the tests pass. GitHub signs in to Azure with **OIDC**, so no password or publish profile is stored anywhere.

### 1. Fork and create the Azure resources (~10 min)

1. **Fork** this repo on GitHub.
2. Open **https://shell.azure.com** (Bash) and sign in to GitHub from the browser (no token is pasted anywhere):

   ```bash
   gh auth login --hostname github.com --git-protocol https --web
   ```

3. Clone your fork and run the setup. Pass any keys you already have; you can re-run it later to add more:

   ```bash
   gh repo clone <you>/cards-biz-mgr && cd cards-biz-mgr
   ```

   ```bash
   ALLOWED_EMAILS="you@example.com" PLATFORM_ADMINS="you@example.com" bash scripts/azure-setup.sh
   ```

> **Forks:** GitHub turns Actions off on new forks. Open your fork's **Actions** tab and click **I understand my workflows, go ahead and enable them** before running the script, or deploys won't start.

The script (`scripts/azure-setup.sh`, safe to re-run) does all of this:
- creates resource group **`cards-biz-mgr-rg`** with a Linux App Service plan (`B1`, about US$13/month) and a web app with a unique name;
- turns on HTTPS-only, TLS 1.2, Always On, a health check at `/api/health`, persistent `/home` storage, and a random `SESSION_SECRET`;
- creates a Microsoft Entra app with **federated credentials** for your repo's `main` branch, and gives it *Website Contributor* on the web app only;
- saves `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID` (secrets) and `AZURE_WEBAPP_NAME` (variable) to your repo, then starts the first deploy. If you're not signed in to `gh`, it prints them for you to add under **Settings → Secrets and variables → Actions**.

You can override the names: `RG`, `LOCATION` (default `westus2`), `PLAN`, `SKU`, `GITHUB_REPO`.

### 2. Add your keys

Re-run the script with the values (they're stored as App Service settings, never in git):

```bash
GOOGLE_CLIENT_ID="1234-abc.apps.googleusercontent.com" ANTHROPIC_API_KEY="sk-ant-..." FIRECRAWL_API_KEY="fc-..." bash scripts/azure-setup.sh
```

Or set a single value with the Azure CLI:

```bash
az webapp config appsettings set -g cards-biz-mgr-rg -n <your-app-name> --settings FIRECRAWL_API_KEY="fc-..."
```

Or use the portal: **App Service → Settings → Environment variables → + Add**. The app restarts by itself after a change.

### 3. Custom domain (optional)

```bash
HOST=shop.example.com bash scripts/custom-domain.sh
```

`HOST` must be a subdomain (like `shop.example.com`, not `example.com`). For deeper names, also pass the DNS zone, e.g. `HOST=cards.shop.example.co.uk ZONE=example.co.uk`. If the domain's DNS is in Azure DNS, the records are created for you. Otherwise the script prints a `CNAME` and a `TXT` (`asuid.…`) record to add at your registrar (GoDaddy, Namecheap…), waits for them, then adds a free managed HTTPS certificate. Remember to add the new address to your Google client's authorized origins.

### 4. Every deploy after that

Push to `main`. The workflow in `.github/workflows/deploy.yml` runs `npm ci`, `npm test` and `npm run build`, deploys the zip, then waits for `/api/health`. Data lives in `/home/data` on the App Service, which survives restarts and deploys. Daily backups (last 14 kept) are saved next to each database: `/home/data/backups` for accounts and `/home/data/shops/<id>/backups` for each shop.

---

## Deploying somewhere else

It's a single Node process with SQLite files, so any host with a **persistent disk** works (a VPS, Fly.io volume, Render disk, a home server…):

```bash
npm ci && npm run build
```

```bash
NODE_ENV=production DATA_DIR=/var/lib/cardshop SESSION_SECRET="$(openssl rand -base64 48)" GOOGLE_CLIENT_ID="..." SECURE_COOKIES=1 node server/index.js
```

Put it behind HTTPS (a reverse proxy like Caddy or nginx). Run **one instance only**, because SQLite files are local to the machine.

---

## How it's built

- **Server:** Node 22, Express 5, `better-sqlite3`, `zod` validation on every input, `helmet` security headers with a strict Content-Security-Policy.
  - `server/platform.js`: accounts, shops, roles, invites, age rules, consent, GDPR rights, admin.
  - `server/billing.js`: AI credits (ledger, charge/refund, packs, welcome and referral credits).
  - `server/ai.js`: Claude card reading (structured output, refusal fallback, cost tracking).
  - `server/intake.js`: the "Add cards" batch flow.
  - `server/storefront.js`: shop pages, Discover, referrals.
  - `server/deals.js`: Firecrawl deal finder.
  - `server/api.js` + `server/extras.js`: inventory, sales, money, lots, packs, P&L.
- **Data:** one `global.db` for accounts and billing, plus **one SQLite file per shop** (`shops/<id>/shop.db`) so shops can never see each other's data. Money is integer cents.
- **Auth:** Google Identity Services, then a signed, HTTP-only session cookie. State-changing requests need the `x-requested-with: cardshop` header (CSRF guard). Roles are enforced on the server.
- **Client:** React 19 + Vite + TypeScript + Tailwind, phone-first, served by the same app.
- **AI rules for contributors (and coding agents):** see [`CLAUDE.md`](CLAUDE.md). Every change ships with tests and 3–5 review rounds.

---

## Tests and the demo video

```bash
npm test
```

This runs the server tests (`node:test`): money to the cent, permissions, age rules, credits, shop pages, the deal finder, and failure paths.

To record the product tour on a tablet-sized window you need Playwright with Chromium, `ffmpeg` and fontconfig (`fc-match`, usually already installed on Linux and macOS with Homebrew):

```bash
npm install --no-save playwright && npx playwright install chromium
```

Then:

```bash
npm run build && npm run demo -- --fresh
```

```bash
node scripts/record-demo.cjs
```

The output goes to `demo-video/` (git-ignored): `card-shop-hq-demo.mp4` (1080p, framed as a tablet with captions), `poster.jpg`, and full-resolution screenshots of each feature in `screens/`.

---

## Security and privacy notes

- **No secrets in the repo.** Keys live in environment variables or App Service settings, and `.env*`, `data/`, `demo-data/` and `.session-secret` are git-ignored. The Google OAuth **Client ID** in `app-config.json` is public by design.
- **People's own AI keys never reach the server.** They're encrypted in the browser, and only the card names the AI reads come back.
- **Public shop pages** only show what the shop chose to publish. Costs, notes, emails and other photos never appear.
- **Children:** under-13s can't sign up (their data is deleted immediately). Teens need a parent/guardian confirmed by the shop's adult owner. Only adults own shops or act as admins.
- Found a security issue? Please open a private security advisory on GitHub rather than a public issue.

---

## Contributing

Issues and pull requests are welcome. Please:

1. Keep it simple for the person using it: one obvious next step per screen, tap targets ≥ 44px, friendly copy.
2. Add tests for what you change (`npm test`) and check it in a real browser at phone and desktop sizes.
3. Never commit secrets or personal data.

Pokémon and all related names are trademarks of their respective owners. This project isn't affiliated with Nintendo, The Pokémon Company, Whatnot, eBay, TCGplayer or any marketplace.
