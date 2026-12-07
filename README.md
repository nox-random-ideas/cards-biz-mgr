# Card Shop HQ

**IDEA# -00.00.19** · from [The Random Ideas](https://www.patreon.com/c/TheRandomIdeas) · first sketched on November 7, 2026 · [read the story behind it](https://www.patreon.com/TheRandomIdeas/posts/idea-00-00-19-177561530)

> **⚠️ Please read first: this is an unfinished project.**
>
> I built Card Shop HQ for my son's Pokémon card side hustle. When life got in the way and he had to put the side hustle on pause, I stopped working on it, with a lot of features still on my list. I'm sharing it as a **starter kit**: use it, change it and build on it however you like.
>
> Please use your own judgment and **test it thoroughly before you rely on it** for real money, real customers or real data. The code is provided **as is, without warranty of any kind**, and I'm not responsible for any loss or damage that comes from using it. The [MIT license](LICENSE) has the full legal wording.

My son buys Pokémon cards wherever he finds a good deal (local ads, online marketplaces, card shows), sometimes a few hundred dollars at a time, sometimes over a thousand. Then he sorts them, prices them and sells them on Whatnot live shows. He needed one place to see what he owns, what he paid, what he sold, what the fees took, and whether the side hustle is actually making money. Spreadsheets were too fiddly, so I made big buttons and did the math for him.

It's free, it's open source (MIT), and you can run your own copy.

