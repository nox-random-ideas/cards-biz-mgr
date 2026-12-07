# How Card Shop HQ is put together

This doc covers the shape of the system, why we built it that way, what it costs us, and what we'd pick instead if the needs were different. The short version: one small Node server, one SQLite file per shop, a React app it serves, and a few outside services for sign-in, card data, AI and deal search.

We wrote it for two kinds of reader: someone deciding whether to run their own copy, and someone about to change the code.

## The big picture

```mermaid
flowchart LR
  subgraph Phone["Phone or laptop browser"]
    UI["React app<br/>(Vite + Tailwind)"]
    OwnKey[("Own AI key<br/>encrypted in IndexedDB")]
  end

  subgraph Azure["Azure App Service · one Linux container"]
    API["Node 22 + Express<br/>server/index.js"]
    subgraph Disk["/home/data (persistent disk)"]
      G[("global.db<br/>accounts · shops · roles<br/>credits · shop page index")]
      S1[("shops/1/shop.db<br/>+ photos/")]
      S2[("shops/2/shop.db<br/>+ photos/")]
    end
  end

  Google["Google Identity<br/>(sign-in)"]
  TCG["TCGdex API<br/>(cards, images, prices)"]
  Claude["Anthropic API<br/>(card reading, shop credits)"]
  FC["Firecrawl API<br/>(marketplace search)"]
  OwnAI["Person's own AI<br/>Claude / OpenAI / Gemini / OpenRouter"]
  GH["GitHub Actions"]

  UI -- "HTTPS + session cookie" --> API
  UI -- "Google button" --> Google
  UI -. "photo, straight from the browser" .-> OwnAI
  OwnKey -.-> UI
  API --> G
  API --> S1
  API --> S2
  API --> TCG
  API --> Claude
  API --> FC
  GH -- "OIDC, no stored password" --> Azure
```

Everything the business owns lives in two kinds of SQLite file on one disk. The server is the only thing that touches them.

## What happens on a request

```mermaid
sequenceDiagram
  participant B as Browser
  participant E as Express
  participant P as platform.js
  participant R as Shop router
  participant D as shops/ID/shop.db

  B->>E: POST /api/sales (cookie + x-requested-with header)
  E->>E: CSRF check (header must be there)
  E->>P: who is this? (signed cookie → user)
  P->>P: finished sign-up? which shop? (cbm_shop cookie, must be a member)
  P->>P: roleAllows(role, method, path)
  P->>R: hand over to that shop's router
  R->>R: zod validates the body
  R->>D: one transaction, money in integer cents
  D-->>R: saved
  R-->>B: the saved sale with fees and profit
```

The shop is picked on the server from the person's memberships, never from anything in the URL or the request body. That's how one shop can't reach another shop's data even if someone edits a request by hand.

## The main decisions

Each one lists why we chose it, what it costs us, and what else we considered.

### 1. One small server and SQLite instead of a database service

**Why:** It's an app for a kid's side hustle, with a handful of users per shop. SQLite (through `better-sqlite3`) gives us real transactions, needs no separate server, costs nothing extra, and a backup is just a file copy. The whole app is one process, one disk, one deploy.

**Pros**
- Cheap: the whole thing runs on a ~$13/month App Service plan.
- Fast: queries are in-process, with no network hop to a database.
- Simple to run anywhere: a laptop, a $5 VPS, a Raspberry Pi.
- Backups are files we can download, read and restore.

**Cons**
- Only one server instance. You can't put two copies behind a load balancer, because each would have its own disk.
- Azure's `/home` is a network share, so we use SQLite's rollback journal (`journal_mode=DELETE`) instead of the faster WAL mode. Writes are a little slower.
- If the container's disk had a problem, the data would be at risk until the next daily backup.

**Alternatives**
- **Azure Database for PostgreSQL** (or Supabase, Neon): scales out, managed backups and point-in-time restore. It costs more ($15–30+/month for the smallest useful tier) and is one more thing to run and secure. This is what we'd move to past a few hundred active shops.
- **Cosmos DB / Firestore:** good for huge scale. Money math and reports want SQL transactions, so it's a poor fit here.
- **LiteFS or Turso (replicated SQLite):** keeps SQLite but adds replicas. A nice middle step if read traffic ever grows.

