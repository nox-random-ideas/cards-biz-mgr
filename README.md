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

How the numbers work:
- **Fees** are calculated automatically per platform (Whatnot default: 8% commission + 2.9% + $0.30 processing). They're editable in Settings and on any sale.
- **Profit** = sales + shipping charged − fees − shipping paid − *what the sold cards cost* − other spending (supplies, ads…).
- **Buying cards** is not counted as a loss. The cost moves onto the shelf and counts when the cards sell.
- **Cash on hand** = starting cash + all money in − all money spent.
- Selling a card lowers its quantity. Editing or deleting a sale puts the cards back.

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

Open **https://shell.azure.com** (choose Bash). Then:

```bash
git clone https://github.com/nox-random-ideas/cards-biz-mgr.git && cd cards-biz-mgr
ALLOWED_EMAILS="parent@gmail.com,son@gmail.com" bash scripts/azure-setup.sh
```

This creates resource group **`cards-biz-mgr-rg`** with a Linux App Service (B1, about US$13/month), configures it securely, and gives GitHub permission to deploy without storing any password (OIDC).
If GitHub CLI is signed in (`gh auth login`), the script also saves the GitHub settings and starts the first deploy. Otherwise it prints 3 secrets and 1 variable to add under **Repo → Settings → Secrets and variables → Actions**.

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

Open the app address and sign in with Google. On a phone, use **Share → Add to Home Screen** and it behaves like an app.

From now on, every push to `main` runs the tests and deploys automatically (see the *Actions* tab).

## Settings reference (App Service → Configuration)

| Setting | Meaning |
|---|---|
| `GOOGLE_CLIENT_ID` | OAuth Web client ID |
| `ALLOWED_EMAILS` | Comma-separated owner emails. More people can be added in the app's Settings |
| `SESSION_SECRET` | Random string used to sign logins (set by the script) |
| `DATA_DIR` | Optional. Where the database lives (default `/home/data` on Azure) |