![Card Shop HQ on a tablet: the home screen with a monthly profit goal, four big buttons and this month's numbers](docs/images/demo-poster.jpg)

## What it does

- **Add cards from a photo.** Snap a binder page. The AI reads each card, finds it in the card database (with the official picture and today's market price) and sets your asking price. Anything it isn't sure about gets a 👀 so you can check it.
- **Bulk buys, split fairly.** Paid $120 for a binder at a card show? The $120 is split across its cards by what each is worth, down to the cent, and you can see how much of it you've earned back.
- **Sell in a few taps.** Fees for Whatnot, eBay and TCGplayer are worked out for you, and you see your profit before you save.
- **Money and taxes.** Money in, money out, cash on hand, a month-by-month profit and loss statement, and CSV exports.
- **Price check and deal finder.** Look up any card's market price, see which platform leaves you the most after fees, and search live listings on eBay, Whatnot, TCGplayer and Mercari, each rated as a good buy or a pass.
- **A shop page for your bio.** One link with all your channels, your next live show (in the visitor's own time zone, with a "Remind me" button), and the cards you want to show off. It comes with a QR code, ready-made captions, and visit and tap counts.
- **Teams and families.** Owners, managers, helpers and viewers. Teens join with a parent's OK, and kids under 13 can't sign up.

| Snap a binder page | Find a deal |
|---|---|
| ![Add cards screen: four cards read from one photo, with prices filled in and one flagged to check](docs/images/scan-results.jpg) | ![Price check: live listings with a pass or buy rating, and the best place to sell after fees](docs/images/deals.jpg) |
| **Your shop page** | **Profit and loss** |
| ![A public shop page with the next live show, links to Whatnot, TikTok, YouTube and Instagram](docs/images/public-page.jpg) | ![Profit and loss statement for the year](docs/images/pnl.jpg) |

## Try it on your computer

You need [Node.js 22](https://nodejs.org) or newer, and git.

```bash
git clone https://github.com/nox-random-ideas/cards-biz-mgr.git
```

```bash
cd cards-biz-mgr && npm install && npm run build
```

```bash
npm run demo
```

Open http://localhost:3000, type `demo@cardshop.example` into the **Dev sign in** box, and you're in a made-up shop called Lightning Card Co. It has cards, sales, a bulk lot, a mystery pack, past and upcoming shows, a helper on the team, and a public page at http://localhost:3000/s/lightning-card-co.

A few things to know:

- Card reading in the demo is pretend. It hands back ready-made answers so you can try it without an AI key. Set `ANTHROPIC_API_KEY` before `npm run demo` to use the real thing.
- The deal finder only shows up if `FIRECRAWL_API_KEY` is set.
- The demo only answers on this computer, keeps its data in `demo-data/`, and won't start in production. To start over, run `npm run demo -- --fresh`.

## Run your own copy

For a local copy with your own data:

```bash
DEV_LOGIN=1 npm start
```

`DEV_LOGIN=1` adds a sign-in box that takes any email, which is handy on your own machine and switched off automatically in production. Data goes in `data/`. Run the tests with `npm test`. For live reload while you work on the code, use `npm run dev`.

To put it on the internet, you'll want Google sign-in and a server with a disk that keeps its files. The steps below use Azure, but any host with a persistent disk works.

### Settings

Secrets go in environment variables. They never go in the repo.

| Variable | What it's for |
|---|---|
| `GOOGLE_CLIENT_ID` | Google sign-in. Needed for a real deployment. |
| `SESSION_SECRET` | Signs login cookies. Set a long random string in production. Without it, one is made and saved in the data folder. |
| `ANTHROPIC_API_KEY` | Card reading paid with shop credits. Optional: without it, people can connect their own AI key in Settings. |
| `FIRECRAWL_API_KEY` | The deal finder. Optional. |
| `PLATFORM_ADMINS` | Emails that can open `/admin` to approve credit purchases. Must be adults. If unset, the first address in `ALLOWED_EMAILS` is used. |
| `ALLOWED_EMAILS` | Emails that can always sign up. |
| `SIGNUP_MODE` | `open` (default) or `invite` (only invited people and `ALLOWED_EMAILS`). |
| `DATA_DIR` | Where the data lives. Defaults to `data/`, or `/home/data` on Azure. |
| `PORT` | Defaults to 3000. |
| `SECURE_COOKIES` | Set to `1` behind HTTPS. On by itself on Azure. |
| `FIRECRAWL_CREDIT_MICRO` | What one Firecrawl credit costs you, in millionths of a dollar. Only used for the admin's cost numbers. Default 5300. |
| `DEV_LOGIN` | `1` for the password-free local sign-in. Never on a public server. |

Public, non-secret settings live in `app-config.json`:

- `googleClientId`: the Google client ID. It's public by design, but **swap in your own** when you fork. Ours only works on our domain.
- `legal`: your name or company, a contact email and your jurisdiction, shown on the Terms and Privacy pages. Fill these in and have a lawyer look over the documents before you rely on them.
- `billing` (optional): credit prices, welcome credits and credit packs. The defaults are in `server/billing.js`.

The "Support us" link in the app's footer is set in `src/lib/support.ts`. Point it at your own page, or set it to an empty string to hide it.

### Getting the keys

**Google sign-in**

1. Go to https://console.cloud.google.com, create a project, and open **APIs & Services → OAuth consent screen**. Pick **External**, fill in the app name and your email, and add your site's home, `/privacy` and `/terms` links.
2. Publish the app. It only asks for name and email, so Google doesn't need to review it.
3. Under **Credentials**, create an **OAuth client ID** of type **Web application**. In **Authorized JavaScript origins**, add your site address and `http://localhost:3000`. No redirect URIs are needed.
4. Put the client ID in `GOOGLE_CLIENT_ID`. If sign-in shows **Error 400: origin_mismatch**, the address you're on isn't in that list yet.

**Anthropic (optional)**

At https://console.anthropic.com, add a little credit under **Billing** and create a key under **API keys**. A card photo costs about 1–2 cents. Shops pay 3 credits (3 cents) per photo that finds cards, and failed reads are refunded.

**Firecrawl (optional)**

Sign up at https://www.firecrawl.dev and copy your key from https://www.firecrawl.dev/app/api-keys. The free plan gives 1,000 credits a month. A search uses about 2, and reading one listing's price about 5.

**Card data**

Card data and prices come from [TCGdex](https://tcgdex.dev), which is free and needs no key.

### Deploying to Azure

Every push to `main` runs the tests and deploys to Azure App Service. GitHub signs in to Azure with a short-lived token (OIDC), so no password is stored anywhere.

1. Fork this repo. Then open your fork's **Actions** tab and turn workflows on, because GitHub starts forks with them off.
2. Open https://shell.azure.com (Bash) and sign in to GitHub from there:

   ```bash
   gh auth login --hostname github.com --git-protocol https --web
   ```

3. Clone your fork and run the setup script with whatever keys you have. You can run it again later to add more.

   ```bash
   gh repo clone <you>/cards-biz-mgr && cd cards-biz-mgr
   ```

   ```bash
   ALLOWED_EMAILS="you@example.com" PLATFORM_ADMINS="you@example.com" GOOGLE_CLIENT_ID="..." bash scripts/azure-setup.sh
   ```

   It does all of this:
   - creates a resource group (`cards-biz-mgr-rg`), a small Linux App Service (B1, about $13 a month) and the web app;
   - turns on HTTPS-only, a health check and a random session secret;
   - sets up the GitHub deploy permission;
   - saves the four deploy settings to your repo and starts the first deploy.

4. To change one setting later:

   ```bash
   az webapp config appsettings set -g cards-biz-mgr-rg -n <your-app-name> --settings FIRECRAWL_API_KEY="fc-..."
   ```

   You can also do it in the portal: **App Service → Settings → Environment variables**. The app restarts by itself.

5. Want your own domain?

   ```bash
   HOST=shop.example.com bash scripts/custom-domain.sh
   ```

   It prints the two DNS records to add at your registrar, waits for them, and adds a free HTTPS certificate. Then add the new address to your Google client's authorized origins.

Data lives in `/home/data` on the server and survives restarts and deploys. A daily backup of each database is kept for 14 days.

**Somewhere else?** It's one Node process with SQLite files, so a VPS, Fly.io or Render with a persistent disk all work. Run `npm ci && npm run build`, then `NODE_ENV=production node server/index.js` with the settings above, behind HTTPS. Run one copy only.

## How it's built

A single Node server (Express) serves the React app and the API. Each shop gets its own SQLite file, so shops can't see each other's data even if a query has a bug. Accounts, billing and the list of public shop pages live in one shared file. Money is always stored as whole cents.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the diagrams and covers each decision: why we chose it, what it costs us, and what we'd use instead at a larger scale.

## What it cost to build

Most of the code was written with Claude Code: we described what we wanted, Claude wrote and tested it, and a separate Claude session reviewed each change before it shipped. From the session logs we still have, that came to about **$56 at Anthropic's API prices**. Nearly 115 million tokens went through, almost all of them cheap cache re-reads of the conversation; Claude actually wrote about 310,000 tokens of code and text.

That figure is a floor. The project's first few days aren't in those logs, and it doesn't count hosting (about $13 a month). The full breakdown is at the end of [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#what-it-cost-to-build).

## The demo video

`node scripts/record-demo.cjs` records a 2-minute tour on a tablet-sized window and frames it with captions. It needs Playwright, `ffmpeg` and fontconfig, and the demo has to be running first:

```bash
npm install --no-save playwright && npx playwright install chromium
```

```bash
npm run demo -- --fresh
```

```bash
node scripts/record-demo.cjs
```

The video, a poster image and a screenshot of each feature end up in `demo-video/`.

## Privacy and safety

- Each shop's data is in its own file. People can download their data or delete their account from the Account page.
- A key someone connects for their own AI stays in their browser. Our server never sees it.
- Shop pages only show what the owner chose: never costs, notes, emails or other photos.
- Kids under 13 can't sign up. Teens need a parent's OK, and only adults own shops.
- Found a security problem? Please open a private security advisory on GitHub instead of a public issue.

## Support

If this helps your shop, or you'd just like to see more of it, you can support us on Patreon: https://www.patreon.com/c/TheRandomIdeas

The hosted version is paused for now. If you'd like it back online, support on Patreon helps cover the cloud costs. The story behind the app is in [this post](https://www.patreon.com/TheRandomIdeas/posts/idea-00-00-19-177561530).

## Contributing

Issues and pull requests are welcome. Keep it simple for the person tapping the buttons: one clear next step per screen, big tap targets, and short, friendly words. Add tests for what you change (`npm test`) and try it on a phone-sized screen. [CLAUDE.md](CLAUDE.md) has the full set of rules we follow, including for AI coding agents.

## License

MIT. See [LICENSE](LICENSE).

Pokémon and all related names are trademarks of their owners. Card Shop HQ isn't connected to Nintendo, The Pokémon Company, Whatnot, eBay, TCGplayer or any marketplace.