### 2. One database file per shop

**Why:** Each shop's cards and sales sit in their own file (`shops/<id>/shop.db`), with its photos in the same folder. Accounts, memberships and billing sit in `global.db`. A bug in a query can't leak one shop's sales into another shop, because the other shop's data isn't even in the file. Exporting a shop or deleting it for good is one folder.

**Pros**
- Strong isolation without relying on every query remembering `WHERE shop_id = ?`.
- GDPR export and deletion are simple and complete.
- A shop that grows large doesn't slow the others down.

**Cons**
- Anything across shops (the admin page, Discover) has to go through `global.db`, so we copy a little summary data there, like each shop page's name and next show.
- Schema changes run per shop, the first time each file is opened (`migrate()` in `server/db.js`).
- Many open files if there were thousands of active shops at once. The registry opens shops on demand.

**Alternatives**
- **One shared database with a `shop_id` column** (plus Postgres row-level security): the usual SaaS approach, easier for cross-shop reports. It's safer only if RLS is set up perfectly.
- **A separate database server per customer:** strongest isolation, far too expensive for this.

### 3. A React single-page app served by the same server

**Why:** One build, one deploy, one domain, no CORS. The app is mostly forms, lists and numbers behind a login, which is where a SPA is comfortable.

**Pros:** simple hosting; works as a home-screen web app on phones; fast once loaded.

**Cons:** public shop pages are rendered in the browser, so search engines and link previews see less. We work around the preview part by having the server add title, description and image tags to `/s/<name>` pages.

**Alternatives:** **Next.js** or **Remix** with server rendering would give better SEO for public shop pages. Worth it if those pages become a big traffic source. **Native apps** (Swift/Kotlin or React Native) would give a better camera, at the cost of app store reviews and two code bases.

### 4. Google sign-in only, no passwords

**Why:** We never store passwords, so there's nothing to leak or reset. Most families already have Google accounts, and Google handles two-factor and account recovery.

**Cons:** People without a Google account can't join, and if Google sign-in is down, so is ours.

**Alternatives:** email magic links (needs an email service and spam care), passkeys (great, but family devices make them confusing today), Apple sign-in (worth adding for iPhone families).

### 5. Money as integer cents, with exact splits

**Why:** Floating point can't hold 0.1 exactly, and a profit report that's off by a cent loses trust fast. Every amount is an integer number of cents. When a $120 binder is split across its cards by value, we use a largest-remainder split so the pieces add back to exactly $120.00.

**Cons:** One currency per shop. Every display has to format cents properly.

**Alternative:** a decimal library. It's fine, but easy to mix up with plain numbers by accident.

### 6. AI card reading: shop credits or your own key

**Why:** Reading a photo of cards is the slowest manual job in the app, and a vision model does it well. We use Claude (`claude-opus-5-5`) with a JSON schema for the answer, then look each card up in TCGdex for the real stock image and price. People can pay for this in two ways:

- **Shop credits:** our server calls Anthropic with the platform key. Each shop has a credit balance (`credit_ledger` in `global.db`). The charge is taken before the call and given back if the call fails or finds no cards, so nobody pays for nothing.
- **Their own key:** the key is encrypted with a key the browser won't let anyone read out (WebCrypto) and kept in IndexedDB on that device. The photo goes straight from the browser to Anthropic, OpenAI, Google or OpenRouter. Our server only gets the card names back. We never see the key or the AI traffic.

**Pros:** easy start with free welcome credits, a real business model, and a way to use your own AI account without giving us the key.

**Cons:**
- A browser-held key is only as safe as that device. We lean on a strict Content-Security-Policy to keep other scripts out.
- Credits are paid by hand for now: an admin approves a pack after payment arrives.
- AI can misread cards, so anything unsure is flagged for a person to check.

**Alternatives**
- **Plain OCR plus a catalog search:** cheaper, much worse on angled photos and foreign or graded cards.
- **On-device models:** private and free per use, but too slow and too large for older phones.
- **Stripe checkout for credits:** the obvious next step to replace manual approval.

