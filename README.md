# Card Shop HQ ⚡🃏

A simple, phone-first business manager for a Pokémon card trading & Whatnot live-auction business.

Built for doing the job fast: big buttons, as few fields as possible, numbers worked out for you, and friendly feedback.

## What it does

| Screen | What it's for |
|---|---|
| **Home** | Monthly profit goal bar, 4 big buttons (*I sold something*, *I bought cards*, *I spent money*, *Add a card*), next show, this month at a glance |
| **Cards** | Inventory: search, quantities, cost vs. sell price, where it's stored, one-tap **Sell** |
| **Sales** | Every sale with fees and profit. Import a Whatnot/eBay sales CSV |
| **Money** | Money in / money out / profit / cash on hand, chart, a breakdown of how profit is worked out, CSV downloads for taxes |
| **Grow** | Plan shows with a checklist, **live show mode** (big *SOLD!* button with a running total), show recaps, follower tracking across Whatnot/YouTube/TikTok/Instagram |
| **Settings** | Shop name, goal, platform fee rules, show checklist template, who can sign in, backups |
| **Scan cards** 📷 | Photograph one card or a whole binder page. AI (Claude) reads every card, matches it to the card database for the stock image and market price, and adds them all in one tap. Your own photo is kept with each card. |
| **Price check** 🔍 | Search any card (or snap it at a card show): TCGplayer low/market/mid by version, Cardmarket trend, links to eBay sold / PriceCharting, plus a **deal checker** that tells you the most to pay to hit your profit goal |
| **Bulk lots** 📚 | Bought a binder or box for one price? Its cost is split across the cards **by market value** (or evenly), exactly to the cent, and past sales update if the price changes. Shows how much of the lot you've earned back. |
| **Packs** 🎴 | Drag cards (or tap ＋) into a pack, name and price it, make several at once. Sell it like any card; unpack to return the cards. |
| **P&L statement** 📊 | Month-by-month profit & loss: revenue, fees, cost of cards sold, gross margin, every expense type, AI costs, net profit. CSV export. |
| **Monthly bills** 🔁 | Storage, subscriptions, boosts: entered once, recorded every month automatically |
| **Money tips** 💰 | Cards priced under market, cards now worth less than you paid, cards sitting 60+ days, best buyers, what earns the most |

How the numbers work:
- **Fees** are calculated automatically per platform (Whatnot default: 8% commission + 2.9% + $0.30 processing). They're editable in Settings and on any sale.
- **Profit** = sales + shipping charged − fees − shipping paid − *what the sold cards cost* − other spending (supplies, ads…).
- **Buying cards** is not counted as a loss. The cost moves onto the shelf and counts when the cards sell.
- **Cash on hand** = starting cash + all money in − all money spent.
- Selling a card lowers its quantity. Editing or deleting a sale puts the cards back.

## Accounts, teams and legal (US + EU)

- **Sign up** with Google (no passwords stored). New users give their name, **birth month/year** and **country**, then accept the Terms and Privacy Policy. Each acceptance is recorded with its version; changing a version in `server/platform.js` asks everyone to accept again.
- **Age rules** (COPPA + GDPR art. 8): under 13 is refused and the just-created account is deleted at once; 13–17 can only join a shop after its adult owner confirms being their parent/guardian; only adults can create or own shops.
- **Shops & teams:** each shop has its **own database file**, so shops can never see each other. Roles: 👑 owner, 🧑‍💼 manager, 🙋 helper, 👀 viewer (read-only), enforced on the server. Invites are links bound to the invitee's Google email, valid 14 days.
- **Privacy rights:** Account → *Download my data* (export), *Delete my account*, *Sign out on all devices*; owners can export or delete a shop. Only strictly necessary cookies; no analytics or ads.
- **Legal pages:** `/terms`, `/privacy`, `/disclaimer`, `/cookies` (public).
- **Fill these in** in `app-config.json` → `legal` (shown on the legal pages): `publisherName` (your legal name or company), `contactEmail` (for privacy requests), `jurisdiction` (e.g. "the State of Washington, USA"). Have a lawyer review the documents before relying on them.
- `signupMode`: `open` (anyone can sign up) or `invite` (only people with an invite or in `ALLOWED_EMAILS`).
- **Upgrade:** on first start, an old single-family `cards.db` becomes the first shop automatically (backup kept in `data/backups/pre-accounts-*.db`); the first `ALLOWED_EMAILS` address becomes owner, other allowed emails become managers. Everyone confirms age and terms at next sign-in.

