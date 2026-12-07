# Card Shop HQ: rules for AI agents working on this repo

This app is used by a young seller (a teenager who needs things simple and focused) to run a real card business, and it is
open to the public. Quality bar: **no bugs, no bad UX, no slop.** When in doubt, do less but finish it.

## How every change ships (non-negotiable)

1. **Understand the current flow first.** Read the code paths you touch, write down what the user does today and where it hurts.
2. **Build it completely.** No TODOs, stubs, placeholder copy, or half-wired buttons. A feature is done when a real user can finish the job without help.
3. **Review 3–5 rounds before pushing to `main`** (pushing `main` deploys to production):
   - **Round 1: tests.** `npm test` (server, node:test) must pass. Add tests that reproduce real scenarios, including money math to the cent, permissions, and failure paths. Then drive the UI in a real browser (Playwright, phone + desktop sizes) and **look at screenshots**; fix anything confusing.
   - **Round 2: independent review.** A reviewer who did not write the code reads **only the diff** and reports confirmed bugs with a concrete scenario (money errors, data loss, races, permission bypasses, stale UI state, dead ends).
   - **Round 3: verify the fixes.** Every finding gets a regression test. Have the reviewer re-check **only the fix diff** (cheap). Re-run all tests and browser suites.
   - **Rounds 4–5** whenever round 3 finds anything, or the change touches money, permissions, accounts or data deletion.
4. **Only then push**, then watch the GitHub Action until it deploys and the site answers `/api/health`.
5. Tell the user plainly what changed, what was tested, what was found and fixed, and anything you could not verify.

Keep reviews token-efficient: review diffs, not the whole repo; reuse the same reviewer for re-checks; ask for confirmed findings only.

## UX rules

- One obvious next step per screen. Big tap targets (≥44px). Works one-handed on a phone and with a mouse on desktop.
- Automate by default, let the user step in: fill everything we can, and flag only what truly needs a human ("👀 Check").
- Never lose work: save drafts on the server; confirm destructive actions with a two-tap or typed confirmation.
- Friendly, short, human copy. Say what happened and what to do next. No jargon, no blame.
- Show money clearly: what you paid, what you get after fees, the profit.

## Engineering rules

- Money is **integer cents** everywhere. Lot cost splits must add up to the cent.
- Each shop has its **own SQLite file** (`data/shops/<id>/shop.db`). Never query across shops. Accounts live in `data/global.db`.
- Permissions are enforced **on the server** (`roleAllows` in `server/platform.js`); the UI only hides what the role can't do.
- State-changing API calls require the `x-requested-with: cardshop` header (CSRF guard).
- Validate every input with zod; return friendly 4xx messages, never a raw 500 for user mistakes.
- Under-13s are refused and their data deleted; 13–17 need a confirmed parent/guardian; only adults own shops.
- Never commit secrets. The Google Client ID in `app-config.json` is public; API keys are not.
- Claude model for AI features: `claude-opus-5-5`. Record every AI call's cost in `ai_usage`.

## Commands

- `npm test`: server tests. `npm run build`: type-check + build. `DEV_LOGIN=1 npm start`: local app with a dev sign-in.
- Local network calls (TCGdex) need `NODE_USE_ENV_PROXY=1` inside the cloud sandbox.