### 7. Deal search through Firecrawl

**Why:** Firecrawl lets us search eBay, Whatnot, TCGplayer and Mercari listings with one key and read a listing's price as structured data. The marketplace APIs are either closed to new apps (TCGplayer) or need approval per developer (eBay).

**Pros:** one integration, works across sites, quick to build.

**Cons:**
- Each search and price read costs money (about 2 and 5 Firecrawl credits).
- Search snippets don't always include a price.
- Results depend on what search engines have indexed.

To keep costs fair, price reads are cached for an hour and failed searches are free up to 10 a day per shop.

**Alternatives:** the eBay Browse API (free, but eBay only and needs an approved app), or our own scrapers (fragile, and against some sites' terms).

### 8. Deploys from GitHub with OIDC

**Why:** Every push to `main` runs the tests, builds and deploys. GitHub proves who it is to Azure with a short-lived OIDC token, so there's no password or publish profile sitting in the repo settings.

**Cons:** It's Azure-specific. Other hosts need their own workflow.

**Alternatives:** Docker images on any container host, or a plain `git pull && npm ci && pm2 restart` on a VPS.

### 9. Rules for kids and teens built into the server

**Why:** The app is used by a teenager, and it's open to the public. Under-13s are refused and their data deleted right away (COPPA). Teens can only join a shop after its adult owner confirms they're the parent or guardian. Only adults can own shops or act as admins. These rules live in `server/platform.js` and are checked on every request, not just hidden in the UI.

## Security in one list

- Signed, HTTP-only session cookies, plus a session version number that lets "sign out everywhere" really work.
- A CSRF guard: changes need an `x-requested-with: cardshop` header, which other websites can't add.
- Roles checked on the server for every request (`roleAllows`).
- `zod` validation on every input, and friendly 4xx errors instead of crashes.
- Strict security headers with Helmet, and a Content-Security-Policy that only runs our own scripts (plus Google sign-in) and only lets the page talk to our server, Google and the AI companies people connect to.
- Public shop pages only show what the owner chose. Costs, notes, emails and private photos are never sent.
- No keys in the repo. Production keys live in App Service settings.

## If it ever needs to grow

The changes we'd make, in order:

1. Stripe checkout for credits, instead of approving each purchase by hand.
2. Move `global.db` to Postgres first (accounts and billing benefit most from a managed database), and keep shop files on SQLite.
3. Put photos in Blob Storage behind a CDN instead of on the app's disk.
4. Server-render the public shop pages for search engines.
5. Only then think about several app instances, with shop data moved to Postgres or replicated SQLite.

## What it cost to build

Most of this app was written with Claude Code: a person describing what they wanted, Claude writing and testing the code, and a second Claude session reviewing each change before it shipped. The numbers below are measured from the session logs we still have, priced at Anthropic's public API rates for Claude Opus 5.5 ($4 per million input tokens, $20 per million output, $8 per million for 1-hour cache writes, $0.20 per million cache reads).

| Part | Model calls | Output tokens | Cache writes | Cache reads | Cost at API prices |
|---|---:|---:|---:|---:|---:|
| Main build session (Nov 9 – Dec 7, 2026) | 251 | 293,407 | 2,653,452 | 108,766,931 | about $48.85 |
| Code reviewer, open-source prep (full log kept) | 23 | 17,425 | 150,021 | 2,590,077 | about $2.07 |
| Two earlier code reviewers (logs not kept, estimated from their size) | – | – | – | – | about $5 |
| **Total we can account for** | | | | | **about $56** |

What this doesn't include:

- **The first days of the project** (the core app, accounts, card scanning). Those sessions ran before the logs we have start, so the true total is higher. We don't have numbers for that part, so we haven't guessed.
- **Running costs:** Azure hosting (about $13/month), the AI and Firecrawl calls the app itself makes for users, and the domain.
- **Subscriptions:** if you use Claude Code on a Claude subscription instead of an API key, you pay your plan price rather than these per-token prices.

Almost all the tokens are cache reads: each step re-reads the conversation so far, which is cheap per token but adds up over a long project. Output, the code and text Claude actually wrote, is a small share of the tokens but about an eighth of the cost.