## AI and its costs

AI card scanning uses Claude (`claude-opus-5-5`) and needs an Anthropic API key: a parent creates one at https://console.anthropic.com and pastes it in **Settings → AI** (or sets `ANTHROPIC_API_KEY` on the server). A card photo costs about 1–2¢. Every call is recorded with its token counts and cost, shown in Settings, counted in profit and the P&L, and capped by a monthly budget (default $10). Card data and prices come from [TCGdex](https://tcgdex.dev) (free, no key).

## Tech

- Node 22 + Express 5 API, SQLite (`better-sqlite3`). On Azure the database lives at `/home/data/cards.db`, which survives restarts and deploys. A copy is saved daily to `/home/data/backups` (last 14 kept).
- React + Vite + Tailwind frontend served by the same app.
- Google Sign-In (Google Identity Services). Only emails on the allow-list can get in.
- Signed, HTTP-only session cookies, CSRF header check, strict security headers, input validation on every endpoint.

## Run it on your computer

```bash
npm install
npm run build
DEV_LOGIN=1 npm start        # http://localhost:3000, with a "Dev sign in" button
npm test                     # API tests
```

For live-reload development: `npm run dev` (API on :3000, UI on :5173).
`DEV_LOGIN` is ignored on Azure and when `NODE_ENV=production`.

## Deploy to Azure (one time, ~15 minutes)

You need: an Azure subscription, owner/admin rights on this GitHub repo, and a Google account.

### 1. Create the Azure resources

Open **https://shell.azure.com** (choose Bash).

**a) Sign in to GitHub from your web browser.** No password or token is typed into the shell:

```bash
gh auth login --hostname github.com --git-protocol https --web
```

It shows a one-time code like `ABCD-1234`. Open **https://github.com/login/device** in your browser and sign in to GitHub. If your GitHub account uses your Google account, click **Continue with Google**. Enter the code and click **Authorize**. Back in Cloud Shell you'll see `✓ Logged in as …`.

**b) Download the app and run the setup:**

```bash
gh repo clone nox-random-ideas/cards-biz-mgr && cd cards-biz-mgr
```

```bash
ALLOWED_EMAILS="parent@gmail.com,son@gmail.com" bash scripts/azure-setup.sh
```

This creates resource group **`cards-biz-mgr-rg`** with a Linux App Service (B1, about US$13/month), configures it securely, and gives GitHub permission to deploy without storing any password (OIDC).
Because you signed in to GitHub in step a), the script also saves the deploy settings to the repo and starts the first deploy. If you skipped step a), it prints 3 secrets and 1 variable to add under **Repo → Settings → Secrets and variables → Actions**.

> Signing in to GitHub with Google only works if the GitHub account was created with (or linked to) that Google account. Otherwise, sign in on that page with your usual GitHub email and password.

Write down the app address it prints, like `https://cards-biz-mgr-xxxx.azurewebsites.net`.

### 2. Google sign-in

1. Go to https://console.cloud.google.com/ and create a project (e.g. "Card Shop HQ").
2. **APIs & Services → OAuth consent screen**: choose *External*, fill in the app name and your email, and save. While the app is in *Testing*, add the parent and son Gmail addresses as *Test users*. Alternatively, press *Publish app*; no review is needed because it only asks for name and email.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**: type *Web application*.
   - **Authorized JavaScript origins**: your app address from step 1, plus `http://localhost:3000` for local testing.
   - No redirect URIs are needed.
4. Copy the **Client ID** and run in Cloud Shell:

```bash
GOOGLE_CLIENT_ID="1234-abc.apps.googleusercontent.com" bash scripts/azure-setup.sh
```

### 3. Done

Open the app address (now **https://shop.example.com**) and sign in with Google. On a phone, use **Share → Add to Home Screen** and it behaves like an app.

From now on, every push to `main` runs the tests and deploys automatically (see the *Actions* tab).

## Settings reference (App Service → Configuration)

| Setting | Meaning |
|---|---|
| `GOOGLE_CLIENT_ID` | OAuth Web client ID |
| `ALLOWED_EMAILS` | Comma-separated owner emails. More people can be added in the app's Settings |
| `SESSION_SECRET` | Random string used to sign logins (set by the script) |
| `DATA_DIR` | Optional. Where the database lives (default `/home/data` on Azure) |
